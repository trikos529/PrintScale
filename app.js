/*!
 * PrintScale — draw, measure and print at true physical size.
 * Everything is stored in centimetres and converted to pixels at 96 dpi
 * (1 cm = 37.795275590551185 px) for the screen, and to millimetres for PDF.
 * MIT licensed.
 */
(function () {
  'use strict';

  /* ================================================================== *
   * 1. Constants & helpers
   * ================================================================== */

  const NS = 'http://www.w3.org/2000/svg';
  const PX_PER_CM = 96 / 2.54;            // 37.795275590551185
  const MM_PER_CM = 10;
  const MIN_SIZE_CM = 0.08;
  const HANDLE_SCREEN_R = 4.6;            // px
  const HISTORY_LIMIT = 100;
  const STORAGE_KEY = 'printscale.document.v1';

  const PAPERS = {
    a0:        { label: 'A0',        w: 84.1,   h: 118.9 },
    a1:        { label: 'A1',        w: 59.4,   h: 84.1 },
    a2:        { label: 'A2',        w: 42.0,   h: 59.4 },
    a3:        { label: 'A3',        w: 29.7,   h: 42.0 },
    a4:        { label: 'A4',        w: 21.0,   h: 29.7 },
    a5:        { label: 'A5',        w: 14.8,   h: 21.0 },
    a6:        { label: 'A6',        w: 10.5,   h: 14.8 },
    b4:        { label: 'B4',        w: 25.0,   h: 35.3 },
    b5:        { label: 'B5',        w: 17.6,   h: 25.0 },
    letter:    { label: 'Letter',    w: 21.59,  h: 27.94 },
    legal:     { label: 'Legal',     w: 21.59,  h: 35.56 },
    tabloid:   { label: 'Tabloid',   w: 27.94,  h: 43.18 },
    executive: { label: 'Executive', w: 18.415, h: 26.67 },
    custom:    { label: 'Custom',    w: 21.0,   h: 29.7 }
  };

  const DASH_PATTERNS = {
    solid: [],
    dashed: [2.5, 1.6],
    dotted: [0.65, 1.15],
    dashdot: [3.2, 1.2, 0.65, 1.2]
  };

  const FONT_STACKS = {
    helvetica: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    times: '"Times New Roman", Times, serif',
    courier: '"Courier New", Courier, monospace'
  };

  const PDF_FONTS = {
    helvetica: 'helvetica',
    times: 'times',
    courier: 'courier'
  };

  const TYPE_ICONS = {
    line: '#i-line',
    rect: '#i-rect',
    ellipse: '#i-ellipse',
    polyline: '#i-polyline',
    path: '#i-pen',
    text: '#i-text',
    image: '#i-image'
  };

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const deg2rad = (d) => (d * Math.PI) / 180;
  const normDeg = (d) => { d = d % 360; return d < 0 ? d + 360 : d; };
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
  const round = (v, p) => { const f = Math.pow(10, p || 0); return Math.round(v * f) / f; };

  let idCounter = 0;
  function uid() { idCounter += 1; return 'o' + idCounter.toString(36) + Math.random().toString(36).slice(2, 6); }

  function deepClone(value) { return JSON.parse(JSON.stringify(value)); }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function hexToRgb(hex) {
    let h = String(hex || '#000000').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(h)) return [0, 0, 0];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function rotatePoint(x, y, cx, cy, deg) {
    if (!deg) return { x, y };
    const a = deg2rad(deg);
    const cos = Math.cos(a), sin = Math.sin(a);
    const dx = x - cx, dy = y - cy;
    return { x: cx + cos * dx - sin * dy, y: cy + sin * dx + cos * dy };
  }

  function unitFactor(unit) {
    const u = unit || state.unit;
    return u === 'mm' ? 0.1 : u === 'in' ? 2.54 : 1;
  }
  function unitShort() { return state.unit; }
  function unitDecimals() { return state.unit === 'mm' ? 1 : state.unit === 'in' ? 2 : 2; }
  function toUnit(cm) { return cm / unitFactor(); }
  function fromUnit(value) { return value * unitFactor(); }

  function formatNumber(value, decimals) {
    const d = decimals == null ? unitDecimals() : decimals;
    const rounded = Number(value.toFixed(d));
    return String(rounded);
  }
  function fmtMeasure(cm, decimals) {
    return formatNumber(toUnit(cm), decimals) + ' ' + unitShort();
  }
  function fmtInput(cm) {
    return String(round(toUnit(cm), 4));
  }
  function fmtPlain(value, decimals) {
    return String(round(value, decimals == null ? 2 : decimals));
  }

  function snapValue(cm) {
    if (!state.snap.enabled) return cm;
    const step = state.snap.step;
    return Math.round(cm / step) * step;
  }

  /* ================================================================== *
   * 2. State
   * ================================================================== */

  const defaultState = () => ({
    version: 1,
    paper: {
      size: 'a4',
      orientation: 'portrait',
      customW: 21,
      customH: 29.7,
      margin: 0.5,
      gridStep: 1,
      showGrid: true,
      printGrid: false,
      showMargin: true,
      calibration: false
    },
    unit: 'cm',
    tool: 'select',
    objects: [],
    selectedId: null,
    style: {
      stroke: '#111827',
      strokeWidth: 0.4,
      dash: 'solid',
      fill: 'none',
      fillOpacity: 35,
      opacity: 100
    },
    textStyle: {
      fontSize: 4,
      fontFamily: 'helvetica',
      color: '#111827',
      align: 'left'
    },
    snap: { enabled: true, step: 0.5 },
    view: { zoom: 1 }
  });

  let state = defaultState();
  let gesture = null;
  let hintDismissed = false;
  let autoFit = true;
  let isSyncingUI = false;

  /* DOM (script is loaded at the end of <body>) */
  const ui = {
    app: $('app'),
    sidebar: $('sidebar'),
    paperSize: $('paperSize'),
    customSizeRow: $('customSizeRow'),
    customW: $('customW'),
    customH: $('customH'),
    orientation: $('orientation'),
    marginInput: $('marginInput'),
    gridInput: $('gridInput'),
    unitSelect: $('unitSelect'),
    showGrid: $('showGrid'),
    printGrid: $('printGrid'),
    showMargin: $('showMargin'),
    calibration: $('calibration'),
    strokeSwatches: $('strokeSwatches'),
    strokeColor: $('strokeColor'),
    strokeWidth: $('strokeWidth'),
    widthPresets: $('widthPresets'),
    strokeDash: $('strokeDash'),
    opacity: $('opacity'),
    fillColor: $('fillColor'),
    fillOpacity: $('fillOpacity'),
    noFill: $('noFill'),
    fontSize: $('fontSize'),
    fontFamily: $('fontFamily'),
    textColor: $('textColor'),
    textAlign: $('textAlign'),
    selectionSection: $('selectionSection'),
    selectionEmpty: $('selectionEmpty'),
    selectionFields: $('selectionFields'),
    selectionActions: $('selectionActions'),
    btnUndo: $('btnUndo'),
    btnRedo: $('btnRedo'),
    btnFit: $('btnFit'),
    btnPanel: $('btnPanel'),
    toolbar: $('toolbar'),
    snapToggle: $('snapToggle'),
    snapStep: $('snapStep'),
    stageScroll: $('stageScroll'),
    stage: $('stage'),
    rulerCorner: $('rulerCorner'),
    rulerH: $('rulerH'),
    rulerV: $('rulerV'),
    pageScaler: $('pageScaler'),
    page: $('page'),
    paperSvg: $('paperSvg'),
    svgDefs: $('svgDefs'),
    gGrid: $('gGrid'),
    gMargin: $('gMargin'),
    gObjects: $('gObjects'),
    gCalibration: $('gCalibration'),
    gOverlay: $('gOverlay'),
    pageHint: $('pageHint'),
    hintExample: $('hintExample'),
    hintDismiss: $('hintDismiss'),
    measureTip: $('measureTip'),
    statusPos: $('statusPos'),
    statusSel: $('statusSel'),
    statusMsg: $('statusMsg'),
    statusZoom: $('statusZoom'),
    zoomOut: $('zoomOut'),
    zoomIn: $('zoomIn'),
    zoomFit: $('zoomFit'),
    zoomLabel: $('zoomLabel'),
    layerList: $('layerList'),
    layerCount: $('layerCount'),
    layersEmpty: $('layersEmpty'),
    btnPdf: $('btnPdf'),
    btnPng: $('btnPng'),
    btnSvg: $('btnSvg'),
    btnSaveProject: $('btnSaveProject'),
    btnOpenProject: $('btnOpenProject'),
    btnPrint: $('btnPrint'),
    btnNew: $('btnNew'),
    projectInput: $('projectInput'),
    imageUpload: null
  };

  /* Offscreen canvas used to measure text the same way in the preview. */
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  const imageCache = new Map();

  /* ================================================================== *
   * 3. Paper, zoom & rulers
   * ================================================================== */

  function paperDims() {
    const key = state.paper.size || 'a4';
    const paper = PAPERS[key] || PAPERS.a4;
    let w = key === 'custom' ? Number(state.paper.customW) : paper.w;
    let h = key === 'custom' ? Number(state.paper.customH) : paper.h;
    if (!isFinite(w) || w <= 0) w = 21;
    if (!isFinite(h) || h <= 0) h = 29.7;
    w = clamp(w, 1, 300);
    h = clamp(h, 1, 300);
    if (state.paper.orientation === 'landscape') { const t = w; w = h; h = t; }
    return { w, h, key, label: paper.label };
  }

  function setZoom(zoom, opts) {
    const options = opts || {};
    const old = state.view.zoom;
    const next = clamp(zoom, 0.06, 6);
    if (options.autoFit !== undefined) autoFit = !!options.autoFit;
    if (Math.abs(next - old) < 0.0004) {
      updateZoomLabels();
      return;
    }

    const sc = ui.stageScroll;
    const pageRect = ui.page.getBoundingClientRect();
    const scRect = sc.getBoundingClientRect();
    const focus = {
      x: pageRect.width ? (scRect.left + sc.clientWidth / 2 - pageRect.left) / pageRect.width : 0.5,
      y: pageRect.height ? (scRect.top + sc.clientHeight / 2 - pageRect.top) / pageRect.height : 0.5
    };

    state.view.zoom = next;
    applyZoom();

    if (options.keepCenter !== false) {
      requestAnimationFrame(() => {
        const r = ui.page.getBoundingClientRect();
        const sr = sc.getBoundingClientRect();
        const targetX = sr.left + sc.clientWidth / 2;
        const targetY = sr.top + sc.clientHeight / 2;
        const currentX = r.left + focus.x * r.width;
        const currentY = r.top + focus.y * r.height;
        sc.scrollLeft += currentX - targetX;
        sc.scrollTop += currentY - targetY;
      });
    }
  }

  function applyZoom() {
    const { w, h } = paperDims();
    const pxW = w * PX_PER_CM;
    const pxH = h * PX_PER_CM;
    const z = state.view.zoom;

    ui.page.style.width = pxW + 'px';
    ui.page.style.height = pxH + 'px';
    ui.page.style.transform = 'scale(' + z + ')';
    ui.pageScaler.style.width = pxW * z + 'px';
    ui.pageScaler.style.height = pxH * z + 'px';
    ui.rulerH.style.width = pxW * z + 'px';
    ui.rulerV.style.height = pxH * z + 'px';

    renderRulers();
    renderSelection();
    updateZoomLabels();
  }

  function updateZoomLabels() {
    const pct = Math.round(state.view.zoom * 100) + '%';
    ui.zoomLabel.textContent = pct;
    ui.statusZoom.textContent = pct;
  }

  function fitPage() {
    const { w, h } = paperDims();
    const availW = Math.max(140, ui.stageScroll.clientWidth - 92);
    const availH = Math.max(140, ui.stageScroll.clientHeight - 92);
    const z = Math.min(availW / (w * PX_PER_CM), availH / (h * PX_PER_CM));
    autoFit = true;
    setZoom(clamp(z, 0.06, 2.5), { autoFit: true, keepCenter: false });
  }

  function zoomBy(factor) {
    setZoom(state.view.zoom * factor, { autoFit: false });
  }

  function renderRulers() {
    const { w, h } = paperDims();
    const z = state.view.zoom;
    ui.rulerCorner.textContent = unitShort();

    const f = unitFactor();                    // cm per displayed unit
    const pxPerUnit = PX_PER_CM * f * z;
    const totalX = w / f;
    const totalY = h / f;
    const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    let step = candidates.find((c) => c * pxPerUnit >= 30) || 1000;
    const minorDiv = step * pxPerUnit >= 64 ? 10 : step * pxPerUnit >= 30 ? 5 : 2;
    const decimals = step >= 1 ? 0 : 1;

    buildRuler(ui.rulerH, totalX, step, minorDiv, decimals, true);
    buildRuler(ui.rulerV, totalY, step, minorDiv, decimals, false);
  }

  function buildRuler(host, total, step, minorDiv, decimals, horizontal) {
    const z = state.view.zoom;
    const f = unitFactor();
    const pxPerUnit = PX_PER_CM * f * z;
    host.innerHTML = '';

    const minorStep = step / minorDiv;
    const maxMinor = 1600;
    const drawMinor = total / minorStep <= maxMinor;
    if (drawMinor) {
      for (let u = 0; u <= total + 1e-9; u += minorStep) {
        const major = Math.abs(u / step - Math.round(u / step)) < 1e-6;
        if (major) continue;
        const tick = document.createElement('div');
        tick.className = 'ruler-tick minor';
        tick.style[horizontal ? 'left' : 'top'] = u * pxPerUnit + 'px';
        host.appendChild(tick);
      }
    }

    for (let u = 0; u <= total + 1e-9; u += step) {
      const pos = u * pxPerUnit;
      const tick = document.createElement('div');
      tick.className = 'ruler-tick';
      tick.style[horizontal ? 'left' : 'top'] = pos + 'px';
      host.appendChild(tick);

      const label = document.createElement('div');
      label.className = 'ruler-label';
      label.textContent = u === 0 ? '0' : formatNumber(u, decimals);
      label.style[horizontal ? 'left' : 'top'] = pos + 'px';
      host.appendChild(label);
    }
  }

  /* ================================================================== *
   * 4. Paper chrome (grid, margin, calibration)
   * ================================================================== */

  function svgEl(tag, attrs, children) {
    const el = document.createElementNS(NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach((key) => {
        if (attrs[key] !== undefined && attrs[key] !== null) el.setAttribute(key, attrs[key]);
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach((child) => {
        if (child) el.appendChild(child);
      });
    }
    return el;
  }

  function renderGrid() {
    ui.svgDefs.innerHTML = '';
    ui.gGrid.innerHTML = '';
    if (!state.paper.showGrid) return;

    const { w, h } = paperDims();
    const pxW = w * PX_PER_CM;
    const pxH = h * PX_PER_CM;
    const stepPx = state.paper.gridStep * PX_PER_CM;
    if (!(stepPx > 0.5)) return;
    const majorPx = stepPx * 5;
    const showMinor = stepPx >= 4.5;

    if (showMinor) {
      const minor = svgEl('pattern', {
        id: 'gridMinor', width: stepPx, height: stepPx, patternUnits: 'userSpaceOnUse'
      });
      minor.appendChild(svgEl('path', {
        d: 'M ' + stepPx + ' 0 L 0 0 0 ' + stepPx,
        fill: 'none', stroke: '#e8edf4', 'stroke-width': 0.7
      }));
      ui.svgDefs.appendChild(minor);
    }

    const major = svgEl('pattern', {
      id: 'gridMajor', width: majorPx, height: majorPx, patternUnits: 'userSpaceOnUse'
    });
    major.appendChild(svgEl('path', {
      d: 'M ' + majorPx + ' 0 L 0 0 0 ' + majorPx,
      fill: 'none', stroke: '#d5deea', 'stroke-width': 1
    }));
    ui.svgDefs.appendChild(major);

    if (showMinor) {
      ui.gGrid.appendChild(svgEl('rect', {
        x: 0, y: 0, width: pxW, height: pxH, fill: 'url(#gridMinor)'
      }));
    }
    ui.gGrid.appendChild(svgEl('rect', {
      x: 0, y: 0, width: pxW, height: pxH, fill: 'url(#gridMajor)'
    }));
  }

  function renderMargin() {
    ui.gMargin.innerHTML = '';
    if (!state.paper.showMargin) return;
    const { w, h } = paperDims();
    const m = Math.min(state.paper.margin, Math.min(w, h) / 2 - 0.02);
    if (!(m > 0)) return;
    ui.gMargin.appendChild(svgEl('rect', {
      x: m * PX_PER_CM,
      y: m * PX_PER_CM,
      width: (w - 2 * m) * PX_PER_CM,
      height: (h - 2 * m) * PX_PER_CM,
      class: 'margin-guide'
    }));
  }

  function calibrationGeometry() {
    const { w, h } = paperDims();
    const m = Math.max(0, Math.min(state.paper.margin, 2));
    const x0 = clamp(m + 0.25, 0.25, Math.max(0.3, w - 2.5));
    const y0 = h - clamp(m + 0.75, 0.75, h * 0.25);
    const total = Math.min(10, w - x0 - 0.3);
    return { x0, y0, total };
  }

  function buildCalibrationNode() {
    const { x0, y0, total } = calibrationGeometry();
    if (!(total > 1)) return null;
    const g = svgEl('g', { class: 'calibration' });
    const px = (cm) => cm * PX_PER_CM;
    const fontSize = 0.26 * PX_PER_CM;
    const tickH = 0.24;
    const majorTick = 0.34;

    g.appendChild(svgEl('line', {
      x1: px(x0), y1: px(y0), x2: px(x0 + total), y2: px(y0),
      stroke: '#111827', 'stroke-width': 0.35 * PX_PER_CM / 10 * 1.4,
      'stroke-linecap': 'square'
    }));

    for (let i = 0; i <= total + 1e-9; i += 1) {
      const isMajor = Math.abs(i - Math.round(i)) < 1e-6;
      if (!isMajor) continue;
      const x = x0 + i;
      g.appendChild(svgEl('line', {
        x1: px(x), y1: px(y0), x2: px(x), y2: px(y0 - (i % 5 === 0 ? majorTick : tickH)),
        stroke: '#111827', 'stroke-width': 0.35 * PX_PER_CM / 10 * 1.4,
        'stroke-linecap': 'square'
      }));
      const text = svgEl('text', {
        x: px(x), y: px(y0 - 0.42),
        'text-anchor': 'middle',
        'font-family': FONT_STACKS.helvetica,
        'font-size': fontSize,
        fill: '#111827'
      });
      text.textContent = String(i);
      g.appendChild(text);
    }

    const unitLabel = svgEl('text', {
      x: px(x0 + total) + 0.18 * PX_PER_CM,
      y: px(y0 - 0.42),
      'font-family': FONT_STACKS.helvetica,
      'font-size': fontSize,
      fill: '#64748b'
    });
    unitLabel.textContent = 'cm';
    g.appendChild(unitLabel);
    return g;
  }

  function renderCalibration() {
    ui.gCalibration.innerHTML = '';
    if (!state.paper.calibration) return;
    const node = buildCalibrationNode();
    if (node) ui.gCalibration.appendChild(node);
  }

  function renderPaper() {
    const dims = paperDims();
    const pxW = dims.w * PX_PER_CM;
    const pxH = dims.h * PX_PER_CM;
    ui.page.style.width = pxW + 'px';
    ui.page.style.height = pxH + 'px';
    ui.paperSvg.setAttribute('viewBox', '0 0 ' + pxW + ' ' + pxH);
    ui.paperSvg.setAttribute('width', String(pxW));
    ui.paperSvg.setAttribute('height', String(pxH));

    renderGrid();
    renderMargin();
    renderCalibration();
    renderObjects();
    applyZoom();
    updateHint();
    document.title = 'PrintScale — ' + dims.label + ' ' + dims.w.toFixed(1) + ' × ' + dims.h.toFixed(1) + ' cm';
  }

  /* ================================================================== *
   * 5. Geometry & text metrics
   * ================================================================== */

  function getObject(id) {
    return state.objects.find((obj) => obj.id === id) || null;
  }

  function selectedObject() {
    return state.selectedId ? getObject(state.selectedId) : null;
  }

  function objectRotation(obj) {
    return obj && typeof obj.rotation === 'number' ? obj.rotation : 0;
  }

  function bbox(obj) {
    if (!obj) return { x: 0, y: 0, w: 0, h: 0 };
    switch (obj.type) {
      case 'line': {
        const x = Math.min(obj.x1, obj.x2);
        const y = Math.min(obj.y1, obj.y2);
        return { x, y, w: Math.abs(obj.x2 - obj.x1), h: Math.abs(obj.y2 - obj.y1) };
      }
      case 'polyline':
      case 'path': {
        const pts = obj.points || [];
        if (!pts.length) return { x: obj.x || 0, y: obj.y || 0, w: 0, h: 0 };
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        pts.forEach((p) => {
          minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
          maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]);
        });
        return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
      }
      case 'text': {
        const m = textMetrics(obj);
        return { x: obj.x, y: obj.y, w: m.widthCm, h: m.heightCm };
      }
      default:
        return { x: obj.x, y: obj.y, w: obj.w, h: obj.h };
    }
  }

  function lineLengthCm(obj) {
    return dist(obj.x1, obj.y1, obj.x2, obj.y2);
  }

  function lineAngleDeg(obj) {
    return normDeg((Math.atan2(obj.y2 - obj.y1, obj.x2 - obj.x1) * 180) / Math.PI);
  }

  function pathLengthCm(points, closed) {
    if (!points || points.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += dist(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
    }
    if (closed) {
      const first = points[0], last = points[points.length - 1];
      total += dist(last[0], last[1], first[0], first[1]);
    }
    return total;
  }

  function lineSetLengthAngle(obj, lengthCm, angleDeg) {
    const a = deg2rad(angleDeg);
    obj.x2 = obj.x1 + Math.cos(a) * lengthCm;
    obj.y2 = obj.y1 + Math.sin(a) * lengthCm;
  }

  function translateObject(obj, dx, dy) {
    if (obj.type === 'line') {
      obj.x1 += dx; obj.y1 += dy; obj.x2 += dx; obj.y2 += dy;
    } else if (obj.type === 'polyline' || obj.type === 'path') {
      obj.points.forEach((p) => { p[0] += dx; p[1] += dy; });
    } else {
      obj.x += dx; obj.y += dy;
    }
  }

  function wrapTextLine(text, maxPx) {
    if (!(maxPx > 0)) return [text];
    const words = text.split(' ');
    const lines = [];
    let current = '';
    words.forEach((word) => {
      const candidate = current ? current + ' ' + word : word;
      if (measureCtx.measureText(candidate).width <= maxPx || !current) {
        if (!current && measureCtx.measureText(word).width > maxPx) {
          let chunk = '';
          for (const ch of word) {
            if (chunk && measureCtx.measureText(chunk + ch).width > maxPx) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = candidate;
        }
      } else {
        lines.push(current);
        current = word;
      }
    });
    lines.push(current);
    return lines;
  }

  function textMetrics(obj) {
    const fontSizeMm = obj.fontSize || 4;
    const fontSizePx = (fontSizeMm / MM_PER_CM) * PX_PER_CM;
    const lineHeightPx = fontSizePx * 1.3;
    measureCtx.font = fontSizePx + 'px ' + (FONT_STACKS[obj.fontFamily] || FONT_STACKS.helvetica);

    const maxWidthPx = obj.maxWidth > 0 ? obj.maxWidth * PX_PER_CM : 0;
    const paragraphs = String(obj.text == null ? '' : obj.text).split('\n');
    const lines = [];
    paragraphs.forEach((paragraph) => {
      wrapTextLine(paragraph, maxWidthPx).forEach((line) => lines.push(line));
    });
    if (!lines.length) lines.push('');

    let widthPx = 0;
    lines.forEach((line) => {
      widthPx = Math.max(widthPx, measureCtx.measureText(line || ' ').width);
    });
    if (maxWidthPx > 0) widthPx = Math.max(widthPx, maxWidthPx);

    return {
      lines,
      fontSizePx,
      lineHeightPx,
      widthPx,
      heightPx: lines.length * lineHeightPx,
      widthCm: widthPx / PX_PER_CM,
      heightCm: (lines.length * lineHeightPx) / PX_PER_CM,
      fontSizeMm
    };
  }

  function lineTextAnchorX(obj, metrics) {
    const x = obj.x * PX_PER_CM;
    if (obj.align === 'center') return x + metrics.widthPx / 2;
    if (obj.align === 'right') return x + metrics.widthPx;
    return x;
  }

  function typeLabel(obj) {
    const names = {
      line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse',
      polyline: 'Polyline', path: 'Freehand', text: 'Text', image: 'Image'
    };
    return names[obj.type] || 'Object';
  }

  function objectSummary(obj) {
    if (obj.type === 'line') return 'Line · ' + fmtMeasure(lineLengthCm(obj), 1);
    if (obj.type === 'rect') return 'Rect · ' + fmtMeasure(obj.w, 1) + ' × ' + fmtMeasure(obj.h, 1);
    if (obj.type === 'ellipse') return 'Ellipse · ' + fmtMeasure(obj.w, 1) + ' × ' + fmtMeasure(obj.h, 1);
    if (obj.type === 'polyline') return 'Polyline · ' + (obj.points ? obj.points.length : 0) + ' pts';
    if (obj.type === 'path') return 'Freehand · ' + fmtMeasure(pathLengthCm(obj.points, obj.closed), 1);
    if (obj.type === 'text') {
      const text = String(obj.text || '').replace(/\s+/g, ' ').trim();
      return 'Text · ' + (text.length > 22 ? text.slice(0, 22) + '…' : text || 'empty');
    }
    if (obj.type === 'image') {
      return 'Image · ' + fmtMeasure(obj.w, 1) + ' × ' + fmtMeasure(obj.h, 1);
    }
    return typeLabel(obj);
  }

  /* ================================================================== *
   * 6. Object rendering
   * ================================================================== */

  const pxOf = (cm) => cm * PX_PER_CM;

  function strokeWidthPx(mm) {
    const w = mm == null ? 0.4 : Number(mm);
    return Math.max(0.3, (isFinite(w) ? w : 0.4) * PX_PER_CM / MM_PER_CM);
  }

  function dashStringPx(dash) {
    const pattern = DASH_PATTERNS[dash] || DASH_PATTERNS.solid;
    return pattern.map((v) => v * PX_PER_CM / MM_PER_CM).join(' ');
  }

  function styleAttrs(style) {
    const s = style || state.style;
    const attrs = {
      stroke: s.stroke === 'none' ? 'none' : (s.stroke || '#111827'),
      'stroke-width': strokeWidthPx(s.strokeWidth),
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      fill: 'none'
    };
    const dash = dashStringPx(s.dash);
    if (dash) attrs['stroke-dasharray'] = dash;
    if (s.fill && s.fill !== 'none') {
      attrs.fill = s.fill;
      attrs['fill-opacity'] = (s.fillOpacity == null ? 35 : s.fillOpacity) / 100;
    }
    return attrs;
  }

  function arrowSizeCm(style) {
    const sw = style && style.strokeWidth != null ? style.strokeWidth : 0.4;
    return clamp(0.20 + sw * 0.10, 0.20, 0.9);
  }

  function buildArrowNode(x1, y1, x2, y2, style) {
    const length = dist(x1, y1, x2, y2);
    if (length < 0.02) return null;
    const size = Math.min(arrowSizeCm(style), length * 0.6);
    const ux = (x2 - x1) / length;
    const uy = (y2 - y1) / length;
    const bx = x2 - ux * size;
    const by = y2 - uy * size;
    const px = -uy * size * 0.42;
    const py = ux * size * 0.42;
    const color = style && style.stroke !== 'none' ? (style.stroke || '#111827') : '#111827';
    return svgEl('polygon', {
      points: [
        pxOf(x2) + ',' + pxOf(y2),
        pxOf(bx + px) + ',' + pxOf(by + py),
        pxOf(bx - px) + ',' + pxOf(by - py)
      ].join(' '),
      fill: color,
      stroke: 'none'
    });
  }

  function buildTextNode(obj, forExport) {
    const m = textMetrics(obj);
    const g = svgEl('g', {});
    const b = obj.x * PX_PER_CM;
    const t = obj.y * PX_PER_CM;

    if (!forExport) {
      g.appendChild(svgEl('rect', {
        x: b, y: t, width: m.widthPx, height: m.heightPx,
        fill: 'transparent', stroke: 'none', 'pointer-events': 'all'
      }));
    }

    const anchorX = lineTextAnchorX(obj, m);
    const textAnchor = obj.align === 'center' ? 'middle' : obj.align === 'right' ? 'end' : 'start';
    const firstBaseline = t + m.fontSizePx * 0.8;

    const text = svgEl('text', {
      x: anchorX,
      y: firstBaseline,
      'font-family': FONT_STACKS[obj.fontFamily] || FONT_STACKS.helvetica,
      'font-size': m.fontSizePx,
      'text-anchor': textAnchor,
      fill: obj.color || '#111827',
      'xml:space': 'preserve',
      class: 'obj-text'
    });
    m.lines.forEach((line, index) => {
      const tspan = svgEl('tspan', {
        x: anchorX,
        y: firstBaseline + index * m.lineHeightPx
      });
      tspan.textContent = line || ' ';
      text.appendChild(tspan);
    });
    g.appendChild(text);
    return g;
  }

  function buildObjectNode(obj, forExport) {
    const g = svgEl('g', {
      class: 'obj',
      'data-id': obj.id,
      'data-type': obj.type,
      'data-locked': obj.locked ? '1' : '0'
    });
    if (obj.opacity != null && obj.opacity < 100) {
      g.setAttribute('opacity', clamp(obj.opacity, 0, 100) / 100);
    }

    const b = bbox(obj);
    const rot = objectRotation(obj);
    const centerX = pxOf(b.x + b.w / 2);
    const centerY = pxOf(b.y + b.h / 2);

    switch (obj.type) {
      case 'rect': {
        if (!forExport && obj.style.fill === 'none') {
          g.appendChild(svgEl('rect', {
            x: pxOf(obj.x), y: pxOf(obj.y), width: pxOf(obj.w), height: pxOf(obj.h),
            fill: 'transparent', stroke: 'none', 'pointer-events': 'all'
          }));
        }
        g.appendChild(svgEl('rect', Object.assign({
          x: pxOf(obj.x), y: pxOf(obj.y), width: pxOf(obj.w), height: pxOf(obj.h)
        }, styleAttrs(obj.style))));
        break;
      }
      case 'ellipse': {
        if (!forExport && obj.style.fill === 'none') {
          g.appendChild(svgEl('ellipse', {
            cx: pxOf(obj.x + obj.w / 2), cy: pxOf(obj.y + obj.h / 2),
            rx: pxOf(obj.w / 2), ry: pxOf(obj.h / 2),
            fill: 'transparent', stroke: 'none', 'pointer-events': 'all'
          }));
        }
        g.appendChild(svgEl('ellipse', Object.assign({
          cx: pxOf(obj.x + obj.w / 2), cy: pxOf(obj.y + obj.h / 2),
          rx: pxOf(obj.w / 2), ry: pxOf(obj.h / 2)
        }, styleAttrs(obj.style))));
        break;
      }
      case 'line': {
        g.appendChild(svgEl('line', Object.assign({
          x1: pxOf(obj.x1), y1: pxOf(obj.y1), x2: pxOf(obj.x2), y2: pxOf(obj.y2)
        }, styleAttrs(obj.style))));
        if (obj.arrowStart) {
          const arrow = buildArrowNode(obj.x2, obj.y2, obj.x1, obj.y1, obj.style);
          if (arrow) g.appendChild(arrow);
        }
        if (obj.arrowEnd) {
          const arrow = buildArrowNode(obj.x1, obj.y1, obj.x2, obj.y2, obj.style);
          if (arrow) g.appendChild(arrow);
        }
        if (!forExport) {
          g.appendChild(svgEl('line', {
            x1: pxOf(obj.x1), y1: pxOf(obj.y1), x2: pxOf(obj.x2), y2: pxOf(obj.y2),
            stroke: 'transparent', 'stroke-width': Math.max(12, strokeWidthPx(obj.style.strokeWidth) + 8),
            'stroke-linecap': 'round', 'pointer-events': 'stroke'
          }));
        }
        break;
      }
      case 'polyline':
      case 'path': {
        const pts = (obj.points || []).map((p) => pxOf(p[0]) + ',' + pxOf(p[1]));
        const closed = !!obj.closed;
        const tag = obj.type === 'path' ? 'path' : (closed ? 'polygon' : 'polyline');
        const geometry = obj.type === 'path'
          ? { d: smoothPathData(obj.points || [], closed) }
          : { points: pts.join(' ') };

        if (!forExport) {
          const hit = svgEl(tag, Object.assign({}, geometry, {
            fill: 'transparent', stroke: 'transparent',
            'stroke-width': Math.max(12, strokeWidthPx(obj.style.strokeWidth) + 8),
            'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            'pointer-events': 'stroke'
          }));
          if (closed) hit.setAttribute('fill', 'transparent');
          g.appendChild(hit);
        }

        g.appendChild(svgEl(tag, Object.assign({}, geometry, styleAttrs(obj.style))));
        break;
      }
      case 'text':
        g.appendChild(buildTextNode(obj, forExport));
        break;
      case 'image': {
        const attrs = {
          x: pxOf(obj.x), y: pxOf(obj.y), width: pxOf(obj.w), height: pxOf(obj.h),
          preserveAspectRatio: obj.fit === 'cover' ? 'xMidYMid slice'
            : obj.fit === 'fill' ? 'none' : 'xMidYMid meet'
        };
        const back = svgEl('rect', {
          x: pxOf(obj.x), y: pxOf(obj.y), width: pxOf(obj.w), height: pxOf(obj.h),
          fill: '#ffffff', stroke: 'none', class: 'img-back'
        });
        g.appendChild(back);
        const image = svgEl('image', attrs);
        image.setAttribute('href', obj.src);
        image.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', obj.src);
        image.setAttribute('class', 'img-content');
        g.appendChild(image);
        if (!forExport) {
          g.appendChild(svgEl('rect', {
            x: pxOf(obj.x), y: pxOf(obj.y), width: pxOf(obj.w), height: pxOf(obj.h),
            fill: 'transparent', stroke: 'none', 'pointer-events': 'all'
          }));
        }
        break;
      }
      default:
        break;
    }

    if (rot) {
      g.setAttribute('transform', 'rotate(' + rot + ' ' + centerX + ' ' + centerY + ')');
    }

    if (obj.showDims !== false && obj.type !== 'image' && obj.type !== 'text') {
      const dim = dimensionInfo(obj);
      if (dim) appendDimLabel(g, dim);
    }

    return g;
  }

  function smoothPathData(points, closed) {
    if (!points || !points.length) return '';
    const px = points.map((p) => ({ x: pxOf(p[0]), y: pxOf(p[1]) }));
    if (px.length === 1) return 'M ' + px[0].x + ' ' + px[0].y + ' L ' + (px[0].x + 0.01) + ' ' + px[0].y;
    let d = 'M ' + px[0].x + ' ' + px[0].y;
    if (px.length === 2) {
      d += ' L ' + px[1].x + ' ' + px[1].y;
    } else {
      for (let i = 1; i < px.length - 1; i++) {
        const midX = (px[i].x + px[i + 1].x) / 2;
        const midY = (px[i].y + px[i + 1].y) / 2;
        d += ' Q ' + px[i].x + ' ' + px[i].y + ' ' + midX + ' ' + midY;
      }
      const last = px[px.length - 1];
      d += ' L ' + last.x + ' ' + last.y;
    }
    if (closed) d += ' Z';
    return d;
  }

  function dimensionInfo(obj) {
    const { w: paperW, h: paperH } = paperDims();
    let text = '';
    let x = 0;
    let y = 0;
    let b;

    if (obj.type === 'line') {
      const length = lineLengthCm(obj);
      if (length < 0.05) return null;
      text = fmtMeasure(length, 2);
      const mx = (obj.x1 + obj.x2) / 2;
      const my = (obj.y1 + obj.y2) / 2;
      const ux = (obj.x2 - obj.x1) / length;
      const uy = (obj.y2 - obj.y1) / length;
      let nx = -uy;
      let ny = ux;
      if ((my + ny * 0.4) < 0.5) { nx = -nx; ny = -ny; }
      x = mx + nx * 0.38;
      y = my + ny * 0.38;
    } else if (obj.type === 'polyline' || obj.type === 'path') {
      b = bbox(obj);
      if (b.w < 0.02 && b.h < 0.02) return null;
      text = fmtMeasure(pathLengthCm(obj.points, obj.closed), 2);
      x = b.x + b.w / 2;
      y = b.y - 0.32;
      if (y < 0.4) y = b.y + b.h + 0.55;
    } else {
      b = bbox(obj);
      if (b.w < 0.02 && b.h < 0.02) return null;
      text = fmtMeasure(obj.w, 2) + ' × ' + fmtMeasure(obj.h, 2);
      const local = { x: b.x + b.w / 2, y: b.y + b.h + 0.42 };
      if (local.y > paperH - 0.3) local.y = b.y - 0.38;
      const p = rotatePoint(local.x, local.y, b.x + b.w / 2, b.y + b.h / 2, objectRotation(obj));
      x = p.x;
      y = p.y;
    }

    x = clamp(x, 0.75, paperW - 0.75);
    y = clamp(y, 0.42, paperH - 0.2);
    return { text, x, y };
  }

  function appendDimLabel(parent, info) {
    const sizePx = 0.30 * PX_PER_CM;
    measureCtx.font = sizePx + 'px ' + FONT_STACKS.helvetica;
    const width = measureCtx.measureText(info.text).width;
    const padX = 0.045 * PX_PER_CM;
    const padY = 0.03 * PX_PER_CM;
    const x = pxOf(info.x);
    const y = pxOf(info.y);

    parent.appendChild(svgEl('rect', {
      x: x - width / 2 - padX,
      y: y - sizePx * 0.92 - padY,
      width: width + padX * 2,
      height: sizePx * 1.22 + padY * 2,
      rx: 2,
      fill: '#ffffff',
      'fill-opacity': 0.82,
      stroke: 'none'
    }));

    const text = svgEl('text', {
      x: x,
      y: y,
      'text-anchor': 'middle',
      'font-family': FONT_STACKS.helvetica,
      'font-size': sizePx,
      fill: '#334155',
      'paint-order': 'stroke',
      stroke: '#ffffff',
      'stroke-width': 2,
      'stroke-linejoin': 'round',
      class: 'dim-label'
    });
    text.textContent = info.text;
    parent.appendChild(text);
  }

  function renderObjects() {
    ui.gObjects.innerHTML = '';
    state.objects.forEach((obj) => {
      if (!obj.hidden) ui.gObjects.appendChild(buildObjectNode(obj));
    });
    updateHint();
  }

  function updateObjectNode(obj) {
    const existing = ui.gObjects.querySelector('[data-id="' + obj.id + '"]');
    if (!existing) { renderObjects(); return; }

    if (obj.type === 'image') {
      const px = pxOf;
      const image = existing.querySelector('.img-content');
      const back = existing.querySelector('.img-back');
      if (image && back) {
        back.setAttribute('x', px(obj.x));
        back.setAttribute('y', px(obj.y));
        back.setAttribute('width', px(obj.w));
        back.setAttribute('height', px(obj.h));
        image.setAttribute('x', px(obj.x));
        image.setAttribute('y', px(obj.y));
        image.setAttribute('width', px(obj.w));
        image.setAttribute('height', px(obj.h));
        image.setAttribute('preserveAspectRatio', obj.fit === 'cover' ? 'xMidYMid slice'
          : obj.fit === 'fill' ? 'none' : 'xMidYMid meet');
        image.setAttribute('href', obj.src);
        image.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', obj.src);
        const hit = existing.querySelector('rect[pointer-events="all"]');
        if (hit) {
          hit.setAttribute('x', px(obj.x));
          hit.setAttribute('y', px(obj.y));
          hit.setAttribute('width', px(obj.w));
          hit.setAttribute('height', px(obj.h));
        }
        const rot = objectRotation(obj);
        if (rot) {
          existing.setAttribute('transform', 'rotate(' + rot + ' ' + px(obj.x + obj.w / 2) + ' ' + px(obj.y + obj.h / 2) + ')');
        } else {
          existing.removeAttribute('transform');
        }
        existing.setAttribute('opacity', clamp(obj.opacity == null ? 100 : obj.opacity, 0, 100) / 100);
        return;
      }
    }

    existing.replaceWith(buildObjectNode(obj));
  }

  /* ================================================================== *
   * 7. Selection overlay
   * ================================================================== */

  function handleRadiusCm() {
    return HANDLE_SCREEN_R / (state.view.zoom * PX_PER_CM);
  }

  function cursorForDir(dir) {
    if (dir === 'n' || dir === 's') return 'ns-resize';
    if (dir === 'e' || dir === 'w') return 'ew-resize';
    if (dir === 'nw' || dir === 'se') return 'nwse-resize';
    if (dir === 'ne' || dir === 'sw') return 'nesw-resize';
    if (dir === 'rotate') return 'grab';
    return 'move';
  }

  function addHandle(obj, x, y, dir, shape) {
    const r = handleRadiusCm() * PX_PER_CM;
    const attrs = {
      cx: pxOf(x), cy: pxOf(y), r: shape === 'square' ? r * 0.85 : r,
      class: 'handle',
      'data-handle': dir,
      'data-id': obj.id,
      style: 'cursor:' + cursorForDir(dir)
    };
    if (shape === 'square') {
      ui.gOverlay.appendChild(svgEl('rect', {
        x: pxOf(x) - r * 0.85, y: pxOf(y) - r * 0.85,
        width: r * 1.7, height: r * 1.7, rx: 1,
        class: 'handle', 'data-handle': dir, 'data-id': obj.id,
        style: 'cursor:' + cursorForDir(dir)
      }));
    } else {
      ui.gOverlay.appendChild(svgEl('circle', attrs));
    }
    ui.gOverlay.appendChild(svgEl('circle', {
      cx: pxOf(x), cy: pxOf(y), r: r * 2.3,
      fill: 'transparent', stroke: 'none',
      class: 'handle-hit',
      'data-handle': dir,
      'data-id': obj.id
    }));
  }

  function renderSelection() {
    ui.gOverlay.innerHTML = '';

    if (gesture && gesture.kind === 'polyline' && gesture.obj) {
      const pts = gesture.obj.points || [];
      if (pts.length && gesture.cursor) {
        const last = pts[pts.length - 1];
        ui.gOverlay.appendChild(svgEl('line', {
          x1: pxOf(last[0]), y1: pxOf(last[1]),
          x2: pxOf(gesture.cursor.x), y2: pxOf(gesture.cursor.y),
          class: 'sel-outline'
        }));
        ui.gOverlay.appendChild(svgEl('circle', {
          cx: pxOf(gesture.cursor.x), cy: pxOf(gesture.cursor.y),
          r: handleRadiusCm() * PX_PER_CM * 0.7,
          fill: '#fff', stroke: '#2563eb', 'stroke-width': 1.4,
          'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none'
        }));
      }
    }

    if (gesture && gesture.kind === 'polyline') return;

    const obj = selectedObject();
    if (!obj || obj.hidden) return;

    if (obj.type === 'line') {
      ui.gOverlay.appendChild(svgEl('line', {
        x1: pxOf(obj.x1), y1: pxOf(obj.y1), x2: pxOf(obj.x2), y2: pxOf(obj.y2),
        class: 'sel-outline'
      }));
      addHandle(obj, obj.x1, obj.y1, 'start');
      addHandle(obj, obj.x2, obj.y2, 'end');
      addHandle(obj, (obj.x1 + obj.x2) / 2, (obj.y1 + obj.y2) / 2, 'mid', 'square');
      return;
    }

    if (obj.type === 'polyline' || obj.type === 'path') {
      const b = bbox(obj);
      const pad = 2 / (state.view.zoom * PX_PER_CM);
      ui.gOverlay.appendChild(svgEl('rect', {
        x: pxOf(b.x - pad), y: pxOf(b.y - pad),
        width: pxOf(b.w + pad * 2), height: pxOf(b.h + pad * 2),
        class: 'sel-outline'
      }));

      if (obj.type === 'polyline') {
        const pts = obj.points || [];
        const step = Math.ceil(pts.length / 60);
        pts.forEach((p, i) => {
          if (i % step !== 0 && i !== pts.length - 1) return;
          addHandle(obj, p[0], p[1], 'v:' + i);
        });
      }
      return;
    }

    const b = bbox(obj);
    const rot = objectRotation(obj);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const centerPx = { x: pxOf(cx), y: pxOf(cy) };

    ui.gOverlay.appendChild(svgEl('rect', {
      x: pxOf(b.x), y: pxOf(b.y), width: pxOf(b.w), height: pxOf(b.h),
      class: 'sel-outline',
      transform: 'rotate(' + rot + ' ' + centerPx.x + ' ' + centerPx.y + ')'
    }));

    if (obj.type === 'text') {
      const offset = 22 / (state.view.zoom * PX_PER_CM);
      const top = rotatePoint(cx, b.y - offset, cx, cy, rot);
      const topCenter = rotatePoint(cx, b.y, cx, cy, rot);
      ui.gOverlay.appendChild(svgEl('line', {
        x1: pxOf(topCenter.x), y1: pxOf(topCenter.y),
        x2: pxOf(top.x), y2: pxOf(top.y),
        class: 'sel-line'
      }));
      addHandle(obj, top.x, top.y, 'rotate');
      return;
    }

    const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    dirs.forEach((dir) => {
      const lx = dir.includes('w') ? b.x : dir.includes('e') ? b.x + b.w : cx;
      const ly = dir.includes('n') ? b.y : dir.includes('s') ? b.y + b.h : cy;
      const p = rotatePoint(lx, ly, cx, cy, rot);
      addHandle(obj, p.x, p.y, dir);
    });

    const offset = 22 / (state.view.zoom * PX_PER_CM);
    const topCenter = rotatePoint(cx, b.y, cx, cy, rot);
    const rotateHandle = rotatePoint(cx, b.y - offset, cx, cy, rot);
    ui.gOverlay.appendChild(svgEl('line', {
      x1: pxOf(topCenter.x), y1: pxOf(topCenter.y),
      x2: pxOf(rotateHandle.x), y2: pxOf(rotateHandle.y),
      class: 'sel-line'
    }));
    addHandle(obj, rotateHandle.x, rotateHandle.y, 'rotate');
  }

  /* ================================================================== *
   * 8. Selection, history & documents
   * ================================================================== */

  let undoStack = [];
  let redoStack = [];
  let lastSnapshot = '';
  let saveTimer = null;
  let statusTimer = null;

  function serializeState(includeView) {
    const data = {
      v: 1,
      paper: deepClone(state.paper),
      unit: state.unit,
      style: deepClone(state.style),
      textStyle: deepClone(state.textStyle),
      snap: deepClone(state.snap),
      objects: deepClone(state.objects)
    };
    if (includeView) data.view = { zoom: state.view.zoom };
    return data;
  }

  function snapshotString() {
    return JSON.stringify(serializeState(false));
  }

  function resetHistory() {
    undoStack = [];
    redoStack = [];
    lastSnapshot = snapshotString();
    updateHistoryButtons();
  }

  function commit() {
    const next = snapshotString();
    if (next === lastSnapshot) return;
    undoStack.push({ data: lastSnapshot, size: lastSnapshot.length });
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    let totalChars = undoStack.reduce((sum, item) => sum + (item.size || 0), 0);
    while (undoStack.length > 1 && totalChars > 6000000) {
      const removed = undoStack.shift();
      totalChars -= removed.size || 0;
    }
    redoStack = [];
    lastSnapshot = next;
    updateHistoryButtons();
    autosave();
  }

  function updateHistoryButtons() {
    ui.btnUndo.disabled = undoStack.length === 0;
    ui.btnRedo.disabled = redoStack.length === 0;
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push({ data: lastSnapshot });
    const item = undoStack.pop();
    applySerialized(JSON.parse(item.data), { keepView: true });
    renderPaper();
    renderAllPanels();
    lastSnapshot = item.data;
    updateHistoryButtons();
    autosave();
    setStatus('Undo');
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push({ data: lastSnapshot });
    const item = redoStack.pop();
    applySerialized(JSON.parse(item.data), { keepView: true });
    renderPaper();
    renderAllPanels();
    lastSnapshot = item.data;
    updateHistoryButtons();
    autosave();
    setStatus('Redo');
  }

  function autosave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeState(true)));
      } catch (error) {
        setStatus('Autosave failed — storage is full. Save a project file.');
      }
    }, 450);
  }

  function normalizeObject(source) {
    if (!source || typeof source !== 'object') return null;
    const types = ['line', 'rect', 'ellipse', 'polyline', 'path', 'text', 'image'];
    if (!types.includes(source.type)) return null;
    const obj = deepClone(source);
    obj.id = typeof obj.id === 'string' && obj.id ? obj.id : uid();
    obj.hidden = !!obj.hidden;
    obj.locked = !!obj.locked;
    obj.opacity = obj.opacity == null ? 100 : clamp(Number(obj.opacity) || 0, 0, 100);
    obj.showDims = obj.showDims !== false;
    obj.style = Object.assign({}, defaultState().style, obj.style || {});
    obj.rotation = Number(obj.rotation) || 0;

    if (obj.type === 'line') {
      obj.x1 = Number(obj.x1) || 0;
      obj.y1 = Number(obj.y1) || 0;
      obj.x2 = Number(obj.x2) || 0;
      obj.y2 = Number(obj.y2) || 0;
      obj.arrowStart = !!obj.arrowStart;
      obj.arrowEnd = !!obj.arrowEnd;
    } else if (obj.type === 'polyline' || obj.type === 'path') {
      obj.points = Array.isArray(obj.points)
        ? obj.points.filter((p) => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1]))
            .map((p) => [Number(p[0]), Number(p[1])])
        : [];
      obj.closed = !!obj.closed;
    } else if (obj.type === 'text') {
      obj.x = Number(obj.x) || 0;
      obj.y = Number(obj.y) || 0;
      obj.text = String(obj.text == null ? '' : obj.text);
      obj.fontSize = clamp(Number(obj.fontSize) || 4, 1, 100);
      obj.fontFamily = FONT_STACKS[obj.fontFamily] ? obj.fontFamily : 'helvetica';
      obj.color = /^#[0-9a-f]{6}$/i.test(obj.color || '') ? obj.color : '#111827';
      obj.align = ['left', 'center', 'right'].includes(obj.align) ? obj.align : 'left';
      obj.maxWidth = Math.max(0, Number(obj.maxWidth) || 0);
    } else {
      obj.x = Number(obj.x) || 0;
      obj.y = Number(obj.y) || 0;
      obj.w = Math.max(MIN_SIZE_CM, Number(obj.w) || 1);
      obj.h = Math.max(MIN_SIZE_CM, Number(obj.h) || 1);
      if (obj.type === 'image') {
        obj.src = typeof obj.src === 'string' ? obj.src : '';
        if (!obj.src) return null;
        obj.name = String(obj.name || 'Image');
        obj.fit = ['contain', 'cover', 'fill'].includes(obj.fit) ? obj.fit : 'contain';
        obj.lockAspect = obj.lockAspect !== false;
        obj.naturalW = Number(obj.naturalW) || 0;
        obj.naturalH = Number(obj.naturalH) || 0;
      }
    }
    return obj;
  }

  function applySerialized(data, options) {
    const opts = options || {};
    const defaults = defaultState();
    const source = data && typeof data === 'object' ? data : {};
    const paper = Object.assign({}, defaults.paper, source.paper || {});
    const objects = Array.isArray(source.objects)
      ? source.objects.map(normalizeObject).filter(Boolean)
      : [];

    state = {
      ...defaults,
      paper,
      unit: ['cm', 'mm', 'in'].includes(source.unit) ? source.unit : 'cm',
      style: Object.assign({}, defaults.style, source.style || {}),
      textStyle: Object.assign({}, defaults.textStyle, source.textStyle || {}),
      snap: Object.assign({}, defaults.snap, source.snap || {}),
      objects,
      selectedId: null,
      tool: 'select',
      view: {
        zoom: opts.keepView ? state.view.zoom
          : (source.view && Number(source.view.zoom)) || 1
      }
    };
    state.paper.size = PAPERS[state.paper.size] ? state.paper.size : 'a4';
    state.paper.orientation = state.paper.orientation === 'landscape' ? 'landscape' : 'portrait';
    state.paper.customW = clamp(Number(state.paper.customW) || 21, 1, 300);
    state.paper.customH = clamp(Number(state.paper.customH) || 29.7, 1, 300);
    state.paper.margin = Math.max(0, Number(state.paper.margin) || 0);
    state.paper.gridStep = Math.max(0.05, Number(state.paper.gridStep) || 1);
    state.paper.showGrid = state.paper.showGrid !== false;
    state.paper.printGrid = !!state.paper.printGrid;
    state.paper.showMargin = state.paper.showMargin !== false;
    state.paper.calibration = !!state.paper.calibration;
    state.snap.enabled = state.snap.enabled !== false;
    state.snap.step = clamp(Number(state.snap.step) || 0.5, 0.01, 10);
  }

  function selectObject(id) {
    state.selectedId = id && getObject(id) ? id : null;
    state.tool = 'select';
    setTool('select');
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    syncTextInputs();
    renderLayers();
    updateStatusSelection();
  }

  function addObject(obj, label) {
    state.objects.push(obj);
    state.selectedId = obj.id;
    renderObjects();
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    syncTextInputs();
    renderLayers();
    updateStatusSelection();
    commit();
    if (label) setStatus(label);
  }

  function deleteSelected() {
    const obj = selectedObject();
    if (!obj) return;
    const index = state.objects.indexOf(obj);
    if (index >= 0) state.objects.splice(index, 1);
    state.selectedId = null;
    renderObjects();
    renderSelection();
    renderSelectionFields();
    renderLayers();
    updateStatusSelection();
    commit();
    setStatus('Deleted ' + typeLabel(obj).toLowerCase());
  }

  function duplicateSelected() {
    const obj = selectedObject();
    if (!obj) return;
    const copy = deepClone(obj);
    copy.id = uid();
    if (copy.type === 'line') {
      copy.x1 += 0.5; copy.y1 += 0.5; copy.x2 += 0.5; copy.y2 += 0.5;
    } else if (copy.type === 'polyline' || copy.type === 'path') {
      copy.points = copy.points.map((p) => [p[0] + 0.5, p[1] + 0.5]);
    } else {
      copy.x += 0.5; copy.y += 0.5;
    }
    state.objects.push(copy);
    state.selectedId = copy.id;
    renderObjects();
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    renderLayers();
    updateStatusSelection();
    commit();
    setStatus('Duplicated');
  }

  function reorderSelected(mode) {
    const obj = selectedObject();
    if (!obj) return;
    const index = state.objects.indexOf(obj);
    if (index < 0) return;
    state.objects.splice(index, 1);
    if (mode === 'front') state.objects.push(obj);
    else if (mode === 'back') state.objects.unshift(obj);
    else if (mode === 'forward') state.objects.splice(Math.min(index + 1, state.objects.length), 0, obj);
    else state.objects.splice(Math.max(index - 1, 0), 0, obj);
    renderObjects();
    renderLayers();
    renderSelection();
    commit();
  }

  function nudgeSelected(dx, dy) {
    const obj = selectedObject();
    if (!obj || obj.locked) return;
    translateObject(obj, dx, dy);
    updateObjectNode(obj);
    renderSelection();
    updateStatusSelection();
    refreshSelectionValues();
    commit();
  }

  function setStatus(message) {
    ui.statusMsg.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      ui.statusMsg.textContent = 'Ready';
    }, 5200);
  }

  function updateStatusSelection() {
    const obj = selectedObject();
    if (!obj) {
      const count = state.objects.length;
      ui.statusSel.textContent = count ? count + (count === 1 ? ' object' : ' objects') : '';
      return;
    }
    if (obj.type === 'line') {
      ui.statusSel.textContent = 'Line · ' + fmtMeasure(lineLengthCm(obj), 2) + ' @ ' + fmtPlain(lineAngleDeg(obj), 1) + '°';
    } else if (obj.type === 'polyline' || obj.type === 'path') {
      ui.statusSel.textContent = typeLabel(obj) + ' · ' + fmtMeasure(pathLengthCm(obj.points, obj.closed), 2) + ' · ' + obj.points.length + ' pts';
    } else if (obj.type === 'text') {
      ui.statusSel.textContent = 'Text · ' + fmtMeasure(obj.fontSize / 10, 2) + ' size';
    } else {
      ui.statusSel.textContent = typeLabel(obj) + ' · ' + fmtMeasure(obj.w, 2) + ' × ' + fmtMeasure(obj.h, 2) +
        (objectRotation(obj) ? ' · ' + fmtPlain(objectRotation(obj), 1) + '°' : '');
    }
  }

  function updateHint() {
    ui.pageHint.hidden = state.objects.length > 0 || hintDismissed;
  }

  /* ================================================================== *
   * 9. Side panel
   * ================================================================== */

  function normalizeHex(value, fallback) {
    return /^#[0-9a-f]{6}$/i.test(value || '') ? value : (fallback || '#111827');
  }

  function editableStyle() {
    const obj = selectedObject();
    if (obj && obj.type !== 'text' && obj.type !== 'image') return obj.style;
    return state.style;
  }

  function selectedText() {
    const obj = selectedObject();
    return obj && obj.type === 'text' ? obj : null;
  }

  function syncPaperInputs() {
    isSyncingUI = true;
    ui.paperSize.value = state.paper.size;
    ui.customSizeRow.hidden = state.paper.size !== 'custom';
    ui.customW.value = String(round(toUnit(state.paper.customW), 3));
    ui.customH.value = String(round(toUnit(state.paper.customH), 3));
    ui.marginInput.value = String(round(toUnit(state.paper.margin), 3));
    ui.gridInput.value = String(round(toUnit(state.paper.gridStep), 3));
    ui.unitSelect.value = state.unit;
    ui.showGrid.checked = state.paper.showGrid;
    ui.printGrid.checked = state.paper.printGrid;
    ui.showMargin.checked = state.paper.showMargin;
    ui.calibration.checked = state.paper.calibration;
    Array.from(ui.orientation.querySelectorAll('button')).forEach((button) => {
      button.classList.toggle('active', button.dataset.value === state.paper.orientation);
    });
    [ui.customW, ui.customH, ui.marginInput, ui.gridInput].forEach((input) => {
      const label = input.closest('label');
      const unit = label && label.querySelector('.field-unit');
      if (unit) unit.textContent = unitShort();
    });
    isSyncingUI = false;
  }

  function syncStyleInputs() {
    const style = editableStyle();
    isSyncingUI = true;
    ui.strokeColor.value = normalizeHex(style.stroke, '#111827');
    ui.strokeWidth.value = String(style.strokeWidth == null ? 0.4 : style.strokeWidth);
    ui.strokeDash.value = style.dash || 'solid';
    const selected = selectedObject();
    const opacityValue = selected ? selected.opacity : style.opacity;
    ui.opacity.value = String(opacityValue == null ? 100 : opacityValue);
    ui.fillColor.value = normalizeHex(style.fill, '#60a5fa');
    ui.fillOpacity.value = String(style.fillOpacity == null ? 35 : style.fillOpacity);
    ui.noFill.checked = style.fill === 'none';
    ui.fillColor.disabled = ui.noFill.checked;
    ui.fillOpacity.disabled = ui.noFill.checked;
    Array.from(ui.strokeSwatches.children).forEach((swatch) => {
      swatch.classList.toggle('active', swatch.dataset.color.toLowerCase() === normalizeHex(style.stroke, '#111827').toLowerCase());
    });
    Array.from(ui.widthPresets.children).forEach((button) => {
      button.classList.toggle('active', Number(button.dataset.w) === Number(style.strokeWidth));
    });
    isSyncingUI = false;
  }

  function syncTextInputs() {
    const target = selectedText() || state.textStyle;
    isSyncingUI = true;
    ui.fontSize.value = String(target.fontSize);
    ui.fontFamily.value = target.fontFamily;
    ui.textColor.value = normalizeHex(target.color, '#111827');
    ui.textAlign.value = target.align;
    isSyncingUI = false;
  }

  function renderSelectionFields() {
    const obj = selectedObject();
    ui.selectionEmpty.hidden = !!obj;
    ui.selectionActions.hidden = !obj;
    if (!obj) {
      ui.selectionFields.innerHTML = '';
      return;
    }

    const u = '<span class="field-unit">' + unitShort() + '</span>';
    const b = bbox(obj);
    const num = (prop, label, value, opts) => {
      const o = opts || {};
      const display = o.plain ? fmtPlain(value, 2) : fmtInput(value);
      return '<label>' + label + (o.noUnit ? '' : ' ' + u) +
        '<input type="number" inputmode="decimal" data-prop="' + prop + '" step="' + (o.step || '0.1') + '" value="' + display + '"></label>';
    };
    const check = (prop, label, checked) =>
      '<label class="check"><input type="checkbox" data-prop="' + prop + '"' + (checked ? ' checked' : '') + '> ' + label + '</label>';

    let html = '<div class="sel-type">' + typeLabel(obj) + '</div>';

    html += '<div class="sel-heading">Position</div><div class="field field-split">';
    if (obj.type === 'line') {
      html += num('x1', 'Start X', obj.x1) + num('y1', 'Start Y', obj.y1);
    } else if (obj.type === 'polyline' || obj.type === 'path') {
      html += num('bx', 'X', b.x) + num('by', 'Y', b.y);
    } else {
      html += num('x', 'X', obj.x) + num('y', 'Y', obj.y);
    }
    html += '</div>';

    if (obj.type === 'line') {
      html += '<div class="sel-heading">Measured length</div><div class="field field-split">';
      html += num('length', 'Length', lineLengthCm(obj));
      html += num('angle', 'Angle °', lineAngleDeg(obj), { plain: true, noUnit: true, step: '1' });
      html += '</div>';
      html += '<div class="sel-checks">' + check('showDims', 'Show length label', obj.showDims) + '</div>';
      html += '<div class="sel-heading">Arrowheads</div><div class="sel-checks">' +
        check('arrowStart', 'At start', obj.arrowStart) +
        check('arrowEnd', 'At end', obj.arrowEnd) + '</div>';
    } else if (obj.type === 'rect' || obj.type === 'ellipse' || obj.type === 'image') {
      html += '<div class="sel-heading">Size</div><div class="field field-split">';
      html += num('w', 'Width', obj.w) + num('h', 'Height', obj.h);
      html += '</div><div class="field field-split">';
      html += num('rotation', 'Rotation °', objectRotation(obj), { plain: true, noUnit: true, step: '1' });
      html += '</div>';
      if (obj.type === 'image') {
        html += '<div class="field"><label>Fit<select data-prop="fit">' +
          ['contain', 'cover', 'fill'].map((fit) =>
            '<option value="' + fit + '"' + (obj.fit === fit ? ' selected' : '') + '>' +
            ({ contain: 'Contain (fit inside)', cover: 'Cover (crop to fill)', fill: 'Stretch' }[fit]) +
            '</option>').join('') +
          '</select></label></div>';
        html += '<div class="sel-checks">' + check('lockAspect', 'Lock aspect ratio', obj.lockAspect !== false) + '</div>';
      } else {
        html += '<div class="sel-checks">' + check('showDims', 'Show size label', obj.showDims) + '</div>';
      }
    } else if (obj.type === 'polyline') {
      html += '<div class="sel-checks">' + check('closed', 'Closed shape', obj.closed) +
        check('showDims', 'Show length label', obj.showDims) + '</div>';
      html += '<div class="readout"><span>Length</span><strong data-readout="length">' +
        fmtMeasure(pathLengthCm(obj.points, obj.closed), 2) + '</strong></div>';
    } else if (obj.type === 'path') {
      html += '<div class="sel-checks">' + check('showDims', 'Show length label', obj.showDims) + '</div>';
      html += '<div class="readout"><span>Length</span><strong data-readout="length">' +
        fmtMeasure(pathLengthCm(obj.points, false), 2) + '</strong></div>';
    } else if (obj.type === 'text') {
      html += '<div class="sel-heading">Content</div>' +
        '<div class="field"><textarea data-prop="text" spellcheck="false" rows="3">' +
        escapeHtml(obj.text) + '</textarea></div>';
      html += '<div class="field field-split">' + num('rotation', 'Rotation °', objectRotation(obj), { plain: true, noUnit: true, step: '1' }) +
        num('maxWidth', 'Wrap width', obj.maxWidth, { step: '0.5' }) + '</div>';
      html += '<p class="hint">Wrap width 0 = lines only break where you press Enter.</p>';
    }

    if (obj.type === 'image') {
      html += '<div class="readout"><span>Source</span><strong>' +
        (obj.naturalW || '?') + ' × ' + (obj.naturalH || '?') + ' px</strong></div>';
    }

    ui.selectionFields.innerHTML = html;
  }

  function applySelectionProp(obj, prop, rawValue) {
    const value = typeof rawValue === 'number' ? rawValue : parseFloat(rawValue);
    switch (prop) {
      case 'x':
        if (isFinite(value)) obj.x = fromUnit(value);
        break;
      case 'y':
        if (isFinite(value)) obj.y = fromUnit(value);
        break;
      case 'w':
        if (isFinite(value)) {
          const ratio = obj.w > 0 ? obj.h / obj.w : 1;
          obj.w = Math.max(MIN_SIZE_CM, fromUnit(value));
          if (obj.type === 'image' && obj.lockAspect !== false) {
            obj.h = Math.max(MIN_SIZE_CM, obj.w * ratio);
          }
        }
        break;
      case 'h':
        if (isFinite(value)) {
          const ratio = obj.h > 0 ? obj.w / obj.h : 1;
          obj.h = Math.max(MIN_SIZE_CM, fromUnit(value));
          if (obj.type === 'image' && obj.lockAspect !== false) {
            obj.w = Math.max(MIN_SIZE_CM, obj.h * ratio);
          }
        }
        break;
      case 'bx': {
        if (isFinite(value)) translateObject(obj, fromUnit(value) - bbox(obj).x, 0);
        break;
      }
      case 'by': {
        if (isFinite(value)) translateObject(obj, 0, fromUnit(value) - bbox(obj).y);
        break;
      }
      case 'x1':
        if (isFinite(value)) obj.x1 = fromUnit(value);
        break;
      case 'y1':
        if (isFinite(value)) obj.y1 = fromUnit(value);
        break;
      case 'length':
        if (isFinite(value)) lineSetLengthAngle(obj, Math.max(0.01, fromUnit(value)), lineAngleDeg(obj));
        break;
      case 'angle':
        if (isFinite(value)) lineSetLengthAngle(obj, lineLengthCm(obj), normDeg(value));
        break;
      case 'rotation':
        if (isFinite(value)) obj.rotation = normDeg(value);
        break;
      case 'maxWidth':
        if (isFinite(value)) obj.maxWidth = Math.max(0, fromUnit(value));
        break;
      case 'fit':
        obj.fit = ['contain', 'cover', 'fill'].includes(rawValue) ? rawValue : 'contain';
        break;
      case 'closed':
      case 'lockAspect':
      case 'arrowStart':
      case 'arrowEnd':
      case 'showDims':
        obj[prop] = !!rawValue;
        break;
      case 'text':
        obj.text = String(rawValue);
        break;
      default:
        break;
    }

    updateObjectNode(obj);
    renderSelection();
    refreshSelectionValues();
    updateStatusSelection();
    renderLayers();
    commit();
  }

  function refreshSelectionValues() {
    const obj = selectedObject();
    if (!obj) return;
    const setValue = (prop, value) => {
      const input = ui.selectionFields.querySelector('[data-prop="' + prop + '"]');
      if (!input || document.activeElement === input) return;
      if (input.type === 'checkbox') input.checked = !!value;
      else input.value = value;
    };
    const b = bbox(obj);
    if (obj.type === 'line') {
      setValue('x1', fmtInput(obj.x1));
      setValue('y1', fmtInput(obj.y1));
      setValue('length', fmtInput(lineLengthCm(obj)));
      setValue('angle', fmtPlain(lineAngleDeg(obj), 2));
    } else if (obj.type === 'polyline' || obj.type === 'path') {
      setValue('bx', fmtInput(b.x));
      setValue('by', fmtInput(b.y));
    } else {
      setValue('x', fmtInput(obj.x));
      setValue('y', fmtInput(obj.y));
      if (obj.type !== 'text') {
        setValue('w', fmtInput(obj.w));
        setValue('h', fmtInput(obj.h));
      }
      setValue('rotation', fmtPlain(objectRotation(obj), 2));
      if (obj.type === 'text') setValue('maxWidth', fmtInput(obj.maxWidth));
    }
    const readout = ui.selectionFields.querySelector('[data-readout="length"]');
    if (readout) {
      readout.textContent = fmtMeasure(pathLengthCm(obj.points || [], obj.closed), 2);
    }
  }

  function renderLayers() {
    ui.layerCount.textContent = String(state.objects.length);
    ui.layersEmpty.hidden = state.objects.length > 0;
    if (!state.objects.length) {
      ui.layerList.innerHTML = '';
      return;
    }
    const rows = [];
    for (let i = state.objects.length - 1; i >= 0; i--) {
      const obj = state.objects[i];
      const active = obj.id === state.selectedId;
      rows.push(
        '<li class="layer-row' + (active ? ' active' : '') + (obj.hidden ? ' is-hidden' : '') + '" data-id="' + obj.id + '">' +
        '<span class="layer-icon"><svg class="icon"><use href="' + (TYPE_ICONS[obj.type] || '#i-rect') + '"/></svg></span>' +
        '<span class="layer-name">' + escapeHtml(objectSummary(obj)) + '</span>' +
        '<button type="button" class="layer-btn" data-act="visibility" title="' + (obj.hidden ? 'Show' : 'Hide') + '" aria-label="Toggle visibility">' +
        '<svg class="icon"><use href="' + (obj.hidden ? '#i-eye-off' : '#i-eye') + '"/></svg></button>' +
        '<button type="button" class="layer-btn" data-act="lock" title="' + (obj.locked ? 'Unlock' : 'Lock') + '" aria-label="Toggle lock">' +
        '<svg class="icon"><use href="' + (obj.locked ? '#i-lock' : '#i-unlock') + '"/></svg></button>' +
        '</li>'
      );
    }
    ui.layerList.innerHTML = rows.join('');
  }

  function renderAllPanels() {
    syncPaperInputs();
    syncStyleInputs();
    syncTextInputs();
    renderSelectionFields();
    refreshSelectionValues();
    renderLayers();
    updateStatusSelection();
    updateHint();
    syncToolUI();
  }

  /* ================================================================== *
   * 10. Tools & interaction
   * ================================================================== */

  let pendingImagePoint = null;

  function syncToolUI() {
    const tool = state.tool || 'select';
    Array.from(ui.toolbar.querySelectorAll('[data-tool]')).forEach((button) => {
      button.classList.toggle('active', button.dataset.tool === tool);
    });
    ui.page.style.cursor = tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair';
  }

  function setTool(tool) {
    if (tool === 'image') {
      openImagePicker(null);
      return;
    }
    if (gesture && (gesture.kind === 'polyline' || gesture.kind === 'draw' || gesture.kind === 'drawPath')) {
      cancelGesture();
    }
    state.tool = tool;
    if (tool !== 'select') {
      state.selectedId = null;
      renderSelection();
      renderSelectionFields();
      renderLayers();
      updateStatusSelection();
    }
    syncToolUI();

    const tips = {
      select: 'Click an object to select it. Drag to move, use the handles to resize or rotate.',
      line: 'Drag to draw a line. Hold Shift to snap the angle to 15°.',
      rect: 'Drag to draw a rectangle. Hold Shift for a square.',
      ellipse: 'Drag to draw an ellipse. Hold Shift for a circle.',
      polyline: 'Click to add points. Click the first point or press Enter to finish.',
      path: 'Drag to draw freehand.',
      text: 'Click where the text should start, then type in the panel.'
    };
    if (tips[tool]) setStatus(tips[tool]);
  }

  function pointFromEvent(event) {
    const dims = paperDims();
    const rect = ui.page.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: ((event.clientX - rect.left) / rect.width) * dims.w,
      y: ((event.clientY - rect.top) / rect.height) * dims.h
    };
  }

  function clippedPoint(event) {
    const dims = paperDims();
    const point = pointFromEvent(event);
    return {
      x: clamp(point.x, 0, dims.w),
      y: clamp(point.y, 0, dims.h)
    };
  }

  function capturePointer(event) {
    try { ui.paperSvg.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
  }

  function releasePointer(event) {
    try { ui.paperSvg.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
  }

  function newBase(type, props) {
    return Object.assign({
      id: uid(),
      type,
      hidden: false,
      locked: false,
      opacity: state.style.opacity == null ? 100 : state.style.opacity,
      showDims: true,
      rotation: 0,
      style: deepClone(state.style)
    }, props);
  }

  function showTip(event, text) {
    if (!event) return;
    ui.measureTip.hidden = false;
    ui.measureTip.textContent = text;
    ui.measureTip.style.left = event.clientX + 'px';
    ui.measureTip.style.top = event.clientY + 'px';
  }

  function hideTip() {
    ui.measureTip.hidden = true;
  }

  function refreshDrawSelection() {
    renderObjects();
    renderSelection();
    updateStatusSelection();
  }

  function startDrawing(event) {
    const point = clippedPoint(event);
    const tool = state.tool;
    let obj = null;

    if (tool === 'line') {
      const start = { x: snapValue(point.x), y: snapValue(point.y) };
      obj = newBase('line', {
        x1: start.x, y1: start.y, x2: start.x, y2: start.y,
        arrowStart: false, arrowEnd: false
      });
      gesture = { kind: 'draw', sub: 'line', obj, start };
    } else if (tool === 'rect' || tool === 'ellipse') {
      const start = { x: snapValue(point.x), y: snapValue(point.y) };
      obj = newBase(tool, { x: start.x, y: start.y, w: 0, h: 0 });
      gesture = { kind: 'draw', sub: tool, obj, start };
    } else if (tool === 'polyline') {
      const start = [snapValue(point.x), snapValue(point.y)];
      obj = newBase('polyline', { points: [start], closed: false });
      gesture = { kind: 'polyline', obj, cursor: { x: start[0], y: start[1] } };
      state.selectedId = obj.id;
      state.objects.push(obj);
      refreshDrawSelection();
      renderSelectionFields();
      capturePointer(event);
      showTip(event, 'Click to add points · Enter to finish');
      event.preventDefault();
      return;
    } else if (tool === 'path') {
      obj = newBase('path', { points: [[point.x, point.y]], closed: false });
      gesture = { kind: 'drawPath', obj };
    }

    if (!obj) return;
    state.objects.push(obj);
    state.selectedId = obj.id;
    refreshDrawSelection();
    renderSelectionFields();
    capturePointer(event);
    event.preventDefault();
  }

  function updateDrawing(event) {
    if (!gesture || !gesture.obj) return;
    const point = clippedPoint(event);
    const obj = gesture.obj;

    if (gesture.kind === 'drawPath') {
      const last = obj.points[obj.points.length - 1];
      if (!last || dist(last[0], last[1], point.x, point.y) > 0.018) {
        obj.points.push([point.x, point.y]);
        updateObjectNode(obj);
        updateStatusSelection();
      }
      return;
    }

    if (gesture.sub === 'line') {
      let end = { x: snapValue(point.x), y: snapValue(point.y) };
      if (event.shiftKey) {
        const dx = point.x - gesture.start.x;
        const dy = point.y - gesture.start.y;
        const length = Math.hypot(dx, dy);
        const step = Math.PI / 12;
        const angle = Math.round(Math.atan2(dy, dx) / step) * step;
        end = {
          x: clamp(gesture.start.x + Math.cos(angle) * length, 0, paperDims().w),
          y: clamp(gesture.start.y + Math.sin(angle) * length, 0, paperDims().h)
        };
      }
      obj.x2 = end.x;
      obj.y2 = end.y;
      updateObjectNode(obj);
      renderSelection();
      updateStatusSelection();
      showTip(event, fmtMeasure(lineLengthCm(obj), 2) + ' · ' + fmtPlain(lineAngleDeg(obj), 1) + '°');
      return;
    }

    let dx = snapValue(point.x) - gesture.start.x;
    let dy = snapValue(point.y) - gesture.start.y;
    if (event.shiftKey) {
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      dx = (dx < 0 ? -1 : 1) * size;
      dy = (dy < 0 ? -1 : 1) * size;
    }
    obj.x = Math.min(gesture.start.x, gesture.start.x + dx);
    obj.y = Math.min(gesture.start.y, gesture.start.y + dy);
    obj.w = Math.abs(dx);
    obj.h = Math.abs(dy);
    if (obj.w < 0.05) obj.w = 0.05;
    if (obj.h < 0.05) obj.h = 0.05;
    updateObjectNode(obj);
    renderSelection();
    updateStatusSelection();
    const type = obj.type === 'rect' ? 'Rectangle' : 'Ellipse';
    showTip(event, type + ' · ' + fmtMeasure(obj.w, 2) + ' × ' + fmtMeasure(obj.h, 2));
  }

  function finishDrawing() {
    if (!gesture) return;
    const obj = gesture.obj;
    let valid = true;
    let message = '';

    if (obj.type === 'line') {
      valid = lineLengthCm(obj) >= 0.08;
      message = 'Line ' + fmtMeasure(lineLengthCm(obj), 2);
    } else if (obj.type === 'rect' || obj.type === 'ellipse') {
      valid = obj.w >= 0.08 && obj.h >= 0.08;
      message = typeLabel(obj) + ' ' + fmtMeasure(obj.w, 2) + ' × ' + fmtMeasure(obj.h, 2);
    } else if (obj.type === 'path') {
      valid = obj.points.length >= 2;
      message = 'Freehand ' + fmtMeasure(pathLengthCm(obj.points, false), 2);
    }

    const index = state.objects.indexOf(obj);
    if (!valid && index >= 0) {
      state.objects.splice(index, 1);
      state.selectedId = null;
    } else if (valid) {
      state.selectedId = obj.id;
    }

    gesture = null;
    hideTip();
    renderObjects();
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    renderLayers();
    updateStatusSelection();
    if (valid) {
      commit();
      setStatus(message + ' added');
    }
    setTool('select');
  }

  function addPolylinePoint(event) {
    if (!gesture || gesture.kind !== 'polyline') return;
    const point = clippedPoint(event);
    const p = [snapValue(point.x), snapValue(point.y)];
    const pts = gesture.obj.points;
    if (pts.length >= 3) {
      const first = pts[0];
      if (dist(p[0], p[1], first[0], first[1]) < 0.22) {
        finishPolyline(true);
        return;
      }
    }
    const last = pts[pts.length - 1];
    if (last && dist(p[0], p[1], last[0], last[1]) < 0.02) return;
    pts.push(p);
    gesture.cursor = { x: p[0], y: p[1] };
    renderObjects();
    renderSelection();
    updateStatusSelection();
    showTip(event, pts.length + ' points · ' + fmtMeasure(pathLengthCm(pts, false), 2));
    capturePointer(event);
    event.preventDefault();
  }

  function finishPolyline(closed) {
    if (!gesture || gesture.kind !== 'polyline') return;
    const obj = gesture.obj;
    const clean = [];
    obj.points.forEach((p) => {
      const last = clean[clean.length - 1];
      if (!last || dist(p[0], p[1], last[0], last[1]) > 0.02) clean.push(p);
    });
    obj.points = clean;
    const valid = clean.length >= 2;
    if (!valid) {
      const index = state.objects.indexOf(obj);
      if (index >= 0) state.objects.splice(index, 1);
      state.selectedId = null;
    } else {
      obj.closed = !!closed;
      state.selectedId = obj.id;
    }
    gesture = null;
    hideTip();
    renderObjects();
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    renderLayers();
    updateStatusSelection();
    if (valid) {
      commit();
      setStatus('Polyline added · ' + fmtMeasure(pathLengthCm(obj.points, obj.closed), 2));
    }
    setTool('select');
  }

  function cancelGesture() {
    if (!gesture) return;
    const obj = gesture.obj;
    if (obj) {
      const index = state.objects.indexOf(obj);
      if (index >= 0) state.objects.splice(index, 1);
      if (state.selectedId === obj.id) state.selectedId = null;
    }
    gesture = null;
    hideTip();
    renderObjects();
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    renderLayers();
    updateStatusSelection();
  }

  function applyResize(obj, dir, pointer, geom, lockAspect) {
    const rot = geom.rotation || 0;
    const a = deg2rad(rot);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const cx0 = geom.x + geom.w / 2;
    const cy0 = geom.y + geom.h / 2;
    const dx = pointer.x - cx0;
    const dy = pointer.y - cy0;
    const lx = cos * dx + sin * dy + geom.w / 2;
    const ly = -sin * dx + cos * dy + geom.h / 2;

    let left = 0, top = 0, right = geom.w, bottom = geom.h;
    if (dir.includes('w')) left = Math.min(lx, right - MIN_SIZE_CM);
    if (dir.includes('e')) right = Math.max(lx, left + MIN_SIZE_CM);
    if (dir.includes('n')) top = Math.min(ly, bottom - MIN_SIZE_CM);
    if (dir.includes('s')) bottom = Math.max(ly, top + MIN_SIZE_CM);

    if (lockAspect) {
      const ratio = geom.w / geom.h;
      const isCorner = dir.length === 2;
      if (isCorner) {
        let w = right - left;
        let h = bottom - top;
        if (w / h > ratio) w = h * ratio;
        else h = w / ratio;
        const anchorX = dir.includes('w') ? geom.w : 0;
        const anchorY = dir.includes('n') ? geom.h : 0;
        if (dir.includes('w')) { left = anchorX - w; right = anchorX; } else { left = anchorX; right = anchorX + w; }
        if (dir.includes('n')) { top = anchorY - h; bottom = anchorY; } else { top = anchorY; bottom = anchorY + h; }
      } else if (dir === 'e' || dir === 'w') {
        const w = right - left;
        const h = w / ratio;
        top = geom.h / 2 - h / 2;
        bottom = top + h;
        if (dir === 'w') { right = geom.w; left = geom.w - w; } else { left = 0; right = w; }
      } else {
        const h = bottom - top;
        const w = h * ratio;
        left = geom.w / 2 - w / 2;
        right = left + w;
        if (dir === 'n') { bottom = geom.h; top = geom.h - h; } else { top = 0; bottom = h; }
      }
    }

    const w = Math.max(MIN_SIZE_CM, right - left);
    const h = Math.max(MIN_SIZE_CM, bottom - top);
    const ncX = (left + right) / 2;
    const ncY = (top + bottom) / 2;
    const ldx = ncX - geom.w / 2;
    const ldy = ncY - geom.h / 2;
    obj.x = cx0 + cos * ldx - sin * ldy - w / 2;
    obj.y = cy0 + sin * ldx + cos * ldy - h / 2;
    obj.w = w;
    obj.h = h;
  }

  function beginHandleGesture(obj, dir, event) {
    selectObject(obj.id);
    const b = bbox(obj);
    const center = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const raw = pointFromEvent(event);

    if (dir === 'rotate') {
      gesture = {
        kind: 'rotate',
        obj,
        center,
        startAngle: (Math.atan2(raw.y - center.y, raw.x - center.x) * 180) / Math.PI,
        startRotation: objectRotation(obj)
      };
    } else if (obj.type === 'line' && (dir === 'start' || dir === 'end')) {
      gesture = { kind: 'vertex', obj, which: dir };
    } else if (obj.type === 'line' && dir === 'mid') {
      gesture = { kind: 'move', obj, start: raw, appliedDx: 0, appliedDy: 0, geomX: b.x, geomY: b.y };
    } else if (dir.startsWith('v:')) {
      gesture = { kind: 'vertex', obj, index: parseInt(dir.slice(2), 10) };
    } else {
      gesture = {
        kind: 'resize',
        obj,
        dir,
        geom: { x: b.x, y: b.y, w: b.w, h: b.h, rotation: objectRotation(obj) },
        lockAspect: obj.type === 'image' && obj.lockAspect !== false
      };
    }
    capturePointer(event);
    event.preventDefault();
  }

  function beginMove(obj, event) {
    const b = bbox(obj);
    gesture = {
      kind: 'move',
      obj,
      start: pointFromEvent(event),
      appliedDx: 0,
      appliedDy: 0,
      geomX: b.x,
      geomY: b.y
    };
    capturePointer(event);
    event.preventDefault();
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (gesture && gesture.kind === 'polyline') {
      addPolylinePoint(event);
      return;
    }
    if (gesture) return;

    const handleEl = event.target.closest('[data-handle]');
    if (handleEl) {
      const obj = getObject(handleEl.dataset.id);
      if (obj) {
        if (obj.locked) {
          selectObject(obj.id);
          event.preventDefault();
          return;
        }
        beginHandleGesture(obj, handleEl.dataset.handle, event);
        return;
      }
    }

    const objEl = event.target.closest('.obj');
    if (objEl && state.tool === 'select') {
      const obj = getObject(objEl.dataset.id);
      if (obj) {
        selectObject(obj.id);
        if (!obj.locked) beginMove(obj, event);
        event.preventDefault();
        return;
      }
    }

    if (state.tool === 'select') {
      selectObject(null);
      hideTip();
      return;
    }
    if (state.tool === 'text') {
      createTextAt(clippedPoint(event));
      event.preventDefault();
      return;
    }
    if (state.tool === 'image') {
      openImagePicker(clippedPoint(event));
      return;
    }
    startDrawing(event);
  }

  function doMove(g, event, raw) {
    const obj = g.obj;
    let dx = raw.x - g.start.x;
    let dy = raw.y - g.start.y;
    if (state.snap.enabled) {
      dx = snapValue(g.geomX + dx) - g.geomX;
      dy = snapValue(g.geomY + dy) - g.geomY;
    }
    translateObject(obj, dx - g.appliedDx, dy - g.appliedDy);
    g.appliedDx = dx;
    g.appliedDy = dy;

    const dims = paperDims();
    const b = bbox(obj);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    if (cx < 0) translateObject(obj, -cx, 0);
    if (cx > dims.w) translateObject(obj, dims.w - cx, 0);
    if (cy < 0) translateObject(obj, 0, -cy);
    if (cy > dims.h) translateObject(obj, 0, dims.h - cy);

    updateObjectNode(obj);
    renderSelection();
    refreshSelectionValues();
    updateStatusSelection();
    const bb = bbox(obj);
    showTip(event, fmtMeasure(bb.x, 2) + ', ' + fmtMeasure(bb.y, 2));
  }

  function doResize(g, event, raw) {
    const obj = g.obj;
    let pointer = raw;
    if (state.snap.enabled && !objectRotation(obj)) {
      pointer = { x: snapValue(raw.x), y: snapValue(raw.y) };
    }
    applyResize(obj, g.dir, pointer, g.geom, g.lockAspect);
    updateObjectNode(obj);
    renderSelection();
    refreshSelectionValues();
    updateStatusSelection();
    showTip(event, fmtMeasure(obj.w, 2) + ' × ' + fmtMeasure(obj.h, 2));
  }

  function doRotate(g, event, raw) {
    const obj = g.obj;
    const angle = (Math.atan2(raw.y - g.center.y, raw.x - g.center.x) * 180) / Math.PI;
    let rotation = g.startRotation + (angle - g.startAngle);
    if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
    obj.rotation = normDeg(rotation);
    updateObjectNode(obj);
    renderSelection();
    refreshSelectionValues();
    updateStatusSelection();
    showTip(event, fmtPlain(obj.rotation, 1) + '°');
  }

  function doVertex(g, event, raw) {
    const obj = g.obj;
    if (obj.type === 'line') {
      if (g.which === 'start') {
        obj.x1 = snapValue(raw.x); obj.y1 = snapValue(raw.y);
      } else {
        obj.x2 = snapValue(raw.x); obj.y2 = snapValue(raw.y);
      }
      showTip(event, fmtMeasure(lineLengthCm(obj), 2) + ' · ' + fmtPlain(lineAngleDeg(obj), 1) + '°');
    } else if (obj.type === 'polyline' && Number.isInteger(g.index)) {
      const p = obj.points[g.index];
      if (p) {
        p[0] = snapValue(raw.x);
        p[1] = snapValue(raw.y);
        showTip(event, 'Point ' + (g.index + 1) + ' · ' + fmtMeasure(pathLengthCm(obj.points, obj.closed), 2));
      }
    }
    updateObjectNode(obj);
    renderSelection();
    refreshSelectionValues();
    updateStatusSelection();
  }

  function onPointerMove(event) {
    const raw = pointFromEvent(event);
    const dims = paperDims();
    if (!gesture) {
      ui.statusPos.textContent = fmtMeasure(clamp(raw.x, 0, dims.w), 1) + ', ' + fmtMeasure(clamp(raw.y, 0, dims.h), 1);
      return;
    }
    ui.statusPos.textContent = fmtMeasure(clamp(raw.x, 0, dims.w), 1) + ', ' + fmtMeasure(clamp(raw.y, 0, dims.h), 1);

    if (gesture.kind === 'polyline') {
      gesture.cursor = { x: clamp(raw.x, 0, dims.w), y: clamp(raw.y, 0, dims.h) };
      renderSelection();
      const pts = gesture.obj ? gesture.obj.points : [];
      showTip(event, pts.length + ' points · ' + fmtMeasure(pathLengthCm(pts, false), 2));
      return;
    }

    if (gesture.kind === 'draw' || gesture.kind === 'drawPath') {
      updateDrawing(event);
      return;
    }
    if (gesture.kind === 'move') { doMove(gesture, event, raw); return; }
    if (gesture.kind === 'resize') { doResize(gesture, event, raw); return; }
    if (gesture.kind === 'rotate') { doRotate(gesture, event, raw); return; }
    if (gesture.kind === 'vertex') { doVertex(gesture, event, raw); }
  }

  function onPointerUp(event) {
    if (!gesture) return;
    if (gesture.kind === 'polyline') {
      releasePointer(event);
      return;
    }
    if (gesture.kind === 'draw' || gesture.kind === 'drawPath') {
      finishDrawing();
    } else {
      gesture = null;
      hideTip();
      renderSelection();
      refreshSelectionValues();
      updateStatusSelection();
      renderLayers();
      commit();
    }
    releasePointer(event);
  }

  function onDoubleClick() {
    if (gesture && gesture.kind === 'polyline') finishPolyline(false);
  }

  function createTextAt(point) {
    const t = state.textStyle;
    const obj = newBase('text', {
      x: snapValue(point.x),
      y: snapValue(point.y),
      text: 'Text',
      fontSize: t.fontSize,
      fontFamily: t.fontFamily,
      color: t.color,
      align: t.align,
      maxWidth: 0
    });
    addObject(obj, 'Text added — edit the content in the panel');
    setTool('select');
    requestAnimationFrame(() => {
      const textarea = ui.selectionFields.querySelector('[data-prop="text"]');
      if (textarea) {
        textarea.focus();
        textarea.select();
      }
    });
  }

  function openImagePicker(point) {
    pendingImagePoint = point ? { x: point.x, y: point.y } : null;
    if (!ui.imageUpload) return;
    ui.imageUpload.value = '';
    ui.imageUpload.click();
  }

  function loadImageFromSrc(src) {
    if (imageCache.has(src)) return Promise.resolve(imageCache.get(src));
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        imageCache.set(src, image);
        resolve(image);
      };
      image.onerror = () => reject(new Error('Image failed to load'));
      image.src = src;
    });
  }

  function optimizeImage(image, mime) {
    const maxSide = 2400;
    const iw = image.naturalWidth || 1;
    const ih = image.naturalHeight || 1;
    const scale = Math.min(1, maxSide / Math.max(iw, ih));
    const srcLength = (image.currentSrc || image.src || '').length;
    if (scale >= 1 && srcLength < 900000) {
      return { src: image.src, w: iw, h: ih };
    }
    const cw = Math.max(1, Math.round(iw * scale));
    const ch = Math.max(1, Math.round(ih * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    const isPng = mime === 'image/png' && cw * ch < 4000000;
    if (!isPng) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
    }
    ctx.drawImage(image, 0, 0, cw, ch);
    return {
      src: canvas.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.9),
      w: cw,
      h: ch
    };
  }

  function addImageFiles(files) {
    const list = Array.from(files || []).filter((file) => file.type && file.type.startsWith('image/'));
    if (!list.length) {
      setStatus('No image files were found');
      return;
    }
    let index = 0;
    list.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const src = event.target.result;
        loadImageFromSrc(src).then((image) => {
          const optimized = optimizeImage(image, file.type);
          placeImage(optimized.src, optimized.w, optimized.h, file.name, index);
          index += 1;
        }).catch(() => setStatus('Could not read ' + file.name));
      };
      reader.readAsDataURL(file);
    });
  }

  function placeImage(src, naturalW, naturalH, name, index) {
    const dims = paperDims();
    const margin = Math.max(state.paper.margin, 0.3);
    const maxW = Math.max(1, dims.w - margin * 2);
    const maxH = Math.max(1, dims.h - margin * 2);
    const ratio = naturalW && naturalH ? naturalH / naturalW : 1;

    let width = Math.min(8, maxW);
    let height = width * ratio;
    if (height > maxH) {
      height = maxH;
      width = height / ratio;
    }

    let x;
    let y;
    if (pendingImagePoint) {
      x = pendingImagePoint.x - width / 2;
      y = pendingImagePoint.y - height / 2;
      pendingImagePoint = null;
    } else {
      const cascade = index * 0.45;
      x = (dims.w - width) / 2 + cascade;
      y = (dims.h - height) / 2 + cascade;
    }
    x = clamp(x, 0, Math.max(0, dims.w - width));
    y = clamp(y, 0, Math.max(0, dims.h - height));

    const obj = newBase('image', {
      x, y, w: width, h: height,
      rotation: 0,
      src,
      name: name || 'Image',
      fit: 'contain',
      lockAspect: true,
      naturalW,
      naturalH
    });
    addObject(obj, 'Image placed — set its real size in the panel');
    setTool('select');
  }

  function loadExample() {
    const dims = paperDims();
    const s = Math.min(dims.w / 21, dims.h / 29.7);
    const ox = (dims.w - 21 * s) / 2;
    const oy = (dims.h - 29.7 * s) / 2;
    const X = (v) => ox + v * s;
    const Y = (v) => oy + v * s;
    const L = (v) => v * s;

    const baseStyle = (overrides) => Object.assign({
      stroke: '#111827', strokeWidth: 0.4, dash: 'solid',
      fill: 'none', fillOpacity: 35, opacity: 100
    }, overrides || {});

    const objects = [];

    objects.push(newBase('rect', {
      x: X(2.5), y: Y(3.2), w: L(7), h: L(4.4),
      style: baseStyle({ stroke: '#2563eb', strokeWidth: 0.55, fill: '#dbeafe', fillOpacity: 45 })
    }));
    objects.push(newBase('ellipse', {
      x: X(12), y: Y(3.2), w: L(6), h: L(6),
      style: baseStyle({ stroke: '#dc2626', strokeWidth: 0.55 })
    }));
    objects.push(newBase('line', {
      x1: X(3), y1: Y(11), x2: X(10), y2: Y(11),
      arrowEnd: true,
      style: baseStyle({ strokeWidth: 0.5 })
    }));
    objects.push(newBase('line', {
      x1: X(3), y1: Y(13), x2: X(10), y2: Y(16.5),
      arrowEnd: true,
      style: baseStyle({ stroke: '#0f766e', strokeWidth: 0.5 })
    }));
    objects.push(newBase('polyline', {
      points: [[X(12), Y(11.5)], [X(14), Y(14)], [X(16), Y(11.5)], [X(18), Y(14)]],
      showDims: false,
      style: baseStyle({ stroke: '#7c3aed', strokeWidth: 0.7 })
    }));

    const squiggle = [];
    for (let i = 0; i <= 48; i++) {
      const x = 12 + (i / 48) * 6;
      squiggle.push([X(x), Y(17.4 + Math.sin(i / 4) * 0.75)]);
    }
    objects.push(newBase('path', {
      points: squiggle,
      showDims: false,
      style: baseStyle({ stroke: '#ea580c', strokeWidth: 0.6 })
    }));

    const label = newBase('text', {
      x: X(3), y: Y(19.4), text: 'Print at 100%',
      fontFamily: 'helvetica', fontSize: 7, align: 'left', color: '#111827', maxWidth: L(14)
    });
    objects.push(label);
    const caption = newBase('text', {
      x: X(3), y: Y(20.9), text: 'Real-size drawing · lines and labels are in centimetres',
      fontFamily: 'helvetica', fontSize: 3.6, align: 'left', color: '#475569', maxWidth: L(15)
    });
    objects.push(caption);

    state.objects = objects;
    state.selectedId = null;
    hintDismissed = true;
    renderObjects();
    renderSelection();
    renderSelectionFields();
    syncStyleInputs();
    renderLayers();
    updateStatusSelection();
    updateHint();
    commit();
    setStatus('Example loaded — edit it, or start a new document');
  }

  /* ================================================================== *
   * 11. Keyboard
   * ================================================================== */

  function isTypingTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function onKeyDown(event) {
    const typing = isTypingTarget(document.activeElement);

    if (event.key === 'Escape') {
      if (typing) {
        document.activeElement.blur();
        return;
      }
      if (gesture) {
        cancelGesture();
        setTool('select');
      } else {
        selectObject(null);
      }
      return;
    }

    if (gesture && gesture.kind === 'polyline') {
      if (event.key === 'Enter') {
        event.preventDefault();
        finishPolyline(false);
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        if (gesture.obj.points.length > 1) {
          gesture.obj.points.pop();
          renderObjects();
          renderSelection();
          updateStatusSelection();
        }
        return;
      }
    }

    if (typing) return;
    if (gesture) return;

    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const lower = key.toLowerCase();

    if (mod) {
      if (lower === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
        return;
      }
      if (lower === 'y') { event.preventDefault(); redo(); return; }
      if (lower === 'd') { event.preventDefault(); duplicateSelected(); return; }
      if (lower === 's') { event.preventDefault(); saveProjectFile(); return; }
      if (lower === 'p') { event.preventDefault(); printPage(); return; }
      if (lower === '0') { event.preventDefault(); fitPage(); return; }
      if (key === '=' || key === '+') { event.preventDefault(); zoomBy(1.2); return; }
      if (key === '-') { event.preventDefault(); zoomBy(1 / 1.2); return; }
      return;
    }

    if (lower === 'v') { setTool('select'); return; }
    if (lower === 'l') { setTool('line'); return; }
    if (lower === 'r') { setTool('rect'); return; }
    if (lower === 'e') { setTool('ellipse'); return; }
    if (lower === 'p') { setTool('polyline'); return; }
    if (lower === 'f') { setTool('path'); return; }
    if (lower === 't') { setTool('text'); return; }
    if (lower === 'i') { openImagePicker(null); return; }
    if (lower === 'g') {
      state.snap.enabled = !state.snap.enabled;
      ui.snapToggle.checked = state.snap.enabled;
      autosave();
      setStatus(state.snap.enabled ? 'Snap to grid on' : 'Snap to grid off');
      return;
    }

    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      deleteSelected();
      return;
    }
    if (key === '[') { event.preventDefault(); reorderSelected('backward'); return; }
    if (key === ']') { event.preventDefault(); reorderSelected('forward'); return; }

    const nudge = (state.snap.enabled ? state.snap.step : 0.1) * (event.shiftKey ? 10 : 1);
    if (key === 'ArrowLeft') { event.preventDefault(); nudgeSelected(-nudge, 0); return; }
    if (key === 'ArrowRight') { event.preventDefault(); nudgeSelected(nudge, 0); return; }
    if (key === 'ArrowUp') { event.preventDefault(); nudgeSelected(0, -nudge); return; }
    if (key === 'ArrowDown') { event.preventDefault(); nudgeSelected(0, nudge); return; }
  }

  /* ================================================================== *
   * 12. Export — PDF, SVG, PNG, project files
   * ================================================================== */

  function pdfColor(style) {
    const [r, g, b] = hexToRgb(style.stroke || '#111827');
    return [r, g, b];
  }

  function pdfFillColor(style) {
    return hexToRgb(style.fill || '#000000');
  }

  function pdfDash(style) {
    return (DASH_PATTERNS[style.dash] || DASH_PATTERNS.solid).slice();
  }

  function pdfStrokeWidth(style) {
    return Math.max(0.02, style.strokeWidth == null ? 0.4 : Number(style.strokeWidth) || 0.4);
  }

  function pdfPaintFill(doc, style, paint) {
    if (!style.fill || style.fill === 'none') return;
    const alpha = clamp((style.fillOpacity == null ? 35 : style.fillOpacity) / 100, 0, 1);
    if (alpha <= 0) return;
    const [r, g, b] = pdfFillColor(style);
    doc.setFillColor(r, g, b);
    if (alpha < 1) {
      doc.saveGraphicsState();
      doc.setGState(new doc.GState({ opacity: alpha }));
      paint();
      doc.restoreGraphicsState();
    } else {
      paint();
    }
  }

  function pdfPaintStroke(doc, style, paint) {
    if (style.stroke === 'none') return;
    const [r, g, b] = pdfColor(style);
    doc.setDrawColor(r, g, b);
    doc.setLineWidth(pdfStrokeWidth(style));
    doc.setLineDash(pdfDash(style), 0);
    paint();
  }

  function pdfRectPath(doc, x, y, w, h) {
    doc.rect(x, y, w, h, 'F');
  }

  function pdfRectStroke(doc, x, y, w, h) {
    doc.rect(x, y, w, h, 'S');
  }

  function pdfPolygonPath(doc, points, closed) {
    if (!points.length) return;
    doc.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) doc.lineTo(points[i][0], points[i][1]);
    if (closed) doc.close();
  }

  function rotatedCorners(x, y, w, h, rot) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const pts = [
      [x, y], [x + w, y], [x + w, y + h], [x, y + h]
    ];
    return pts.map((p) => {
      const r = rotatePoint(p[0], p[1], cx, cy, rot);
      return [r.x, r.y];
    });
  }

  function drawRectPdf(doc, obj) {
    const x = obj.x * MM_PER_CM;
    const y = obj.y * MM_PER_CM;
    const w = obj.w * MM_PER_CM;
    const h = obj.h * MM_PER_CM;
    const rot = objectRotation(obj);
    const style = obj.style;

    if (!rot) {
      pdfPaintFill(doc, style, () => pdfRectPath(doc, x, y, w, h));
      pdfPaintStroke(doc, style, () => pdfRectStroke(doc, x, y, w, h));
      return;
    }

    const pts = rotatedCorners(x, y, w, h, rot);
    pdfPaintFill(doc, style, () => {
      pdfPolygonPath(doc, pts, true);
      doc.fill();
    });
    pdfPaintStroke(doc, style, () => {
      pdfPolygonPath(doc, pts, true);
      doc.stroke();
    });
  }

  function ellipsePoints(obj, segments) {
    const cx = (obj.x + obj.w / 2) * MM_PER_CM;
    const cy = (obj.y + obj.h / 2) * MM_PER_CM;
    const rx = (obj.w / 2) * MM_PER_CM;
    const ry = (obj.h / 2) * MM_PER_CM;
    const rot = objectRotation(obj);
    const n = segments || 128;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const p = rotatePoint(cx + rx * Math.cos(a), cy + ry * Math.sin(a), cx, cy, rot);
      pts.push([p.x, p.y]);
    }
    return pts;
  }

  function drawEllipsePdf(doc, obj) {
    const style = obj.style;
    const rot = objectRotation(obj);
    if (!rot) {
      const cx = (obj.x + obj.w / 2) * MM_PER_CM;
      const cy = (obj.y + obj.h / 2) * MM_PER_CM;
      const rx = (obj.w / 2) * MM_PER_CM;
      const ry = (obj.h / 2) * MM_PER_CM;
      pdfPaintFill(doc, style, () => doc.ellipse(cx, cy, rx, ry, 'F'));
      pdfPaintStroke(doc, style, () => doc.ellipse(cx, cy, rx, ry, 'S'));
      return;
    }
    const pts = ellipsePoints(obj, 160);
    pdfPaintFill(doc, style, () => {
      pdfPolygonPath(doc, pts, true);
      doc.fill();
    });
    pdfPaintStroke(doc, style, () => {
      pdfPolygonPath(doc, pts, true);
      doc.stroke();
    });
  }

  function drawLinePdf(doc, obj) {
    const style = obj.style;
    const x1 = obj.x1 * MM_PER_CM;
    const y1 = obj.y1 * MM_PER_CM;
    const x2 = obj.x2 * MM_PER_CM;
    const y2 = obj.y2 * MM_PER_CM;

    pdfPaintStroke(doc, style, () => doc.line(x1, y1, x2, y2));

    if (obj.arrowStart || obj.arrowEnd) {
      const [r, g, b] = hexToRgb(style.stroke === 'none' ? '#111827' : (style.stroke || '#111827'));
      doc.setFillColor(r, g, b);
      doc.setLineDash([], 0);
      if (obj.arrowEnd) drawArrowPdf(doc, obj.x1, obj.y1, obj.x2, obj.y2, style);
      if (obj.arrowStart) drawArrowPdf(doc, obj.x2, obj.y2, obj.x1, obj.y1, style);
    }
  }

  function drawArrowPdf(doc, x1, y1, x2, y2, style) {
    const length = dist(x1, y1, x2, y2);
    if (length < 0.02) return;
    const size = Math.min(arrowSizeCm(style), length * 0.6);
    const ux = (x2 - x1) / length;
    const uy = (y2 - y1) / length;
    const bx = x2 - ux * size;
    const by = y2 - uy * size;
    const px = -uy * size * 0.42;
    const py = ux * size * 0.42;
    const pts = [
      [x2 * MM_PER_CM, y2 * MM_PER_CM],
      [(bx + px) * MM_PER_CM, (by + py) * MM_PER_CM],
      [(bx - px) * MM_PER_CM, (by - py) * MM_PER_CM]
    ];
    pdfPolygonPath(doc, pts, true);
    doc.fill();
  }

  function pdfSmoothPath(doc, points, closed) {
    const p = points.map((pt) => [pt[0] * MM_PER_CM, pt[1] * MM_PER_CM]);
    if (!p.length) return;
    let cx = p[0][0];
    let cy = p[0][1];
    doc.moveTo(cx, cy);
    if (p.length === 2) {
      doc.lineTo(p[1][0], p[1][1]);
    } else {
      for (let i = 1; i < p.length - 1; i++) {
        const midX = (p[i][0] + p[i + 1][0]) / 2;
        const midY = (p[i][1] + p[i + 1][1]) / 2;
        const c1x = cx + (2 / 3) * (p[i][0] - cx);
        const c1y = cy + (2 / 3) * (p[i][1] - cy);
        const c2x = midX + (2 / 3) * (p[i][0] - midX);
        const c2y = midY + (2 / 3) * (p[i][1] - midY);
        doc.curveTo(c1x, c1y, c2x, c2y, midX, midY);
        cx = midX;
        cy = midY;
      }
      const last = p[p.length - 1];
      doc.lineTo(last[0], last[1]);
    }
    if (closed) doc.close();
  }

  function drawPolyPdf(doc, obj) {
    const style = obj.style;
    const pts = (obj.points || []).map((p) => [p[0] * MM_PER_CM, p[1] * MM_PER_CM]);
    if (pts.length < 2) return;
    pdfPaintFill(doc, style, () => {
      pdfPolygonPath(doc, pts, true);
      doc.fill();
    });
    pdfPaintStroke(doc, style, () => {
      if (obj.type === 'path') pdfSmoothPath(doc, obj.points || [], !!obj.closed);
      else pdfPolygonPath(doc, pts, !!obj.closed);
      doc.stroke();
    });
  }

  function drawTextPdf(doc, obj) {
    const metrics = textMetrics(obj);
    const rotation = objectRotation(obj);
    const a = deg2rad(rotation);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const blockW = metrics.widthCm * MM_PER_CM;
    const blockH = metrics.heightCm * MM_PER_CM;
    const cx = (obj.x + metrics.widthCm / 2) * MM_PER_CM;
    const cy = (obj.y + metrics.heightCm / 2) * MM_PER_CM;

    doc.setFont(PDF_FONTS[obj.fontFamily] || 'helvetica', 'normal');
    doc.setFontSize((metrics.fontSizeMm * 72) / 25.4);
    const [r, g, b] = hexToRgb(obj.color || '#111827');
    doc.setTextColor(r, g, b);
    doc.setLineDash([], 0);
    const align = obj.align || 'left';

    metrics.lines.forEach((line, index) => {
      const localX = align === 'center' ? blockW / 2 : align === 'right' ? blockW : 0;
      const localY = ((metrics.fontSizePx * 0.8 + index * metrics.lineHeightPx) / PX_PER_CM) * MM_PER_CM;
      const dx = localX - blockW / 2;
      const dy = localY - blockH / 2;
      const x = cx + cos * dx - sin * dy;
      const y = cy + sin * dx + cos * dy;
      const options = { align };
      if (rotation) options.angle = -rotation;
      doc.text(line || '', x, y, options);
    });
  }

  async function imageRaster(obj) {
    const image = await loadImageFromSrc(obj.src);
    const rotation = objectRotation(obj);
    const bboxW = Math.max(0.05, obj.w);
    const bboxH = Math.max(0.05, obj.h);

    let ppcm = Math.min(300 / 2.54, Math.sqrt(12000000 / (bboxW * bboxH)));
    if (rotation) ppcm *= 0.8;
    ppcm = Math.max(ppcm, 15);

    const cw = Math.max(1, Math.round(bboxW * ppcm));
    const ch = Math.max(1, Math.round(bboxH * ppcm));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    const iw = image.naturalWidth || cw;
    const ih = image.naturalHeight || ch;
    const fit = obj.fit || 'contain';
    if (fit === 'fill') {
      ctx.drawImage(image, 0, 0, cw, ch);
    } else {
      const scale = fit === 'cover' ? Math.max(cw / iw, ch / ih) : Math.min(cw / iw, ch / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(image, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
    }

    const usePng = /^data:image\/png/i.test(obj.src);
    const mime = usePng ? 'image/png' : 'image/jpeg';

    if (!rotation) {
      return {
        dataUrl: canvas.toDataURL(mime, usePng ? undefined : 0.92),
        w: bboxW,
        h: bboxH,
        format: usePng ? 'PNG' : 'JPEG'
      };
    }

    const a = deg2rad(rotation);
    const rw = Math.abs(cw * Math.cos(a)) + Math.abs(ch * Math.sin(a));
    const rh = Math.abs(cw * Math.sin(a)) + Math.abs(ch * Math.cos(a));
    const rotated = document.createElement('canvas');
    rotated.width = Math.max(1, Math.round(rw));
    rotated.height = Math.max(1, Math.round(rh));
    const rctx = rotated.getContext('2d');
    rctx.fillStyle = '#ffffff';
    rctx.fillRect(0, 0, rotated.width, rotated.height);
    rctx.translate(rotated.width / 2, rotated.height / 2);
    rctx.rotate(a);
    rctx.drawImage(canvas, -cw / 2, -ch / 2);

    return {
      dataUrl: rotated.toDataURL(mime, usePng ? undefined : 0.92),
      w: rotated.width / ppcm,
      h: rotated.height / ppcm,
      format: usePng ? 'PNG' : 'JPEG'
    };
  }

  async function drawImagePdf(doc, obj) {
    const raster = await imageRaster(obj);
    const cx = (obj.x + obj.w / 2) * MM_PER_CM;
    const cy = (obj.y + obj.h / 2) * MM_PER_CM;
    const x = cx - (raster.w * MM_PER_CM) / 2;
    const y = cy - (raster.h * MM_PER_CM) / 2;
    doc.addImage(raster.dataUrl, raster.format, x, y, raster.w * MM_PER_CM, raster.h * MM_PER_CM, undefined, 'FAST');
  }

  function drawDimsPdf(doc, obj) {
    const info = dimensionInfo(obj);
    if (!info) return;
    const sizeMm = 3.0;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize((sizeMm * 72) / 25.4);
    doc.setLineDash([], 0);
    doc.setTextColor(51, 65, 85);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(255, 255, 255);
    const width = doc.getTextWidth(info.text);
    const x = info.x * MM_PER_CM;
    const y = info.y * MM_PER_CM;
    doc.roundedRect(x - width / 2 - 0.5, y - 2.75, width + 1, 3.4, 0.4, 0.4, 'F');
    doc.text(info.text, x, y, { align: 'center' });
  }

  function drawGridPdf(doc) {
    const dims = paperDims();
    const step = state.paper.gridStep;
    const major = step * 5;
    const pw = dims.w * MM_PER_CM;
    const ph = dims.h * MM_PER_CM;
    doc.setLineDash([], 0);

    doc.setDrawColor(232, 237, 244);
    doc.setLineWidth(0.08);
    for (let x = step; x < dims.w - 1e-6; x += step) {
      if (Math.abs(x / major - Math.round(x / major)) < 1e-6) continue;
      doc.line(x * MM_PER_CM, 0, x * MM_PER_CM, ph);
    }
    for (let y = step; y < dims.h - 1e-6; y += step) {
      if (Math.abs(y / major - Math.round(y / major)) < 1e-6) continue;
      doc.line(0, y * MM_PER_CM, pw, y * MM_PER_CM);
    }

    doc.setDrawColor(213, 222, 234);
    doc.setLineWidth(0.12);
    for (let x = major; x < dims.w - 1e-6; x += major) {
      doc.line(x * MM_PER_CM, 0, x * MM_PER_CM, ph);
    }
    for (let y = major; y < dims.h - 1e-6; y += major) {
      doc.line(0, y * MM_PER_CM, pw, y * MM_PER_CM);
    }
  }

  function drawCalibrationPdf(doc) {
    const geom = calibrationGeometry();
    if (!(geom.total > 1)) return;
    const sizeMm = 2.6;
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.35);
    doc.setLineDash([], 0);
    const y = geom.y0 * MM_PER_CM;
    doc.line(geom.x0 * MM_PER_CM, y, (geom.x0 + geom.total) * MM_PER_CM, y);

    for (let i = 0; i <= geom.total + 1e-9; i += 1) {
      const x = (geom.x0 + i) * MM_PER_CM;
      const height = (i % 5 === 0 ? 0.36 : 0.26) * MM_PER_CM;
      doc.line(x, y, x, y - height);
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize((sizeMm * 72) / 25.4);
    doc.setTextColor(17, 24, 39);
    for (let i = 0; i <= geom.total + 1e-9; i += 1) {
      if (Math.abs(i - Math.round(i)) > 1e-6) continue;
      doc.text(String(i), (geom.x0 + i) * MM_PER_CM, y - 4.2, { align: 'center' });
    }
    doc.setTextColor(100, 116, 139);
    doc.text('cm', (geom.x0 + geom.total) * MM_PER_CM + 1.6, y - 4.2, { align: 'left' });
  }

  async function drawObjectPdf(doc, obj) {
    const opacity = clamp(obj.opacity == null ? 100 : obj.opacity, 0, 100);
    if (opacity < 100) {
      doc.saveGraphicsState();
      doc.setGState(new doc.GState({ opacity: opacity / 100 }));
    }
    try {
      if (obj.type === 'image') await drawImagePdf(doc, obj);
      else if (obj.type === 'text') drawTextPdf(doc, obj);
      else if (obj.type === 'line') drawLinePdf(doc, obj);
      else if (obj.type === 'polyline' || obj.type === 'path') drawPolyPdf(doc, obj);
      else if (obj.type === 'rect') drawRectPdf(doc, obj);
      else if (obj.type === 'ellipse') drawEllipsePdf(doc, obj);

      if (obj.showDims !== false && obj.type !== 'image' && obj.type !== 'text') {
        drawDimsPdf(doc, obj);
      }
    } finally {
      if (opacity < 100) doc.restoreGraphicsState();
    }
  }

  async function buildPdfDocument() {
    const { jsPDF } = window.jspdf;
    const dims = paperDims();
    const doc = new jsPDF({
      orientation: dims.w > dims.h ? 'landscape' : 'portrait',
      unit: 'mm',
      format: [round(dims.w * MM_PER_CM, 2), round(dims.h * MM_PER_CM, 2)],
      compress: true,
      precision: 4
    });
    doc.setLineCap('round');
    doc.setLineJoin('round');

    if (state.paper.printGrid) drawGridPdf(doc);
    for (const obj of state.objects) {
      if (!obj.hidden) await drawObjectPdf(doc, obj);
    }
    if (state.paper.calibration) drawCalibrationPdf(doc);
    return doc;
  }

  function makeGridGroup() {
    const dims = paperDims();
    const pxW = dims.w * PX_PER_CM;
    const pxH = dims.h * PX_PER_CM;
    const group = svgEl('g', {});
    const defs = svgEl('defs', {});
    const stepPx = state.paper.gridStep * PX_PER_CM;
    const majorPx = stepPx * 5;
    const showMinor = stepPx >= 4.5;

    if (showMinor) {
      const minor = svgEl('pattern', {
        id: 'exportGridMinor', width: stepPx, height: stepPx, patternUnits: 'userSpaceOnUse'
      });
      minor.appendChild(svgEl('path', {
        d: 'M ' + stepPx + ' 0 L 0 0 0 ' + stepPx,
        fill: 'none', stroke: '#e8edf4', 'stroke-width': 0.7
      }));
      defs.appendChild(minor);
    }
    const major = svgEl('pattern', {
      id: 'exportGridMajor', width: majorPx, height: majorPx, patternUnits: 'userSpaceOnUse'
    });
    major.appendChild(svgEl('path', {
      d: 'M ' + majorPx + ' 0 L 0 0 0 ' + majorPx,
      fill: 'none', stroke: '#d5deea', 'stroke-width': 1
    }));
    defs.appendChild(major);
    group.appendChild(defs);
    if (showMinor) {
      group.appendChild(svgEl('rect', {
        x: 0, y: 0, width: pxW, height: pxH, fill: 'url(#exportGridMinor)'
      }));
    }
    group.appendChild(svgEl('rect', {
      x: 0, y: 0, width: pxW, height: pxH, fill: 'url(#exportGridMajor)'
    }));
    return group;
  }

  function buildStandaloneSvg(forRaster) {
    const dims = paperDims();
    const pxW = dims.w * PX_PER_CM;
    const pxH = dims.h * PX_PER_CM;
    const svg = svgEl('svg', {
      xmlns: NS,
      'xmlns:xlink': 'http://www.w3.org/1999/xlink',
      version: '1.1',
      viewBox: '0 0 ' + pxW + ' ' + pxH
    });
    if (forRaster) {
      svg.setAttribute('width', String(pxW));
      svg.setAttribute('height', String(pxH));
    } else {
      svg.setAttribute('width', dims.w * MM_PER_CM + 'mm');
      svg.setAttribute('height', dims.h * MM_PER_CM + 'mm');
    }
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: pxW, height: pxH, fill: '#ffffff' }));
    if (state.paper.printGrid) svg.appendChild(makeGridGroup());
    state.objects.forEach((obj) => {
      if (!obj.hidden) svg.appendChild(buildObjectNode(obj, true));
    });
    if (state.paper.calibration) {
      const calibration = buildCalibrationNode();
      if (calibration) svg.appendChild(calibration);
    }
    return new XMLSerializer().serializeToString(svg);
  }

  function basename() {
    const dims = paperDims();
    return 'printscale-' + dims.key + '-' + Math.round(dims.w * 10) + 'x' + Math.round(dims.h * 10) + 'mm';
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function exportPdf() {
    ui.btnPdf.disabled = true;
    setStatus('Building exact-scale PDF…');
    try {
      const doc = await buildPdfDocument();
      doc.save(basename() + '.pdf');
      setStatus('PDF saved — print it at 100% / Actual size');
    } catch (error) {
      console.error(error);
      setStatus('Could not create the PDF — try again');
    } finally {
      ui.btnPdf.disabled = false;
    }
  }

  function exportSvg() {
    try {
      const svg = buildStandaloneSvg(false);
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), basename() + '.svg');
      setStatus('SVG saved');
    } catch (error) {
      console.error(error);
      setStatus('Could not create the SVG');
    }
  }

  function exportPng() {
    setStatus('Rendering PNG…');
    const svgString = buildStandaloneSvg(true);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      try {
        const dims = paperDims();
        const baseW = dims.w * PX_PER_CM;
        const baseH = dims.h * PX_PER_CM;
        const maxPixels = 24000000;
        const cap = Math.sqrt(maxPixels / (baseW * baseH));
        const scale = Math.max(0.4, Math.min(3, cap));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(baseW * scale));
        canvas.height = Math.max(1, Math.round(baseH * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((png) => {
          if (png) {
            downloadBlob(png, basename() + '.png');
            setStatus('PNG saved');
          } else {
            setStatus('Could not encode the PNG');
          }
          URL.revokeObjectURL(url);
        }, 'image/png');
      } catch (error) {
        console.error(error);
        URL.revokeObjectURL(url);
        setStatus('Could not render the PNG');
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('Could not render the PNG');
    };
    image.src = url;
  }

  function saveProjectFile() {
    try {
      const data = JSON.stringify(serializeState(true), null, 2);
      downloadBlob(new Blob([data], { type: 'application/json' }), basename() + '.json');
      setStatus('Project saved as JSON');
    } catch (error) {
      console.error(error);
      setStatus('Could not save the project');
    }
  }

  function openProjectFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!data || typeof data !== 'object' || !Array.isArray(data.objects)) {
          throw new Error('Not a PrintScale project');
        }
        applySerialized(data);
        renderPaper();
        renderAllPanels();
        resetHistory();
        fitPage();
        setStatus('Project opened');
      } catch (error) {
        console.error(error);
        setStatus('That file is not a PrintScale project');
      }
    };
    reader.onerror = () => setStatus('Could not read that file');
    reader.readAsText(file);
  }

  function newDocument() {
    if (state.objects.length && !window.confirm('Start a new document? Anything not saved to a project file will be lost.')) {
      return;
    }
    applySerialized({ paper: state.paper }, { keepView: true });
    renderPaper();
    renderAllPanels();
    resetHistory();
    hintDismissed = false;
    updateHint();
    setStatus('New document');
  }

  function applyPrintPageStyle() {
    const dims = paperDims();
    let styleEl = document.getElementById('printPageStyle');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'printPageStyle';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = '@page { size: ' + dims.w + 'cm ' + dims.h + 'cm; margin: 0; }';
    document.documentElement.style.setProperty('--print-w', dims.w + 'cm');
    document.documentElement.style.setProperty('--print-h', dims.h + 'cm');
    document.body.classList.toggle('print-with-grid', !!state.paper.printGrid);
  }

  function printPage() {
    applyPrintPageStyle();
    document.body.classList.add('printing');
    setStatus('Choose 100% / Actual size in your print dialog');
    window.print();
    setTimeout(() => document.body.classList.remove('printing'), 1500);
  }

  /* ================================================================== *
   * 13. Wiring & init
   * ================================================================== */

  function applyStyleChange(prop, value) {
    const obj = selectedObject();
    if (prop === 'opacity' && obj) {
      obj.opacity = clamp(Number(value) || 0, 0, 100);
      updateObjectNode(obj);
      renderSelection();
      commit();
      syncStyleInputs();
      return;
    }
    const target = (obj && obj.type !== 'text' && obj.type !== 'image') ? obj.style : state.style;
    target[prop] = value;
    if (obj && target === obj.style) {
      updateObjectNode(obj);
      renderSelection();
      commit();
    } else {
      autosave();
    }
    syncStyleInputs();
  }

  function applyTextChange(prop, value) {
    const obj = selectedText();
    const target = obj || state.textStyle;
    if (prop === 'fontSize') value = clamp(Number(value) || 4, 1, 100);
    target[prop] = value;
    if (obj) {
      updateObjectNode(obj);
      renderSelection();
      refreshSelectionValues();
      commit();
    } else {
      autosave();
    }
    syncTextInputs();
  }

  function buildSwatches() {
    const colors = ['#111827', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#64748b', '#ffffff'];
    colors.forEach((color) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.style.background = color;
      button.dataset.color = color;
      button.title = color;
      button.setAttribute('aria-label', 'Pen colour ' + color);
      ui.strokeSwatches.appendChild(button);
    });
  }

  function bindUI() {
    /* Paper */
    ui.paperSize.addEventListener('change', () => {
      state.paper.size = ui.paperSize.value;
      renderPaper();
      syncPaperInputs();
      fitPage();
      commit();
    });

    const customSizeHandler = () => {
      if (isSyncingUI) return;
      state.paper.customW = clamp(fromUnit(parseFloat(ui.customW.value) || 21), 1, 300);
      state.paper.customH = clamp(fromUnit(parseFloat(ui.customH.value) || 29.7), 1, 300);
      renderPaper();
      syncPaperInputs();
      fitPage();
      commit();
    };
    ui.customW.addEventListener('change', customSizeHandler);
    ui.customH.addEventListener('change', customSizeHandler);

    ui.orientation.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      state.paper.orientation = button.dataset.value === 'landscape' ? 'landscape' : 'portrait';
      renderPaper();
      syncPaperInputs();
      fitPage();
      commit();
    });

    ui.marginInput.addEventListener('change', () => {
      if (isSyncingUI) return;
      const value = parseFloat(ui.marginInput.value);
      if (!isFinite(value)) { syncPaperInputs(); return; }
      state.paper.margin = Math.max(0, fromUnit(value));
      renderMargin();
      renderCalibration();
      syncPaperInputs();
      commit();
    });

    ui.gridInput.addEventListener('change', () => {
      if (isSyncingUI) return;
      const value = parseFloat(ui.gridInput.value);
      if (!isFinite(value) || value <= 0) { syncPaperInputs(); return; }
      state.paper.gridStep = Math.max(0.05, fromUnit(value));
      renderGrid();
      syncPaperInputs();
      commit();
    });

    ui.unitSelect.addEventListener('change', () => {
      state.unit = ui.unitSelect.value;
      renderPaper();
      renderAllPanels();
      commit();
      setStatus('Units: ' + state.unit);
    });

    ui.showGrid.addEventListener('change', () => {
      state.paper.showGrid = ui.showGrid.checked;
      renderGrid();
      autosave();
      commit();
    });
    ui.printGrid.addEventListener('change', () => {
      state.paper.printGrid = ui.printGrid.checked;
      autosave();
      commit();
      setStatus(ui.printGrid.checked ? 'The grid will be printed' : 'The grid will not be printed');
    });
    ui.showMargin.addEventListener('change', () => {
      state.paper.showMargin = ui.showMargin.checked;
      renderMargin();
      autosave();
      commit();
    });
    ui.calibration.addEventListener('change', () => {
      state.paper.calibration = ui.calibration.checked;
      renderCalibration();
      autosave();
      commit();
      setStatus(ui.calibration.checked ? 'A 10 cm check ruler will be printed' : 'Check ruler hidden');
    });

    /* Pen & fill */
    ui.strokeColor.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyStyleChange('stroke', normalizeHex(ui.strokeColor.value, '#111827'));
    });
    ui.strokeWidth.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyStyleChange('strokeWidth', clamp(parseFloat(ui.strokeWidth.value) || 0.4, 0.05, 10));
    });
    ui.strokeDash.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyStyleChange('dash', ui.strokeDash.value);
    });
    ui.opacity.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyStyleChange('opacity', clamp(parseFloat(ui.opacity.value) || 100, 5, 100));
    });
    ui.fillColor.addEventListener('change', () => {
      if (isSyncingUI) return;
      if (ui.noFill.checked) ui.noFill.checked = false;
      applyStyleChange('fill', normalizeHex(ui.fillColor.value, '#60a5fa'));
    });
    ui.fillOpacity.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyStyleChange('fillOpacity', clamp(parseFloat(ui.fillOpacity.value) || 35, 0, 100));
    });
    ui.noFill.addEventListener('change', () => {
      if (isSyncingUI) return;
      if (ui.noFill.checked) applyStyleChange('fill', 'none');
      else applyStyleChange('fill', normalizeHex(ui.fillColor.value, '#60a5fa'));
    });

    ui.strokeSwatches.addEventListener('click', (event) => {
      const button = event.target.closest('.swatch');
      if (!button) return;
      applyStyleChange('stroke', button.dataset.color);
    });

    ui.widthPresets.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      ui.strokeWidth.value = button.dataset.w;
      applyStyleChange('strokeWidth', Number(button.dataset.w));
    });

    /* Text */
    ui.fontSize.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyTextChange('fontSize', clamp(parseFloat(ui.fontSize.value) || 4, 1, 100));
    });
    ui.fontFamily.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyTextChange('fontFamily', ui.fontFamily.value);
    });
    ui.textColor.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyTextChange('color', normalizeHex(ui.textColor.value, '#111827'));
    });
    ui.textAlign.addEventListener('change', () => {
      if (isSyncingUI) return;
      applyTextChange('align', ui.textAlign.value);
    });

    /* Toolbar */
    ui.toolbar.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tool]');
      if (!button) return;
      if (button.dataset.tool === 'image') openImagePicker(null);
      else setTool(button.dataset.tool);
    });

    ui.snapToggle.addEventListener('change', () => {
      state.snap.enabled = ui.snapToggle.checked;
      autosave();
      setStatus(state.snap.enabled ? 'Snap to grid on' : 'Snap to grid off');
    });
    ui.snapStep.addEventListener('change', () => {
      state.snap.step = clamp(parseFloat(ui.snapStep.value) || 0.5, 0.01, 10);
      autosave();
    });

    /* Selection fields */
    ui.selectionFields.addEventListener('change', (event) => {
      const input = event.target.closest('[data-prop]');
      if (!input) return;
      const obj = selectedObject();
      if (!obj) return;
      let value;
      if (input.type === 'checkbox') value = input.checked;
      else if (input.type === 'number') {
        value = parseFloat(input.value);
        if (!isFinite(value)) { refreshSelectionValues(); return; }
      } else {
        value = input.value;
      }
      applySelectionProp(obj, input.dataset.prop, value);
    });

    ui.selectionFields.addEventListener('input', (event) => {
      if (!event.target.matches('textarea[data-prop="text"]')) return;
      const obj = selectedObject();
      if (!obj) return;
      obj.text = event.target.value;
      updateObjectNode(obj);
      renderSelection();
      updateStatusSelection();
      autosave();
    });

    ui.selectionActions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      const act = button.dataset.act;
      if (act === 'duplicate') duplicateSelected();
      else if (act === 'delete') deleteSelected();
      else if (act === 'front') reorderSelected('front');
      else if (act === 'back') reorderSelected('back');
    });

    /* Layers */
    ui.layerList.addEventListener('click', (event) => {
      const row = event.target.closest('.layer-row');
      if (!row) return;
      const obj = getObject(row.dataset.id);
      if (!obj) return;
      const button = event.target.closest('[data-act]');
      if (button) {
        if (button.dataset.act === 'visibility') obj.hidden = !obj.hidden;
        else if (button.dataset.act === 'lock') obj.locked = !obj.locked;
        renderObjects();
        renderSelection();
        renderSelectionFields();
        renderLayers();
        updateStatusSelection();
        commit();
        return;
      }
      selectObject(obj.id);
    });

    /* History & view */
    ui.btnUndo.addEventListener('click', undo);
    ui.btnRedo.addEventListener('click', redo);
    ui.btnFit.addEventListener('click', fitPage);
    ui.zoomFit.addEventListener('click', fitPage);
    ui.zoomIn.addEventListener('click', () => zoomBy(1.2));
    ui.zoomOut.addEventListener('click', () => zoomBy(1 / 1.2));

    ui.btnPanel.addEventListener('click', () => {
      ui.sidebar.classList.toggle('panel-hidden');
    });

    ui.hintExample.addEventListener('click', loadExample);
    ui.hintDismiss.addEventListener('click', () => {
      hintDismissed = true;
      updateHint();
    });

    /* Export */
    ui.btnPdf.addEventListener('click', exportPdf);
    ui.btnSvg.addEventListener('click', exportSvg);
    ui.btnPng.addEventListener('click', exportPng);
    ui.btnSaveProject.addEventListener('click', saveProjectFile);
    ui.btnOpenProject.addEventListener('click', () => { ui.projectInput.value = ''; ui.projectInput.click(); });
    ui.projectInput.addEventListener('change', () => {
      if (ui.projectInput.files && ui.projectInput.files[0]) openProjectFile(ui.projectInput.files[0]);
    });
    ui.btnPrint.addEventListener('click', printPage);
    ui.btnNew.addEventListener('click', newDocument);

    /* Canvas */
    ui.paperSvg.addEventListener('pointerdown', onPointerDown);
    ui.paperSvg.addEventListener('pointermove', onPointerMove);
    ui.paperSvg.addEventListener('pointerup', onPointerUp);
    ui.paperSvg.addEventListener('pointercancel', (event) => {
      if (gesture && (gesture.kind === 'draw' || gesture.kind === 'drawPath' || gesture.kind === 'polyline')) {
        cancelGesture();
      } else if (gesture) {
        gesture = null;
        hideTip();
        renderSelection();
        commit();
      }
      releasePointer(event);
    });
    ui.paperSvg.addEventListener('dblclick', onDoubleClick);

    ui.stageScroll.addEventListener('wheel', (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1);
    }, { passive: false });

    document.addEventListener('keydown', onKeyDown);

    /* Drag & drop */
    ['dragenter', 'dragover'].forEach((name) => {
      document.addEventListener(name, (event) => event.preventDefault());
    });
    document.addEventListener('drop', (event) => {
      event.preventDefault();
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      if (!files.length) return;
      const project = files.find((file) => /\.json$/i.test(file.name));
      if (project) { openProjectFile(project); return; }
      const images = files.filter((file) => file.type && file.type.startsWith('image/'));
      if (!images.length) return;
      const rect = ui.page.getBoundingClientRect();
      if (event.clientX >= rect.left && event.clientX <= rect.right &&
          event.clientY >= rect.top && event.clientY <= rect.bottom) {
        pendingImagePoint = pointFromEvent(event);
      } else {
        pendingImagePoint = null;
      }
      addImageFiles(images);
    });

    document.addEventListener('paste', (event) => {
      if (isTypingTarget(document.activeElement)) return;
      const files = Array.from((event.clipboardData && event.clipboardData.files) || [])
        .filter((file) => file.type && file.type.startsWith('image/'));
      if (!files.length) return;
      event.preventDefault();
      pendingImagePoint = null;
      addImageFiles(files);
    });

    /* Keep the page fitted when the window changes size, unless the user zoomed */
    if ('ResizeObserver' in window) {
      let resizeTimer = null;
      const observer = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (!autoFit) return;
          const dims = paperDims();
          const availW = Math.max(140, ui.stageScroll.clientWidth - 92);
          const availH = Math.max(140, ui.stageScroll.clientHeight - 92);
          const z = Math.min(availW / (dims.w * PX_PER_CM), availH / (dims.h * PX_PER_CM));
          if (Math.abs(z - state.view.zoom) > 0.002) {
            setZoom(clamp(z, 0.06, 2.5), { autoFit: true, keepCenter: false });
          }
        }, 120);
      });
      observer.observe(ui.stageScroll);
    }
  }

  function createImageInput() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.hidden = true;
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      if (input.files && input.files.length) addImageFiles(input.files);
    });
    ui.imageUpload = input;
  }

  function init() {
    createImageInput();
    buildSwatches();
    bindUI();

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) applySerialized(JSON.parse(saved));
    } catch (error) {
      console.warn('Could not restore the last document', error);
    }

    const params = new URLSearchParams(location.search);
    const paperParam = params.get('paper');
    if (paperParam && PAPERS[paperParam]) state.paper.size = paperParam;
    const orientationParam = params.get('orientation');
    if (orientationParam === 'landscape' || orientationParam === 'portrait') {
      state.paper.orientation = orientationParam;
    }

    renderPaper();
    renderAllPanels();
    resetHistory();
    setTool('select');

    if (params.get('demo') === '1') loadExample();
    if (params.get('print') === '1') applyPrintPageStyle();

    fitPage();
    updateStatusSelection();
    updateHistoryButtons();
    window.PrintScale.ready = true;
  }

  window.PrintScale = {
    ready: false,
    get state() { return state; },
    PAPERS: PAPERS,
    PX_PER_CM: PX_PER_CM,
    paperDims: paperDims,
    setPaper: function (size, orientation) {
      if (PAPERS[size]) state.paper.size = size;
      if (orientation === 'portrait' || orientation === 'landscape') state.paper.orientation = orientation;
      renderPaper();
      syncPaperInputs();
      fitPage();
      commit();
    },
    setZoom: setZoom,
    fitPage: fitPage,
    renderPaper: renderPaper,
    renderAllPanels: renderAllPanels,
    syncPaperInputs: syncPaperInputs,
    addObject: function (obj) {
      const normalized = normalizeObject(obj);
      if (!normalized) throw new Error('Invalid object');
      addObject(normalized);
      return normalized;
    },
    clearObjects: function () {
      state.objects = [];
      state.selectedId = null;
      renderObjects();
      renderSelection();
      renderSelectionFields();
      renderLayers();
      updateStatusSelection();
      commit();
    },
    selectObject: selectObject,
    deleteSelected: deleteSelected,
    duplicateSelected: duplicateSelected,
    loadExample: loadExample,
    serialize: function () { return serializeState(true); },
    applySerialized: applySerialized,
    buildPdfDocument: buildPdfDocument,
    exportPdfDataUri: async function () {
      const doc = await buildPdfDocument();
      return doc.output('datauristring');
    },
    buildStandaloneSvg: buildStandaloneSvg,
    geometry: {
      bbox: bbox,
      textMetrics: textMetrics,
      pathLengthCm: pathLengthCm,
      lineLengthCm: lineLengthCm,
      lineAngleDeg: lineAngleDeg,
      applyResize: applyResize,
      rotatePoint: rotatePoint,
      snapValue: snapValue,
      objectRotation: objectRotation,
      dimensionInfo: dimensionInfo,
      translateObject: translateObject
    },
    utils: {
      fmtMeasure: fmtMeasure,
      toUnit: toUnit,
      fromUnit: fromUnit,
      hexToRgb: hexToRgb,
      dist: dist
    }
  };

  init();

})();
