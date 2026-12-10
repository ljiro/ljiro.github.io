/*
 * SoilScan demo UI.
 *
 *   1. Click "Draw your field" in the middle of the map.
 *   2. Press and drag to outline a field. Let go, and the pipeline starts by itself.
 *   3. Watch it go through 6 steps. Clear resets everything.
 *
 * The numbers come from soilscan-model.js, which SIMULATES the real pipeline (no satellite data, no
 * trained model); the UI says so. Everything that moves is tweened with requestAnimationFrame, and all
 * motion is skipped when the visitor prefers reduced motion.
 *
 * window.SoilDemo.mount() -> { el, show }   (call show() when the demo becomes visible so the map re-measures)
 */
(function () {
  "use strict";

  const M = window.SoilModel;
  if (!M) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ---------- tiny helpers ---------- */
  function h(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "style") n.style.cssText = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return n;
  }
  const clamp01 = (t) => Math.min(1, Math.max(0, t));
  const fix = (v, d = 2) => Number(v).toFixed(d);

  /* easing */
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutBack = (t) => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };

  /* colours: ramps are kept as [r,g,b] so they can be tweened */
  const VIRIDIS = ["#440154", "#3b528b", "#21908d", "#5dc863", "#fde725"];
  const hexRGB = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const VIRIDIS_RGB = VIRIDIS.map(hexRGB);
  function rampRGB(t) {
    const pos = clamp01(t) * (VIRIDIS_RGB.length - 1), i = Math.min(VIRIDIS_RGB.length - 2, Math.floor(pos)), f = pos - i;
    return VIRIDIS_RGB[i].map((v, k) => Math.round(v + (VIRIDIS_RGB[i + 1][k] - v) * f));
  }
  const css = (rgb) => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  const ramp = (t) => css(rampRGB(t));
  const RAMP_CSS = `linear-gradient(90deg, ${VIRIDIS.join(", ")})`;
  const NPK_HEX = ["#fde725", "#21908d", "#440154"]; // Low, Medium, High
  const classRGB = (key, idx) => (key === "ph" ? rampRGB(idx / 9) : hexRGB(NPK_HEX[idx]));
  const classColor = (key, idx) => css(classRGB(key, idx));
  const GREY = [138, 138, 148];

  /* ---------- geometry for the freehand outline ---------- */
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  function pathLength(pts) { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.sqrt(dist2(pts[i], pts[i - 1])); return s; }
  function areaPx(pts) { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]; return Math.abs(s) / 2; }
  /* Douglas-Peucker: turns a wobbly hand-drawn line into a few clean corners */
  function simplify(pts, tol) {
    if (pts.length < 3) return pts.slice();
    const keep = new Array(pts.length).fill(false); keep[0] = keep[pts.length - 1] = true;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop(); let max = 0, idx = -1;
      const [x1, y1] = pts[a], [x2, y2] = pts[b], dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len; if (d > max) { max = d; idx = i; } }
      if (max > tol && idx > 0) { keep[idx] = true; stack.push([a, idx], [idx, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  /* A stroke that comes back to where it started has a zero-length baseline, which breaks the line above (every point
     looks "on the line" and all corners get dropped). So split such a loop at its farthest point and simplify each half. */
  function simplifyOutline(pts, tol) {
    const first = pts[0];
    let far = 0, fd = -1;
    pts.forEach((p, i) => { const d = dist2(p, first); if (d > fd) { fd = d; far = i; } });
    const closed = dist2(first, pts[pts.length - 1]) < 0.3 * 0.3 * fd; // the end is near the start compared with how far the stroke wandered
    if (!closed || far < 2 || far > pts.length - 3) return simplify(pts, tol);
    const a = simplify(pts.slice(0, far + 1), tol), b = simplify(pts.slice(far), tol);
    return a.concat(b.slice(1, -1)); // drop the shared farthest point and the duplicate of the start
  }
  /* convex hull (monotone chain): the fallback when a freehand outline crosses itself */
  function hull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    for (const q of p.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }

  /* what keyboard and screen-reader users get: freehand drawing needs a pointer, so activating the
     start button without one runs the demo on this sample field instead */
  const SAMPLE_RING = [[120.5825, 16.3051], [120.5835, 16.3051], [120.5836, 16.3059], [120.5826, 16.3060], [120.5823, 16.3055]];

  /* Where the map starts: an open grassy meadow on the Benguet slopes, with no buildings or clouds in view. It was found by
     scanning Esri World Imagery for smooth, light-green ground with no roof-coloured, concrete-coloured or hard-edged
     pixels, then compared on the real 640 x 360 view: about half of it is smooth grass here (against 39% for the next-best
     spot and 18% when framed one zoom level wider), with zero roof-like pixels. Zoom 18 is the sharpest imagery Esri has
     for this area, and the view is about 365 m x 205 m, so a one-hectare field fits comfortably. It is well inside the area
     the real model covers, so a field drawn here runs without an "outside coverage" warning. */
  const HOME = { center: [16.3055, 120.5832], zoom: 18 };

  const STEPS = ["Field", "Grid", "Bands", "Features", "Models", "Result"];
  const DURATIONS = [2200, 2400, 3600, 3800, 3800]; // how long each step stays up while auto-playing
  const FEATURE_COLORS = { bands: "#ffaf01", std: "#ffd34d", climate: "#ff8204", terrain: "#ff5229", soil: "#e51300", indices: "#c4001d", crop: "#6d6d78" };

  /* point outlines need to contrast with the map: the satellite imagery is dark, so they are always light */
  const OUTLINE = "rgba(255,255,255,0.9)";

  /* Satellite imagery only (Esri World Imagery, no key needed). It suits a Sentinel-2 demo and avoids the street-map
     servers that sometimes refuse a browser. Over Benguet the imagery is real up to zoom 18; beyond that Esri serves a
     grey "not yet available" tile, so maxNativeZoom stops at 18 and the map scales the last good level. */
  const SATELLITE = {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    maxZoom: 19, maxNativeZoom: 18,
    attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
  };

  /* ---------- Leaflet is vendored and loaded on demand ---------- */
  let leafletPromise = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      const link = h("link", { rel: "stylesheet", href: "assets/vendor/leaflet/leaflet.css" });
      const js = h("script", { src: "assets/vendor/leaflet/leaflet.js" });
      js.onload = () => resolve(window.L);
      js.onerror = () => { leafletPromise = null; reject(new Error("Leaflet failed to load")); };
      document.head.append(link, js);
    });
    return leafletPromise;
  }

  function mount() {
    const st = {
      L: null, map: null, canvas: null, g: {}, markers: [], cur: [], selMarker: null, tiles: null, street: null, sat: null,
      run: null, stage: 0, timers: [], drawing: false, path: null, preview: null,
      sel: 0, nutrient: "nitrogen", group: "indices", ready: false, auto: false, r: 4, revealing: false, keyed: {},
    };

    /* ---------- DOM ---------- */
    const mapEl = h("div", { class: "sd-map", role: "region", "aria-label": "Map for drawing a field" });
    const startBtn = h("button", { type: "button", class: "sd-start-btn", "aria-describedby": "sd-start-help" }, "Draw your field", h("span", { class: "px-arrow", "aria-hidden": "true" }));
    const startOverlay = h("div", { class: "sd-start" }, startBtn,
      h("p", { class: "sd-start-note", "aria-hidden": "true" }, "Pan and zoom to your area first, then press the button and drag to outline a field."),
      h("p", { class: "visually-hidden", id: "sd-start-help" }, "Drawing needs a mouse or touch. If you activate this button with the keyboard or a screen reader, the demo runs on a sample field instead."));
    const bCancel = h("button", { type: "button", class: "sd-chip-cancel" }, "Cancel");
    const chip = h("div", { class: "sd-drawing", hidden: true }, h("span", {}, "Press and drag to outline your field"), bCancel);
    const mapWrap = h("div", { class: "sd-map-wrap" }, mapEl, startOverlay, chip);
    const mapNote = h("p", { class: "sd-map-note", role: "status", hidden: true }, "The map background couldn't be loaded (you may be offline, or your browser or network is blocking the map servers). The demo still works on the blank map: press Draw your field and outline a field.");

    const status = h("p", { class: "sd-status", role: "status", "aria-live": "polite" }, "Press Draw your field to begin.");
    const legend = h("div", { class: "sd-legend" });
    const inspector = h("p", { class: "sd-inspector" });

    const stepBtns = STEPS.map((name, i) => h("button", { type: "button", class: "sd-step", disabled: true, onclick: () => { stopPlay(); showStage(i + 1); } },
      h("span", { class: "sd-step-n", "aria-hidden": "true" }, String(i + 1)), h("span", { class: "sd-step-l" }, name)));
    const bReplay = h("button", { type: "button", class: "sd-btn", hidden: true }, "Replay");
    const bClear = h("button", { type: "button", class: "sd-btn", hidden: true }, "Clear");
    const progress = h("i", {});
    const stepper = h("div", { class: "sd-stepper" },
      h("div", { class: "sd-steps" }, h("ol", { "aria-label": "Pipeline steps" }, stepBtns.map((b) => h("li", {}, b))), h("div", { class: "sd-progress", "aria-hidden": "true" }, progress)),
      h("div", { class: "sd-actions" }, bReplay, bClear));

    const panel = h("div", { class: "sd-panel" }, h("p", { class: "sd-panel-empty" }, "Your field's journey through the pipeline will appear here."));
    const note = h("p", { class: "sd-note" }, "Illustrative simulation. Everything is generated in your browser from the field's coordinates, following the real pipeline's steps and response format. It is not real Sentinel-2 data or output from the trained models, and nothing you draw is sent anywhere.");

    const el = h("div", { class: "sd" }, mapWrap, mapNote, legend, inspector, status, stepper, panel, note);

    /* ---------- animation plumbing ---------- */
    /** One running animation per key; starting another with the same key replaces it. */
    function runKeyed(key, dur, frame, done) {
      const old = st.keyed[key];
      if (old) { old.dead = true; cancelAnimationFrame(old.raf); }
      if (reduceMotion.matches || dur <= 0) { st.keyed[key] = null; frame(1); if (done) done(); return; }
      const a = { dead: false, raf: 0 }; st.keyed[key] = a;
      let t0 = null;
      const tick = (now) => {
        if (a.dead) return;
        if (t0 === null) t0 = now;
        const t = Math.min(1, (now - t0) / dur);
        frame(t);
        if (t < 1) a.raf = requestAnimationFrame(tick);
        else { st.keyed[key] = null; if (done) done(); }
      };
      a.raf = requestAnimationFrame(tick);
    }
    function cancelAll() {
      for (const k of Object.keys(st.keyed)) { const a = st.keyed[k]; if (a) { a.dead = true; cancelAnimationFrame(a.raf); } st.keyed[k] = null; }
    }
    const afterPaint = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));

    /* ---------- map ---------- */
    let tileErrors = 0;
    function addSatellite() {
      st.tiles = st.L.tileLayer(SATELLITE.url, { maxZoom: SATELLITE.maxZoom, maxNativeZoom: SATELLITE.maxNativeZoom, attribution: SATELLITE.attribution }).addTo(st.map);
      // if tiles can't load (offline, or blocked by the browser or network), say so instead of looking broken
      st.tiles.on("tileerror", () => { if (++tileErrors === 3) mapNote.hidden = false; });
      st.tiles.on("tileload", () => { if (tileErrors) { tileErrors = 0; mapNote.hidden = true; } });
    }

    let mapPromise = null;
    function ensureMap() {
      if (st.ready) return Promise.resolve(true);
      if (!mapPromise) mapPromise = initMap().then((ok) => { if (!ok) mapPromise = null; return ok; });
      return mapPromise;
    }
    async function initMap() {
      try {
        const L = await loadLeaflet();
        st.L = L;
        st.map = L.map(mapEl, { zoomControl: true, doubleClickZoom: false, keyboard: true, zoomSnap: 0.25, zoomAnimation: true }).setView(HOME.center, HOME.zoom);
        addSatellite();
        st.canvas = L.canvas({ padding: 0.5 });
        for (const k of ["field", "win", "pts", "sel", "draw"]) st.g[k] = L.layerGroup().addTo(st.map);
        st.map.on("zoomend", sizeMarkers);
        st.ready = true;
        return true;
      } catch {
        startOverlay.replaceChildren(h("p", { class: "sd-start-note" }, "The map couldn't load. Check your connection and reload the page."));
        return false;
      }
    }

    // load the map as soon as the demo is near the viewport
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); ensureMap(); } }, { rootMargin: "300px" });
      io.observe(el);
    }

    /* ---------- drawing: press, drag, release ---------- */
    const setStatus = (msg) => { status.textContent = msg; };

    function startDrawing() {
      stopPlay();
      st.drawing = true;
      startOverlay.hidden = true;
      chip.hidden = false;
      mapEl.classList.add("is-drawing");
      st.map.dragging.disable();
      st.map.boxZoom.disable();
      setStatus("Press and drag on the map to outline your field. Let go to start.");
    }
    function endDrawing() {
      st.drawing = false; st.path = null; st.preview = null;
      chip.hidden = true;
      mapEl.classList.remove("is-drawing");
      if (st.ready) { st.g.draw.clearLayers(); st.map.dragging.enable(); st.map.boxZoom.enable(); }
    }
    function cancelDrawing() {
      endDrawing();
      if (!st.run) startOverlay.hidden = false;
      setStatus("Drawing cancelled. Press Draw your field to try again.");
    }

    const containerPt = (e) => { const r = mapEl.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const toLatLng = (pt) => st.map.containerPointToLatLng(st.L.point(pt[0], pt[1]));

    mapEl.addEventListener("pointerdown", (e) => {
      if (!st.drawing || st.path || e.button > 0 || e.target.closest(".leaflet-control")) return;
      e.preventDefault();
      try { mapEl.setPointerCapture(e.pointerId); } catch { /* not fatal */ }
      const pt = containerPt(e);
      st.path = { pts: [pt], id: e.pointerId };
      st.g.draw.clearLayers();
      st.preview = st.L.polyline([toLatLng(pt)], { color: "#ff5229", weight: 3, lineCap: "round", lineJoin: "round", interactive: false }).addTo(st.g.draw);
    });
    mapEl.addEventListener("pointermove", (e) => {
      if (!st.drawing || !st.path || e.pointerId !== st.path.id) return;
      const pt = containerPt(e), last = st.path.pts[st.path.pts.length - 1];
      if (dist2(pt, last) < 16 || st.path.pts.length > 3000) return; // sample about every 4 px
      st.path.pts.push(pt);
      st.preview.addLatLng(toLatLng(pt));
    });
    const release = (e) => { if (st.drawing && st.path && e.pointerId === st.path.id) finishFreehand(); };
    mapEl.addEventListener("pointerup", release);
    mapEl.addEventListener("pointercancel", release);

    function finishFreehand() {
      const raw = st.path.pts; st.path = null;
      const tooSmall = () => { st.g.draw.clearLayers(); setStatus("That was too small. Press and drag to outline a larger field."); };
      if (raw.length < 6 || pathLength(raw) < 80) return tooSmall();
      let pts = simplifyOutline(raw, 3.5);
      if (pts.length > 3 && dist2(pts[0], pts[pts.length - 1]) < 100) pts = pts.slice(0, -1); // drop a duplicate closing point
      if (pts.length < 3 || areaPx(hull(pts)) < 500) return tooSmall();
      let ring = pts.map((p) => { const ll = toLatLng(p); return [ll.lng, ll.lat]; });
      let smoothed = false;
      const check = M.parseField(ring);
      if (check.error && /crosses itself/.test(check.error)) { // a loop in a freehand line: use its outer edge
        const hp = hull(pts);
        if (hp.length >= 3) { ring = hp.map((p) => { const ll = toLatLng(p); return [ll.lng, ll.lat]; }); smoothed = true; }
      }
      endDrawing();
      setField(ring, smoothed ? "Your outline crossed itself, so it was smoothed to its outer edge." : "");
    }

    /* ---------- running a field ---------- */
    function clearTimers() { st.timers.forEach(clearTimeout); st.timers = []; }
    function stopPlay() { clearTimers(); st.auto = false; }

    async function setField(ring, extraNote) {
      if (!(await ensureMap())) return false;
      stopPlay(); cancelAll();
      const res = M.run(ring);
      if (res.error) { endDrawing(); startDrawing(); setStatus(res.error + " Try drawing it again."); return false; }
      if (extraNote) res.warnings.unshift(extraNote), (res.response.warnings = res.warnings);
      st.run = res;
      for (const k of ["field", "win", "pts", "sel"]) st.g[k].clearLayers();
      st.markers = []; st.selMarker = null;
      startOverlay.hidden = true;
      bReplay.hidden = bClear.hidden = false;
      stepBtns.forEach((b) => (b.disabled = false));
      const ll = res.ring.map(([lo, la]) => [la, lo]);
      st.fieldLayer = st.L.polygon(ll, { color: "#ff5229", weight: 3, fillColor: "#ff5229", fillOpacity: 0, opacity: 0, interactive: false }).addTo(st.g.field);
      runKeyed("poly", 700, (t) => st.fieldLayer.setStyle({ fillOpacity: 0.12 * easeOut(t), opacity: easeOut(t) }));
      st.map.invalidateSize();
      const bounds = st.fieldLayer.getBounds();
      if (reduceMotion.matches) st.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 19, animate: false });
      else st.map.flyToBounds(bounds, { padding: [30, 30], maxZoom: 19, duration: 1.1, easeLinearity: 0.25 });
      // the sample point nearest the centroid is the one we inspect by default
      let best = 0, bd = Infinity;
      res.points.forEach((p, i) => { const d = (p.lon - res.centroid[0]) ** 2 + (p.lat - res.centroid[1]) ** 2; if (d < bd) { bd = d; best = i; } });
      st.sel = best;
      buildMarkers();
      play();
      return true;
    }

    function buildMarkers() {
      const L = st.L;
      st.cur = st.run.points.map(() => GREY.slice());
      st.markers = st.run.points.map((p, i) => {
        const m = L.circleMarker([p.lat, p.lon], { renderer: st.canvas, radius: 4, weight: 1, color: OUTLINE, fillColor: css(GREY), fillOpacity: 0.95 });
        m.on("click", (e) => { L.DomEvent.stopPropagation(e); selectPoint(i); });
        return m;
      });
    }
    function computeRadius() {
      const mpp = (156543.03 * Math.cos((st.run.centroid[1] * Math.PI) / 180)) / 2 ** st.map.getZoom();
      st.r = Math.min(9, Math.max(2.5, (st.run.spacing / mpp) * 0.3));
    }
    function sizeMarkers() {
      if (!st.run || !st.map) return;
      computeRadius();
      if (!st.revealing) st.markers.forEach((m) => m.setRadius(st.r));
      if (st.selMarker) st.selMarker.setRadius(st.r + 5);
    }

    function play() {
      st.auto = !reduceMotion.matches;
      showStage(1, { auto: true });
      if (!st.auto) { setStatus("Use the numbered steps to move through the pipeline."); return; }
      let t = 0;
      for (let k = 2; k <= 6; k++) {
        t += DURATIONS[k - 2];
        st.timers.push(setTimeout(() => showStage(k, { auto: true }), t));
      }
    }

    /* ---------- colouring (tweened) ---------- */
    function tweenColors(targets, dur) {
      const from = st.cur.map((c) => c.slice());
      runKeyed("color", dur, (t) => {
        const e = easeInOut(t);
        st.markers.forEach((m, i) => {
          const f = from[i], to = targets[i];
          const c = [0, 1, 2].map((k) => Math.round(f[k] + (to[k] - f[k]) * e));
          st.cur[i] = c;
          m.setStyle({ fillColor: css(c) });
        });
      });
    }
    function setLegend(children) {
      legend.replaceChildren(...children);
      legend.classList.remove("sd-fade"); void legend.offsetWidth; legend.classList.add("sd-fade");
    }
    function groupVar() {
      const f = { bands: (p) => p.table.groups.bands.B08, indices: (p) => p.table.groups.indices.NDVI, terrain: (p) => p.table.groups.terrain.elevation_m, soil: (p) => p.table.groups.soil["sg_soc_0-5cm"] };
      const meta = {
        bands: { name: "B08 (near-infrared) reflectance", unit: "", d: 2 },
        indices: { name: "NDVI", unit: "", d: 2 },
        terrain: { name: "Elevation", unit: " m", d: 0 },
        soil: { name: "SoilGrids organic carbon", unit: " dg/kg", d: 0 },
      };
      return { fn: f[st.group], ...meta[st.group] };
    }
    function paintContinuous(fn, name, unit, d, dur) {
      const vals = st.run.points.map(fn), lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
      tweenColors(vals.map((v) => rampRGB((v - lo) / span)), dur);
      setLegend([h("span", { class: "sd-legend-t" }, name), h("span", { class: "sd-legend-lo" }, fix(lo, d) + unit), h("span", { class: "sd-ramp", style: "background:" + RAMP_CSS }), h("span", { class: "sd-legend-hi" }, fix(hi, d) + unit)]);
    }
    function paintClasses(key, dur) {
      const m = M.MODELS[key];
      tweenColors(st.run.points.map((p) => classRGB(key, p.pred.cls[key])), dur);
      setLegend([h("span", { class: "sd-legend-t" }, m.label + " class"), ...m.classes.map((c, i) => h("span", { class: "sd-key" }, h("i", { style: "background:" + classColor(key, i) }), key === "ph" ? "pH " + c : c))]);
    }
    function paintGrey(dur) {
      tweenColors(st.markers.map(() => GREY), dur);
      setLegend([]);
    }

    /* ---------- selection / inspector ---------- */
    function selectPoint(i) {
      if (i === st.sel || st.stage < 2) return;
      const from = st.run.points[st.sel], to = st.run.points[i];
      st.sel = i;
      if (st.stage >= 3) {
        moveSelection(from, to);
        if (st.stage === 3) { drawWindow(); swapPanel(PANELS[2](), { soft: true }); }
        if (st.stage === 4) swapPanel(PANELS[3](), { soft: true });
      }
      updateInspector();
    }
    function updateInspector() {
      if (!st.run || st.stage < 2) { inspector.textContent = ""; return; }
      const p = st.run.points[st.sel], g = p.table.groups, c = (k) => M.MODELS[k].classes[p.pred.cls[k]];
      inspector.textContent = "Point " + (st.sel + 1) + " of " + st.run.points.length + " · NDVI " + fix(g.indices.NDVI) + " · " + Math.round(g.terrain.elevation_m) + " m"
        + (st.stage >= 5 ? " · N " + c("nitrogen") + " · P " + c("phosphorus") + " · K " + c("potassium") + " · pH " + c("ph") : "") + " · click any point to inspect it";
    }
    function showSelection() {
      st.g.sel.clearLayers(); st.selMarker = null;
      if (st.stage < 3) return;
      const p = st.run.points[st.sel];
      st.selMarker = st.L.circleMarker([p.lat, p.lon], { renderer: st.canvas, radius: st.r + 18, color: "#ff5229", weight: 3, fill: false, opacity: 0, interactive: false }).addTo(st.g.sel);
      runKeyed("sel", 600, (t) => { if (!st.selMarker) return; const e = easeOut(t); st.selMarker.setRadius(st.r + 5 + 13 * (1 - e)); st.selMarker.setStyle({ opacity: e }); });
    }
    function moveSelection(from, to) {
      if (!st.selMarker) return;
      const m = st.selMarker;
      runKeyed("sel", 420, (t) => { const e = easeInOut(t); m.setLatLng([from.lat + (to.lat - from.lat) * e, from.lon + (to.lon - from.lon) * e]); });
    }
    function drawWindow() {
      st.g.win.clearLayers();
      if (st.stage !== 3) return;
      const p = st.run.points[st.sel], win = M.windowAt(p.lon, p.lat), { px, py } = win.center, rects = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        const cx = px + c - 1, cy = py + 1 - r; // row 0 is the north row
        const v = win.pixels[r][c].B08;
        rects.push(st.L.rectangle([[(cy * 10) / M.KY, (cx * 10) / M.KX], [((cy + 1) * 10) / M.KY, ((cx + 1) * 10) / M.KX]],
          { color: "#ffffff", weight: 1, fillColor: ramp((v - 0.2) / 0.4), fillOpacity: 0, opacity: 0, interactive: false }).addTo(st.g.win));
      }
      const frame = st.L.rectangle([[((py - 1) * 10) / M.KY, ((px - 1) * 10) / M.KX], [((py + 2) * 10) / M.KY, ((px + 2) * 10) / M.KX]], { color: "#ff5229", weight: 3, fill: false, opacity: 0, interactive: false }).addTo(st.g.win);
      runKeyed("win", 800, (t) => {
        rects.forEach((r, i) => { const e = easeOut(clamp01((t - i * 0.05) / 0.55)); r.setStyle({ fillOpacity: 0.92 * e, opacity: e }); });
        frame.setStyle({ opacity: easeOut(clamp01((t - 0.35) / 0.65)) });
      });
    }

    /* ---------- stages ---------- */
    function revealPoints() {
      st.g.pts.clearLayers();
      computeRadius();
      const cen = st.run.centroid;
      const d = st.run.points.map((p) => Math.hypot(p.lon - cen[0], p.lat - cen[1])), dmax = Math.max(...d) || 1;
      st.markers.forEach((m) => { m.setStyle({ weight: 0 }); m.setRadius(0.01); m.addTo(st.g.pts); });
      st.revealing = true;
      runKeyed("reveal", 1000, (t) => {
        st.markers.forEach((m, i) => m.setRadius(Math.max(0.01, st.r * easeOutBack(clamp01((t - (d[i] / dmax) * 0.55) / 0.45)))));
      }, () => { st.revealing = false; st.markers.forEach((m) => { m.setStyle({ weight: 1 }); m.setRadius(st.r); }); });
    }

    function setProgress(k, auto) {
      const pct = (n) => (n / 6) * 100 + "%";
      progress.style.transition = "none";
      if (auto && !reduceMotion.matches && k < 6) {
        progress.style.width = pct(k - 1); void progress.offsetWidth;
        progress.style.transition = "width " + DURATIONS[k - 1] + "ms linear"; // fills exactly as long as this step stays up
        progress.style.width = pct(k);
      } else {
        void progress.offsetWidth;
        progress.style.transition = "width 500ms cubic-bezier(0.2, 0.7, 0.2, 1)";
        progress.style.width = pct(k);
      }
    }

    function showStage(k, opts = {}) {
      if (!st.run) return;
      const prev = st.stage;
      st.stage = k;
      stepBtns.forEach((b, i) => { if (i + 1 === k) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); b.classList.toggle("is-done", i + 1 < k); });
      if (!opts.soft) setProgress(k, opts.auto);
      st.g.win.clearLayers();
      if (k === 1) { st.g.pts.clearLayers(); setLegend([]); }
      else if (prev < 2 || !st.g.pts.getLayers().length) revealPoints();
      const dur = opts.soft ? 450 : 700;
      if (k === 2) paintGrey(dur);
      if (k === 3) paintContinuous((p) => p.table.groups.indices.NDVI, "NDVI (vegetation greenness)", "", 2, dur);
      if (k === 4) { const g = groupVar(); paintContinuous(g.fn, g.name, g.unit, g.d, dur); }
      if (k >= 5) paintClasses(st.nutrient, dur);
      sizeMarkers();
      if (k < 3) { st.g.sel.clearLayers(); st.selMarker = null; }
      else if (!st.selMarker || prev < 3) showSelection();
      drawWindow();
      updateInspector();
      swapPanel(PANELS[k - 1](), { soft: opts.soft });
      const r = st.run;
      setStatus("Step " + k + " of 6, " + STEPS[k - 1] + ". " + ({
        1: "Your field is " + fix(r.areaHa) + " hectares with " + r.ring.length + " corners.",
        2: r.points.length + " sample points, " + r.spacing + " m apart.",
        3: "Reading a 3×3 window of Sentinel-2 pixels at each point.",
        4: "57 features are assembled for every point.",
        5: "Four models predict nutrient classes for every point.",
        6: "Field summary: N " + r.response.nitrogen.dominant_class + ", P " + r.response.phosphorus.dominant_class + ", K " + r.response.potassium.dominant_class + ", pH " + r.response.ph.dominant_class + ".",
      })[k]);
    }

    /* The panel cross-fades its content and eases its height, so steps glide instead of jumping. */
    function swapPanel(node, o = {}) {
      const prevH = panel.offsetHeight;
      node.classList.add(o.soft ? "sd-enter-soft" : "sd-enter");
      panel.replaceChildren(node);
      afterPaint(() => {
        node.querySelectorAll("[data-flex]").forEach((e) => { e.style.flex = e.dataset.flex; });
        node.querySelectorAll("[data-width]").forEach((e) => { e.style.width = e.dataset.width; });
        node.querySelectorAll(".is-pending-fast").forEach((e) => e.classList.remove("is-pending-fast"));
        node.querySelectorAll(".is-pending").forEach((e, i) => setTimeout(() => e.classList.remove("is-pending"), reduceMotion.matches ? 0 : i * 320));
      });
      node.querySelectorAll("[data-count]").forEach((e, i) => {
        const to = Number(e.dataset.count), dec = Number(e.dataset.dec || 0);
        runKeyed("count" + i, 800, (t) => { e.textContent = fix(to * easeOut(t), dec); });
      });
      if (reduceMotion.matches || o.soft) return;
      const newH = panel.offsetHeight;
      if (Math.abs(newH - prevH) < 4) return;
      panel.style.height = prevH + "px"; panel.style.overflow = "hidden"; void panel.offsetHeight;
      panel.style.transition = "height 420ms cubic-bezier(0.2, 0.7, 0.2, 1)"; panel.style.height = newH + "px";
      setTimeout(() => { panel.style.height = ""; panel.style.overflow = ""; panel.style.transition = ""; }, 460);
    }

    /* ---------- panels ---------- */
    const stat = (label, value, dec) => h("div", { class: "sd-stat" }, typeof value === "number"
      ? h("span", { class: "sd-stat-v", "data-count": String(value), "data-dec": String(dec || 0) }, fix(reduceMotion.matches ? value : 0, dec || 0))
      : h("span", { class: "sd-stat-v" }, value), h("span", { class: "sd-stat-l" }, label));
    const title = (n, text) => h("h4", { class: "sd-title" }, h("span", { class: "sd-title-n", "aria-hidden": "true" }, n), text);

    function geojsonText(ring) {
      const pts = ring.concat([ring[0]]).map(([x, y]) => "[" + fix(x, 5) + ", " + fix(y, 5) + "]");
      const shown = pts.length > 12 ? [...pts.slice(0, 10), "…", pts[pts.length - 1]] : pts;
      return '{\n  "type": "Polygon",\n  "coordinates": [[\n    ' + shown.join(",\n    ") + "\n  ]]\n}";
    }
    const fullGeojson = (ring) => JSON.stringify({ type: "Polygon", coordinates: [ring.concat([ring[0]])] }, null, 2);

    function panel1() {
      const r = st.run, copy = h("button", { type: "button", class: "sd-btn sd-btn-sm" }, "Copy GeoJSON");
      copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(fullGeojson(r.ring)); copy.textContent = "Copied"; } catch { copy.textContent = "Copy failed"; } setTimeout(() => (copy.textContent = "Copy GeoJSON"), 1800); });
      return h("div", {}, title("1", "Your outline becomes GeoJSON"),
        h("p", { class: "sd-p" }, "Each corner is a [longitude, latitude] pair. The pipeline projects the outline to metres and measures it."),
        h("div", { class: "sd-stats" }, stat("corners", r.ring.length), stat("hectares", r.areaHa, 2), stat("bounding box", fix(r.bbox[2] - r.bbox[0], 4) + "° × " + fix(r.bbox[3] - r.bbox[1], 4) + "°")),
        r.warnings.length ? h("ul", { class: "sd-warn" }, r.warnings.map((w) => h("li", {}, w))) : null,
        h("pre", { class: "sd-code" }, h("code", {}, geojsonText(r.ring))), copy);
    }
    function panel2() {
      const r = st.run;
      return h("div", {}, title("2", "A grid of sample points"),
        h("p", { class: "sd-p" }, "The field is filled with points every " + r.spacing + " m, matching Sentinel-2's 10 m pixels. Only points inside the outline are kept."),
        h("div", { class: "sd-stats" }, stat("sample points", r.points.length), stat("spacing", r.spacing + " m"), stat("limit per request", M.MAX_POINTS)),
        r.warnings.length ? h("ul", { class: "sd-warn" }, r.warnings.map((w) => h("li", {}, w))) : h("p", { class: "sd-p sd-muted" }, "About 100 points per hectare at 10 m spacing."));
    }
    function panel3() {
      const p = st.run.points[st.sel], win = M.windowAt(p.lon, p.lat), mean = win.mean;
      const grid = h("div", { class: "sd-win", role: "img", "aria-label": "3 by 3 window of near-infrared values, mean " + fix(mean.B08) },
        win.pixels.flat().map((px, i) => h("span", { class: "is-pending-fast", style: "background:" + ramp((px.B08 - 0.2) / 0.4) + ";color:" + ((px.B08 - 0.2) / 0.4 > 0.55 ? "#101013" : "#fff") + ";transition-delay:" + i * 35 + "ms" }, fix(px.B08))));
      const bars = M.BAND_NAMES.map((b) => h("div", { class: "sd-band" }, h("span", { class: "sd-band-n" }, b), h("span", { class: "sd-band-bar" }, h("i", { style: "width:0", "data-width": Math.round((mean[b] * 100) / 0.6) + "%" })), h("span", { class: "sd-band-v" }, fix(mean[b]))));
      return h("div", {}, title("3", "Reading the satellite bands"),
        h("p", { class: "sd-p" }, "For each point the extractor reads a 3×3 window of 10 m pixels (30 m across) from Sentinel-2 and takes the mean, for all 12 bands. The map now shows NDVI, a greenness index computed from those bands."),
        h("div", { class: "sd-cols" },
          h("div", {}, h("p", { class: "sd-sub" }, "Near-infrared (B08), window around point " + (st.sel + 1)), grid, h("p", { class: "sd-p sd-muted" }, "Mean " + fix(mean.B08) + " becomes this point's B08.")),
          h("div", {}, h("p", { class: "sd-sub" }, "Its 12 band means"), h("div", { class: "sd-bands" }, bars))),
        h("p", { class: "sd-p sd-muted" }, "Click any point on the map to read its window."));
    }
    function panel4() {
      const p = st.run.points[st.sel], g = p.table.groups;
      const total = M.FEATURE_GROUPS.reduce((n, x) => n + x.count, 0);
      const bar = h("div", { class: "sd-feat-bar", role: "img", "aria-label": total + " features: " + M.FEATURE_GROUPS.map((x) => x.count + " " + x.label).join(", ") },
        M.FEATURE_GROUPS.map((x) => h("span", { style: "flex:0.0001;background:" + FEATURE_COLORS[x.id], "data-flex": String(x.count), title: x.label + ": " + x.count })));
      const keys = h("ul", { class: "sd-feat-key" }, M.FEATURE_GROUPS.map((x) => h("li", {}, h("i", { style: "background:" + FEATURE_COLORS[x.id] }), x.label + " · " + x.count)));
      const mappable = [["indices", "Spectral indices"], ["bands", "Bands"], ["terrain", "Terrain"], ["soil", "SoilGrids priors"]];
      const chips = h("div", { class: "sd-chips", role: "group", "aria-label": "Colour the map by feature group" }, mappable.map(([id, label]) =>
        h("button", { type: "button", class: "sd-chip", "aria-pressed": String(st.group === id), onclick: () => { st.group = id; showStage(4, { soft: true }); } }, label)));
      const vals = {
        indices: Object.entries(g.indices).map(([k, v]) => [k, fix(v)]),
        bands: Object.entries(g.bands).map(([k, v]) => [k, fix(v)]),
        terrain: Object.entries(g.terrain).map(([k, v]) => [k, fix(v, k === "elevation_m" ? 0 : 2)]),
        soil: Object.entries(g.soil).filter(([k]) => k.endsWith("0-5cm")).map(([k, v]) => [k.replace("_0-5cm", ""), fix(v, k.includes("phh2o") ? 2 : 0)]),
      }[st.group];
      const blurb = { indices: "Ten indices computed from the band values, such as NDVI for greenness and NDRE for chlorophyll.", bands: "The raw reflectance in each band, averaged over the 3×3 window.", terrain: "Elevation, slope, aspect and wetness from a 30 m elevation model.", soil: "SoilGrids is a 250 m map, so a whole small field often shares one value: look for blocky colour." }[st.group];
      return h("div", {}, title("4", total + " features per point"),
        h("p", { class: "sd-p" }, "Bands, indices, terrain, climate and SoilGrids priors are stitched into one row of numbers for every point. Pick a group to colour the map by it."),
        bar, keys, chips, h("p", { class: "sd-p sd-muted" }, blurb),
        h("dl", { class: "sd-kv" }, vals.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v)))));
    }
    function nutrientTabs() {
      return h("div", { class: "sd-chips", role: "group", "aria-label": "Colour the map by nutrient" }, Object.entries(M.MODELS).map(([key, m]) =>
        h("button", { type: "button", class: "sd-chip", "aria-pressed": String(st.nutrient === key), onclick: () => { st.nutrient = key; showStage(st.stage, { soft: true }); } }, m.key)));
    }
    function panel5() {
      const cards = Object.entries(M.MODELS).map(([key, m]) => h("div", { class: "sd-model is-pending" },
        h("p", { class: "sd-model-n" }, m.label), h("p", { class: "sd-model-a" }, m.algo),
        h("span", { class: "sd-prog" }, h("i", {})), h("p", { class: "sd-model-s" }, st.run.points.length + " points → " + (m.classes.length === 3 ? "Low / Medium / High" : "pH class"))));
      return h("div", {}, title("5", "Four models, every point"),
        h("p", { class: "sd-p" }, "Each model reads all 57 features and predicts a class for every point on its own. Choose a nutrient to colour the map."),
        h("div", { class: "sd-models" }, cards), nutrientTabs());
    }
    function panel6() {
      const r = st.run.response;
      const rows = Object.entries(M.MODELS).map(([key, m]) => {
        const d = r[key].class_distribution, pre = key === "ph" ? "pH " : "";
        return h("div", { class: "sd-res" },
          h("div", { class: "sd-res-h" }, h("span", { class: "sd-res-n" }, m.label), h("strong", { class: "sd-res-d" }, pre + r[key].dominant_class)),
          h("div", { class: "sd-dist", role: "img", "aria-label": m.classes.map((c) => pre + c + " " + Math.round(d[c] * 100) + "%").join(", ") },
            m.classes.map((c, i) => (d[c] > 0 ? h("span", { style: "flex:0.0001;background:" + classColor(key, i), "data-flex": String(d[c]) }) : null))),
          h("p", { class: "sd-res-t" }, m.classes.filter((c) => d[c] > 0).map((c) => pre + c + " " + Math.round(d[c] * 100) + "%").join(" · ")));
      });
      const json = h("details", { class: "sd-json" }, h("summary", {}, "View as API response (JSON)"), h("pre", { class: "sd-code" }, h("code", {}, JSON.stringify(r, null, 2))));
      return h("div", {}, title("6", "One answer for the field"),
        h("p", { class: "sd-p" }, "The model votes are aggregated: the dominant class is the most common prediction across points, and the bar shows how the points split."),
        h("div", { class: "sd-stats" }, stat("sample_count", r.sample_count), stat("polygon_area_ha", r.polygon_area_ha, 2), stat("warnings", r.warnings.length)),
        r.warnings.length ? h("ul", { class: "sd-warn" }, r.warnings.map((w) => h("li", {}, w))) : null,
        nutrientTabs(), h("div", { class: "sd-results" }, rows), json);
    }
    const PANELS = [panel1, panel2, panel3, panel4, panel5, panel6];

    /* ---------- controls ---------- */
    startBtn.addEventListener("click", async (e) => {
      const viaKeyboard = e.detail === 0; // a real mouse or touch click has detail >= 1
      if (!(await ensureMap())) return;
      if (viaKeyboard) { setField(SAMPLE_RING); return; }
      startDrawing();
    });
    bCancel.addEventListener("click", cancelDrawing);
    bReplay.addEventListener("click", () => {
      if (!st.run) return;
      stopPlay(); cancelAll();
      st.g.pts.clearLayers(); st.g.sel.clearLayers(); st.g.win.clearLayers(); st.selMarker = null;
      st.cur = st.run.points.map(() => GREY.slice());
      st.markers.forEach((m) => m.setStyle({ fillColor: css(GREY) }));
      st.stage = 0;
      play();
    });
    bClear.addEventListener("click", () => {
      stopPlay(); cancelAll();
      if (st.drawing) endDrawing();
      if (st.ready) for (const k of ["field", "win", "pts", "sel", "draw"]) st.g[k].clearLayers();
      st.run = null; st.stage = 0; st.markers = []; st.cur = []; st.selMarker = null; st.revealing = false;
      stepBtns.forEach((b) => { b.disabled = true; b.removeAttribute("aria-current"); b.classList.remove("is-done"); });
      bReplay.hidden = bClear.hidden = true;
      startOverlay.hidden = false;
      legend.replaceChildren(); inspector.textContent = "";
      progress.style.transition = "width 400ms cubic-bezier(0.2, 0.7, 0.2, 1)"; progress.style.width = "0%";
      panel.style.height = ""; panel.replaceChildren(h("p", { class: "sd-panel-empty" }, "Your field's journey through the pipeline will appear here."));
      setStatus("Cleared. Press Draw your field to try another.");
      if (st.ready) st.map.flyTo(HOME.center, HOME.zoom, { duration: reduceMotion.matches ? 0 : 0.9 });
    });
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" && st.drawing) cancelDrawing(); });

    return { el, show() { if (st.ready) st.map.invalidateSize(); else ensureMap(); } };
  }

  window.SoilDemo = { mount };
})();
