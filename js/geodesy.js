/**
 * Geodesic & Coordinate Utilities (WGS84 / Spherical Great-Circle)
 * Supports two-point transects (Point A -> Point B) and single-peak + radius + bearing shortcuts.
 */
(function () {
  'use strict';

  const EARTH_RADIUS_KM = 6371.0088; // IUGG mean Earth radius (WGS84)
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function normalizeLon(lon) {
    let x = ((lon + 180) % 360 + 360) % 360 - 180;
    if (x === -180 && lon > 0) x = 180;
    return x;
  }

  function clampLat(lat) {
    return Math.max(-85.0511, Math.min(85.0511, lat)); // Web Mercator safe bounds
  }

  /**
   * Parse flexible coordinate string:
   * - "-1.4693, -78.8175" or "-1.4693 -78.8175"
   * - "1.4693 S, 78.8175 W"
   * - DMS like "1°28'09\"S 78°49'03\"W"
   */
  function parseSingleValue(token) {
    if (typeof token === 'number') return Number.isFinite(token) ? token : null;
    const str = String(token || '').trim().toUpperCase();
    if (!str) return null;

    const hemiMatch = str.match(/[NSEW]/);
    const hemi = hemiMatch ? hemiMatch[0] : null;
    const sign = hemi === 'S' || hemi === 'W' ? -1 : 1;

    const nums = str.match(/[+-]?\d+(?:\.\d+)?/g);
    if (!nums || nums.length === 0) return null;

    let val = 0;
    if (nums.length === 1) {
      val = parseFloat(nums[0]);
    } else if (nums.length === 2) {
      const deg = Math.abs(parseFloat(nums[0]));
      const min = parseFloat(nums[1]);
      val = (nums[0].startsWith('-') ? -1 : 1) * (deg + min / 60);
    } else {
      const deg = Math.abs(parseFloat(nums[0]));
      const min = parseFloat(nums[1]);
      const sec = parseFloat(nums[2]);
      val = (nums[0].startsWith('-') ? -1 : 1) * (deg + min / 60 + sec / 3600);
    }

    if (hemi && val > 0) val *= sign;
    else if (hemi && val < 0 && (hemi === 'N' || hemi === 'E')) val = Math.abs(val);

    return Number.isFinite(val) ? val : null;
  }

  function parseCoordPair(input) {
    if (!input) return null;
    if (typeof input === 'object' && input !== null) {
      const lat = Number(input.lat);
      const lon = Number(input.lon ?? input.lng);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        return { lat, lon };
      }
      return null;
    }

    const s = String(input).trim();
    if (!s) return null;

    // Split on comma, semicolon, or whitespace separating two parts
    let parts = s.split(/[,;|]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length !== 2) {
      // Try splitting on whitespace if two signed decimals
      const wsParts = s.split(/\s+/).filter(Boolean);
      if (wsParts.length === 2) {
        parts = wsParts;
      } else {
        // Try splitting after N/S hemisphere designator
        const dmsSplit = s.match(/^(.+?[NS])\s*(.+?[EW])$/i);
        if (dmsSplit) parts = [dmsSplit[1], dmsSplit[2]];
      }
    }

    if (parts.length !== 2) return null;
    const lat = parseSingleValue(parts[0]);
    const lon = parseSingleValue(parts[1]);
    if (lat === null || lon === null) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }

  function formatCoordPair(lat, lon, decimals = 4) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
    return `${lat.toFixed(decimals)}, ${lon.toFixed(decimals)}`;
  }

  /**
   * Great-circle distance in kilometers (Haversine)
   */
  function haversineDistanceKm(lat1, lon1, lat2, lon2) {
    const phi1 = lat1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const dPhi = (lat2 - lat1) * DEG2RAD;
    const dLam = (lon2 - lon1) * DEG2RAD;

    const sinHalfPhi = Math.sin(dPhi / 2);
    const sinHalfLam = Math.sin(dLam / 2);
    const a =
      sinHalfPhi * sinHalfPhi +
      Math.cos(phi1) * Math.cos(phi2) * sinHalfLam * sinHalfLam;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    return EARTH_RADIUS_KM * c;
  }

  /**
   * Forward azimuth (bearing in degrees [0, 360)) from point 1 to point 2
   */
  function initialBearingDeg(lat1, lon1, lat2, lon2) {
    const phi1 = lat1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const dLam = (lon2 - lon1) * DEG2RAD;
    const y = Math.sin(dLam) * Math.cos(phi2);
    const x =
      Math.cos(phi1) * Math.sin(phi2) -
      Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
    return ((Math.atan2(y, x) * RAD2DEG) % 360 + 360) % 360;
  }

  /**
   * Destination point given start (lat, lon), initial bearing (deg clockwise from North), and distance (km).
   * Equivalent to geosphere::destPoint on the mean sphere.
   */
  function destPoint(lat, lon, bearingDeg, distanceKm) {
    const delta = distanceKm / EARTH_RADIUS_KM;
    const theta = bearingDeg * DEG2RAD;
    const phi1 = lat * DEG2RAD;
    const lam1 = lon * DEG2RAD;

    const sinPhi1 = Math.sin(phi1);
    const cosPhi1 = Math.cos(phi1);
    const sinDelta = Math.sin(delta);
    const cosDelta = Math.cos(delta);

    const sinPhi2 = sinPhi1 * cosDelta + cosPhi1 * sinDelta * Math.cos(theta);
    const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
    const y = Math.sin(theta) * sinDelta * cosPhi1;
    const x = cosDelta - sinPhi1 * Math.sin(phi2);
    const lam2 = lam1 + Math.atan2(y, x);

    return {
      lat: clampLat(phi2 * RAD2DEG),
      lon: normalizeLon(lam2 * RAD2DEG)
    };
  }

  /**
   * Compute two endpoints centered on a peak coordinate given radiusKm and forward bearingDeg.
   * Example: bearingDeg = 90 (W -> E) produces start at 270° (West) and end at 90° (East).
   */
  function endpointsFromPeak(peakLat, peakLon, radiusKm, bearingDeg = 90) {
    const r = Math.max(0.2, Number(radiusKm) || 40);
    const b = ((Number(bearingDeg) || 0) % 360 + 360) % 360;
    const backBearing = (b + 180) % 360;
    const start = destPoint(peakLat, peakLon, backBearing, r);
    const end = destPoint(peakLat, peakLon, b, r);
    return { start, end };
  }

  /**
   * Sample N evenly spaced points along the great-circle arc from (lat1, lon1) to (lat2, lon2).
   * Uses spherical linear interpolation (slerp) on 3D unit vectors for numerical stability everywhere.
   */
  function sampleGeodesicPath(lat1, lon1, lat2, lon2, numSamples = 1000) {
    const n = Math.max(2, Math.min(4000, Math.round(numSamples)));
    const phi1 = lat1 * DEG2RAD;
    const lam1 = lon1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const lam2 = lon2 * DEG2RAD;

    const v1x = Math.cos(phi1) * Math.cos(lam1);
    const v1y = Math.cos(phi1) * Math.sin(lam1);
    const v1z = Math.sin(phi1);

    const v2x = Math.cos(phi2) * Math.cos(lam2);
    const v2y = Math.cos(phi2) * Math.sin(lam2);
    const v2z = Math.sin(phi2);

    const dot = Math.max(-1, Math.min(1, v1x * v2x + v1y * v2y + v1z * v2z));
    const omega = Math.acos(dot);
    const sinOmega = Math.sin(omega);
    const totalDistanceKm = EARTH_RADIUS_KM * omega;

    const points = new Array(n);
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      let x, y, z;
      if (sinOmega < 1e-7) {
        x = v1x + f * (v2x - v1x);
        y = v1y + f * (v2y - v1y);
        z = v1z + f * (v2z - v1z);
        const len = Math.hypot(x, y, z) || 1;
        x /= len;
        y /= len;
        z /= len;
      } else {
        const a = Math.sin((1 - f) * omega) / sinOmega;
        const b = Math.sin(f * omega) / sinOmega;
        x = a * v1x + b * v2x;
        y = a * v1y + b * v2y;
        z = a * v1z + b * v2z;
      }

      const lat = clampLat(Math.atan2(z, Math.hypot(x, y)) * RAD2DEG);
      const lon = normalizeLon(Math.atan2(y, x) * RAD2DEG);
      points[i] = {
        lat,
        lon,
        rawDistKm: f * totalDistanceKm
      };
    }

    return {
      totalDistanceKm,
      bearingDeg: initialBearingDeg(lat1, lon1, lat2, lon2),
      points
    };
  }

  window.Geodesy = {
    EARTH_RADIUS_KM,
    normalizeLon,
    clampLat,
    parseCoordPair,
    formatCoordPair,
    haversineDistanceKm,
    initialBearingDeg,
    destPoint,
    endpointsFromPeak,
    sampleGeodesicPath
  };
})();
