/*
 * SoilScan demo: simulation of the pipeline described in the SoilScan-Sentinel2-API README.
 *
 * IMPORTANT: this is an ILLUSTRATION. There is no satellite data and no trained model here.
 * Every number is generated deterministically from the coordinates (the same place always
 * gives the same values), shaped like the real pipeline's inputs and outputs:
 *   polygon -> 10 m grid (<= 500 points) -> 3x3 Sentinel-2 window per point (12 bands)
 *   -> SoilGrids priors (250 m) -> terrain -> 10 spectral indices -> 57 features
 *   -> 4 models (N, P, K, pH) -> per-field aggregation.
 *
 * Pure functions, no DOM, so it can be tested in Node.
 */
(function (root) {
  "use strict";

  const MAX_POINTS = 500;            // the real API's SOILSCAN_MAX_SAMPLE_POINTS default
  const MIN_SPACING = 5, MAX_SPACING = 100; // the real API's sample_spacing_m range
  const COVERAGE = { minLon: 120.3, minLat: 16.2, maxLon: 120.85, maxLat: 16.85 }; // AOI used by the real preprocessing script

  const KX = 111320 * Math.cos((16.46 * Math.PI) / 180); // metres per degree of longitude near Benguet
  const KY = 110574;                                      // metres per degree of latitude

  /* ---------------- deterministic noise ---------------- */
  function hash(a, b, seed) {
    let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  const smooth = (t) => t * t * (3 - 2 * t);
  function vnoise(x, y, seed) {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = smooth(x - x0), fy = smooth(y - y0);
    const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed), c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
    const top = a + (b - a) * fx, bottom = c + (d - c) * fx;
    return top + (bottom - top) * fy;
  }
  const fbm = (x, y, seed) => 0.65 * vnoise(x, y, seed) + 0.35 * vnoise(x * 2.3 + 7, y * 2.3 + 3, seed + 11);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ---------------- geometry ---------------- */
  function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function segmentsCross(p1, p2, p3, p4) {
    const d = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0]);
    const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }
  function selfIntersects(ring) {
    const n = ring.length;
    if (n > 400) return false; // skip the O(n^2) check for huge input
    for (let i = 0; i < n; i++) {
      const a1 = ring[i], a2 = ring[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue; // adjacent through the closing edge
        if (segmentsCross(a1, a2, ring[j], ring[(j + 1) % n])) return true;
      }
    }
    return false;
  }
  const ringArea = (xy) => {
    let s = 0;
    for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) s += xy[j][0] * xy[i][1] - xy[i][0] * xy[j][1];
    return Math.abs(s) / 2;
  };

  /**
   * Accepts a GeoJSON string or object (Polygon, MultiPolygon, Feature or FeatureCollection) or a bare ring.
   * Returns { ring: [[lon,lat],...] (open), warnings: [] } or { error }.
   */
  function parseField(input) {
    const warnings = [];
    let obj = input;
    if (typeof input === "string") {
      try { obj = JSON.parse(input); } catch { return { error: "That isn't valid JSON." }; }
    }
    let geom = obj;
    if (Array.isArray(obj)) geom = { type: "Polygon", coordinates: [obj] };
    if (geom && geom.type === "FeatureCollection") {
      const f = (geom.features || []).find((x) => x && x.geometry && /Polygon/.test(x.geometry.type));
      if (!f) return { error: "No Polygon found in that FeatureCollection." };
      geom = f.geometry;
    } else if (geom && geom.type === "Feature") geom = geom.geometry;
    if (!geom || !geom.type) return { error: "Expected a GeoJSON Polygon." };
    let rings;
    if (geom.type === "Polygon") rings = geom.coordinates;
    else if (geom.type === "MultiPolygon") {
      rings = geom.coordinates && geom.coordinates[0];
      if (geom.coordinates && geom.coordinates.length > 1) warnings.push("MultiPolygon: only the first polygon is used.");
    } else return { error: `Expected a Polygon, got ${geom.type}.` };
    if (!Array.isArray(rings) || !Array.isArray(rings[0])) return { error: "The polygon has no coordinates." };
    if (rings.length > 1) warnings.push("Polygon holes are ignored.");
    let ring = rings[0].map((c) => (Array.isArray(c) ? [Number(c[0]), Number(c[1])] : [NaN, NaN]));
    if (ring.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return { error: "Coordinates must be numbers: [longitude, latitude]." };
    if (ring.some(([x, y]) => Math.abs(x) > 180 || Math.abs(y) > 90)) return { error: "Coordinates out of range. Use [longitude, latitude] in degrees." };
    const first = ring[0], last = ring[ring.length - 1];
    if (ring.length > 1 && first[0] === last[0] && first[1] === last[1]) ring = ring.slice(0, -1);
    if (ring.length < 3) return { error: "A polygon needs at least 3 corners." };
    if (selfIntersects(ring)) return { error: "The polygon crosses itself. Draw a simple outline." };
    return { ring, warnings };
  }

  /* ---------------- per-location values ---------------- */
  const elevationAt = (gx, gy) => 1450 + 140 * fbm(gx / 350, gy / 350, 101) + 60 * vnoise(gx / 90, gy / 90, 102);

  function bandsAt(gx, gy) {
    const v = clamp(0.15 + 0.7 * fbm(gx / 70, gy / 70, 201), 0.05, 0.95); // canopy cover
    const m = fbm(gx / 140, gy / 140, 202);                                // moisture
    const tex = (k) => (vnoise(gx / 25, gy / 25, 300 + k) - 0.5) * 0.02;
    return {
      B01: 0.04 + 0.03 * (1 - v) + tex(1),
      B02: 0.045 + 0.05 * (1 - v) + tex(2),
      B03: 0.07 + 0.03 * v + 0.04 * (1 - v) + tex(3),
      B04: 0.04 + 0.1 * (1 - v) + tex(4),
      B05: 0.09 + 0.04 * v + 0.025 * (1 - v) + tex(5),
      B06: 0.18 + 0.12 * v + tex(6),
      B07: 0.22 + 0.16 * v + tex(7),
      B08: 0.24 + 0.3 * v + tex(8),
      B8A: 0.26 + 0.28 * v + tex(9),
      B09: 0.28 + 0.2 * v + tex(10),
      B11: 0.2 + 0.12 * (1 - v) - 0.07 * m + tex(11),
      B12: 0.12 + 0.1 * (1 - v) - 0.03 * m + tex(12),
    };
  }
  const BAND_NAMES = ["B01", "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B09", "B11", "B12"];

  /** The real extractor reads a 3x3 window (30 m) of 10 m pixels and takes the mean. */
  function windowAt(lon, lat) {
    const gx = lon * KX, gy = lat * KY;
    const px = Math.floor(gx / 10), py = Math.floor(gy / 10);
    const pixels = []; // rows north to south, each a band map
    for (let dy = 1; dy >= -1; dy--) {
      const row = [];
      for (let dx = -1; dx <= 1; dx++) {
        const cx = px + dx, cy = py + dy;
        const b = bandsAt((cx + 0.5) * 10, (cy + 0.5) * 10);
        const jitter = (hash(cx, cy, 77) - 0.5) * 0.03; // pixel-to-pixel speckle
        const out = {};
        for (const k of BAND_NAMES) out[k] = Math.max(0.005, b[k] * (1 + jitter));
        row.push(out);
      }
      pixels.push(row);
    }
    const mean = {}, std = {};
    for (const k of BAND_NAMES) {
      const vals = pixels.flat().map((p) => p[k]);
      const mu = vals.reduce((a, b) => a + b, 0) / 9;
      mean[k] = mu;
      std[k] = Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / 9) + 0.003 + 0.01 * vnoise(gx / 60, gy / 60, 400);
    }
    return { pixels, mean, std, center: { px, py } };
  }

  function indicesFrom(b) {
    const { B02, B03, B04, B05, B08, B11 } = b, B8A = b.B8A;
    return {
      NDVI: (B08 - B04) / (B08 + B04),
      EVI: (2.5 * (B08 - B04)) / (B08 + 6 * B04 - 7.5 * B02 + 1),
      SAVI: (1.5 * (B08 - B04)) / (B08 + B04 + 0.5),
      MSAVI: (2 * B08 + 1 - Math.sqrt((2 * B08 + 1) ** 2 - 8 * (B08 - B04))) / 2,
      NDRE: (B8A - B05) / (B8A + B05),
      "CHL-re": B8A / B05 - 1,
      BSI: (B11 + B04 - (B08 + B02)) / (B11 + B04 + (B08 + B02)),
      BI: Math.sqrt((B04 * B04 + B08 * B08) / 2),
      NDWI: (B03 - B08) / (B03 + B08),
      NDMI: (B08 - B11) / (B08 + B11),
    };
  }

  function terrainAt(lon, lat) {
    const gx = lon * KX, gy = lat * KY, h = 10;
    const e = elevationAt(gx, gy);
    const dzdx = (elevationAt(gx + h, gy) - elevationAt(gx - h, gy)) / (2 * h);
    const dzdy = (elevationAt(gx, gy + h) - elevationAt(gx, gy - h)) / (2 * h);
    const slope = Math.atan(Math.hypot(dzdx, dzdy));
    const aspect = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360; // direction the slope faces
    const lap = (elevationAt(gx + h, gy) + elevationAt(gx - h, gy) + elevationAt(gx, gy + h) + elevationAt(gx, gy - h) - 4 * e) / (h * h);
    const catchment = 60 + 400 * fbm(gx / 200, gy / 200, 103);
    return {
      elevation_m: e,
      slope_deg: (slope * 180) / Math.PI,
      aspect_deg: aspect,
      twi: Math.log(catchment / Math.max(Math.tan(slope), 0.02)),
      curvature: lap * 100,
      northness: Math.cos((aspect * Math.PI) / 180),
      eastness: Math.sin((aspect * Math.PI) / 180),
    };
  }

  /** SoilGrids is 250 m: every point inside the same ~250 m cell shares one value (that's the real behaviour). */
  function soilGridsAt(lon, lat) {
    const cx = Math.floor(lon / 0.00225), cy = Math.floor(lat / 0.00226);
    const r = (k) => hash(cx, cy, 500 + k);
    const props = {
      phh2o: 5.0 + 1.5 * r(1),     // pH
      soc: 80 + 90 * r(2),         // dg/kg
      nitrogen: 200 + 250 * r(3),  // cg/kg
      clay: 180 + 260 * r(4),      // g/kg
      sand: 300 + 300 * r(5),      // g/kg
      cec: 120 + 180 * r(6),       // mmol/kg
    };
    const out = {};
    for (const [k, v] of Object.entries(props)) {
      out[`sg_${k}_0-5cm`] = v;
      out[`sg_${k}_5-15cm`] = v * (1 + (r(7) - 0.5) * 0.06);
    }
    return out;
  }

  /* ---------------- the 57-feature table ---------------- */
  const FEATURE_GROUPS = [
    { id: "bands", label: "Sentinel-2 bands", count: 12, blurb: "Mean of the 3×3 window, B01 to B12 (12 bands)." },
    { id: "std", label: "Band std", count: 12, blurb: "Variation across the 3×3 window and tiles." },
    { id: "climate", label: "Microclimate", count: 3, blurb: "Temperature, humidity, altitude." },
    { id: "terrain", label: "Terrain", count: 7, blurb: "Elevation, slope, aspect, wetness index, curvature, northness, eastness." },
    { id: "soil", label: "SoilGrids priors", count: 12, blurb: "6 soil properties at 2 depths, from a 250 m map." },
    { id: "indices", label: "Spectral indices", count: 10, blurb: "NDVI, EVI, SAVI, MSAVI, NDRE, CHL-re, BSI, BI, NDWI, NDMI." },
    { id: "crop", label: "Crop type", count: 1, blurb: "One-hot encoded inside the model pipeline." },
  ];

  function featureTable(lon, lat, opts) {
    const win = windowAt(lon, lat);
    const terrain = terrainAt(lon, lat);
    const soil = soilGridsAt(lon, lat);
    const indices = indicesFrom(win.mean);
    const climate = {
      temperature_c: ((opts && opts.temperature_c) || 18) - (terrain.elevation_m - 1450) * 0.006,
      humidity_percent: (opts && opts.humidity_percent) || 80,
      altitude_m: terrain.elevation_m,
    };
    const bands = {};
    const std = {};
    for (const k of BAND_NAMES) { bands[k] = win.mean[k]; std[`${k}_std`] = win.std[k]; }
    return { window: win, groups: { bands, std, climate, terrain, soil, indices, crop: { crop_type: (opts && opts.crop_type) || "unknown" } } };
  }
  const featureVector = (table) => Object.values(table.groups).flatMap((g) => Object.values(g));

  /* ---------------- the four models ---------------- */
  const NPK = ["Low", "Medium", "High"];
  const PH = [4.0, 4.4, 4.8, 5.2, 5.6, 6.0, 6.4, 6.8, 7.2, 7.6].map((v) => v.toFixed(1));
  const MODELS = {
    nitrogen: { key: "N", label: "Nitrogen (N)", algo: "Random Forest", classes: NPK },
    phosphorus: { key: "P", label: "Phosphorus (P)", algo: "Random Forest", classes: NPK },
    potassium: { key: "K", label: "Potassium (K)", algo: "SVM (RBF)", classes: NPK },
    ph: { key: "pH", label: "pH", algo: "Random Forest", classes: PH },
  };

  function softProbs(center, centers, width) {
    const w = centers.map((c) => Math.exp(-0.5 * ((center - c) / width) ** 2));
    const s = w.reduce((a, b) => a + b, 0) || 1;
    return w.map((x) => x / s);
  }
  const argmax = (arr) => arr.reduce((best, v, i) => (v > arr[best] ? i : best), 0);

  const nOf = (v, lo, hi) => clamp((v - lo) / (hi - lo), 0, 1);
  function rawLatents(table, lon, lat) {
    const g = table.groups, gx = lon * KX, gy = lat * KY;
    // A little of each driver is local (tens of metres), the rest is coarser: fields mix classes, like real ones.
    const nitrogen = 0.34 * nOf(g.indices.NDRE, 0.15, 0.45) + 0.28 * nOf(g.indices.NDVI, 0.35, 0.8) + 0.13 * nOf(g.soil["sg_nitrogen_0-5cm"], 200, 450) + 0.25 * vnoise(gx / 55, gy / 55, 511);
    const phosphorus = 0.3 * nOf(g.soil["sg_soc_0-5cm"], 80, 170) + 0.25 * nOf(g.terrain.twi, 4, 10) + 0.12 * vnoise(gx / 120, gy / 120, 501) + 0.33 * vnoise(gx / 50, gy / 50, 512);
    const potassium = 0.3 * nOf(g.soil["sg_clay_0-5cm"], 180, 440) + 0.2 * nOf(g.soil["sg_cec_0-5cm"], 120, 300) + 0.15 * nOf(g.terrain.slope_deg, 0, 12) + 0.35 * vnoise(gx / 60, gy / 60, 513);
    return { nitrogen, phosphorus, potassium };
  }

  // Standardise each latent against a deterministic sample of the whole region, so Low / Medium / High
  // are roughly regional terciles (computed once, lazily).
  let calib = null;
  function calibration() {
    if (calib) return calib;
    const acc = { nitrogen: [], phosphorus: [], potassium: [] };
    for (let i = 0; i < 1200; i++) {
      const lon = 120.45 + 0.3 * hash(i, 1, 9001), lat = 16.3 + 0.4 * hash(i, 2, 9002);
      const t = featureTable(lon, lat);
      const r = rawLatents(t, lon, lat);
      for (const k of Object.keys(acc)) acc[k].push(r[k]);
    }
    calib = {};
    for (const k of Object.keys(acc)) {
      const mu = acc[k].reduce((x, y) => x + y, 0) / acc[k].length;
      calib[k] = { mu, sd: Math.sqrt(acc[k].reduce((x, y) => x + (y - mu) ** 2, 0) / acc[k].length) || 1 };
    }
    return calib;
  }

  function predictPoint(table, lon, lat) {
    const g = table.groups, gx = lon * KX, gy = lat * KY, c = calibration(), raw = rawLatents(table, lon, lat);
    const z = (k) => (raw[k] - c[k].mu) / c[k].sd;
    const phValue = clamp(g.soil["sg_phh2o_0-5cm"] - (g.terrain.elevation_m - 1450) * 0.0015 + (vnoise(gx / 80, gy / 80, 503) - 0.5) * 0.7, 4.0, 7.6);
    const centers = [-0.9, 0, 0.9];
    const probs = {
      nitrogen: softProbs(z("nitrogen"), centers, 0.55),
      phosphorus: softProbs(z("phosphorus"), centers, 0.55),
      potassium: softProbs(z("potassium"), centers, 0.55),
      ph: softProbs(phValue, PH.map(Number), 0.38),
    };
    const cls = {};
    for (const k of Object.keys(MODELS)) cls[k] = argmax(probs[k]);
    return { probs, cls, latent: { nitrogen: z("nitrogen"), phosphorus: z("phosphorus"), potassium: z("potassium"), ph: phValue } };
  }

  /* ---------------- the whole run ---------------- */
  function buildGrid(frame, ringXY, areaM2) {
    const warnings = [];
    const xs = ringXY.map((p) => p[0]), ys = ringXY.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const gen = (s) => {
      const pts = [];
      for (let y = minY + s / 2; y < maxY; y += s) for (let x = minX + s / 2; x < maxX; x += s) if (pointInRing(x, y, ringXY)) pts.push([x, y]);
      return pts;
    };
    let s = 10;
    while (areaM2 / (s * s) > MAX_POINTS * 1.15 && s < MAX_SPACING) s += 5;
    if (((maxX - minX) / s) * ((maxY - minY) / s) > 400000) return { error: "That field is too large for the demo. Draw something smaller." };
    let pts = gen(s);
    while (pts.length > MAX_POINTS && s < MAX_SPACING) { s += 5; pts = gen(s); }
    if (pts.length > MAX_POINTS) return { error: "That field is too large for the demo (over about 500 ha). Draw something smaller." };
    if (pts.length === 0 && s === 10) { s = MIN_SPACING; pts = gen(s); if (pts.length) warnings.push("Field is small: sample spacing reduced to 5 m."); }
    if (pts.length === 0) return { error: "That field is too small to hold a sample point. Draw a larger one." };
    if (s > 10) warnings.push(`Sample spacing increased to ${s} m to stay under the ${MAX_POINTS}-point limit.`);
    return { points: pts.map(([x, y]) => frame.toLonLat(x, y)), spacing: s, warnings };
  }

  function run(input, opts) {
    const parsed = parseField(input);
    if (parsed.error) return { error: parsed.error };
    const ring = parsed.ring;
    const lon0 = ring.reduce((a, p) => a + p[0], 0) / ring.length, lat0 = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const frame = {
      toXY: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * KY],
      toLonLat: (x, y) => [lon0 + x / kx, lat0 + y / KY],
    };
    const ringXY = ring.map(([lo, la]) => frame.toXY(lo, la));
    const areaM2 = ringArea(ringXY);
    if (areaM2 < 1) return { error: "That polygon has no area." };
    const grid = buildGrid(frame, ringXY, areaM2);
    if (grid.error) return { error: grid.error };

    const warnings = [...parsed.warnings, ...grid.warnings];
    if (lon0 < COVERAGE.minLon || lon0 > COVERAGE.maxLon || lat0 < COVERAGE.minLat || lat0 > COVERAGE.maxLat) {
      warnings.push("Outside the Benguet area the real model covers. The demo still runs, on simulated data.");
    }

    const points = grid.points.map(([lon, lat]) => {
      const table = featureTable(lon, lat, opts);
      return { lon, lat, table, pred: predictPoint(table, lon, lat) };
    });

    const response = {};
    for (const [key, m] of Object.entries(MODELS)) {
      const n = points.length;
      const counts = m.classes.map(() => 0), probSum = m.classes.map(() => 0);
      for (const p of points) { counts[p.pred.cls[key]]++; p.pred.probs[key].forEach((v, i) => (probSum[i] += v)); }
      const dist = {}, mean = {};
      m.classes.forEach((c, i) => { dist[c] = Math.round((counts[i] / n) * 100) / 100; mean[c] = Math.round((probSum[i] / n) * 100) / 100; });
      const dom = argmax(counts);
      response[key] = { dominant_class: m.classes[dom], class_distribution: dist, mean_probability: mean };
    }
    response.sample_count = points.length;
    response.polygon_area_ha = Math.round((areaM2 / 10000) * 100) / 100;
    response.warnings = warnings;

    return {
      ring, areaHa: areaM2 / 10000, spacing: grid.spacing, points, response, warnings,
      bbox: [Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))],
      centroid: [lon0, lat0],
    };
  }

  const api = { run, parseField, windowAt, featureTable, featureVector, indicesFrom, MODELS, FEATURE_GROUPS, BAND_NAMES, MAX_POINTS, COVERAGE, KX, KY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoilModel = api;
})(typeof window !== "undefined" ? window : globalThis);
