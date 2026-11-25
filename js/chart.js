/**
 * Retro-Terminal Elevation Profile Renderer & Art Exporter
 * Reproduces the signature aesthetic of ecuador_peaks_terminal.R / ecuador_peaks_terminal.png
 * in crisp interactive SVG, with collision-free PAVA label placement, interactive crosshair,
 * stacked ridgeline option, multiple themes, and 300-DPI PNG / vector SVG / CSV export.
 */
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const METERS_TO_FEET = 3.28084;
  const KM_TO_MILES = 0.621371;

  const THEMES = {
    terminal_neon: {
      id: 'terminal_neon',
      label: 'Retro Terminal (Multicolor Neon)',
      bg: '#000000',
      ui: '#39FF14',
      uiMuted: '#25b80e',
      grid: '#1a4d1a',
      zeroLine: '#2c7a2c',
      fontFamily: '"JetBrains Mono", "Space Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      palette: window.Presets.NEON_PALETTE,
      glow: true
    },
    crt_green: {
      id: 'crt_green',
      label: 'Classic CRT Phosphor (Green)',
      bg: '#020804',
      ui: '#39FF14',
      uiMuted: '#28b80e',
      grid: '#133b16',
      zeroLine: '#27732b',
      fontFamily: '"JetBrains Mono", "Space Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      palette: [
        '#69FF47', '#39FF14', '#00E676', '#B2FF59',
        '#1DE9B6', '#76FF03', '#00C853', '#CCFF90',
        '#64FFDA', '#AEEA00'
      ],
      glow: true
    },
    crt_amber: {
      id: 'crt_amber',
      label: 'Amber Phosphor Terminal',
      bg: '#090500',
      ui: '#FFB000',
      uiMuted: '#cc8800',
      grid: '#3d2600',
      zeroLine: '#7a4d00',
      fontFamily: '"JetBrains Mono", "Space Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      palette: [
        '#FFD54F', '#FFB300', '#FF8F00', '#FF6D00',
        '#FFE082', '#FFAB40', '#FF9100', '#FFC400',
        '#FFD180', '#FF9E80'
      ],
      glow: true
    },
    minimal_print: {
      id: 'minimal_print',
      label: 'Minimalist Archival Print (Light)',
      bg: '#FAF8F4',
      ui: '#18181B',
      uiMuted: '#52525B',
      grid: '#D6D3CD',
      zeroLine: '#A1A1AA',
      fontFamily: '"JetBrains Mono", "Space Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      palette: window.Presets.PRINT_PALETTE,
      glow: false
    }
  };

  function svgEl(tag, attrs = {}, textContent = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) {
        el.setAttribute(k, String(v));
      }
    }
    if (textContent !== null) {
      el.textContent = textContent;
    }
    return el;
  }

  /**
   * Deterministic 1D collision-avoiding label solver (Pool-Adjacent-Violators / Block-Merging).
   * Minimizes sum((y_i - targetY_i)^2) subject to y_{i+1} - y_i >= minGap and minY <= y_i <= maxY.
   * Input items: [{ id, targetY, ... }]
   */
  function solveVerticalRepulsion(items, minGap, minY, maxY) {
    if (!items || items.length === 0) return [];
    const sorted = items
      .map((item, idx) => ({ ...item, _origIdx: idx }))
      .sort((a, b) => a.targetY - b.targetY);

    const n = sorted.length;
    const totalNeeded = (n - 1) * minGap;
    const avail = Math.max(1, maxY - minY);
    const gap = totalNeeded > avail ? avail / Math.max(1, n - 1) : minGap;

    // Transform z_i = targetY_i - i * gap so constraint becomes z_0 <= z_1 <= ... <= z_{n-1}
    const blocks = [];
    for (let i = 0; i < n; i++) {
      const z = sorted[i].targetY - i * gap;
      blocks.push({ sum: z, count: 1, start: i, end: i });
      while (blocks.length >= 2) {
        const b2 = blocks[blocks.length - 1];
        const b1 = blocks[blocks.length - 2];
        if (b1.sum / b1.count > b2.sum / b2.count) {
          b1.sum += b2.sum;
          b1.count += b2.count;
          b1.end = b2.end;
          blocks.pop();
        } else {
          break;
        }
      }
    }

    const placed = new Array(n);
    for (const blk of blocks) {
      const meanZ = blk.sum / blk.count;
      for (let i = blk.start; i <= blk.end; i++) {
        placed[i] = meanZ + i * gap;
      }
    }

    // Clamp block onto [minY, maxY] while preserving minimum spacing
    if (placed[0] < minY) {
      const shift = minY - placed[0];
      for (let i = 0; i < n; i++) placed[i] += shift;
    }
    if (placed[n - 1] > maxY) {
      const shift = placed[n - 1] - maxY;
      for (let i = 0; i < n; i++) placed[i] -= shift;
      // Re-clamp top if compressed
      if (placed[0] < minY) {
        for (let i = 0; i < n; i++) {
          placed[i] = minY + i * gap;
        }
      }
    }

    return sorted.map((item, i) => ({
      ...item,
      placedY: placed[i]
    }));
  }

  function niceStep(range, targetSteps = 6) {
    if (!(range > 0)) return 100;
    const rough = range / targetSteps;
    const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / pow10;
    let mult = 1;
    if (norm <= 1.2) mult = 1;
    else if (norm <= 2.5) mult = 2;
    else if (norm <= 5.5) mult = 5;
    else mult = 10;
    return mult * pow10;
  }

  class ProfileChart {
    constructor(containerEl, callbacks = {}) {
      this.container = containerEl;
      this.onHover = callbacks.onHover || null;
      this.svg = null;
      this.lastRenderState = null;
    }

    render(profiles, config = {}) {
      this.container.innerHTML = '';

      const theme = THEMES[config.theme] || THEMES.terminal_neon;
      const units = config.units === 'imperial' ? 'imperial' : 'metric';
      const layoutMode = config.layoutMode === 'stacked' ? 'stacked' : 'overlaid';
      const alignment = config.alignment || 'summit';
      const showGlow = config.glow !== undefined ? Boolean(config.glow) : theme.glow;
      const showSummitLabels = config.showSummitLabels !== false;
      const showNameLabels = config.showNameLabels !== false;

      // Standard 16:9 canvas geometry (1600 x 900 logical viewBox => crisp scaling + 3x = 4800x2700 300DPI PNG)
      const W = 1600;
      const H = 900;
      const margin = {
        top: 42,
        right: showNameLabels ? 225 : 60,
        bottom: 72,
        left: 96
      };
      const plotW = W - margin.left - margin.right;
      const plotH = H - margin.top - margin.bottom;

      const svg = svgEl('svg', {
        viewBox: `0 0 ${W} ${H}`,
        width: '100%',
        height: '100%',
        preserveAspectRatio: 'xMidYMid meet',
        class: 'profile-svg',
        role: 'img',
        'aria-label': config.title || 'Mountain Elevation Profile'
      });

      // Defs: neon glow filter & clip path
      const defs = svgEl('defs');
      if (showGlow) {
        const filter = svgEl('filter', {
          id: 'neon-glow',
          x: '-15%',
          y: '-15%',
          width: '130%',
          height: '130%'
        });
        filter.appendChild(
          svgEl('feGaussianBlur', {
            in: 'SourceGraphic',
            stdDeviation: '2.2',
            result: 'blur'
          })
        );
        const merge = svgEl('feMerge');
        merge.appendChild(svgEl('feMergeNode', { in: 'blur' }));
        merge.appendChild(svgEl('feMergeNode', { in: 'SourceGraphic' }));
        filter.appendChild(merge);
        defs.appendChild(filter);
      }
      svg.appendChild(defs);

      // Background rectangle
      svg.appendChild(
        svgEl('rect', {
          x: 0,
          y: 0,
          width: W,
          height: H,
          fill: theme.bg
        })
      );

      // Empty state
      if (!profiles || profiles.length === 0) {
        svg.appendChild(
          svgEl(
            'text',
            {
              x: W / 2,
              y: H / 2 - 10,
              fill: theme.ui,
              'font-family': theme.fontFamily,
              'font-size': 22,
              'font-weight': '700',
              'text-anchor': 'middle'
            },
            '> NO ACTIVE TRANSECTS'
          )
        );
        svg.appendChild(
          svgEl(
            'text',
            {
              x: W / 2,
              y: H / 2 + 24,
              fill: theme.uiMuted,
              'font-family': theme.fontFamily,
              'font-size': 15,
              'text-anchor': 'middle'
            },
            'Add coordinates on the left, click two points on the map, or select a landmark preset.'
          )
        );
        this.container.appendChild(svg);
        this.svg = svg;
        return;
      }

      // Sort profiles by summit height descending for consistent neon color assignment & legend hierarchy
      // (Matches ecuador_peaks_terminal.R lines 120-126)
      const ordered = [...profiles].sort((a, b) => b.display.maxElevM - a.display.maxElevM);

      const elevScaleFactor = units === 'imperial' ? METERS_TO_FEET : 1;
      const distScaleFactor = units === 'imperial' ? KM_TO_MILES : 1;
      const elevUnitSuffix = units === 'imperial' ? 'ft' : 'm';
      const distUnitLabel = units === 'imperial' ? 'MILES' : 'KM';
      const elevUnitLabel = units === 'imperial' ? 'FEET' : 'METERS';

      // Assign colors
      const prepared = ordered.map((item, rankIdx) => {
        const color =
          item.customColor || theme.palette[rankIdx % theme.palette.length];
        return {
          ...item,
          rankIdx,
          color
        };
      });

      // Compute X & Y bounds in chosen unit system
      let minDist = Infinity;
      let maxDist = -Infinity;
      let minElev = Infinity;
      let maxElev = -Infinity;

      for (const p of prepared) {
        for (const pt of p.display.points) {
          const d = pt.distKm * distScaleFactor;
          const e = pt.elevM * elevScaleFactor;
          if (d < minDist) minDist = d;
          if (d > maxDist) maxDist = d;
          if (e < minElev) minElev = e;
          if (e > maxElev) maxElev = e;
        }
      }

      if (!(maxDist > minDist)) {
        minDist -= 1;
        maxDist += 1;
      }

      // Stacked ridgeline vertical offsets (bottom = smallest peak, top = tallest peak or vice versa)
      const ridgeSpread = Number(config.ridgeSpacing ?? 0.16);
      const baseRange = Math.max(200 * elevScaleFactor, maxElev - Math.min(0, minElev));
      const perRidgeShift = layoutMode === 'stacked' ? baseRange * ridgeSpread : 0;

      if (layoutMode === 'stacked') {
        // Place tallest mountain at top ridge, shortest at bottom ridge
        const count = prepared.length;
        prepared.forEach((p, idx) => {
          const reverseIdx = count - 1 - idx;
          p.yShift = reverseIdx * perRidgeShift;
        });
        maxElev = Math.max(
          ...prepared.map((p) => p.display.maxElevM * elevScaleFactor + p.yShift)
        );
      } else {
        prepared.forEach((p) => {
          p.yShift = 0;
        });
      }

      // Y-axis domain (matching ecuador_peaks_terminal.R: starts at 0 unless negative bathymetry exists,
      // with ~18% top headroom for summit labels and terminal title annotations)
      const yFloorRaw = minElev < -5 ? Math.floor(minElev / 500) * 500 : 0;
      const customYMax = Number(config.customYMax);
      let yCeiling;
      if (layoutMode === 'overlaid' && Number.isFinite(customYMax) && customYMax > maxElev) {
        yCeiling = customYMax;
      } else {
        yCeiling = Math.max(maxElev * 1.19, maxElev + 650 * elevScaleFactor);
      }
      const yStep = niceStep(yCeiling - yFloorRaw, 7);
      const yMin = yFloorRaw < 0 ? Math.floor(yFloorRaw / yStep) * yStep : 0;
      const yMax = Math.ceil(yCeiling / (yStep * 0.5)) * (yStep * 0.5);

      const xSpan = maxDist - minDist;
      const xStep = niceStep(xSpan, 5);
      const xRightPad = xSpan * 0.03; // Matches expansion(mult = c(0, 0.05))
      const xMin = minDist;
      const xMax = maxDist + xRightPad;

      const xToPx = (d) => margin.left + ((d - xMin) / (xMax - xMin)) * plotW;
      const yToPx = (e) => margin.top + plotH - ((e - yMin) / (yMax - yMin)) * plotH;
      const pxToX = (px) => xMin + ((px - margin.left) / plotW) * (xMax - xMin);

      // --- 1. Grid Layer ---
      const gridGroup = svgEl('g', { class: 'grid-layer' });

      // Horizontal altitude gridlines
      for (let yVal = yMin; yVal <= yMax + 1e-6; yVal += yStep) {
        if (yVal > yMax - yStep * 0.08 && yVal !== 0) continue;
        const py = yToPx(yVal);
        gridGroup.appendChild(
          svgEl('line', {
            x1: margin.left,
            y1: py.toFixed(1),
            x2: (margin.left + plotW).toFixed(1),
            y2: py.toFixed(1),
            stroke: theme.grid,
            'stroke-width': 1.1,
            'stroke-dasharray': '2.5, 4.5'
          })
        );
      }

      // Vertical distance gridlines
      const firstXTick = Math.ceil((minDist - 1e-6) / xStep) * xStep;
      const xTicks = [];
      for (let xVal = firstXTick; xVal <= maxDist + 1e-6; xVal += xStep) {
        // Avoid near-zero floating point drift
        const cleanX = Math.abs(xVal) < 1e-7 ? 0 : Number(xVal.toFixed(4));
        xTicks.push(cleanX);
        const px = xToPx(cleanX);
        const isZero = Math.abs(cleanX) < 1e-6;
        gridGroup.appendChild(
          svgEl('line', {
            x1: px.toFixed(1),
            y1: margin.top,
            x2: px.toFixed(1),
            y2: (margin.top + plotH).toFixed(1),
            stroke: isZero ? theme.zeroLine : theme.grid,
            'stroke-width': isZero ? 1.7 : 1.1,
            'stroke-dasharray': isZero ? '11, 6' : '2.5, 4.5'
          })
        );
      }
      // If 0 is inside domain but didn't land on xStep, still draw dashed 0-reference line
      if (minDist < 0 && maxDist > 0 && !xTicks.some((t) => Math.abs(t) < 1e-6)) {
        const zeroPx = xToPx(0);
        gridGroup.appendChild(
          svgEl('line', {
            x1: zeroPx.toFixed(1),
            y1: margin.top,
            x2: zeroPx.toFixed(1),
            y2: (margin.top + plotH).toFixed(1),
            stroke: theme.zeroLine,
            'stroke-width': 1.7,
            'stroke-dasharray': '11, 6'
          })
        );
      }
      svg.appendChild(gridGroup);

      // --- 2. Elevation Profile Lines ---
      const profilesGroup = svgEl('g', { class: 'profiles-layer' });

      // In stacked mode, render from top ridge to bottom ridge so foreground ridges occlude background neatly
      const drawOrder = layoutMode === 'stacked' ? [...prepared] : [...prepared].reverse();

      for (const p of drawOrder) {
        const pts = p.display.points;
        if (!pts || pts.length < 2) continue;

        const pathParts = new Array(pts.length);
        for (let i = 0; i < pts.length; i++) {
          const px = xToPx(pts[i].distKm * distScaleFactor);
          const py = yToPx(pts[i].elevM * elevScaleFactor + p.yShift);
          pathParts[i] = `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
        }
        const dStr = pathParts.join(' ');

        if (layoutMode === 'stacked') {
          const firstPx = xToPx(pts[0].distKm * distScaleFactor);
          const lastPx = xToPx(pts[pts.length - 1].distKm * distScaleFactor);
          const basePy = yToPx(Math.max(yMin, p.yShift));
          const areaD = `${dStr} L${lastPx.toFixed(1)},${basePy.toFixed(1)} L${firstPx.toFixed(1)},${basePy.toFixed(1)} Z`;
          profilesGroup.appendChild(
            svgEl('path', {
              d: areaD,
              fill: theme.bg,
              'fill-opacity': 0.86,
              stroke: 'none'
            })
          );
        }

        profilesGroup.appendChild(
          svgEl('path', {
            d: dStr,
            fill: 'none',
            stroke: p.color,
            'stroke-width': Number(config.lineWidth) || 2.1,
            'stroke-opacity': 0.9,
            'stroke-linejoin': 'round',
            'stroke-linecap': 'round',
            filter: showGlow ? 'url(#neon-glow)' : null
          })
        );
      }
      svg.appendChild(profilesGroup);

      // --- 3. Summit Callout Labels (PAVA Collision-Free) ---
      const labelsGroup = svgEl('g', { class: 'labels-layer' });

      if (showSummitLabels) {
        // Group summits whose label X positions are within 95px of each other so each X-cluster repels cleanly
        const nudgeXPx = Math.min(72, Math.max(46, plotW * 0.055));
        const nudgeYPx = 22;

        const rawSummits = prepared.map((p) => {
          const sumPt = p.display.summitPoint;
          const sx = xToPx(sumPt.distKm * distScaleFactor);
          const sy = yToPx(sumPt.elevM * elevScaleFactor + p.yShift);
          const labelX = Math.min(margin.left + plotW - 65, sx + nudgeXPx);
          const elevRounded = Math.round(p.display.maxElevM * elevScaleFactor);
          return {
            id: p.id,
            color: p.color,
            anchorX: sx,
            anchorY: sy,
            labelX,
            targetY: sy - nudgeYPx,
            text: `${elevRounded}${elevUnitSuffix}`
          };
        });

        // Bucket by horizontal proximity (95px)
        rawSummits.sort((a, b) => a.labelX - b.labelX);
        const xClusters = [];
        for (const item of rawSummits) {
          const lastCluster = xClusters[xClusters.length - 1];
          if (
            lastCluster &&
            Math.abs(item.labelX - lastCluster[lastCluster.length - 1].labelX) < 95
          ) {
            lastCluster.push(item);
          } else {
            xClusters.push([item]);
          }
        }

        for (const cluster of xClusters) {
          const placedCluster = solveVerticalRepulsion(
            cluster,
            19,
            margin.top + 28,
            margin.top + plotH - 16
          );
          for (const lbl of placedCluster) {
            // Leader line from summit peak to label
            labelsGroup.appendChild(
              svgEl('line', {
                x1: lbl.anchorX.toFixed(1),
                y1: lbl.anchorY.toFixed(1),
                x2: (lbl.labelX - 5).toFixed(1),
                y2: (lbl.placedY - 4).toFixed(1),
                stroke: lbl.color,
                'stroke-width': 1.15,
                'stroke-opacity': 0.85
              })
            );
            labelsGroup.appendChild(
              svgEl(
                'text',
                {
                  x: lbl.labelX.toFixed(1),
                  y: lbl.placedY.toFixed(1),
                  fill: lbl.color,
                  'font-family': theme.fontFamily,
                  'font-size': 13.5,
                  'font-weight': '700'
                },
                lbl.text
              )
            );
          }
        }
      }

      // --- 4. Right-Margin Mountain Name Labels (PAVA Collision-Free) ---
      if (showNameLabels) {
        const rightLabelX = margin.left + plotW + 8;
        const rawEndLabels = prepared.map((p) => {
          const endPt = p.display.endPoint;
          const ex = xToPx(endPt.distKm * distScaleFactor);
          const ey = yToPx(endPt.elevM * elevScaleFactor + p.yShift);
          return {
            id: p.id,
            color: p.color,
            anchorX: ex,
            anchorY: ey,
            targetY: ey,
            text: p.name
          };
        });

        const placedEnds = solveVerticalRepulsion(
          rawEndLabels,
          21,
          margin.top + 18,
          margin.top + plotH - 8
        );

        for (const lbl of placedEnds) {
          labelsGroup.appendChild(
            svgEl('line', {
              x1: lbl.anchorX.toFixed(1),
              y1: lbl.anchorY.toFixed(1),
              x2: (rightLabelX - 5).toFixed(1),
              y2: (lbl.placedY - 4).toFixed(1),
              stroke: lbl.color,
              'stroke-width': 1.2,
              'stroke-opacity': 0.88
            })
          );
          labelsGroup.appendChild(
            svgEl(
              'text',
              {
                x: rightLabelX.toFixed(1),
                y: lbl.placedY.toFixed(1),
                fill: lbl.color,
                'font-family': theme.fontFamily,
                'font-size': 15,
                'font-weight': '700'
              },
              lbl.text
            )
          );
        }
      }
      svg.appendChild(labelsGroup);

      // --- 5. Terminal Axes, Ticks & Titles ---
      const axesGroup = svgEl('g', { class: 'axes-layer' });

      // Left Y axis line
      axesGroup.appendChild(
        svgEl('line', {
          x1: margin.left,
          y1: margin.top,
          x2: margin.left,
          y2: margin.top + plotH,
          stroke: theme.ui,
          'stroke-width': 1.6
        })
      );

      // Bottom X axis line
      axesGroup.appendChild(
        svgEl('line', {
          x1: margin.left,
          y1: margin.top + plotH,
          x2: margin.left + plotW,
          y2: margin.top + plotH,
          stroke: theme.ui,
          'stroke-width': 1.6
        })
      );

      // Y-axis ticks & labels (hidden in stacked mode where absolute Y shifts per ridge, except baseline)
      if (layoutMode === 'overlaid') {
        for (let yVal = yMin; yVal <= yMax + 1e-6; yVal += yStep) {
          if (yVal > yMax - yStep * 0.08 && yVal !== 0) continue;
          const py = yToPx(yVal);
          axesGroup.appendChild(
            svgEl('line', {
              x1: margin.left - 6,
              y1: py.toFixed(1),
              x2: margin.left,
              y2: py.toFixed(1),
              stroke: theme.ui,
              'stroke-width': 1.4
            })
          );
          axesGroup.appendChild(
            svgEl(
              'text',
              {
                x: margin.left - 10,
                y: (py + 4.5).toFixed(1),
                fill: theme.ui,
                'font-family': theme.fontFamily,
                'font-size': 13,
                'text-anchor': 'end'
              },
              `${Math.round(yVal)}${elevUnitSuffix}`
            )
          );
        }
      } else {
        axesGroup.appendChild(
          svgEl(
            'text',
            {
              x: margin.left - 14,
              y: margin.top + plotH / 2,
              fill: theme.uiMuted,
              'font-family': theme.fontFamily,
              'font-size': 12,
              'text-anchor': 'middle',
              transform: `rotate(-90 ${margin.left - 14} ${margin.top + plotH / 2})`
            },
            'STACKED RIDGELINE OFFSET'
          )
        );
      }

      // X-axis ticks & labels
      for (const xVal of xTicks) {
        const px = xToPx(xVal);
        axesGroup.appendChild(
          svgEl('line', {
            x1: px.toFixed(1),
            y1: margin.top + plotH,
            x2: px.toFixed(1),
            y2: margin.top + plotH + 6,
            stroke: theme.ui,
            'stroke-width': 1.4
          })
        );
        const formattedX = Number.isInteger(xVal) ? String(xVal) : xVal.toFixed(1);
        axesGroup.appendChild(
          svgEl(
            'text',
            {
              x: px.toFixed(1),
              y: margin.top + plotH + 23,
              fill: theme.ui,
              'font-family': theme.fontFamily,
              'font-size': 13,
              'text-anchor': 'middle'
            },
            formattedX
          )
        );
      }

      // X-axis title
      const xAxisCaption =
        alignment === 'summit'
          ? `DISTANCE FROM SUMMIT (${distUnitLabel})`
          : alignment === 'midpoint'
            ? `DISTANCE FROM MIDPOINT (${distUnitLabel})`
            : `DISTANCE ALONG TRANSECT (${distUnitLabel})`;

      axesGroup.appendChild(
        svgEl(
          'text',
          {
            x: margin.left + plotW / 2,
            y: H - 18,
            fill: theme.ui,
            'font-family': theme.fontFamily,
            'font-size': 15,
            'font-weight': '700',
            'letter-spacing': '0.06em',
            'text-anchor': 'middle'
          },
          xAxisCaption
        )
      );

      // Y-axis title
      if (layoutMode === 'overlaid') {
        const yTitleX = 25;
        const yTitleY = margin.top + plotH / 2;
        axesGroup.appendChild(
          svgEl(
            'text',
            {
              x: yTitleX,
              y: yTitleY,
              fill: theme.ui,
              'font-family': theme.fontFamily,
              'font-size': 15,
              'font-weight': '700',
              'letter-spacing': '0.06em',
              'text-anchor': 'middle',
              transform: `rotate(-90 ${yTitleX} ${yTitleY})`
            },
            `ALTITUDE (${elevUnitLabel})`
          )
        );
      }

      // Header Annotations inside upper-left plot frame (faithful to ecuador_peaks_terminal.R lines 250-257)
      const mainHeader = (config.title || '').trim();
      const subHeader = (config.subtitle || '').trim();
      if (mainHeader) {
        const formattedTitle = mainHeader.startsWith('>') ? mainHeader : `> ${mainHeader}`;
        axesGroup.appendChild(
          svgEl(
            'text',
            {
              x: margin.left + 8,
              y: margin.top + 26,
              fill: theme.ui,
              'font-family': theme.fontFamily,
              'font-size': 21,
              'font-weight': '700'
            },
            formattedTitle
          )
        );
      }
      if (subHeader) {
        const formattedSub = subHeader.startsWith('>') ? subHeader : `> ${subHeader}`;
        axesGroup.appendChild(
          svgEl(
            'text',
            {
              x: margin.left + 8,
              y: margin.top + 52,
              fill: theme.uiMuted,
              'font-family': theme.fontFamily,
              'font-size': 14
            },
            formattedSub
          )
        );
      }
      svg.appendChild(axesGroup);

      // --- 6. Interactive Crosshair & Hover Overlay (Excluded on PNG/SVG Export) ---
      const interactiveGroup = svgEl('g', {
        class: 'interactive-overlay',
        'data-export-ignore': 'true'
      });

      const crosshairLine = svgEl('line', {
        x1: 0,
        y1: margin.top,
        x2: 0,
        y2: margin.top + plotH,
        stroke: theme.ui,
        'stroke-width': 1,
        'stroke-dasharray': '4, 4',
        opacity: 0,
        'pointer-events': 'none'
      });
      interactiveGroup.appendChild(crosshairLine);

      const dotsGroup = svgEl('g', { 'pointer-events': 'none' });
      interactiveGroup.appendChild(dotsGroup);

      const hitRect = svgEl('rect', {
        x: margin.left,
        y: margin.top,
        width: plotW,
        height: plotH,
        fill: 'transparent',
        style: 'cursor: crosshair;'
      });
      interactiveGroup.appendChild(hitRect);
      svg.appendChild(interactiveGroup);

      // Floating HTML HUD tooltip inside chart container
      const tooltipEl = document.createElement('div');
      tooltipEl.className = 'chart-hud-tooltip hidden';
      this.container.appendChild(svg);
      this.container.appendChild(tooltipEl);

      // Binary search helper on sorted distKm
      const findNearestAtDistKm = (pts, targetDistKm) => {
        if (!pts.length) return null;
        if (
          targetDistKm < pts[0].distKm - 0.5 ||
          targetDistKm > pts[pts.length - 1].distKm + 0.5
        ) {
          return null;
        }
        let lo = 0;
        let hi = pts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (pts[mid].distKm < targetDistKm) lo = mid + 1;
          else hi = mid;
        }
        if (
          lo > 0 &&
          Math.abs(pts[lo - 1].distKm - targetDistKm) <
            Math.abs(pts[lo].distKm - targetDistKm)
        ) {
          return pts[lo - 1];
        }
        return pts[lo];
      };

      hitRect.addEventListener('mousemove', (ev) => {
        const rect = svg.getBoundingClientRect();
        const scaleX = W / rect.width;
        const svgX = (ev.clientX - rect.left) * scaleX;
        const distDisplay = pxToX(svgX);
        const targetDistKm = distDisplay / distScaleFactor;

        crosshairLine.setAttribute('x1', svgX.toFixed(1));
        crosshairLine.setAttribute('x2', svgX.toFixed(1));
        crosshairLine.setAttribute('opacity', '0.65');

        dotsGroup.innerHTML = '';
        const hits = [];

        for (const p of prepared) {
          const nearest = findNearestAtDistKm(p.display.points, targetDistKm);
          if (!nearest) continue;
          const cx = xToPx(nearest.distKm * distScaleFactor);
          const cy = yToPx(nearest.elevM * elevScaleFactor + p.yShift);
          dotsGroup.appendChild(
            svgEl('circle', {
              cx: cx.toFixed(1),
              cy: cy.toFixed(1),
              r: 4.5,
              fill: p.color,
              stroke: theme.bg,
              'stroke-width': 1.5
            })
          );
          hits.push({
            id: p.id,
            name: p.name,
            color: p.color,
            lat: nearest.lat,
            lon: nearest.lon,
            elevM: nearest.elevM,
            distKm: nearest.distKm
          });
        }

        if (hits.length > 0) {
          tooltipEl.classList.remove('hidden');
          const distSign = distDisplay > 0 && alignment !== 'start' ? '+' : '';
          let html = `<div class="hud-dist">${distSign}${distDisplay.toFixed(1)} ${distUnitLabel.toLowerCase()}</div>`;
          for (const h of hits.slice(0, 10)) {
            const val = Math.round(h.elevM * elevScaleFactor);
            html += `<div class="hud-row">
              <span class="hud-swatch" style="background:${h.color}"></span>
              <span class="hud-name">${this._escape(h.name)}</span>
              <span class="hud-elev" style="color:${h.color}">${val}${elevUnitSuffix}</span>
            </div>`;
          }
          tooltipEl.innerHTML = html;

          const contRect = this.container.getBoundingClientRect();
          const relX = ev.clientX - contRect.left;
          const relY = ev.clientY - contRect.top;
          const placeLeft = relX > contRect.width * 0.62;
          tooltipEl.style.left = placeLeft ? `${Math.max(8, relX - 225)}px` : `${relX + 16}px`;
          tooltipEl.style.top = `${Math.max(10, Math.min(contRect.height - 180, relY - 16))}px`;
        } else {
          tooltipEl.classList.add('hidden');
        }

        if (this.onHover) this.onHover(hits);
      });

      hitRect.addEventListener('mouseleave', () => {
        crosshairLine.setAttribute('opacity', '0');
        dotsGroup.innerHTML = '';
        tooltipEl.classList.add('hidden');
        if (this.onHover) this.onHover([]);
      });

      this.svg = svg;
      this.lastRenderState = { prepared, theme, W, H, config };
      return prepared;
    }

    _escape(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    /**
     * Build a standalone clean SVG string without transient hover elements
     */
    serializeCleanSVG() {
      if (!this.svg || !this.lastRenderState) return null;
      const clone = this.svg.cloneNode(true);
      clone.setAttribute('xmlns', SVG_NS);
      clone.setAttribute('width', String(this.lastRenderState.W));
      clone.setAttribute('height', String(this.lastRenderState.H));
      clone.querySelectorAll('[data-export-ignore="true"]').forEach((n) => n.remove());
      return new XMLSerializer().serializeToString(clone);
    }

    downloadSVG(filename = 'elevation_profiles.svg') {
      const svgStr = this.serializeCleanSVG();
      if (!svgStr) return;
      const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      this._triggerDownload(blob, filename);
    }

    /**
     * Export 4800 x 2700 (16" x 9" @ 300 DPI) high-resolution PNG matching ggsave(..., width=16, height=9, dpi=300)
     */
    async downloadPNG(filename = 'elevation_profiles_300dpi.png', scale = 3) {
      const svgStr = this.serializeCleanSVG();
      if (!svgStr || !this.lastRenderState) return;
      const { W, H, theme } = this.lastRenderState;

      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);

      try {
        await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = W * scale;
            canvas.height = H * scale;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = theme.bg;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((pngBlob) => {
              if (pngBlob) this._triggerDownload(pngBlob, filename);
              resolve();
            }, 'image/png');
          };
          img.onerror = reject;
          img.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    downloadCSV(filename = 'elevation_profiles.csv') {
      if (!this.lastRenderState || !this.lastRenderState.prepared.length) return;
      const rows = [
        'profile_name,latitude,longitude,raw_distance_km,aligned_distance_km,elevation_m,elevation_ft'
      ];
      for (const p of this.lastRenderState.prepared) {
        const safeName = `"${String(p.name).replace(/"/g, '""')}"`;
        for (const pt of p.display.points) {
          rows.push(
            `${safeName},${pt.lat.toFixed(6)},${pt.lon.toFixed(6)},${pt.rawDistKm.toFixed(4)},${pt.distKm.toFixed(4)},${pt.elevM.toFixed(2)},${(pt.elevM * METERS_TO_FEET).toFixed(2)}`
          );
        }
      }
      const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
      this._triggerDownload(blob, filename);
    }

    _triggerDownload(blob, filename) {
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  window.ChartEngine = {
    THEMES,
    ProfileChart
  };
})();
