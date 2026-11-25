/**
 * Main Application Controller — TOPO // TERMINAL
 * Orchestrates presets, multi-transect editing (Two-Point A->B & Single-Peak + Radius),
 * interactive map picking, elevation caching, live rendering, exports, and URL state sharing.
 */
(function () {
  'use strict';

  let nextIdCounter = 1;
  function uid() {
    return `tr_${Date.now().toString(36)}_${nextIdCounter++}`;
  }

  const state = {
    presetId: 'ecuador_andes',
    items: [], // [{ id, name, mode: 'twopoint'|'peak', startLat, startLon, endLat, endLon, peakLat, peakLon, radiusKm, bearingDeg, cachedKey, enabled, customColor, expanded }]
    rawProfilesByKey: new Map(), // cacheKey -> rawProfile
    lastColorById: new Map(), // item.id -> resolved hex color from chart
    settings: {
      title: '> A profile of eight volcanoes in Ecuador',
      subtitle: `> Generated with TOPO // TERMINAL · ${new Date().toISOString().slice(0, 10)}`,
      alignment: 'summit', // 'summit' | 'midpoint' | 'start'
      layoutMode: 'overlaid', // 'overlaid' | 'stacked'
      ridgeSpacing: 0.16,
      theme: 'terminal_neon',
      units: 'metric', // 'metric' | 'imperial'
      clampSeaLevel: true,
      showSummitLabels: true,
      showNameLabels: true,
      glow: true,
      numSamples: 800,
      zoom: 'auto',
      defaultPickRadiusKm: 40,
      defaultPickBearingDeg: 90,
      viewportLayout: 'split' // 'split' | 'chart' | 'map'
    },
    isFetching: false
  };

  let chart = null;
  let transectMap = null;

  function itemCacheKey(item, forceLive = false) {
    if (
      !forceLive &&
      item.cachedKey &&
      window.CACHED_ECUADOR_PROFILES &&
      window.CACHED_ECUADOR_PROFILES[item.cachedKey]
    ) {
      return `bundled:${item.cachedKey}`;
    }
    return [
      item.startLat.toFixed(5),
      item.startLon.toFixed(5),
      item.endLat.toFixed(5),
      item.endLon.toFixed(5),
      state.settings.numSamples,
      state.settings.zoom
    ].join('|');
  }

  function encodeShareState() {
    const payload = {
      t: state.settings.title,
      s: state.settings.subtitle,
      a: state.settings.alignment,
      l: state.settings.layoutMode,
      th: state.settings.theme,
      u: state.settings.units,
      c: state.settings.clampSeaLevel ? 1 : 0,
      items: state.items.map((it) => ({
        n: it.name,
        m: it.mode === 'peak' ? 'p' : '2',
        la1: Number(it.startLat.toFixed(5)),
        lo1: Number(it.startLon.toFixed(5)),
        la2: Number(it.endLat.toFixed(5)),
        lo2: Number(it.endLon.toFixed(5)),
        pla: Number((it.peakLat ?? 0).toFixed(5)),
        plo: Number((it.peakLon ?? 0).toFixed(5)),
        r: it.radiusKm || 40,
        b: it.bearingDeg ?? 90,
        on: it.enabled ? 1 : 0,
        col: it.customColor || undefined
      }))
    };
    const json = JSON.stringify(payload);
    const b64 = btoa(unescape(encodeURIComponent(json)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    return b64;
  }

  function tryRestoreShareState() {
    const hash = window.location.hash || '';
    const match = hash.match(/[#&]s=([A-Za-z0-9\-_]+)/);
    if (!match) return false;
    try {
      let b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const json = decodeURIComponent(escape(atob(b64)));
      const p = JSON.parse(json);
      if (!p || !Array.isArray(p.items) || p.items.length === 0) return false;

      if (p.t !== undefined) state.settings.title = String(p.t);
      if (p.s !== undefined) state.settings.subtitle = String(p.s);
      if (p.a) state.settings.alignment = p.a;
      if (p.l) state.settings.layoutMode = p.l;
      if (p.th) state.settings.theme = p.th;
      if (p.u) state.settings.units = p.u;
      if (p.c !== undefined) state.settings.clampSeaLevel = Boolean(p.c);

      state.presetId = 'custom';
      state.items = p.items.map((it) => ({
        id: uid(),
        name: String(it.n || 'Transect'),
        mode: it.m === 'p' ? 'peak' : 'twopoint',
        startLat: Number(it.la1),
        startLon: Number(it.lo1),
        endLat: Number(it.la2),
        endLon: Number(it.lo2),
        peakLat: Number(it.pla || (it.la1 + it.la2) / 2),
        peakLon: Number(it.plo || (it.lo1 + it.lo2) / 2),
        radiusKm: Number(it.r || 40),
        bearingDeg: Number(it.b ?? 90),
        cachedKey: null,
        enabled: it.on !== 0,
        customColor: it.col || null,
        expanded: false
      }));
      return true;
    } catch (err) {
      console.warn('Could not restore URL state:', err);
      return false;
    }
  }

  function setStatus(message, isBusy = false, isError = false) {
    const pill = document.getElementById('status-pill');
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    if (!pill || !text) return;

    text.textContent = message;
    pill.classList.toggle('busy', isBusy);
    pill.classList.toggle('error', isError);
    if (dot) {
      dot.className = isError ? 'dot error' : isBusy ? 'dot busy' : 'dot ok';
    }
  }

  function showToast(msg) {
    const el = document.getElementById('toast-banner');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function syncSettingsInputsFromState() {
    const s = state.settings;
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    const setChecked = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(val);
    };

    setVal('preset-select', state.presetId);
    setVal('input-title', s.title);
    setVal('input-subtitle', s.subtitle);
    setVal('select-alignment', s.alignment);
    setVal('select-layout', s.layoutMode);
    setVal('range-ridge-spacing', s.ridgeSpacing);
    setVal('select-theme', s.theme);
    setVal('select-units', s.units);
    setVal('select-samples', String(s.numSamples));
    setVal('select-zoom', String(s.zoom));
    setVal('input-pick-radius', String(s.defaultPickRadiusKm));
    setVal('select-pick-bearing', String(s.defaultPickBearingDeg));
    setChecked('check-clamp-sea', s.clampSeaLevel);
    setChecked('check-summit-labels', s.showSummitLabels);
    setChecked('check-name-labels', s.showNameLabels);
    setChecked('check-glow', s.glow);

    const ridgeWrap = document.getElementById('ridge-spacing-wrap');
    if (ridgeWrap) {
      ridgeWrap.classList.toggle('hidden', s.layoutMode !== 'stacked');
    }

    const presetInfo = document.getElementById('preset-description');
    if (presetInfo) {
      const preset = window.Presets.PRESET_COLLECTIONS[state.presetId];
      presetInfo.textContent = preset
        ? preset.description
        : 'Custom transect configuration.';
    }
  }

  function loadPreset(presetId) {
    const preset = window.Presets.PRESET_COLLECTIONS[presetId];
    if (!preset) return;

    state.presetId = presetId;
    state.settings.title = preset.title;
    state.settings.subtitle = `> ${preset.subtitle.replace(/^>\s*/, '')} · ${new Date().toISOString().slice(0, 10)}`;
    state.settings.alignment = preset.alignment || 'summit';
    state.settings.clampSeaLevel = preset.clampSeaLevel !== false;

    state.items = preset.items().map((it, idx) => ({
      ...it,
      id: uid(),
      customColor: null,
      expanded: idx === 0 && presetId === 'calderas_canyons'
    }));

    syncSettingsInputsFromState();
    renderTransectCards();
    generateAndRender({ fitMap: true, forceLive: false });
  }

  function renderTransectCards() {
    const listEl = document.getElementById('transect-list');
    const countEl = document.getElementById('transect-count-badge');
    if (!listEl) return;

    const activeCount = state.items.filter((i) => i.enabled).length;
    if (countEl) {
      countEl.textContent = `${activeCount}/${state.items.length} ACTIVE`;
    }

    if (state.items.length === 0) {
      listEl.innerHTML = `
        <div class="empty-list-card">
          No transects configured. Click <strong>+ 2-Point (A → B)</strong>, <strong>+ Peak ± Radius</strong>, or draw directly on the map.
        </div>`;
      return;
    }

    const theme = window.ChartEngine.THEMES[state.settings.theme] || window.ChartEngine.THEMES.terminal_neon;

    listEl.innerHTML = state.items
      .map((item, idx) => {
        const spanKm = window.Geodesy.haversineDistanceKm(
          item.startLat,
          item.startLon,
          item.endLat,
          item.endLon
        );
        const swatchColor =
          item.customColor ||
          state.lastColorById.get(item.id) ||
          theme.palette[idx % theme.palette.length];
        const cachedRaw = state.rawProfilesByKey.get(itemCacheKey(item));
        let maxBadge = '';
        if (cachedRaw) {
          const disp = window.ElevationEngine.processProfileForDisplay(cachedRaw, {
            alignment: state.settings.alignment,
            clampSeaLevel: state.settings.clampSeaLevel
          });
          const val =
            state.settings.units === 'imperial'
              ? `${Math.round(disp.maxElevM * 3.28084)}ft`
              : `${Math.round(disp.maxElevM)}m`;
          maxBadge = `<span class="peak-stat-pill">▲ ${val}</span>`;
        }

        const startText = window.Geodesy.formatCoordPair(item.startLat, item.startLon, 4);
        const endText = window.Geodesy.formatCoordPair(item.endLat, item.endLon, 4);
        const peakText = window.Geodesy.formatCoordPair(item.peakLat, item.peakLon, 4);

        return `
        <div class="transect-card ${item.enabled ? '' : 'disabled-card'} ${item.expanded ? 'expanded' : ''}" data-id="${item.id}">
          <div class="card-header-row">
            <input type="checkbox" class="card-enable-toggle" data-action="toggle-enable" ${item.enabled ? 'checked' : ''} title="Toggle visibility on chart & map" />
            <input type="color" class="card-color-picker" data-action="pick-color" value="${swatchColor}" title="Custom line color" />
            <input type="text" class="card-name-input" data-action="edit-name" value="${escapeAttr(item.name)}" placeholder="Profile Name" />
            ${maxBadge}
            <span class="span-stat-pill">${spanKm.toFixed(1)}km</span>
            <button type="button" class="icon-btn" data-action="toggle-expand" title="Expand / collapse coordinates">${item.expanded ? '▾' : '▸'}</button>
            <button type="button" class="icon-btn danger" data-action="delete-item" title="Remove transect">✕</button>
          </div>

          <div class="card-summary-coords" data-action="toggle-expand">
            ${
              item.mode === 'peak'
                ? `<span class="mode-tag">PEAK ±${item.radiusKm}km</span> <span>${peakText} · ${item.bearingDeg}°</span>`
                : `<span class="mode-tag">A → B</span> <span>${startText} → ${endText}</span>`
            }
          </div>

          <div class="card-body ${item.expanded ? '' : 'hidden'}">
            <div class="mode-switch-tabs">
              <button type="button" class="mini-tab ${item.mode === 'twopoint' ? 'active' : ''}" data-action="set-mode" data-mode="twopoint">Two-Point (A → B)</button>
              <button type="button" class="mini-tab ${item.mode === 'peak' ? 'active' : ''}" data-action="set-mode" data-mode="peak">Single Peak + Radius</button>
            </div>

            ${
              item.mode === 'twopoint'
                ? `
              <div class="coord-grid">
                <label class="field-label">
                  <span>Point A (Start Lat, Lon)</span>
                  <input type="text" class="coord-input" data-field="startCoord" value="${startText}" placeholder="-1.4693, -79.1770" />
                </label>
                <label class="field-label">
                  <span>Point B (End Lat, Lon)</span>
                  <input type="text" class="coord-input" data-field="endCoord" value="${endText}" placeholder="-1.4693, -78.4580" />
                </label>
              </div>
              <div class="card-actions-row">
                <button type="button" class="btn-tiny" data-action="map-pick-twopoint">⊕ Pick A → B on Map</button>
                <button type="button" class="btn-tiny" data-action="swap-endpoints">⇄ Swap A ↔ B</button>
                <button type="button" class="btn-tiny accent" data-action="apply-coords">Update Profile</button>
              </div>
            `
                : `
              <div class="coord-grid">
                <label class="field-label">
                  <span>Summit / Center (Lat, Lon)</span>
                  <input type="text" class="coord-input" data-field="peakCoord" value="${peakText}" placeholder="-1.4693, -78.8175" />
                </label>
                <div class="split-two">
                  <label class="field-label">
                    <span>Radius (km)</span>
                    <input type="number" class="coord-input" data-field="radiusKm" min="0.5" max="1500" step="1" value="${item.radiusKm}" />
                  </label>
                  <label class="field-label">
                    <span>Azimuth (°)</span>
                    <select class="coord-input" data-field="bearingSelect">
                      <option value="90" ${Number(item.bearingDeg) === 90 ? 'selected' : ''}>W → E (90°)</option>
                      <option value="180" ${Number(item.bearingDeg) === 180 ? 'selected' : ''}>N → S (180°)</option>
                      <option value="45" ${Number(item.bearingDeg) === 45 ? 'selected' : ''}>SW → NE (45°)</option>
                      <option value="135" ${Number(item.bearingDeg) === 135 ? 'selected' : ''}>NW → SE (135°)</option>
                      ${![90, 180, 45, 135].includes(Number(item.bearingDeg)) ? `<option value="${item.bearingDeg}" selected>Custom (${item.bearingDeg}°)</option>` : ''}
                    </select>
                  </label>
                </div>
              </div>
              <div class="computed-endpoints-hint">
                Computed A → B: ${startText} → ${endText}
              </div>
              <div class="card-actions-row">
                <button type="button" class="btn-tiny" data-action="map-pick-peak">⊕ Click Summit on Map</button>
                <button type="button" class="btn-tiny accent" data-action="apply-peak">Update Profile</button>
              </div>
            `
            }
          </div>
        </div>`;
      })
      .join('');
  }

  function escapeAttr(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * Fetch missing elevation profiles & render chart + map
   */
  async function generateAndRender(opts = {}) {
    const fitMap = Boolean(opts.fitMap);
    const forceLive = Boolean(opts.forceLive);

    const activeItems = state.items.filter((i) => i.enabled);
    if (activeItems.length === 0) {
      chart.render([], state.settings);
      if (transectMap) transectMap.renderTransects([], false);
      setStatus('IDLE · 0 ACTIVE PROFILES', false, false);
      return;
    }

    state.isFetching = true;
    const errors = [];

    try {
      for (let idx = 0; idx < activeItems.length; idx++) {
        const item = activeItems[idx];
        const key = itemCacheKey(item, forceLive);

        if (!forceLive && state.rawProfilesByKey.has(key)) {
          continue;
        }

        // Hydrate instant pre-cached Ecuadorian volcano profile if untouched
        if (
          !forceLive &&
          item.cachedKey &&
          window.CACHED_ECUADOR_PROFILES &&
          window.CACHED_ECUADOR_PROFILES[item.cachedKey]
        ) {
          const hydrated = window.ElevationEngine.hydrateCachedProfile(
            window.CACHED_ECUADOR_PROFILES[item.cachedKey],
            item.startLat,
            item.startLon,
            item.endLat,
            item.endLon
          );
          state.rawProfilesByKey.set(key, hydrated);
          continue;
        }

        setStatus(
          `FETCHING (${idx + 1}/${activeItems.length}) ${item.name.toUpperCase()}...`,
          true,
          false
        );

        try {
          const rawProfile = await window.ElevationEngine.fetchTransectElevation(
            item.startLat,
            item.startLon,
            item.endLat,
            item.endLon,
            {
              numSamples: state.settings.numSamples,
              zoom: state.settings.zoom,
              onProgress: (prog) => {
                setStatus(
                  `FETCHING ${item.name.toUpperCase()} · ${prog.source}${prog.zoom ? ' z' + prog.zoom : ''} (${prog.completed}/${prog.total})`,
                  true,
                  false
                );
              }
            }
          );
          // Clear cachedKey if live fetched
          if (forceLive) item.cachedKey = null;
          state.rawProfilesByKey.set(itemCacheKey(item, false), rawProfile);
        } catch (err) {
          console.error(`Error fetching ${item.name}:`, err);
          errors.push(`${item.name}: ${err.message}`);
        }
      }

      renderFromCachedState(fitMap);
      renderTransectCards();

      if (errors.length > 0) {
        setStatus(`PARTIAL ERROR · ${errors[0]}`, false, true);
      } else {
        const sources = new Set();
        for (const it of activeItems) {
          const r = state.rawProfilesByKey.get(itemCacheKey(it));
          if (r && r.source) sources.add(r.source);
        }
        const srcSummary = Array.from(sources).join(', ') || 'READY';
        setStatus(
          `READY · ${activeItems.length} PROFILE${activeItems.length === 1 ? '' : 'S'} · ${srcSummary}`,
          false,
          false
        );
      }
    } finally {
      state.isFetching = false;
    }
  }

  /**
   * Instant re-render when changing alignment, theme, units, labels, or stacked mode (0ms, no network calls)
   */
  function renderFromCachedState(fitMap = false) {
    const activeItems = state.items.filter((i) => i.enabled);
    const displayProfiles = [];

    for (const item of activeItems) {
      const raw = state.rawProfilesByKey.get(itemCacheKey(item));
      if (!raw) continue;
      const display = window.ElevationEngine.processProfileForDisplay(raw, {
        alignment: state.settings.alignment,
        clampSeaLevel: state.settings.clampSeaLevel
      });
      displayProfiles.push({
        ...item,
        display
      });
    }

    const prepared = chart.render(displayProfiles, state.settings) || [];
    state.lastColorById = new Map(prepared.map((p) => [p.id, p.color]));
    if (transectMap) {
      transectMap.renderTransects(prepared, fitMap);
    }
  }

  function handleCardListInteraction(ev) {
    const target = ev.target;
    const cardEl = target.closest('.transect-card');
    if (!cardEl) return;
    const id = cardEl.getAttribute('data-id');
    const item = state.items.find((x) => x.id === id);
    if (!item) return;

    const actionEl = target.closest('[data-action]');
    const action = actionEl ? actionEl.getAttribute('data-action') : null;

    if (ev.type === 'change') {
      if (action === 'toggle-enable') {
        item.enabled = target.checked;
        state.presetId = 'custom';
        syncSettingsInputsFromState();
        generateAndRender({ fitMap: false });
        return;
      }
      if (action === 'pick-color') {
        item.customColor = target.value;
        renderFromCachedState(false);
        return;
      }
      if (action === 'edit-name') {
        item.name = target.value.trim() || 'Unnamed Profile';
        renderFromCachedState(false);
        renderTransectCards();
        return;
      }
      return;
    }

    if (ev.type !== 'click' || !action) return;

    if (action === 'toggle-expand') {
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'BUTTON' && actionEl !== target
      ) {
        return;
      }
      item.expanded = !item.expanded;
      renderTransectCards();
      return;
    }

    if (action === 'delete-item') {
      state.items = state.items.filter((x) => x.id !== id);
      state.presetId = 'custom';
      syncSettingsInputsFromState();
      renderTransectCards();
      renderFromCachedState(false);
      return;
    }

    if (action === 'set-mode') {
      const newMode = actionEl.getAttribute('data-mode');
      if (newMode === 'peak' || newMode === 'twopoint') {
        item.mode = newMode;
        if (newMode === 'peak') {
          item.peakLat = Number(((item.startLat + item.endLat) / 2).toFixed(5));
          item.peakLon = Number(((item.startLon + item.endLon) / 2).toFixed(5));
          item.radiusKm = Math.max(
            1,
            Number(
              (
                window.Geodesy.haversineDistanceKm(
                  item.startLat,
                  item.startLon,
                  item.endLat,
                  item.endLon
                ) / 2
              ).toFixed(1)
            )
          );
          item.bearingDeg = Math.round(
            window.Geodesy.initialBearingDeg(
              item.startLat,
              item.startLon,
              item.endLat,
              item.endLon
            )
          );
        }
        renderTransectCards();
      }
      return;
    }

    if (action === 'swap-endpoints') {
      const tmpLat = item.startLat;
      const tmpLon = item.startLon;
      item.startLat = item.endLat;
      item.startLon = item.endLon;
      item.endLat = tmpLat;
      item.endLon = tmpLon;
      item.cachedKey = null;
      state.presetId = 'custom';
      syncSettingsInputsFromState();
      renderTransectCards();
      generateAndRender({ fitMap: false });
      return;
    }

    if (action === 'apply-coords') {
      const startInput = cardEl.querySelector('[data-field="startCoord"]');
      const endInput = cardEl.querySelector('[data-field="endCoord"]');
      const p1 = window.Geodesy.parseCoordPair(startInput ? startInput.value : '');
      const p2 = window.Geodesy.parseCoordPair(endInput ? endInput.value : '');
      if (!p1 || !p2) {
        showToast('Invalid coordinates. Use "lat, lon" (e.g. -1.4693, -78.8175).');
        return;
      }
      item.startLat = Number(p1.lat.toFixed(5));
      item.startLon = Number(p1.lon.toFixed(5));
      item.endLat = Number(p2.lat.toFixed(5));
      item.endLon = Number(p2.lon.toFixed(5));
      item.cachedKey = null;
      state.presetId = 'custom';
      syncSettingsInputsFromState();
      generateAndRender({ fitMap: true });
      return;
    }

    if (action === 'apply-peak') {
      const peakInput = cardEl.querySelector('[data-field="peakCoord"]');
      const radInput = cardEl.querySelector('[data-field="radiusKm"]');
      const bearSelect = cardEl.querySelector('[data-field="bearingSelect"]');
      const pk = window.Geodesy.parseCoordPair(peakInput ? peakInput.value : '');
      if (!pk) {
        showToast('Invalid summit coordinates. Use "lat, lon" (e.g. -1.4693, -78.8175).');
        return;
      }
      const radiusKm = Math.max(0.5, Math.min(1500, Number(radInput ? radInput.value : 40) || 40));
      const bearingDeg = Number(bearSelect ? bearSelect.value : 90) || 90;
      const { start, end } = window.Geodesy.endpointsFromPeak(pk.lat, pk.lon, radiusKm, bearingDeg);

      item.peakLat = Number(pk.lat.toFixed(5));
      item.peakLon = Number(pk.lon.toFixed(5));
      item.radiusKm = radiusKm;
      item.bearingDeg = bearingDeg;
      item.startLat = Number(start.lat.toFixed(5));
      item.startLon = Number(start.lon.toFixed(5));
      item.endLat = Number(end.lat.toFixed(5));
      item.endLon = Number(end.lon.toFixed(5));
      item.cachedKey = null;
      state.presetId = 'custom';
      syncSettingsInputsFromState();
      generateAndRender({ fitMap: true });
      return;
    }

    if (action === 'map-pick-twopoint') {
      ensureMapVisible();
      transectMap.startPickMode('twopoint', item.id);
      return;
    }

    if (action === 'map-pick-peak') {
      ensureMapVisible();
      transectMap.startPickMode('peak', item.id);
    }
  }

  function ensureMapVisible() {
    if (state.settings.viewportLayout === 'chart') {
      setViewportLayout('split');
    }
  }

  function setViewportLayout(mode) {
    state.settings.viewportLayout = mode;
    const workspace = document.getElementById('viewport-grid');
    if (workspace) {
      workspace.setAttribute('data-layout', mode);
    }
    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-view-mode') === mode);
    });
    if (transectMap) transectMap.invalidateSize();
  }

  function addBlankTransect(mode = 'twopoint') {
    const index = state.items.length + 1;
    let newItem;
    if (mode === 'peak') {
      newItem = {
        ...window.Presets.makePeakItem(
          `Peak ${index}`,
          -0.6806,
          -78.4378,
          state.settings.defaultPickRadiusKm,
          state.settings.defaultPickBearingDeg
        ),
        id: uid(),
        customColor: null,
        expanded: true
      };
    } else {
      newItem = {
        ...window.Presets.makeTwoPointItem(
          `Transect ${index}`,
          -0.8585,
          -78.9950,
          -0.8585,
          -78.8150
        ),
        id: uid(),
        customColor: null,
        expanded: true
      };
    }
    state.items.unshift(newItem);
    state.presetId = 'custom';
    syncSettingsInputsFromState();
    renderTransectCards();
    generateAndRender({ fitMap: true });
  }

  function parseBulkCoordinates(rawText) {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    const added = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const cols = lines[idx].split(/[,;\t]+/).map((c) => c.trim()).filter(Boolean);
      // Skip optional CSV header line
      if (idx === 0 && cols.some((c) => /^lat|^start_lat|^name$/i.test(c)) && isNaN(parseFloat(cols[1]))) {
        continue;
      }

      // Case 1: Name, startLat, startLon, endLat, endLon (5 cols)
      if (cols.length >= 5 && !isNaN(parseFloat(cols[1])) && !isNaN(parseFloat(cols[3]))) {
        const name = cols[0];
        const la1 = parseFloat(cols[1]);
        const lo1 = parseFloat(cols[2]);
        const la2 = parseFloat(cols[3]);
        const lo2 = parseFloat(cols[4]);
        if ([la1, lo1, la2, lo2].every(Number.isFinite)) {
          added.push({
            ...window.Presets.makeTwoPointItem(name, la1, lo1, la2, lo2),
            id: uid(),
            customColor: null,
            expanded: false
          });
          continue;
        }
      }

      // Case 2: startLat, startLon, endLat, endLon (4 numeric cols)
      if (cols.length === 4 && cols.every((c) => !isNaN(parseFloat(c)))) {
        const [la1, lo1, la2, lo2] = cols.map( parseFloat );
        added.push({
          ...window.Presets.makeTwoPointItem(`Transect ${added.length + 1}`, la1, lo1, la2, lo2),
          id: uid(),
          customColor: null,
          expanded: false
        });
        continue;
      }

      // Case 3: Single Peak + optional Radius + optional Bearing: Name, peakLat, peakLon [, radiusKm [, bearingDeg]]
      if (cols.length >= 3 && !isNaN(parseFloat(cols[1])) && !isNaN(parseFloat(cols[2]))) {
        const name = cols[0];
        const pla = parseFloat(cols[1]);
        const plo = parseFloat(cols[2]);
        const rad = cols[3] !== undefined && !isNaN(parseFloat(cols[3])) ? parseFloat(cols[3]) : state.settings.defaultPickRadiusKm;
        const bear = cols[4] !== undefined && !isNaN(parseFloat(cols[4])) ? parseFloat(cols[4]) : state.settings.defaultPickBearingDeg;
        added.push({
          ...window.Presets.makePeakItem(name, pla, plo, rad, bear),
          id: uid(),
          customColor: null,
          expanded: false
        });
      }
    }
    return added;
  }

  function wireControls() {
    // Preset selector
    document.getElementById('preset-select').addEventListener('change', (ev) => {
      if (ev.target.value !== 'custom') {
        loadPreset(ev.target.value);
      }
    });

    // Quick add buttons
    document.getElementById('btn-add-twopoint').addEventListener('click', () => addBlankTransect('twopoint'));
    document.getElementById('btn-add-peak').addEventListener('click', () => addBlankTransect('peak'));
    document.getElementById('btn-clear-all').addEventListener('click', () => {
      state.items = [];
      state.presetId = 'custom';
      syncSettingsInputsFromState();
      renderTransectCards();
      renderFromCachedState(false);
    });

    // Bulk modal
    const modal = document.getElementById('bulk-modal');
    document.getElementById('btn-open-bulk').addEventListener('click', () => {
      modal.classList.remove('hidden');
    });
    document.getElementById('btn-close-bulk').addEventListener('click', () => {
      modal.classList.add('hidden');
    });
    document.getElementById('btn-import-bulk-replace').addEventListener('click', () => {
      const txt = document.getElementById('bulk-textarea').value;
      const parsed = parseBulkCoordinates(txt);
      if (!parsed.length) {
        showToast('No valid coordinate rows detected.');
        return;
      }
      state.items = parsed;
      state.presetId = 'custom';
      modal.classList.add('hidden');
      syncSettingsInputsFromState();
      renderTransectCards();
      generateAndRender({ fitMap: true });
    });
    document.getElementById('btn-import-bulk-append').addEventListener('click', () => {
      const txt = document.getElementById('bulk-textarea').value;
      const parsed = parseBulkCoordinates(txt);
      if (!parsed.length) {
        showToast('No valid coordinate rows detected.');
        return;
      }
      state.items.push(...parsed);
      state.presetId = 'custom';
      modal.classList.add('hidden');
      syncSettingsInputsFromState();
      renderTransectCards();
      generateAndRender({ fitMap: true });
    });

    // Card list delegation
    const listEl = document.getElementById('transect-list');
    listEl.addEventListener('click', handleCardListInteraction);
    listEl.addEventListener('change', handleCardListInteraction);
    listEl.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      const cardEl = ev.target.closest('.transect-card');
      if (!cardEl) return;
      const applyBtn =
        cardEl.querySelector('[data-action="apply-coords"]') ||
        cardEl.querySelector('[data-action="apply-peak"]');
      if (applyBtn) {
        ev.preventDefault();
        applyBtn.click();
      }
    });

    // Global Escape shortcut for map picking & modal
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (transectMap && transectMap.pickState) {
          transectMap.cancelPickMode();
        }
        modal.classList.add('hidden');
      }
    });

    // Instant visual & alignment controls
    document.getElementById('input-title').addEventListener('input', (ev) => {
      state.settings.title = ev.target.value;
      renderFromCachedState(false);
    });
    document.getElementById('input-subtitle').addEventListener('input', (ev) => {
      state.settings.subtitle = ev.target.value;
      renderFromCachedState(false);
    });
    document.getElementById('select-alignment').addEventListener('change', (ev) => {
      state.settings.alignment = ev.target.value;
      renderFromCachedState(false);
    });
    document.getElementById('select-layout').addEventListener('change', (ev) => {
      state.settings.layoutMode = ev.target.value;
      syncSettingsInputsFromState();
      renderFromCachedState(false);
    });
    document.getElementById('range-ridge-spacing').addEventListener('input', (ev) => {
      state.settings.ridgeSpacing = parseFloat(ev.target.value);
      renderFromCachedState(false);
    });
    document.getElementById('select-theme').addEventListener('change', (ev) => {
      state.settings.theme = ev.target.value;
      renderTransectCards();
      renderFromCachedState(false);
    });
    document.getElementById('select-units').addEventListener('change', (ev) => {
      state.settings.units = ev.target.value;
      renderTransectCards();
      renderFromCachedState(false);
    });
    document.getElementById('check-clamp-sea').addEventListener('change', (ev) => {
      state.settings.clampSeaLevel = ev.target.checked;
      renderTransectCards();
      renderFromCachedState(false);
    });
    document.getElementById('check-summit-labels').addEventListener('change', (ev) => {
      state.settings.showSummitLabels = ev.target.checked;
      renderFromCachedState(false);
    });
    document.getElementById('check-name-labels').addEventListener('change', (ev) => {
      state.settings.showNameLabels = ev.target.checked;
      renderFromCachedState(false);
    });
    document.getElementById('check-glow').addEventListener('change', (ev) => {
      state.settings.glow = ev.target.checked;
      renderFromCachedState(false);
    });

    // Sampling & DEM zoom controls (re-fetch needed)
    document.getElementById('select-samples').addEventListener('change', (ev) => {
      state.settings.numSamples = Number(ev.target.value) || 800;
      generateAndRender({ fitMap: false, forceLive: true });
    });
    document.getElementById('select-zoom').addEventListener('change', (ev) => {
      state.settings.zoom = ev.target.value;
      generateAndRender({ fitMap: false, forceLive: true });
    });

    document.getElementById('input-pick-radius').addEventListener('change', (ev) => {
      state.settings.defaultPickRadiusKm = Math.max(1, Number(ev.target.value) || 40);
    });
    document.getElementById('select-pick-bearing').addEventListener('change', (ev) => {
      state.settings.defaultPickBearingDeg = Number(ev.target.value) || 90;
    });

    // Top toolbar actions
    document.getElementById('btn-refresh-live').addEventListener('click', () => {
      generateAndRender({ fitMap: false, forceLive: true });
    });

    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setViewportLayout(btn.getAttribute('data-view-mode')));
    });

    document.getElementById('btn-export-png').addEventListener('click', async () => {
      showToast('Rendering 4800×2700 (300 DPI) PNG...');
      await chart.downloadPNG('mountain_profiles_300dpi.png', 3);
    });
    document.getElementById('btn-export-svg').addEventListener('click', () => {
      chart.downloadSVG('mountain_profiles.svg');
      showToast('Downloaded vector SVG.');
    });
    document.getElementById('btn-export-csv').addEventListener('click', () => {
      chart.downloadCSV('mountain_profiles_data.csv');
      showToast('Downloaded profile CSV dataset.');
    });
    document.getElementById('btn-share-link').addEventListener('click', async () => {
      const encoded = encodeShareState();
      const shareUrl = `${window.location.origin}${window.location.pathname}#s=${encoded}`;
      window.history.replaceState(null, '', `#s=${encoded}`);
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Shareable link copied to clipboard!');
      } catch (_) {
        showToast('URL updated in address bar — copy to share!');
      }
    });

    // Map toolbar controls
    document.getElementById('btn-map-draw-twopoint').addEventListener('click', () => {
      ensureMapVisible();
      if (transectMap.pickState && transectMap.pickState.mode === 'twopoint' && !transectMap.pickState.targetId) {
        transectMap.cancelPickMode();
      } else {
        transectMap.startPickMode('twopoint', null);
      }
    });
    document.getElementById('btn-map-draw-peak').addEventListener('click', () => {
      ensureMapVisible();
      if (transectMap.pickState && transectMap.pickState.mode === 'peak' && !transectMap.pickState.targetId) {
        transectMap.cancelPickMode();
      } else {
        transectMap.startPickMode('peak', null);
      }
    });
    document.getElementById('btn-map-cancel-pick').addEventListener('click', () => {
      transectMap.cancelPickMode();
    });
    document.getElementById('btn-map-fit').addEventListener('click', () => {
      transectMap.fitCurrentLayers();
    });
    document.getElementById('select-basemap').addEventListener('change', (ev) => {
      transectMap.setBasemap(ev.target.value);
    });
  }

  function init() {
    chart = new window.ChartEngine.ProfileChart(
      document.getElementById('chart-canvas-wrap'),
      {
        onHover: (hits) => {
          if (transectMap) transectMap.updateHoverMarkers(hits);
        }
      }
    );

    transectMap = new window.MapEngine.TransectMap('leaflet-map', {
      onTwoPointPicked: ({ start, end, targetId }) => {
        if (targetId) {
          const item = state.items.find((x) => x.id === targetId);
          if (item) {
            item.mode = 'twopoint';
            item.startLat = start.lat;
            item.startLon = start.lon;
            item.endLat = end.lat;
            item.endLon = end.lon;
            item.cachedKey = null;
          }
        } else {
          state.items.unshift({
            ...window.Presets.makeTwoPointItem(
              `Map Transect ${state.items.length + 1}`,
              start.lat,
              start.lon,
              end.lat,
              end.lon
            ),
            id: uid(),
            customColor: null,
            expanded: false
          });
        }
        state.presetId = 'custom';
        syncSettingsInputsFromState();
        renderTransectCards();
        generateAndRender({ fitMap: false });
      },

      onPeakPicked: ({ lat, lon, targetId }) => {
        const r = state.settings.defaultPickRadiusKm;
        const b = state.settings.defaultPickBearingDeg;
        if (targetId) {
          const item = state.items.find((x) => x.id === targetId);
          if (item) {
            const rad = item.radiusKm || r;
            const bear = item.bearingDeg ?? b;
            const { start, end } = window.Geodesy.endpointsFromPeak(lat, lon, rad, bear);
            item.mode = 'peak';
            item.peakLat = lat;
            item.peakLon = lon;
            item.startLat = Number(start.lat.toFixed(5));
            item.startLon = Number(start.lon.toFixed(5));
            item.endLat = Number(end.lat.toFixed(5));
            item.endLon = Number(end.lon.toFixed(5));
            item.cachedKey = null;
          }
        } else {
          state.items.unshift({
            ...window.Presets.makePeakItem(
              `Summit ${state.items.length + 1}`,
              lat,
              lon,
              r,
              b
            ),
            id: uid(),
            customColor: null,
            expanded: false
          });
        }
        state.presetId = 'custom';
        syncSettingsInputsFromState();
        renderTransectCards();
        generateAndRender({ fitMap: false });
      },

      onEndpointDragged: ({ id, which, lat, lon }) => {
        const item = state.items.find((x) => x.id === id);
        if (!item) return;
        item.mode = 'twopoint';
        if (which === 'start') {
          item.startLat = lat;
          item.startLon = lon;
        } else {
          item.endLat = lat;
          item.endLon = lon;
        }
        item.cachedKey = null;
        state.presetId = 'custom';
        syncSettingsInputsFromState();
        renderTransectCards();
        generateAndRender({ fitMap: false });
      },

      onPickModeChange: (pickState) => {
        const banner = document.getElementById('map-pick-banner');
        const msg = document.getElementById('map-pick-msg');
        const btn2 = document.getElementById('btn-map-draw-twopoint');
        const btnP = document.getElementById('btn-map-draw-peak');

        btn2.classList.toggle('active', Boolean(pickState && pickState.mode === 'twopoint'));
        btnP.classList.toggle('active', Boolean(pickState && pickState.mode === 'peak'));

        if (!pickState) {
          banner.classList.add('hidden');
          return;
        }
        banner.classList.remove('hidden');
        if (pickState.mode === 'peak') {
          msg.textContent = `Click any mountain summit on the map (±${state.settings.defaultPickRadiusKm} km, ${state.settings.defaultPickBearingDeg}°)`;
        } else if (!pickState.firstPoint) {
          msg.textContent = 'Click Point A (Start) on the map...';
        } else {
          msg.textContent = 'Now click Point B (End) to generate the transect...';
        }
      }
    });

    wireControls();

    if (tryRestoreShareState()) {
      syncSettingsInputsFromState();
      renderTransectCards();
      generateAndRender({ fitMap: true });
    } else {
      loadPreset('ecuador_andes');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
