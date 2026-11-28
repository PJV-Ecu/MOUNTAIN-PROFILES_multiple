/**
 * Interactive Map Companion (Leaflet)
 * Supports:
 * - Click 2 points on map to create/edit a Point A -> Point B geodesic transect
 * - Click 1 point on map for Single-Peak + Radius shortcut
 * - Draggable Point A / Point B markers synced with coordinate inputs
 * - Live chart-to-map hover markers along geodesic lines
 * - Basemap switcher (Dark Terminal, OpenTopoMap, Esri Satellite)
 */
(function () {
  'use strict';

  class TransectMap {
    constructor(containerId, callbacks = {}) {
      this.containerEl = document.getElementById(containerId);
      this.onTwoPointPicked = callbacks.onTwoPointPicked || null;
      this.onPeakPicked = callbacks.onPeakPicked || null;
      this.onEndpointDragged = callbacks.onEndpointDragged || null;
      this.onPickModeChange = callbacks.onPickModeChange || null;

      this.map = null;
      this.baseLayers = {};
      this.activeBaseKey = 'dark_topo';
      this.transectGroup = null;
      this.hoverGroup = null;
      this.previewGroup = null;

      // Pick state: null | { mode: 'twopoint' | 'peak', targetId: string | null, firstPoint: {lat, lon} | null }
      this.pickState = null;

      this._init();
    }

    _init() {
      if (!this.containerEl) return;
      if (typeof window.L === 'undefined') {
        this.containerEl.innerHTML = `
          <div class="map-offline-fallback">
            <div>&gt; INTERACTIVE MAP OFFLINE (Leaflet CDN unreachable)</div>
            <div class="muted">Numeric coordinate entry, presets, and high-DPI chart exports remain active.</div>
          </div>`;
        return;
      }

      const L = window.L;
      this.map = L.map(this.containerEl, {
        center: [-1.1, -78.4],
        zoom: 7,
        zoomControl: true,
        worldCopyJump: true
      });

      this.baseLayers = {
        dark_topo: L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
          {
            attribution: 'Tiles &copy; Esri, USGS, NOAA, OpenStreetMap contributors',
            className: 'terminal-dark-topo-tiles',
            maxNativeZoom: 18,
            maxZoom: 19
          }
        ),
        dark_minimal: L.layerGroup([
          L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
            {
              attribution: 'Tiles &copy; Esri, HERE, Garmin, OpenStreetMap contributors',
              maxNativeZoom: 16,
              maxZoom: 19
            }
          ),
          L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
            {
              maxNativeZoom: 16,
              maxZoom: 19,
              pane: 'tilePane'
            }
          )
        ]),
        topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap &copy; OpenTopoMap (CC-BY-SA)',
          maxNativeZoom: 17,
          maxZoom: 19
        }),
        satellite: L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          {
            attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics',
            maxNativeZoom: 18,
            maxZoom: 19
          }
        )
      };

      this.baseLayers.dark_topo.addTo(this.map);
      this.transectGroup = L.layerGroup().addTo(this.map);
      this.previewGroup = L.layerGroup().addTo(this.map);
      this.hoverGroup = L.layerGroup().addTo(this.map);

      this.map.on('click', (ev) => this._handleMapClick(ev));
      this.map.on('mousemove', (ev) => this._handleMapMove(ev));
    }

    setBasemap(key) {
      if (!this.map || !this.baseLayers[key] || key === this.activeBaseKey) return;
      this.map.removeLayer(this.baseLayers[this.activeBaseKey]);
      this.baseLayers[key].addTo(this.map);
      this.activeBaseKey = key;
    }

    invalidateSize() {
      if (!this.map) return;
      const syncSize = () => {
        if (!this.map || !this.containerEl || this.containerEl.clientHeight === 0) return;
        this.map.invalidateSize({ animate: false });
        if (this._needsFitOnShow) {
          this._needsFitOnShow = false;
          this.fitCurrentLayers();
        }
      };
      requestAnimationFrame(syncSize);
      setTimeout(syncSize, 80);
    }

    startPickMode(mode, targetId = null) {
      if (!this.map) return;
      this.previewGroup.clearLayers();
      this.pickState = {
        mode, // 'twopoint' | 'peak'
        targetId,
        firstPoint: null
      };
      this.containerEl.classList.add('picking-cursor');
      if (this.onPickModeChange) this.onPickModeChange(this.pickState);
    }

    cancelPickMode() {
      if (!this.map) return;
      this.previewGroup.clearLayers();
      this.pickState = null;
      this.containerEl.classList.remove('picking-cursor');
      if (this.onPickModeChange) this.onPickModeChange(null);
    }

    _handleMapClick(ev) {
      if (!this.pickState) return;
      const lat = Number(ev.latlng.lat.toFixed(5));
      const lon = Number(window.Geodesy.normalizeLon(ev.latlng.lng).toFixed(5));

      if (this.pickState.mode === 'peak') {
        const targetId = this.pickState.targetId;
        this.cancelPickMode();
        if (this.onPeakPicked) {
          this.onPeakPicked({ lat, lon, targetId });
        }
        return;
      }

      if (this.pickState.mode === 'twopoint') {
        if (!this.pickState.firstPoint) {
          this.pickState.firstPoint = { lat, lon };
          const L = window.L;
          this.previewGroup.clearLayers();
          L.circleMarker([lat, lon], {
            radius: 6,
            color: '#39FF14',
            fillColor: '#000000',
            fillOpacity: 1,
            weight: 2
          }).addTo(this.previewGroup);
          if (this.onPickModeChange) this.onPickModeChange(this.pickState);
        } else {
          const start = this.pickState.firstPoint;
          const end = { lat, lon };
          const targetId = this.pickState.targetId;
          this.cancelPickMode();
          if (this.onTwoPointPicked) {
            this.onTwoPointPicked({ start, end, targetId });
          }
        }
      }
    }

    _handleMapMove(ev) {
      if (!this.pickState || this.pickState.mode !== 'twopoint' || !this.pickState.firstPoint) {
        return;
      }
      const L = window.L;
      const p1 = this.pickState.firstPoint;
      const p2 = {
        lat: ev.latlng.lat,
        lon: window.Geodesy.normalizeLon(ev.latlng.lng)
      };

      this.previewGroup.clearLayers();
      L.circleMarker([p1.lat, p1.lon], {
        radius: 6,
        color: '#39FF14',
        fillColor: '#000000',
        fillOpacity: 1,
        weight: 2
      }).addTo(this.previewGroup);

      const arc = window.Geodesy.sampleGeodesicPath(p1.lat, p1.lon, p2.lat, p2.lon, 48);
      const latlngs = arc.points.map((pt) => [pt.lat, pt.lon]);
      L.polyline(latlngs, {
        color: '#39FF14',
        weight: 2.2,
        dashArray: '6, 6'
      }).addTo(this.previewGroup);

      L.tooltip({
        permanent: true,
        direction: 'right',
        className: 'terminal-map-tooltip'
      })
        .setLatLng([p2.lat, p2.lon])
        .setContent(`${arc.totalDistanceKm.toFixed(1)} km · ${Math.round(arc.bearingDeg)}°`)
        .addTo(this.previewGroup);
    }

    /**
     * Render all active transects with matching neon colors, draggable A/B markers, and summit icons
     */
    renderTransects(preparedProfiles, fitBounds = false) {
      if (!this.map || !this.transectGroup) return;
      const L = window.L;
      this.transectGroup.clearLayers();
      this.hoverGroup.clearLayers();

      if (!preparedProfiles || preparedProfiles.length === 0) return;

      const allBoundsPts = [];

      for (const p of preparedProfiles) {
        const arc = window.Geodesy.sampleGeodesicPath(
          p.startLat,
          p.startLon,
          p.endLat,
          p.endLon,
          64
        );
        const latlngs = arc.points.map((pt) => [pt.lat, pt.lon]);
        allBoundsPts.push(...latlngs);

        // Geodesic polyline
        const line = L.polyline(latlngs, {
          color: p.color,
          weight: 3,
          opacity: 0.9
        });
        line.bindTooltip(
          `<strong>${this._esc(p.name)}</strong><br/>Span: ${arc.totalDistanceKm.toFixed(1)} km` +
            (p.display ? ` · Peak: ${Math.round(p.display.maxElevM)}m` : ''),
          { sticky: true, className: 'terminal-map-tooltip' }
        );
        line.addTo(this.transectGroup);

        // Draggable Start (A) and End (B) markers
        const makeEndpointMarker = (lat, lon, badge, which) => {
          const icon = L.divIcon({
            className: 'transect-endpoint-icon',
            html: `<span style="border-color:${p.color};color:${p.color}">${badge}</span>`,
            iconSize: [20, 20],
            iconAnchor: [10, 10]
          });
          const marker = L.marker([lat, lon], {
            icon,
            draggable: true,
            title: `${p.name} — Point ${badge} (Drag to adjust)`
          });
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            if (this.onEndpointDragged) {
              this.onEndpointDragged({
                id: p.id,
                which,
                lat: Number(pos.lat.toFixed(5)),
                lon: Number(window.Geodesy.normalizeLon(pos.lng).toFixed(5))
              });
            }
          });
          marker.addTo(this.transectGroup);
        };

        makeEndpointMarker(p.startLat, p.startLon, 'A', 'start');
        makeEndpointMarker(p.endLat, p.endLon, 'B', 'end');

        // Summit marker (▲)
        if (p.display && p.display.summitPoint) {
          const sp = p.display.summitPoint;
          const peakIcon = L.divIcon({
            className: 'transect-summit-icon',
            html: `<span style="color:${p.color}">▲</span>`,
            iconSize: [16, 16],
            iconAnchor: [8, 8]
          });
          L.marker([sp.lat, sp.lon], { icon: peakIcon, interactive: true })
            .bindTooltip(
              `<strong>${this._esc(p.name)}</strong><br/>Max: ${Math.round(p.display.maxElevM)}m`,
              { direction: 'top', className: 'terminal-map-tooltip' }
            )
            .addTo(this.transectGroup);
        }
      }

      if (fitBounds && allBoundsPts.length >= 2) {
        this.fitToPoints(allBoundsPts);
      }
    }

    fitToPoints(points) {
      if (!this.map || !points || points.length === 0) return;
      if (!this.containerEl || this.containerEl.clientHeight === 0) {
        this._needsFitOnShow = true;
        return;
      }
      const bounds = window.L.latLngBounds(points);
      if (bounds.isValid()) {
        this.map.fitBounds(bounds, { padding: [34, 34], maxZoom: 12 });
      }
    }

    fitCurrentLayers() {
      if (!this.map || !this.transectGroup) return;
      const pts = [];
      this.transectGroup.eachLayer((layer) => {
        if (typeof layer.getLatLngs === 'function') {
          pts.push(...layer.getLatLngs());
        } else if (typeof layer.getLatLng === 'function') {
          pts.push(layer.getLatLng());
        }
      });
      if (pts.length) this.fitToPoints(pts);
    }

    updateHoverMarkers(hits) {
      if (!this.map || !this.hoverGroup) return;
      const L = window.L;
      this.hoverGroup.clearLayers();
      if (!hits || !hits.length) return;

      for (const h of hits) {
        L.circleMarker([h.lat, h.lon], {
          radius: 6.5,
          color: '#FFFFFF',
          weight: 2,
          fillColor: h.color,
          fillOpacity: 1
        }).addTo(this.hoverGroup);
      }
    }

    _esc(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }
  }

  window.MapEngine = {
    TransectMap
  };
})();
