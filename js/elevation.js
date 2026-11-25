/**
 * Elevation Tile & API Engine
 * Primary: AWS Open Data Terrain Tiles (Terrarium 256x256 RGB PNGs — exact same AWS source as R `elevatr`).
 * Fallback: Open-Meteo Global Elevation API (Copernicus GLO-90 DEM, no API key required).
 * Features: Adaptive DEM zoom, line-tile intersection only, sub-pixel bilinear interpolation, LRU cache.
 */
(function () {
  'use strict';

  const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/elevation';
  const TILE_SIZE = 256;
  const MAX_CACHE_TILES = 450;
  const MAX_TILES_PER_TRANSECT = 48;
  const CONCURRENCY = 10;

  // Map<"z/x/y", Float32Array(256*256)>
  const tileCache = new Map();
  // Map<"z/x/y", Promise<Float32Array>>
  const inflightTiles = new Map();

  // Reusable offscreen canvas for decoding Terrarium PNG pixels
  const decodeCanvas = document.createElement('canvas');
  decodeCanvas.width = TILE_SIZE;
  decodeCanvas.height = TILE_SIZE;
  const decodeCtx = decodeCanvas.getContext('2d', { willReadFrequently: true });

  function latLonToNormalizedMercator(lat, lon, z) {
    const n = Math.pow(2, z);
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const latRad = (clampedLat * Math.PI) / 180;
    const xNorm = ((lon + 180) / 360) * n;
    const yNorm =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return { xNorm, yNorm, n };
  }

  function countTilesForPath(points, z) {
    const seen = new Set();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const { xNorm, yNorm, n } = latLonToNormalizedMercator(p.lat, p.lon, z);
      const gx = xNorm * TILE_SIZE - 0.5;
      const gy = yNorm * TILE_SIZE - 0.5;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      // Include bilinear neighbor tiles if straddling a tile boundary
      for (let ox = 0; ox <= 1; ox++) {
        for (let oy = 0; oy <= 1; oy++) {
          const tx = (((Math.floor((x0 + ox) / TILE_SIZE)) % n) + n) % n;
          const ty = Math.max(0, Math.min(n - 1, Math.floor((y0 + oy) / TILE_SIZE)));
          seen.add(`${z}/${tx}/${ty}`);
        }
      }
    }
    return seen;
  }

  /**
   * Choose optimal DEM zoom level for transect distance (or clamp user manual zoom so huge lines don't request 500 tiles)
   */
  function chooseOptimalZoom(totalDistanceKm, points, requestedZoom = 'auto') {
    let z;
    if (requestedZoom !== 'auto' && Number.isFinite(Number(requestedZoom))) {
      z = Math.max(7, Math.min(14, Math.round(Number(requestedZoom))));
    } else {
      if (totalDistanceKm <= 25) z = 14;       // ~9.5 m/px (craters, narrow gorges)
      else if (totalDistanceKm <= 95) z = 13;  // ~19 m/px (80 km volcano scans)
      else if (totalDistanceKm <= 250) z = 12; // ~38 m/px
      else if (totalDistanceKm <= 600) z = 11; // ~76 m/px
      else if (totalDistanceKm <= 1500) z = 10;
      else z = 9;
    }

    // Safety step-down so a very long diagonal transect never stalls on excessive tile count
    while (z > 7) {
      const tiles = countTilesForPath(points, z);
      if (tiles.size <= MAX_TILES_PER_TRANSECT) {
        return { zoom: z, tileKeys: Array.from(tiles) };
      }
      z--;
    }
    return { zoom: z, tileKeys: Array.from(countTilesForPath(points, z)) };
  }

  function storeTileInCache(key, floatGrid) {
    if (tileCache.has(key)) tileCache.delete(key);
    tileCache.set(key, floatGrid);
    if (tileCache.size > MAX_CACHE_TILES) {
      const oldestKey = tileCache.keys().next().value;
      tileCache.delete(oldestKey);
    }
  }

  function fetchSingleTerrariumTile(key) {
    if (tileCache.has(key)) {
      return Promise.resolve(tileCache.get(key));
    }
    if (inflightTiles.has(key)) {
      return inflightTiles.get(key);
    }

    const [z, x, y] = key.split('/');
    const url = TERRARIUM_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);

    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => {
        img.src = '';
        reject(new Error(`Timeout loading DEM tile ${key}`));
      }, 12000);

      img.onload = () => {
        clearTimeout(timer);
        try {
          const w = img.naturalWidth || TILE_SIZE;
          const h = img.naturalHeight || TILE_SIZE;
          if (decodeCanvas.width !== w || decodeCanvas.height !== h) {
            decodeCanvas.width = w;
            decodeCanvas.height = h;
          }
          decodeCtx.clearRect(0, 0, w, h);
          decodeCtx.drawImage(img, 0, 0);
          const rgba = decodeCtx.getImageData(0, 0, w, h).data;
          const grid = new Float32Array(w * h);
          for (let i = 0, p = 0; i < grid.length; i++, p += 4) {
            // Terrarium formula: (R * 256 + G + B / 256) - 32768
            grid[i] = rgba[p] * 256 + rgba[p + 1] + rgba[p + 2] / 256 - 32768;
          }
          storeTileInCache(key, grid);
          resolve(grid);
        } catch (err) {
          reject(err);
        }
      };

      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`Failed to fetch AWS Terrarium tile ${key}`));
      };

      img.src = url;
    }).finally(() => {
      inflightTiles.delete(key);
    });

    inflightTiles.set(key, promise);
    return promise;
  }

  async function fetchTileBatch(tileKeys, onProgress) {
    let completed = 0;
    const total = tileKeys.length;
    if (onProgress) onProgress({ completed, total });

    let cursor = 0;
    async function worker() {
      while (cursor < total) {
        const idx = cursor++;
        const key = tileKeys[idx];
        await fetchSingleTerrariumTile(key);
        completed++;
        if (onProgress) onProgress({ completed, total });
      }
    }

    const workers = Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker());
    await Promise.all(workers);
  }

  /**
   * Sub-pixel bilinear elevation lookup across cached Terrarium tiles
   */
  function sampleBilinearTerrarium(lat, lon, z) {
    const { xNorm, yNorm, n } = latLonToNormalizedMercator(lat, lon, z);
    const gx = xNorm * TILE_SIZE - 0.5;
    const gy = yNorm * TILE_SIZE - 0.5;

    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const dx = gx - x0;
    const dy = gy - y0;

    function pixelAt(px, py) {
      const clampedPy = Math.max(0, Math.min(n * TILE_SIZE - 1, py));
      const wrappedPx = ((px % (n * TILE_SIZE)) + n * TILE_SIZE) % (n * TILE_SIZE);
      const tx = Math.floor(wrappedPx / TILE_SIZE);
      const ty = Math.floor(clampedPy / TILE_SIZE);
      const lx = wrappedPx - tx * TILE_SIZE;
      const ly = clampedPy - ty * TILE_SIZE;
      const grid = tileCache.get(`${z}/${tx}/${ty}`);
      if (!grid) return 0;
      return grid[ly * TILE_SIZE + lx];
    }

    const v00 = pixelAt(x0, y0);
    const v10 = pixelAt(x0 + 1, y0);
    const v01 = pixelAt(x0, y0 + 1);
    const v11 = pixelAt(x0 + 1, y0 + 1);

    const top = v00 * (1 - dx) + v10 * dx;
    const bottom = v01 * (1 - dx) + v11 * dx;
    return top * (1 - dy) + bottom * dy;
  }

  /**
   * Automatic Fallback: Open-Meteo Elevation API (chunks of 100 points, linear upsampling if > 500 pts)
   */
  async function fetchViaOpenMeteoFallback(points, onProgress) {
    // Cap API query points to 300 and linearly interpolate onto full dense path if larger
    const maxQueryPts = 300;
    let queryPts = points;
    let needsResample = false;
    if (points.length > maxQueryPts) {
      needsResample = true;
      queryPts = [];
      for (let i = 0; i < maxQueryPts; i++) {
        const idx = Math.round((i / (maxQueryPts - 1)) * (points.length - 1));
        queryPts.push(points[idx]);
      }
    }

    const chunkSize = 100;
    const elevations = [];
    const totalChunks = Math.ceil(queryPts.length / chunkSize);

    for (let c = 0; c < totalChunks; c++) {
      const slice = queryPts.slice(c * chunkSize, (c + 1) * chunkSize);
      const lats = slice.map((p) => p.lat.toFixed(5)).join(',');
      const lons = slice.map((p) => p.lon.toFixed(5)).join(',');
      const resp = await fetch(`${OPEN_METEO_URL}?latitude=${lats}&longitude=${lons}`);
      if (!resp.ok) throw new Error(`Open-Meteo fallback HTTP ${resp.status}`);
      const json = await resp.json();
      if (!json || !Array.isArray(json.elevation)) {
        throw new Error('Invalid response from Open-Meteo Elevation API');
      }
      elevations.push(...json.elevation);
      if (onProgress) onProgress({ completed: c + 1, total: totalChunks });
    }

    if (!needsResample) return elevations;

    // Linearly interpolate back onto full sample count
    const dense = new Array(points.length);
    for (let i = 0; i < points.length; i++) {
      const pos = (i / (points.length - 1)) * (elevations.length - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(elevations.length - 1, i0 + 1);
      const t = pos - i0;
      dense[i] = elevations[i0] * (1 - t) + elevations[i1] * t;
    }
    return dense;
  }

  /**
   * Fetch raw elevation profile between two coordinates.
   * Returns { totalDistanceKm, bearingDeg, zoom, source, points: [{ lat, lon, rawDistKm, elevM }] }
   */
  async function fetchTransectElevation(lat1, lon1, lat2, lon2, options = {}) {
    const numSamples = options.numSamples || 1000;
    const requestedZoom = options.zoom || 'auto';
    const onProgress = options.onProgress || null;

    const path = window.Geodesy.sampleGeodesicPath(lat1, lon1, lat2, lon2, numSamples);
    if (path.totalDistanceKm < 0.05) {
      throw new Error('Start and end coordinates are identical or less than 50 meters apart.');
    }

    const { zoom, tileKeys } = chooseOptimalZoom(path.totalDistanceKm, path.points, requestedZoom);

    try {
      await fetchTileBatch(tileKeys, (prog) => {
        if (onProgress) {
          onProgress({
            completed: prog.completed,
            total: prog.total,
            zoom,
            source: 'AWS Terrarium'
          });
        }
      });

      const enriched = path.points.map((pt) => ({
        lat: pt.lat,
        lon: pt.lon,
        rawDistKm: pt.rawDistKm,
        elevM: sampleBilinearTerrarium(pt.lat, pt.lon, zoom)
      }));

      return {
        totalDistanceKm: path.totalDistanceKm,
        bearingDeg: path.bearingDeg,
        zoom,
        source: `AWS Terrarium (z${zoom})`,
        points: enriched
      };
    } catch (awsErr) {
      console.warn('AWS Terrarium fetch failed, switching to Open-Meteo fallback:', awsErr);
      const fallbackElevs = await fetchViaOpenMeteoFallback(path.points, (prog) => {
        if (onProgress) {
          onProgress({
            completed: prog.completed,
            total: prog.total,
            zoom: null,
            source: 'Open-Meteo GLO-90'
          });
        }
      });

      const enriched = path.points.map((pt, idx) => ({
        lat: pt.lat,
        lon: pt.lon,
        rawDistKm: pt.rawDistKm,
        elevM: Number(fallbackElevs[idx]) || 0
      }));

      return {
        totalDistanceKm: path.totalDistanceKm,
        bearingDeg: path.bearingDeg,
        zoom: null,
        source: 'Open-Meteo GLO-90',
        points: enriched
      };
    }
  }

  /**
   * Reconstruct full profile object from compact pre-cached data (instant 0ms load for Ecuador default preset)
   */
  function hydrateCachedProfile(cachedEntry, lat1, lon1, lat2, lon2) {
    const n = cachedEntry.rawDistKm.length;
    const geo = window.Geodesy.sampleGeodesicPath(lat1, lon1, lat2, lon2, n);
    const points = cachedEntry.rawDistKm.map((rawDistKm, i) => ({
      lat: geo.points[i].lat,
      lon: geo.points[i].lon,
      rawDistKm,
      elevM: cachedEntry.elevM[i]
    }));

    return {
      totalDistanceKm: cachedEntry.totalDistanceKm,
      bearingDeg: geo.bearingDeg,
      zoom: cachedEntry.zoom || 14,
      source: 'Pre-cached AWS Terrarium (z14)',
      points
    };
  }

  /**
   * Apply X-axis alignment & sea-level clamping without re-fetching elevation tiles:
   * - alignment: 'summit' (0 km at max elevation) | 'midpoint' (0 km at center) | 'start' (0 -> D km)
   */
  function processProfileForDisplay(rawProfile, options = {}) {
    const alignment = options.alignment || 'summit';
    const clampSeaLevel = Boolean(options.clampSeaLevel);

    const pts = rawProfile.points;
    let maxElevM = -Infinity;
    let minElevM = Infinity;
    let maxIdx = 0;

    const clampedElevs = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const e = clampSeaLevel ? Math.max(0, pts[i].elevM) : pts[i].elevM;
      clampedElevs[i] = e;
      if (e > maxElevM) {
        maxElevM = e;
        maxIdx = i;
      }
      if (e < minElevM) {
        minElevM = e;
      }
    }

    let offsetKm = 0;
    if (alignment === 'summit') {
      offsetKm = pts[maxIdx].rawDistKm;
    } else if (alignment === 'midpoint') {
      offsetKm = rawProfile.totalDistanceKm / 2;
    } else {
      offsetKm = 0;
    }

    const displayPoints = pts.map((p, i) => ({
      lat: p.lat,
      lon: p.lon,
      rawDistKm: p.rawDistKm,
      distKm: p.rawDistKm - offsetKm,
      elevM: clampedElevs[i]
    }));

    return {
      totalDistanceKm: rawProfile.totalDistanceKm,
      zoom: rawProfile.zoom,
      source: rawProfile.source,
      maxElevM,
      minElevM,
      summitPoint: displayPoints[maxIdx],
      endPoint: displayPoints[displayPoints.length - 1],
      startPoint: displayPoints[0],
      points: displayPoints
    };
  }

  window.ElevationEngine = {
    chooseOptimalZoom,
    fetchTransectElevation,
    hydrateCachedProfile,
    processProfileForDisplay,
    getCacheSize: () => tileCache.size
  };
})();
