/**
 * Curated Landmark Preset Collections & Neon Palettes
 */
(function () {
  'use strict';

  // Signature 8-color neon palette from ecuador_peaks_terminal.R + extended vivid colors
  const NEON_PALETTE = [
    '#FF00FF', // Magenta
    '#00FFFF', // Cyan
    '#FFFF00', // Neon Yellow
    '#FF3131', // Neon Red
    '#39FF14', // Neon Green (Classic)
    '#FF5F00', // Neon Orange
    '#BF00FF', // Electric Purple
    '#0096FF', // Bright Blue
    '#FF1493', // Deep Neon Pink
    '#00FF9F', // Mint Cyber Green
    '#FFD700', // Cyber Gold
    '#7DF9FF'  // Electric Ice
  ];

  const PRINT_PALETTE = [
    '#B80058',
    '#006E8A',
    '#B07D00',
    '#D12B1E',
    '#1D7A27',
    '#C84B00',
    '#6B1FB1',
    '#0054A6',
    '#9E1963',
    '#0E6B50',
    '#8A5A00',
    '#2C4A70'
  ];

  function makePeakItem(name, peakLat, peakLon, radiusKm = 40, bearingDeg = 90, cachedKey = null) {
    const { start, end } = window.Geodesy.endpointsFromPeak(peakLat, peakLon, radiusKm, bearingDeg);
    return {
      name,
      mode: 'peak',
      peakLat,
      peakLon,
      radiusKm,
      bearingDeg,
      startLat: Number(start.lat.toFixed(5)),
      startLon: Number(start.lon.toFixed(5)),
      endLat: Number(end.lat.toFixed(5)),
      endLon: Number(end.lon.toFixed(5)),
      cachedKey,
      enabled: true
    };
  }

  function makeTwoPointItem(name, startLat, startLon, endLat, endLon) {
    return {
      name,
      mode: 'twopoint',
      peakLat: Number(((startLat + endLat) / 2).toFixed(5)),
      peakLon: Number(((startLon + endLon) / 2).toFixed(5)),
      radiusKm: Number((window.Geodesy.haversineDistanceKm(startLat, startLon, endLat, endLon) / 2).toFixed(1)),
      bearingDeg: Math.round(window.Geodesy.initialBearingDeg(startLat, startLon, endLat, endLon)),
      startLat,
      startLon,
      endLat,
      endLon,
      cachedKey: null,
      enabled: true
    };
  }

  const PRESET_COLLECTIONS = {
    ecuador_andes: {
      id: 'ecuador_andes',
      label: 'Ecuadorian Andes (8 Volcanoes)',
      description: 'Classic West-to-East 80 km scans across Ecuador’s eight highest volcanoes, centered on each summit.',
      title: '> A profile of eight volcanoes in Ecuador',
      subtitle: '> Global Elevation Transect Studio',
      alignment: 'summit',
      clampSeaLevel: true,
      items: () => [
        makePeakItem('Chimborazo', -1.4693, -78.8175, 40, 90, 'Chimborazo'),
        makePeakItem('Cotopaxi', -0.6773, -78.4363, 40, 90, 'Cotopaxi'),
        makePeakItem('Cayambe', 0.0256, -77.9894, 40, 90, 'Cayambe'),
        makePeakItem('Antisana', -0.4816, -78.1416, 40, 90, 'Antisana'),
        makePeakItem('El Altar', -1.6636, -78.4125, 40, 90, 'El Altar'),
        makePeakItem('Iliniza Sur', -0.6644, -78.7158, 40, 90, 'Iliniza Sur'),
        makePeakItem('Sangay', -2.0033, -78.3374, 40, 90, 'Sangay'),
        makePeakItem('Cotacachi', 0.3597, -78.3507, 40, 90, 'Cotacachi')
      ]
    },

    world_volcanoes: {
      id: 'world_volcanoes',
      label: 'World Volcanoes (Shield vs. Cone)',
      description: 'Contrasting broad shield slopes (Mauna Loa, Kilimanjaro, Etna) against steep stratovolcanoes (Fuji, Rainier, Popocatépetl).',
      title: '> Great Volcanoes of Earth: Shield vs. Stratovolcano',
      subtitle: '> 90 km West-to-East summit-centered transects',
      alignment: 'summit',
      clampSeaLevel: true,
      items: () => [
        makePeakItem('Kilimanjaro', -3.0674, 37.3556, 45, 90),
        makePeakItem('Popocatépetl', 19.0225, -98.6278, 45, 90),
        makePeakItem('Mt. Rainier', 46.8523, -121.7603, 45, 90),
        makePeakItem('Mauna Loa', 19.4756, -155.6054, 45, 90),
        makePeakItem('Mt. Fuji', 35.3606, 138.7274, 45, 90),
        makePeakItem('Mt. Etna', 37.7510, 14.9934, 45, 90)
      ]
    },

    iconic_summits: {
      id: 'iconic_summits',
      label: 'Iconic Summits & Great Ranges',
      description: 'Comparing topographic relief across the Himalaya, Karakoram, Andes, Alaska Range, and European Alps.',
      title: '> Iconic Summits Across Five Mountain Ranges',
      subtitle: '> 80 km summit-centered elevation comparison',
      alignment: 'summit',
      clampSeaLevel: true,
      items: () => [
        makePeakItem('Mt. Everest', 27.9881, 86.9250, 40, 90),
        makePeakItem('K2', 35.8800, 76.5151, 40, 90),
        makePeakItem('Aconcagua', -32.6532, -70.0109, 40, 90),
        makePeakItem('Denali', 63.0692, -151.0070, 40, 90),
        makePeakItem('Mont Blanc', 45.8326, 6.8652, 40, 90),
        makePeakItem('Matterhorn', 45.9766, 7.6585, 40, 90)
      ]
    },

    calderas_canyons: {
      id: 'calderas_canyons',
      label: 'Calderas & Canyons (2-Point Transects)',
      description: 'Explicit Point A → Point B cross-sections slicing directly across dramatic volcanic calderas and gorges, aligned at the transect midpoint.',
      title: '> Calderas & Canyons: Rim-to-Rim Cross-Sections',
      subtitle: '> Two-point geodesic transects centered on midpoint',
      alignment: 'midpoint',
      clampSeaLevel: true,
      items: () => [
        makeTwoPointItem('Quilotoa Caldera', -0.8585, -78.9950, -0.8585, -78.8150),
        makeTwoPointItem('Ngorongoro Crater', -3.1700, 35.4200, -3.1700, 35.7300),
        makeTwoPointItem('Crater Lake', 42.9420, -122.2500, 42.9420, -121.9600),
        makeTwoPointItem('Grand Canyon (Rim-to-Rim)', 36.2250, -112.0600, 36.0450, -112.1400)
      ]
    }
  };

  window.Presets = {
    NEON_PALETTE,
    PRINT_PALETTE,
    PRESET_COLLECTIONS,
    makePeakItem,
    makeTwoPointItem
  };
})();
