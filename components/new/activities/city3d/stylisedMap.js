// Stylised 3D basemap: soft pastel ground painted from vector data, LoD2 buildings with
// baked ambient occlusion, and thousands of instanced low-poly trees.
//
// Self-contained: it takes THREE and a plain data object (local metres, x east, z south, y up) and returns
// Three.js objects, reading no globals and no DOM other than offscreen canvases. WanderGrid draws it inside the
// Mapbox 3D city map (cityHybrid.js). Ported from Traquets (dashboard/stylised_map.js).
//
// Data shape (every list is optional except bounds and terrain):
//   bounds:    [xMin, xMax, zMin, zMax]
//   terrain:   { x_min, z_min, step, cols, rows, heights }   row-major, rows along z
//   buildings: [{ roof: number[], wall: number[] }]          flat triangle soups, xyz
//   surfaces:  [{ kind: "asphalt"|"paving"|"island", rings }]
//   lawns, parks, woods, water, plazas: [rings]   (parks are lawns where trees may grow)
//   roads:     [{ points, width }]   road centre lines, where there are no street surfaces          rings = [[[x, z], ...], holes...]
//   pitches:   [{ rings }]
//   paths:     [{ points, width, material }]       also steps, bridges
//   streams, trams, fences: [{ points, width? }]
//   crossings: [{ a: [x, z], b: [x, z], zebra }]
//   trees:     [[x, z, height, crownRadius, style]]   style 0..5, 3 = conifer
//   road paint: sharrows, giveWays, trafficCalming, roadMarkings, parkingBays
//              [{ point: [x, z], angle, kind?, length?, width? }]  angle = direction of travel
//   pitches may carry { sport, surface, center, angle, length, width } for court lines
//   furniture: [{ point, kind, angle }]  lamps: [[x, z]]  shelters: [{ point, angle, length, width }]
//   stops:     [{ point, angle }]
//   kerbs:     [{ point, angle, tactile }]   parcels: [ring]  (plot boundaries, drawn faintly)
//   vegetation: { canvas, bounds: [xMin, xMax, zMin, zMax] }  greenness mask (alpha)

export const DEFAULT_PALETTE = {
  background: "#eef2f3",
  ground: "#f7f7f5",
  garden: "#d9ecd2",
  lawn: "#cde9c9",
  wood: "#b9dfbb",
  pitch: "#bfe3c7",
  pitchLine: "#f4f8ef",
  water: "#8fd3c5",
  waterEdge: "#79c6b7",
  asphalt: "#f3f4f5",
  asphaltEdge: "#7d848a",
  kerbLine: 0.22,
  paving: "#f6f6f3",
  pavingEdge: "#b8bcbf",
  island: "#eceeea",
  plaza: "#f3d5ad",
  pathPaved: "#f6f8f2",
  pathGravel: "#efe5d2",
  pathEdge: "#c8cec6",
  bridge: "#e7d6bd",
  rail: "#6c737b",
  railBed: "#dcdedc",
  fence: "#c3c1ba",
  hedge: "#8cc58a",
  gardenWall: "#e2ddd3",
  // Atlas streets are white, so markings are printed in soft grey (white in other themes).
  crossing: "#b4bcc4",
  paint: "#9aa5af",
  speedTable: "#ebe1d2",
  pitchClay: "#ecc9ad",
  pitchHard: "#d5dde4",
  pitchTurf: "#bfdeb2",
  furniture: "#a9aeb3",
  bench: "#cdb79c",
  post: "#8d9399",
  shelterRoof: "#dfe3e7",
  glass: "#cfe4ec",
  shed: "#b9c1c8",
  shedRoof: "#5f6870",
  shedAccent: "#4f8fca",
  tactile: "#dcc28c",
  parcel: "#d3cdbf",
  // Detailed surveyed buildings (UrbIS LoD2): light walls, warm pitched roofs.
  wall: "#dce1e6",
  roofFlat: "#f1f2f4",
  roofPitched: "#e8d9d3",
  // World data (Overture extrusions) and merged bundles: quiet blue-grey blocks.
  plainWall: "#cfdadf",
  plainRoof: "#e2e9ec",
  trunk: "#a39079",
  treeScale: 0.8,
  treeStyles: ["#8fcf8c", "#7cc485", "#a6dba0", "#6db985", "#95d49a", "#84c98f"],
};

// Themes share the geometry and only change colours (and, for watercolour, a paper wash).
export const THEMES = {
  atlas: { label: "Atlas", palette: DEFAULT_PALETTE },
  watercolour: {
    label: "Watercolour",
    palette: {
      ...DEFAULT_PALETTE,
      background: "#f2f0ea",
      ground: "#f5f2eb",
      garden: "#bfe0ab",
      lawn: "#b0dc9c",
      wood: "#86c48a",
      pitch: "#a9d79a",
      water: "#9dd2ec",
      waterEdge: "#5ea9d2",
      asphalt: "#bcc6d1",
      asphaltEdge: "#a3afbd",
      paint: "#ffffff",
      crossing: "#ffffff",
      paving: "#eef0ee",
      pavingEdge: "#c9d0d6",
      island: "#e7ebe5",
      plaza: "#ede3d2",
      pathPaved: "#fafaf5",
      pathGravel: "#f3ecdc",
      pathEdge: "#ffffff",
      plainWall: "#dce1e6",
      plainRoof: "#f1f2f4",
      treeStyles: ["#78c06d", "#62af63", "#92ce7b", "#55a260", "#80c57a", "#6bb96d"],
      wash: true,
    },
  },
  classic: {
    label: "Classic",
    palette: {
      ...DEFAULT_PALETTE,
      background: "#f1f2ee",
      ground: "#eeede8",
      garden: "#dce8cf",
      lawn: "#d2e5c1",
      wood: "#c3dcb2",
      pitch: "#c4e0b8",
      water: "#a7dad0",
      waterEdge: "#8fcdc1",
      asphalt: "#d8d8d5",
      asphaltEdge: "#bdbbb5",
      paint: "#ffffff",
      crossing: "#ffffff",
      kerbLine: 0,
      paving: "#f5efe5",
      pavingEdge: "#d6cfc2",
      island: "#ece6db",
      plaza: "#f2dfc5",
      pathPaved: "#fbfaf6",
      pathGravel: "#f0e6d3",
      pathEdge: "#d3ccbd",
      plainWall: "#dce1e6",
      plainRoof: "#f1f2f4",
      trunk: "#9b8775",
      treeScale: 1,
      treeStyles: ["#9cc98b", "#86bc7a", "#b0d49b", "#72a67b", "#b99b99", "#79ad70"],
    },
  },
};

// Seamless soft noise (0..1) for the watercolour wash, built once.
let washCanvas = null;
function getWashCanvas() {
  if (washCanvas || typeof document === "undefined") return washCanvas;
  const n = 256;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(n, n);
  const rnd = rng(97531);
  const octave = (cells) => {
    const g = Array.from({ length: cells * cells }, () => rnd());
    const at = (i, j) => g[((j + cells) % cells) * cells + ((i + cells) % cells)];
    return (x, y) => {
      const fx = (x / n) * cells, fy = (y / n) * cells;
      const i = Math.floor(fx), j = Math.floor(fy);
      const u = smoothstep(0, 1, fx - i), v = smoothstep(0, 1, fy - j);
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    };
  };
  const o = [octave(4), octave(9), octave(21), octave(50)];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = 0.45 * o[0](x, y) + 0.3 * o[1](x, y) + 0.17 * o[2](x, y) + 0.08 * o[3](x, y);
      const k = (y * n + x) * 4;
      const a = Math.round(255 * v);
      img.data[k] = img.data[k + 1] = img.data[k + 2] = a;
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  washCanvas = c;
  return c;
}

export function makeTerrainSampler(t) {
  const { x_min: x0, z_min: z0, step, cols, rows, heights } = t;
  return (x, z) => {
    const fx = Math.min(cols - 1.0001, Math.max(0, (x - x0) / step));
    const fz = Math.min(rows - 1.0001, Math.max(0, (z - z0) / step));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * cols + ix;
    const a = heights[i] * (1 - tx) + heights[i + 1] * tx;
    const b = heights[i + cols] * (1 - tx) + heights[i + cols + 1] * tx;
    return a * (1 - tz) + b * tz;
  };
}

// Deterministic small RNG so trees keep their colours between reloads.
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function smoothstep(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------------
// Ground painting
// ---------------------------------------------------------------------------------

function bboxOfPoints(pts, pad = 0) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  return [x0 - pad, x1 + pad, z0 - pad, z1 + pad];
}

function withBox(list, getPts, pad) {
  return (list || [])
    .map((f) => {
      const pts = getPts(f);
      return pts && pts.length ? { f, box: bboxOfPoints(pts, pad) } : null;
    })
    .filter(Boolean);
}

function overlaps(box, v) {
  return box[1] >= v.x0 && box[0] <= v.x1 && box[3] >= v.z0 && box[2] <= v.z1;
}

function tracePolygon(ctx, rings) {
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue;
    ctx.moveTo(ring[0][0], ring[0][1]);
    for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
    ctx.closePath();
  }
}

function traceLine(ctx, pts) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
}

function offsetLine(pts, d) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[Math.max(0, i - 1)];
    const n = pts[Math.min(pts.length - 1, i + 1)];
    const dx = n[0] - p[0];
    const dz = n[1] - p[1];
    const len = Math.hypot(dx, dz) || 1;
    out.push([pts[i][0] - (dz / len) * d, pts[i][1] + (dx / len) * d]);
  }
  return out;
}

// Precompute per-feature bounding boxes once, so each ground tile only draws what it overlaps.
export function indexGroundFeatures(data) {
  const ringsOf = (r) => r && r[0];
  return {
    lawns: withBox([...(data.parks || []), ...(data.lawns || [])], ringsOf, 0),
    roads: withBox(data.roads, (r) => r.points, 10),
    woods: withBox(data.woods, ringsOf, 0),
    water: withBox(data.water, ringsOf, 1),
    plazas: withBox(data.plazas, ringsOf, 0),
    pitches: withBox(data.pitches, (p) => p.rings && p.rings[0], 1),
    surfaces: withBox(data.surfaces, (s) => s.rings && s.rings[0], 1),
    paths: withBox(data.paths, (p) => p.points, 3),
    steps: withBox(data.steps, (p) => p.points, 3),
    bridges: withBox(data.bridges, (p) => p.points, 3),
    streams: withBox(data.streams, (p) => p.points, 4),
    trams: withBox(data.trams, (p) => p.points, 3),
    fences: withBox(data.fences, (p) => p.points, 1),
    crossings: withBox(data.crossings, (c) => [c.a, c.b], 3),
    parcels: withBox(data.parcels, (r) => r, 1),
    paint: withBox(
      [
        ...(data.sharrows || []).map((m) => ({ ...m, kind: "sharrow" })),
        ...(data.giveWays || []).map((m) => ({ ...m, kind: "give_way" })),
        ...(data.trafficCalming || []).map((m) => ({ ...m, kind: `calming_${m.kind}` })),
        ...(data.roadMarkings || []),
        ...(data.parkingBays || []).map((m) => ({ ...m, kind: "parking_bay" })),
        ...(data.kerbs || []).filter((k) => k.tactile).map((m) => ({ ...m, kind: "tactile" })),
      ],
      (m) => m.point && [m.point],
      4,
    ),
  };
}

function pitchColor(p, pal) {
  const surf = p.surface || "";
  if (/clay/.test(surf)) return pal.pitchClay;
  if (/asphalt|concrete|tartan|acrylic|paved|hard/.test(surf)) return pal.pitchHard;
  if (/artificial|turf/.test(surf)) return pal.pitchTurf;
  return pal.pitch;
}

// Draw in a local frame: u along `angle`, v across it, metres.
function inFrame(ctx, x, z, angle, fn) {
  ctx.save();
  ctx.translate(x, z);
  ctx.rotate(angle || 0);
  fn();
  ctx.restore();
}

function drawCourtLines(ctx, p, pal) {
  if (!p.center || !(p.length > 8) || !(p.width > 5)) return;
  const L = p.length * 0.9, W = p.width * 0.86;
  inFrame(ctx, p.center[0], p.center[1], p.angle, () => {
    ctx.strokeStyle = pal.pitchLine;
    ctx.lineWidth = 0.12;
    ctx.lineCap = "butt";
    ctx.strokeRect(-L / 2, -W / 2, L, W);
    ctx.beginPath();
    ctx.moveTo(0, -W / 2);
    ctx.lineTo(0, W / 2);
    if (p.sport === "tennis") {
      const sl = Math.min(6.4, L * 0.27);
      const sw = W * 0.37;
      ctx.moveTo(-sl, -sw); ctx.lineTo(sl, -sw);
      ctx.moveTo(-sl, sw); ctx.lineTo(sl, sw);
      ctx.moveTo(-sl, -sw); ctx.lineTo(-sl, sw);
      ctx.moveTo(sl, -sw); ctx.lineTo(sl, sw);
      ctx.moveTo(-sl, 0); ctx.lineTo(sl, 0);
      ctx.stroke();
      ctx.lineWidth = 0.08;
    } else {
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(W * 0.18, 9), 0, Math.PI * 2);
      if (p.sport === "basketball" || p.sport === "multi") {
        ctx.moveTo(-L / 2 + 5.8, 0);
        ctx.arc(-L / 2 + 1.6, 0, 4.2, 0, Math.PI * 2);
        ctx.moveTo(L / 2 - 1.6 + 4.2, 0);
        ctx.arc(L / 2 - 1.6, 0, 4.2, 0, Math.PI * 2);
      } else {
        const bw = Math.min(W * 0.55, 40), bd = Math.min(L * 0.15, 16);
        ctx.rect(-L / 2, -bw / 2, bd, bw);
        ctx.rect(L / 2 - bd, -bw / 2, bd, bw);
      }
    }
    ctx.stroke();
    ctx.lineCap = "round";
  });
}

function fillPoly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

function drawRoadPaint(ctx, m, pal) {
  const [x, z] = m.point;
  ctx.fillStyle = pal.paint;
  ctx.strokeStyle = pal.paint;
  inFrame(ctx, x, z, m.angle, () => {
    switch (m.kind) {
      case "oneway_arrow":
      case "roundabout_arrow": {
        const s = m.kind === "roundabout_arrow" ? 0.8 : 1;
        fillPoly(ctx, [[-0.9 * s, -0.1 * s], [0.35 * s, -0.1 * s], [0.35 * s, -0.32 * s], [0.95 * s, 0], [0.35 * s, 0.32 * s], [0.35 * s, 0.1 * s], [-0.9 * s, 0.1 * s]]);
        break;
      }
      case "contraflow_bike":
      case "sharrow": {
        for (const u of [0.85, 0.55]) fillPoly(ctx, [[u + 0.18, 0], [u - 0.14, 0.36], [u - 0.25, 0.36], [u + 0.04, 0], [u - 0.25, -0.36], [u - 0.14, -0.36]]);
        ctx.lineWidth = 0.08;
        ctx.beginPath();
        ctx.arc(-0.52, 0, 0.2, 0, Math.PI * 2);
        ctx.moveTo(0.34, 0);
        ctx.arc(0.14, 0, 0.2, 0, Math.PI * 2);
        ctx.moveTo(-0.52, 0);
        ctx.lineTo(-0.15, -0.02);
        ctx.lineTo(0.14, 0);
        ctx.stroke();
        break;
      }
      case "give_way":
        for (const v of [-1.2, -0.6, 0, 0.6, 1.2]) fillPoly(ctx, [[-0.25, v], [0.22, v - 0.21], [0.22, v + 0.21]]);
        break;
      case "zone30": {
        ctx.lineWidth = 0.12;
        ctx.strokeRect(-0.7, -0.7, 1.4, 1.4);
        // "30" read along the road: digits stacked across v, drawn as bars.
        ctx.lineWidth = 0.11;
        ctx.beginPath();
        ctx.moveTo(0.4, -0.42); ctx.lineTo(0.4, -0.1); ctx.lineTo(-0.4, -0.1); ctx.lineTo(-0.4, -0.42);
        ctx.moveTo(0, -0.42); ctx.lineTo(0, -0.1);
        ctx.rect(-0.4, 0.1, 0.8, 0.32);
        ctx.stroke();
        break;
      }
      case "tactile":
        ctx.fillStyle = pal.tactile;
        ctx.fillRect(-0.46, -0.27, 0.92, 0.53);
        break;
      case "parking_bay": {
        const hl = (m.length || 5) / 2, hw = (m.width || 1.9) / 2;
        ctx.lineWidth = 0.1;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(-hl, -hw); ctx.lineTo(-hl, hw);
        ctx.moveTo(hl, -hw); ctx.lineTo(hl, hw);
        ctx.moveTo(-hl, hw); ctx.lineTo(-hl + 0.75, hw);
        ctx.moveTo(hl - 0.75, hw); ctx.lineTo(hl, hw);
        ctx.stroke();
        ctx.lineCap = "round";
        break;
      }
      case "calming_table":
      case "calming_hump":
      case "calming_cushion": {
        const len = m.kind === "calming_table" ? 4 : m.kind === "calming_hump" ? 2.2 : 2;
        const wid = m.kind === "calming_cushion" ? 1.8 : 5;
        ctx.fillStyle = pal.speedTable;
        ctx.fillRect(-len / 2, -wid / 2, len, wid);
        ctx.fillStyle = pal.paint;
        for (const v of [-wid / 4, wid / 4]) fillPoly(ctx, [[-len / 2 + 0.15, v - 0.35], [-len / 2 + 0.75, v], [-len / 2 + 0.15, v + 0.35]]);
        break;
      }
      default:
        break;
    }
  });
}

// Paint one ground tile. view = { x0, x1, z0, z1 } in metres; the canvas covers it exactly.
function paintWash(ctx, rings, view) {
  const noise = getWashCanvas();
  if (!noise || typeof DOMMatrix === "undefined") return;
  const pat = ctx.createPattern(noise, "repeat");
  // 1.4 m per noise pixel: blotches of 30-90 m, continuous across tiles (world-anchored).
  pat.setTransform(new DOMMatrix().scale(1.4, 1.4));
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = pat;
  ctx.fillRect(view.x0, view.z0, view.x1 - view.x0, view.z1 - view.z0);
  if (rings.length) {
    ctx.beginPath();
    for (const r of rings) tracePolygon(ctx, r);
    ctx.clip("evenodd");
    ctx.globalAlpha = 0.26;
    ctx.fillRect(view.x0, view.z0, view.x1 - view.x0, view.z1 - view.z0);
    // Pigment pools at the edges, as when a wash dries.
    ctx.globalAlpha = 0.1;
    ctx.strokeStyle = "#4d6b4f";
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
  ctx.restore();
}

export function paintGroundTile(ctx, data, index, view, pal = DEFAULT_PALETTE, opts = {}) {
  const { width, height } = ctx.canvas;
  const sx = width / (view.x1 - view.x0);
  const sz = height / (view.z1 - view.z0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pal.ground;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(sx, 0, 0, sz, -view.x0 * sx, -view.z0 * sz);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const pick = (list) => list.filter((e) => overlaps(e.box, view)).map((e) => e.f);
  // Each polygon is filled on its own (even-odd for its own holes), so two polygons that overlap, such as the
  // same pond from Overture and from UrbIS, add up instead of cancelling each other out.
  const fillAll = (items, getRings, color) => {
    if (!items.length) return;
    ctx.fillStyle = color;
    for (const it of items) {
      ctx.beginPath();
      tracePolygon(ctx, getRings(it));
      ctx.fill("evenodd");
    }
  };
  const strokeAll = (items, getRings, color, w) => {
    if (!items.length) return;
    ctx.beginPath();
    for (const it of items) tracePolygon(ctx, getRings(it));
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  };
  const strokeLines = (items, color, widthOf) => {
    for (const it of items) {
      if (!it.points || it.points.length < 2) continue;
      ctx.beginPath();
      traceLine(ctx, it.points);
      ctx.strokeStyle = color;
      ctx.lineWidth = widthOf(it);
      ctx.stroke();
    }
  };

  // 1. Gardens and tree canopy from the vegetation mask: soft organic greens.
  const veg = data.vegetation;
  if (veg && veg.canvas && opts.gardens !== false) {
    const [vx0, vx1, vz0, vz1] = veg.bounds;
    ctx.save();
    ctx.filter = `blur(${Math.max(1, sx * 0.9).toFixed(1)}px)`;
    ctx.drawImage(veg.canvas, vx0, vz0, vx1 - vx0, vz1 - vz0);
    ctx.restore();
  }

  // 2. Land cover.
  const R = (x) => x;
  fillAll(pick(index.lawns), R, pal.lawn);
  fillAll(pick(index.woods), R, pal.wood);
  const pitches = pick(index.pitches);
  for (const p of pitches) fillAll([p], (x) => x.rings, pitchColor(p, pal));
  strokeAll(pitches, (p) => p.rings, pal.pitchLine, 0.35);
  for (const p of pitches) drawCourtLines(ctx, p, pal);
  fillAll(pick(index.plazas), R, pal.plaza);

  // 2b. Garden and plot boundaries, very faint.
  const parcels = pick(index.parcels);
  if (parcels.length) {
    ctx.beginPath();
    for (const r of parcels) tracePolygon(ctx, [r]);
    ctx.strokeStyle = pal.parcel;
    ctx.lineWidth = 0.18;
    ctx.stroke();
  }

  // 3. Water and streams.
  const water = pick(index.water);
  strokeAll(water, R, pal.waterEdge, 1.2);
  fillAll(water, R, pal.water);
  strokeLines(pick(index.streams), pal.water, (s) => Math.max(1.5, s.width || 2));

  // 3b. Watercolour: uneven pigment on greens and water, a faint grain on the paper.
  if (pal.wash) paintWash(ctx, [...pick(index.lawns), ...pick(index.woods), ...water], view);

  // 3c. Footpaths and steps, under the streets: a footpath that crosses a road (footway=crossing) would
  // otherwise paint a pale band over the carriageway and hide the zebra stripes.
  const paths = pick(index.paths);
  strokeLines(paths, pal.pathEdge, (p) => (p.width || 1.5) + 0.5);
  for (const p of paths) {
    const gravel = /gravel|dirt|ground|earth|unpaved|fine|compacted|grass|sand/.test(p.material || "");
    strokeLines([p], gravel ? pal.pathGravel : pal.pathPaved, () => p.width || 1.5);
  }
  const steps = pick(index.steps);
  strokeLines(steps, pal.pathEdge, (p) => (p.width || 2) + 0.5);
  strokeLines(steps, pal.pathPaved, (p) => p.width || 2);

  // 4. Streets: casing strokes first, then fills, so seams between polygons vanish.
  // Road centre lines (areas without UrbIS street surfaces): casing, then fill.
  const roads = pick(index.roads);
  strokeLines(roads, pal.asphaltEdge, (r) => r.width + 0.55);
  strokeLines(roads, pal.asphalt, (r) => r.width);

  const surf = pick(index.surfaces);
  const paving = surf.filter((s) => s.kind === "paving");
  const asphalt = surf.filter((s) => s.kind === "asphalt");
  const islands = surf.filter((s) => s.kind === "island");
  strokeAll(paving, (s) => s.rings, pal.pavingEdge, 0.5);
  fillAll(paving, (s) => s.rings, pal.paving);
  strokeAll(asphalt, (s) => s.rings, pal.asphaltEdge, 0.45);
  fillAll(asphalt, (s) => s.rings, pal.asphalt);
  strokeAll(islands, (s) => s.rings, pal.pavingEdge, 0.3);
  fillAll(islands, (s) => s.rings, pal.island);
  // Crisp kerb lines on top of the fills, as on a printed street plan.
  if (pal.kerbLine) strokeAll(asphalt, (s) => s.rings, pal.asphaltEdge, pal.kerbLine);

  // 5. Zebra crossings.
  ctx.fillStyle = pal.crossing;
  for (const c of pick(index.crossings)) {
    if (!c.zebra) continue;
    const dx = c.b[0] - c.a[0];
    const dz = c.b[1] - c.a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1) continue;
    const ux = dx / len, uz = dz / len;
    for (let d = 0.4; d < len - 0.3; d += 1.0) {
      const cx = c.a[0] + ux * d, cz = c.a[1] + uz * d;
      ctx.beginPath();
      ctx.moveTo(cx - uz * 1.4, cz + ux * 1.4);
      ctx.lineTo(cx + uz * 1.4, cz - ux * 1.4);
      ctx.lineTo(cx + uz * 1.4 + ux * 0.5, cz - ux * 1.4 + uz * 0.5);
      ctx.lineTo(cx - uz * 1.4 + ux * 0.5, cz + ux * 1.4 + uz * 0.5);
      ctx.fill();
    }
  }

  // 5b. Road paint: arrows, sharrows, give-way teeth, 30 zones, speed tables, parking bays.
  for (const m of pick(index.paint)) drawRoadPaint(ctx, m, pal);

  // 6. Bridges, over the streets.
  const bridges = pick(index.bridges);
  strokeLines(bridges, pal.pathEdge, (p) => (p.width || 3) + 0.7);
  strokeLines(bridges, pal.bridge, (p) => p.width || 3);

  // 7. Tram tracks: a pale bed and two rails.
  for (const t of pick(index.trams)) {
    if (!t.points || t.points.length < 2) continue;
    strokeLines([t], pal.railBed, () => 2.6);
    ctx.lineCap = "butt";
    strokeLines([{ points: offsetLine(t.points, 0.72) }, { points: offsetLine(t.points, -0.72) }], pal.rail, () => 0.22);
    ctx.lineCap = "round";
  }

  // 8. Fences.
  strokeLines(pick(index.fences), pal.fence, () => 0.25);

  // 9. Fade the outer edge of the data into the background colour.
  const fade = opts.edgeFade ?? 70;
  if (fade > 0 && data.bounds) {
    const [bx0, bx1, bz0, bz1] = data.bounds;
    const bg = pal.background;
    const edge = (gx0, gz0, gx1, gz1, rx, rz, rw, rh) => {
      const g = ctx.createLinearGradient(gx0, gz0, gx1, gz1);
      g.addColorStop(0, bg);
      g.addColorStop(1, bg + "00");
      ctx.fillStyle = g;
      ctx.fillRect(rx, rz, rw, rh);
    };
    const W = bx1 - bx0, H = bz1 - bz0;
    edge(bx0, 0, bx0 + fade, 0, bx0 - 1, bz0 - 1, fade + 1, H + 2);
    edge(bx1, 0, bx1 - fade, 0, bx1 - fade, bz0 - 1, fade + 1, H + 2);
    edge(0, bz0, 0, bz0 + fade, bx0 - 1, bz0 - 1, W + 2, fade + 1);
    edge(0, bz1, 0, bz1 - fade, bx0 - 1, bz1 - fade, W + 2, fade + 1);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// Decode an NDVI preview colour ramp image (grey = bare, darker green = denser vegetation)
// back to an approximate NDVI value. Grey = bare, olive ramp = 0.06..0.22, green ramp = 0.22..0.6.
export function ndviFromRampPixel(r, g) {
  if (g - r < 8) return 0;
  if (r > 78) return 0.06 + 0.16 * Math.min(1, Math.max(0, (r - 85) / 37));
  return 0.22 + 0.38 * Math.min(1, Math.max(0, (72 - r) / 52));
}

// Build the vegetation layer from an NDVI image: a tinted mask canvas for the ground
// painter plus the NDVI grid, used to plant trees where the photo shows canopy.
export function vegetationFromImage(img, bounds, pal = DEFAULT_PALETTE, decode = ndviFromRampPixel) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, c.width, c.height);
  const d = px.data;
  const ndvi = new Float32Array(c.width * c.height);
  const lo = hexToRgb(pal.garden);
  const hi = hexToRgb(pal.wood);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const v = decode(d[i], d[i + 1], d[i + 2]);
    ndvi[j] = v;
    const t = smoothstep(0.25, 0.55, v);
    d[i] = lo[0] + (hi[0] - lo[0]) * t;
    d[i + 1] = lo[1] + (hi[1] - lo[1]) * t;
    d[i + 2] = lo[2] + (hi[2] - lo[2]) * t;
    d[i + 3] = Math.round(255 * 0.92 * smoothstep(0.1, 0.24, v));
  }
  ctx.putImageData(px, 0, 0);
  return { canvas: c, bounds, ndvi, width: c.width, height: c.height };
}

// Same as vegetationFromImage, from an NDVI grid packed as bytes (0..255 = -0.2..0.8).
export function vegetationFromGrid(grid, bounds, pal = DEFAULT_PALETTE) {
  const bytes = Uint8Array.from(atob(grid.b64), (ch) => ch.charCodeAt(0));
  const c = document.createElement("canvas");
  c.width = grid.w;
  c.height = grid.h;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(grid.w, grid.h);
  const ndvi = new Float32Array(grid.w * grid.h);
  const lo = hexToRgb(pal.garden);
  const hi = hexToRgb(pal.wood);
  for (let j = 0; j < ndvi.length; j++) {
    const v = bytes[j] / 255 - 0.2;
    ndvi[j] = v;
    const t = smoothstep(0.25, 0.55, v);
    const i = j * 4;
    img.data[i] = lo[0] + (hi[0] - lo[0]) * t;
    img.data[i + 1] = lo[1] + (hi[1] - lo[1]) * t;
    img.data[i + 2] = lo[2] + (hi[2] - lo[2]) * t;
    img.data[i + 3] = Math.round(255 * 0.92 * smoothstep(0.1, 0.24, v));
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, bounds, ndvi, width: grid.w, height: grid.h };
}

function pointInRings(x, z, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

// Plant extra trees where the NDVI shows canopy (private gardens, unmapped rows), away
// from trees we already have and outside open lawns and pitches.
export function canopyTrees(veg, data, opts = {}) {
  if (!veg || !veg.ndvi) return [];
  const spacing = opts.spacing ?? 7;
  const minNdvi = opts.minNdvi ?? 0.46;
  const keepAway = opts.keepAway ?? 6;
  const [bx0, bx1, bz0, bz1] = veg.bounds;
  const sx = veg.width / (bx1 - bx0);
  const sz = veg.height / (bz1 - bz0);
  const ndviAt = (x, z) => {
    const i = Math.floor((x - bx0) * sx);
    const j = Math.floor((z - bz0) * sz);
    if (i < 1 || j < 1 || i >= veg.width - 1 || j >= veg.height - 1) return 0;
    let sum = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += veg.ndvi[(j + dj) * veg.width + i + di];
    return sum / 9;
  };
  const cell = keepAway;
  const hash = new Map();
  const key = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  const add = (x, z) => {
    const k = key(x, z);
    if (!hash.has(k)) hash.set(k, []);
    hash.get(k).push([x, z]);
  };
  const near = (x, z) => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        for (const [px, pz] of hash.get(`${cx + dx},${cz + dz}`) || []) if (Math.hypot(px - x, pz - z) < keepAway) return true;
    return false;
  };
  for (const t of data.trees || []) add(t[0], t[1]);
  const open = [...(data.lawns || []), ...(data.pitches || []).map((p) => p.rings)]
    .filter((r) => r && r[0] && r[0].length > 2)
    .map((rings) => ({ rings, box: bboxOfPoints(rings[0]) }));
  const inOpen = (x, z) => open.some((o) => x >= o.box[0] && x <= o.box[1] && z >= o.box[2] && z <= o.box[3] && pointInRings(x, z, o.rings));
  const rand = rng(opts.seed ?? 424242);
  const out = [];
  for (let z = bz0 + spacing / 2; z < bz1; z += spacing) {
    for (let x = bx0 + spacing / 2; x < bx1; x += spacing) {
      const px = x + (rand() - 0.5) * spacing * 0.8;
      const pz = z + (rand() - 0.5) * spacing * 0.8;
      const v = ndviAt(px, pz);
      if (v < minNdvi || near(px, pz) || inOpen(px, pz)) continue;
      const h = 6 + rand() * 7 + (v - minNdvi) * 12;
      const r = 2 + rand() * 1.8 + (v - minNdvi) * 4;
      const roll = rand();
      const style = roll < 0.12 ? 3 : roll < 0.45 ? 1 : roll < 0.6 ? 2 : roll < 0.65 ? 4 : 0;
      out.push([px, pz, h, r, style]);
      add(px, pz);
    }
  }
  return out;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------------------------
// Meshes
// ---------------------------------------------------------------------------------

function buildGround(THREE, data, heightAt, pal, opts) {
  const group = new THREE.Group();
  group.name = "stylised-ground";
  const [bx0, bx1, bz0, bz1] = data.bounds;
  const ppm = opts.pxPerMetre ?? 4.5;
  const maxPx = opts.maxTexture ?? 4096;
  const tileM = opts.tileMetres ?? 250;
  const nx = Math.max(1, Math.ceil((bx1 - bx0) / tileM));
  const nz = Math.max(1, Math.ceil((bz1 - bz0) / tileM));
  const W = (bx1 - bx0) / nx;
  const H = (bz1 - bz0) / nz;
  const index = indexGroundFeatures(data);
  const step = Math.min(data.terrain.step, 10);
  const anisotropy = opts.anisotropy ?? 8;
  const tiles = [];

  const paint = (tile, tilePpm) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(maxPx, Math.ceil(W * tilePpm));
    canvas.height = Math.min(maxPx, Math.ceil(H * tilePpm));
    paintGroundTile(canvas.getContext("2d"), data, index, tile.view, pal, opts);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = anisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    // Once on the GPU the canvas is not needed: free its memory (a repaint makes a new one).
    if (opts.freeCanvas) {
      tex.onUpdate = () => {
        tex.onUpdate = null;
        canvas.width = 1;
        canvas.height = 1;
      };
    }
    if (tile.mesh.material.map) tile.mesh.material.map.dispose();
    tile.mesh.material.map = tex;
    tile.mesh.material.needsUpdate = true;
    tile.ppm = tilePpm;
  };

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const view = { x0: bx0 + i * W, x1: bx0 + (i + 1) * W, z0: bz0 + j * H, z1: bz0 + (j + 1) * H };
      const segX = Math.max(1, Math.round(W / step));
      const segZ = Math.max(1, Math.round(H / step));
      const pos = new Float32Array((segX + 1) * (segZ + 1) * 3);
      const uv = new Float32Array((segX + 1) * (segZ + 1) * 2);
      let p = 0, q = 0;
      for (let iz = 0; iz <= segZ; iz++) {
        for (let ix = 0; ix <= segX; ix++) {
          const x = view.x0 + (ix / segX) * W;
          const z = view.z0 + (iz / segZ) * H;
          pos[p++] = x;
          pos[p++] = heightAt(x, z);
          pos[p++] = z;
          uv[q++] = ix / segX;
          uv[q++] = 1 - iz / segZ;
        }
      }
      const idx = [];
      for (let iz = 0; iz < segZ; iz++) {
        for (let ix = 0; ix < segX; ix++) {
          const a = iz * (segX + 1) + ix;
          const b = a + 1;
          const c = a + segX + 1;
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial());
      mesh.receiveShadow = true;
      mesh.name = `ground-${i}-${j}`;
      group.add(mesh);
      const tile = { view, mesh, ppm: 0 };
      paint(tile, ppm);
      tiles.push(tile);
    }
  }

  // Level of detail: repaint the few tiles closest to the view target at a higher
  // resolution, and drop tiles that fell out of range back to the base resolution.
  // Paints at most one tile per call, so call it while the camera is idle.
  const hiPpm = opts.detailPxPerMetre ?? 12;
  const hiCount = opts.detailTiles ?? 4;
  const hiRadius = opts.detailRadius ?? 260;
  const refine = (target) => {
    const dist = (t) => Math.hypot(
      Math.max(t.view.x0, Math.min(target.x, t.view.x1)) - target.x,
      Math.max(t.view.z0, Math.min(target.z, t.view.z1)) - target.z,
    );
    const ranked = tiles.map((t) => ({ t, d: dist(t) })).sort((a, b) => a.d - b.d);
    const want = new Set(ranked.filter((r, i) => i < hiCount && r.d <= hiRadius).map((r) => r.t));
    for (const { t } of ranked) {
      if (!want.has(t) && t.ppm > ppm) {
        paint(t, ppm);
        return true;
      }
    }
    for (const { t } of ranked) {
      if (want.has(t) && t.ppm < hiPpm) {
        paint(t, hiPpm);
        return true;
      }
    }
    return false;
  };
  return { group, tiles, refine, paint, basePpm: ppm };
}

function buildBuildings(THREE, data, heightAt, pal) {
  const sets = data.buildings || [];
  let triCount = 0;
  for (const s of sets) triCount += ((s.roof?.length || 0) + (s.wall?.length || 0)) / 9;
  const pos = new Float32Array(triCount * 9);
  const col = new Float32Array(triCount * 9);
  const looks = {
    classic: { wall: new THREE.Color(pal.wall), flat: new THREE.Color(pal.roofFlat), pitch: new THREE.Color(pal.roofPitched) },
    // Pitched roofs keep the warm roof colour, as in the Traquets street view (UrbIS roofs, guessed house roofs).
    plain: { wall: new THREE.Color(pal.plainWall), flat: new THREE.Color(pal.plainRoof), pitch: new THREE.Color(pal.plainRoofPitched || pal.roofPitched) },
  };
  let look = looks.classic;
  const tmp = new THREE.Color();
  let o = 0;
  const pushTri = (src, i, isRoof) => {
    const ax = src[i], ay = src[i + 1], az = src[i + 2];
    const bxv = src[i + 3], by = src[i + 4], bz = src[i + 5];
    const cx = src[i + 6], cy = src[i + 7], cz = src[i + 8];
    let roofColor = null;
    if (isRoof) {
      const ux = bxv - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const ly = Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1);
      roofColor = ly > 0.96 ? look.flat : look.pitch;
    }
    for (let k = 0; k < 3; k++) {
      const x = src[i + k * 3], y = src[i + k * 3 + 1], z = src[i + k * 3 + 2];
      pos[o] = x;
      pos[o + 1] = y;
      pos[o + 2] = z;
      const g = heightAt(x, z);
      if (roofColor) {
        tmp.copy(roofColor);
      } else {
        // Baked ambient occlusion: walls darken towards the ground.
        tmp.copy(look.wall).multiplyScalar(0.78 + 0.22 * smoothstep(-0.5, 7, y - g));
      }
      col[o] = tmp.r;
      col[o + 1] = tmp.g;
      col[o + 2] = tmp.b;
      o += 3;
    }
  };
  for (const s of sets) {
    look = looks[s.kind] || looks.classic;
    const r = s.roof || [];
    const w = s.wall || [];
    for (let i = 0; i + 8 < r.length; i += 9) pushTri(r, i, true);
    for (let i = 0; i + 8 < w.length; i += 9) pushTri(w, i, false);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "stylised-buildings";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, triangles: triCount };
}

// Merge non-indexed geometries (position + normal only) without needing addons.
function mergeSimple(THREE, parts) {
  const geos = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of geos) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3);
  let o = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, o);
    o += g.attributes.position.array.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.computeVertexNormals();
  out.computeBoundingBox();
  // Normalise to x, z in [-1, 1] and y in [-1, 1].
  const bb = out.boundingBox;
  const cx = (bb.max.x + bb.min.x) / 2, cy = (bb.max.y + bb.min.y) / 2, cz = (bb.max.z + bb.min.z) / 2;
  const s = 2 / Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
  const sy = 2 / (bb.max.y - bb.min.y);
  out.translate(-cx, -cy, -cz);
  out.scale(s, sy, s);
  out.computeVertexNormals();
  return out;
}

function makeBroadleafCrown(THREE) {
  const a = new THREE.IcosahedronGeometry(1, 1);
  const b = new THREE.IcosahedronGeometry(0.72, 0);
  b.translate(0.55, -0.2, 0.25);
  const c = new THREE.IcosahedronGeometry(0.68, 0);
  c.translate(-0.45, -0.1, -0.4);
  const d = new THREE.IcosahedronGeometry(0.6, 0);
  d.translate(0.05, 0.55, -0.1);
  return mergeSimple(THREE, [a, b, c, d]);
}

function makeConiferCrown(THREE) {
  const a = new THREE.ConeGeometry(1, 1.4, 7);
  a.translate(0, -0.35, 0);
  const b = new THREE.ConeGeometry(0.72, 1.2, 7);
  b.translate(0, 0.45, 0);
  return mergeSimple(THREE, [a, b]);
}

function buildTrees(THREE, data, heightAt, pal) {
  const treeScale = pal.treeScale ?? 1;
  const trees = data.trees || [];
  const broad = trees.filter((t) => t[4] !== 3);
  const coni = trees.filter((t) => t[4] === 3);
  const group = new THREE.Group();
  group.name = "stylised-trees";
  const crownMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const trunkMat = new THREE.MeshLambertMaterial({ color: pal.trunk });
  const trunkGeo = new THREE.CylinderGeometry(0.6, 1, 1, 5);
  trunkGeo.translate(0, 0.5, 0);
  const styleColors = pal.treeStyles.map((c) => new THREE.Color(c));
  const rand = rng(1234567);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const color = new THREE.Color();

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
  trunks.castShadow = true;
  let ti = 0;

  const far = [];
  const make = (list, geo, conifer, farGeo) => {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(geo, crownMat, list.length);
    mesh.castShadow = true;
    list.forEach((t, i) => {
      const [x, z, hRaw, rRaw, style] = t;
      const h = Math.max(3, (hRaw || 8) * treeScale);
      const r = Math.max(0.9, (rRaw || h * 0.3) * treeScale);
      const g = heightAt(x, z) - 0.2;
      let half, radius;
      if (conifer) {
        half = h * 0.42;
        radius = Math.max(1, r * 0.8);
      } else {
        half = Math.min(h * 0.36, r * 1.3);
        radius = r;
      }
      const centre = h - half;
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      const jitter = 0.92 + rand() * 0.16;
      m.compose(v.set(x, g + centre, z), q, sc.set(radius * jitter, half, radius * (1.84 - jitter)));
      mesh.setMatrixAt(i, m);
      color.copy(styleColors[style] || styleColors[0]);
      color.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.08);
      mesh.setColorAt(i, color);
      const tr = Math.max(0.15, r * 0.08);
      m.compose(v.set(x, g, z), q.identity(), sc.set(tr, centre, tr));
      trunks.setMatrixAt(ti++, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
    // Far copy: the same instances with a plain crown (about a seventh of the triangles), for distant squares.
    const lo = new THREE.InstancedMesh(farGeo, crownMat, list.length);
    lo.instanceMatrix = mesh.instanceMatrix;
    lo.instanceColor = mesh.instanceColor;
    lo.visible = false;
    group.add(lo);
    far.push([mesh, lo]);
    return mesh;
  };
  make(broad, makeBroadleafCrown(THREE), false, mergeSimple(THREE, [new THREE.IcosahedronGeometry(1, 0)]));
  make(coni, makeConiferCrown(THREE), true, mergeSimple(THREE, [new THREE.ConeGeometry(1, 2, 5)]));
  trunks.count = ti;
  trunks.instanceMatrix.needsUpdate = true;
  group.add(trunks);
  let near = true;
  // near = false: plain crowns and no trunks (too small to see from afar).
  const setDetail = (on) => {
    if (on === near) return;
    near = on;
    for (const [hi, lo] of far) {
      hi.visible = on;
      lo.visible = !on;
    }
    trunks.visible = on;
  };
  return { group, count: trees.length, setDetail };
}

// Street furniture, lamps, shelters, stops, raised fences and give-way signs, as two
// instanced meshes (boxes and cylinders) with per-instance colours: a few draw calls total.
function buildStreetObjects(THREE, data, heightAt, pal) {
  const boxes = [];
  const cyls = [];
  const glass = [];
  const mesh = [];
  const C = (hex) => new THREE.Color(hex);
  const col = {
    post: C(pal.post), hedge: C(pal.hedge), wall: C(pal.gardenWall), bench: C(pal.bench), furn: C(pal.furniture), roof: C(pal.shelterRoof),
    fence: C(pal.fence), green: C("#9db59a"), sign: C("#e9e7e2"), lamp: C("#fbf6e6"),
    pole: C("#3b4045"), shed: C(pal.shed), shedRoof: C(pal.shedRoof), shedAccent: C(pal.shedAccent), villo: C("#e8cc62"),
    // Street furniture as modelled in the Traquets street view (site_detail.js), same sizes and colours.
    metal: C("#575e62"), darkMetal: C("#383e42"), wood: C("#8b5e34"), repair: C("#b45131"), dispenser: C("#265c3b"), label: C("#f4f3ef"),
    // Worldwide furniture from OpenStreetMap (via Overture), in the same plain shapes.
    stone: C("#d9d2c3"), bronze: C("#7a5a3a"), red: C("#b8322c"), amber: C("#e2a63a"), go: C("#3e9a58"), water: C("#8fb7c9"),
    white: C("#eef0ee"), charge: C("#3c8d5a"), meter: C("#33577a"), vending: C("#a8453b"), ticket: C("#2f6f9a"),
    kiosk: C("#7d8a84"), column: C("#efe6d0"), phone: C("#4c5a63"),
  };
  const POST_BOX = { red: "red", yellow: "amber", blue: "meter", green: "charge" };
  // Box: centre (u, v) in the object's frame, base height y0, size (l, h, w).
  const box = (x, z, a, u, v, y0, l, h, w, c) => {
    const cs = Math.cos(a || 0), sn = Math.sin(a || 0);
    const px = x + u * cs - v * sn, pz = z + u * sn + v * cs;
    boxes.push([px, heightAt(x, z) + y0, pz, -(a || 0), l, h, w, c]);
  };
  const cyl = (x, z, y0, r, h, c) => cyls.push([x, heightAt(x, z) + y0, z, 0, r, h, r, c]);
  const post = (x, z, h, r = 0.06) => cyl(x, z, 0, r, h, col.post);

  for (const f of data.furniture || []) {
    const [x, z] = f.point;
    const a = f.angle || 0;
    switch (f.kind) {
      case "bench":
        box(x, z, a, 0, 0, 0.415, 1.55, 0.07, 0.46, col.wood);
        box(x, z, a, 0, -0.2, 0.6, 1.55, 0.24, 0.06, col.wood);
        box(x, z, a, -0.62, 0, 0, 0.08, 0.45, 0.42, col.darkMetal);
        box(x, z, a, 0.62, 0, 0, 0.08, 0.45, 0.42, col.darkMetal);
        break;
      case "waste_basket":
        cyl(x, z, 0, 0.17, 0.78, col.darkMetal);
        break;
      case "bollard":
        cyl(x, z, 0, 0.075, 0.85, col.darkMetal);
        break;
      case "bicycle_parking":
        if (f.subtype === "shed") {
          // Enclosed bike box (parking.brussels Cycloparking), 2.45 x 1.35 x 1.65 m.
          box(x, z, a, 0, 0, 0, 2.42, 1.24, 1.62, col.shed);
          box(x, z, a, 0, 0, 1.24, 2.44, 0.14, 1.64, col.shedAccent);
          box(x, z, a, 0, 0, 1.38, 2.56, 0.09, 1.76, col.shedRoof);
        } else if (f.subtype === "wall_loops") {
          box(x, z, a, 0, 0, 0.33, 0.06, 0.06, 2.1, col.post);
          for (const v of [-0.84, -0.42, 0, 0.42, 0.84]) box(x, z, a, 0, v, 0.34, 0.36, 0.03, 0.14, col.post);
        } else {
          // Sheffield hoops: two uprights and a top bar each.
          const n = Math.min(5, Math.max(3, Math.ceil((f.capacity || 6) / 2)));
          for (let i = 0; i < n; i++) {
            const v = (i - (n - 1) / 2) * 0.48;
            box(x, z, a, -0.29, v, 0, 0.058, 0.72, 0.058, col.metal);
            box(x, z, a, 0.29, v, 0, 0.058, 0.72, 0.058, col.metal);
            box(x, z, a, 0, v, 0.69, 0.64, 0.058, 0.058, col.metal);
          }
        }
        break;
      case "gate":
        box(x, z, a, 0, 0, 0, 3, 1.1, 0.06, col.fence);
        break;
      case "recycling":
        box(x, z, a, 0, 0, 0, 1.4, 1.4, 1.4, col.green);
        break;
      case "info_board":
        post(x, z, 1.2, 0.05);
        box(x, z, a, 0, 0, 1.0, 0.5, 0.6, 0.08, col.furn);
        break;
      case "bicycle_repair_station":
        // Pump and tool stand: dark post, T arm on top, red tool plate.
        box(x, z, a, 0, 0, 0, 0.19, 1.28, 0.14, col.darkMetal);
        box(x, z, a, 0, 0, 1.19, 0.51, 0.08, 0.12, col.darkMetal);
        box(x, z, a, 0, -0.076, 1.055, 0.24, 0.13, 0.028, col.repair);
        break;
      case "dog_bag_dispenser":
        box(x, z, a, 0, 0, 0, 0.07, 1.32, 0.07, col.darkMetal);
        box(x, z, a, 0, 0, 0.99, 0.26, 0.38, 0.14, col.dispenser);
        box(x, z, a, 0, 0.075, 1.05, 0.14, 0.04, 0.02, col.label);
        break;
      case "bicycle_rental":
        box(x, z, a, 0, 0, 0, 4, 1.0, 0.5, col.villo);
        break;
      case "artwork":
        cyl(x, z, 0, 0.5, 0.6, col.sign);
        box(x, z, a, 0, 0, 0.6, 0.6, 1.6, 0.6, col.roof);
        break;
      case "traffic_signals":
        // Pole at the kerb; the signal head faces approaching traffic (angle = the way it faces).
        cyl(x, z, 0, 0.06, 3.3, col.darkMetal);
        box(x, z, a, 0.12, 0, 2.3, 0.22, 0.95, 0.32, col.darkMetal);
        box(x, z, a, 0.24, 0, 2.95, 0.03, 0.2, 0.2, col.red);
        box(x, z, a, 0.24, 0, 2.66, 0.03, 0.2, 0.2, col.amber);
        box(x, z, a, 0.24, 0, 2.37, 0.03, 0.2, 0.2, col.go);
        break;
      case "stop_sign":
        cyl(x, z, 0, 0.035, 2.4, col.pole);
        box(x, z, a, 0.05, 0, 1.75, 0.03, 0.62, 0.62, col.red);
        break;
      case "fire_hydrant":
        cyl(x, z, 0, 0.13, 0.55, col.red);
        cyl(x, z, 0.55, 0.09, 0.12, col.red);
        box(x, z, a, 0, 0, 0.32, 0.4, 0.1, 0.1, col.red);
        break;
      case "post_box":
        box(x, z, a, 0, 0, 0, 0.42, 1.15, 0.38, col[POST_BOX[String(f.colour || "").toLowerCase()] || "red"]);
        box(x, z, a, 0, 0, 1.15, 0.48, 0.06, 0.44, col.darkMetal);
        break;
      case "toilets":
        box(x, z, a, 0, 0, 0, 2.2, 2.6, 1.8, col.kiosk);
        box(x, z, a, 0, 0, 2.6, 2.5, 0.12, 2.1, col.darkMetal);
        break;
      case "charging_station":
        box(x, z, a, 0, 0, 0, 0.36, 1.45, 0.26, col.white);
        box(x, z, a, 0, 0, 1.12, 0.37, 0.12, 0.27, col.charge);
        break;
      case "drinking_water":
        cyl(x, z, 0, 0.15, 0.95, col.darkMetal);
        box(x, z, a, 0, 0, 0.95, 0.32, 0.08, 0.32, col.metal);
        break;
      case "fountain":
        cyl(x, z, 0, 1.6, 0.45, col.stone);
        cyl(x, z, 0, 1.45, 0.47, col.water);
        cyl(x, z, 0, 0.25, 1.4, col.stone);
        break;
      case "vending_machine":
      case "ticket_machine":
        box(x, z, a, 0, 0, 0, 0.9, 1.8, 0.75, f.kind === "ticket_machine" ? col.ticket : col.vending);
        break;
      case "parking_meter":
        cyl(x, z, 0, 0.05, 1.1, col.darkMetal);
        box(x, z, a, 0, 0, 1.1, 0.3, 0.45, 0.22, col.meter);
        break;
      case "planter":
        box(x, z, a, 0, 0, 0, 1.2, 0.55, 1.2, col.stone);
        box(x, z, a, 0, 0, 0.55, 1.0, 0.35, 1.0, col.green);
        break;
      case "block":
        box(x, z, a, 0, 0, 0, 0.8, 0.7, 0.8, col.stone);
        break;
      case "lift_gate":
        box(x, z, a, 0, 0, 0, 0.3, 1.0, 0.3, col.metal);
        box(x, z, a, 2.1, 0, 0.92, 4, 0.08, 0.08, col.red);
        break;
      case "picnic_table":
        box(x, z, a, 0, 0, 0.72, 1.8, 0.06, 0.8, col.wood);
        box(x, z, a, 0, -0.6, 0.42, 1.8, 0.05, 0.3, col.wood);
        box(x, z, a, 0, 0.6, 0.42, 1.8, 0.05, 0.3, col.wood);
        for (const u of [-0.7, 0.7]) box(x, z, a, u, 0, 0, 0.08, 0.72, 1.4, col.wood);
        break;
      case "telephone":
        box(x, z, a, 0, 0, 0, 0.9, 2.3, 0.9, col.phone);
        break;
      case "advertising_column":
        cyl(x, z, 0, 0.68, 0.25, col.darkMetal);
        cyl(x, z, 0.25, 0.62, 2.65, col.column);
        cyl(x, z, 2.9, 0.7, 0.18, col.darkMetal);
        break;
      case "statue":
        box(x, z, a, 0, 0, 0, 1.1, 1.4, 1.1, col.stone);
        cyl(x, z, 1.4, 0.28, 1.7, col.bronze);
        break;
      default:
        post(x, z, 1, 0.05);
    }
  }
  for (const [x, z] of data.lamps || []) {
    post(x, z, 4.6, 0.07);
    cyl(x, z, 4.5, 0.22, 0.35, col.lamp);
  }
  for (const s of data.shelters || []) {
    const [x, z] = s.point;
    const l = s.length || 4, w = s.width || 1.4;
    box(x, z, s.angle, 0, 0, 2.5, l + 0.3, 0.12, w + 0.3, col.roof);
    for (const u of [-l / 2, l / 2]) box(x, z, s.angle, u, w / 2 - 0.05, 0, 0.08, 2.5, 0.08, col.post);
    const cs = Math.cos(s.angle || 0), sn = Math.sin(s.angle || 0);
    const v = w / 2 - 0.05;
    glass.push([x - v * sn, heightAt(x, z) + 0.15, z + v * cs, -(s.angle || 0), l, 2.3, 0.04]);
  }
  for (const s of data.stops || []) {
    const [x, z] = s.point;
    post(x, z, 2.7, 0.05);
    box(x, z, s.angle, 0, 0, 2.2, 0.06, 0.5, 0.5, col.sign);
  }
  // Give-way signs: inverted red and white triangle on a dark pole, facing approaching
  // traffic (same geometry as the main viewer's site_detail.js).
  const signs = [];
  for (const g of data.giveWays || []) {
    const [x, z] = g.signPoint || g.point;
    const a = g.angle || 0;
    cyls.push([x, heightAt(x, z), z, 0, 0.032, 2.25, 0.032, col.pole]);
    signs.push([x - 0.04 * Math.cos(a), heightAt(x, z) + 2.02, z - 0.04 * Math.sin(a), -a - Math.PI / 2]);
  }
  for (const f of data.fences || []) {
    const pts = f.points || [];
    const h = f.height || 1.2;
    for (let i = 1; i < pts.length; i++) {
      const [x0, z0] = pts[i - 1], [x1, z1] = pts[i];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.2) continue;
      const a = Math.atan2(z1 - z0, x1 - x0);
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      if (f.kind === "hedge") {
        box(mx, mz, a, 0, 0, 0, len + 0.3, h, 0.8, col.hedge);
      } else if (f.kind === "wall" || f.kind === "retaining_wall" || f.kind === "city_wall") {
        box(mx, mz, a, 0, 0, 0, len + 0.15, h, 0.35, col.wall);
      } else {
        // Wire-mesh fences: a see-through panel plus a solid top rail.
        mesh.push([mx, heightAt(mx, mz), mz, -a, len, h, 0.04]);
        box(mx, mz, a, 0, 0, h - 0.05, len, 0.05, 0.05, col.post);
      }
    }
  }

  const group = new THREE.Group();
  group.name = "stylised-street-objects";
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const make = (geo, list, mat, withColor = true, shadows = true) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, y, z, rot, sx, sy, sz, c], i) => {
      m.compose(p.set(x, y, z), q.setFromAxisAngle(up, rot), sc.set(sx, sy, sz));
      mesh.setMatrixAt(i, m);
      if (withColor) mesh.setColorAt(i, c);
    });
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
  };
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0);
  make(unitBox, boxes, new THREE.MeshLambertMaterial());
  make(unitCyl, cyls, new THREE.MeshLambertMaterial());
  make(unitBox, glass, new THREE.MeshLambertMaterial({ color: pal.glass, transparent: true, opacity: 0.55 }), false);
  make(unitBox, mesh, new THREE.MeshLambertMaterial({ color: pal.fence, transparent: true, opacity: 0.35, depthWrite: false }), false, false);
  if (signs.length) {
    const tri = (pts) => {
      const sh = new THREE.Shape();
      sh.moveTo(pts[0][0], pts[0][1]);
      for (const p2 of pts.slice(1)) sh.lineTo(p2[0], p2[1]);
      sh.closePath();
      return sh;
    };
    const outer = new THREE.ExtrudeGeometry(tri([[-0.34, 0.3], [0.34, 0.3], [0, -0.3]]), { depth: 0.024, bevelEnabled: false });
    const inner = new THREE.ExtrudeGeometry(tri([[-0.22, 0.23], [0.22, 0.23], [0, -0.17]]), { depth: 0.028, bevelEnabled: false });
    inner.translate(0, 0, 0.002);
    const list = signs.map(([x, y, z, r]) => [x, y, z, r, 1, 1, 1]);
    make(outer, list, new THREE.MeshLambertMaterial({ color: "#c8302e" }), false);
    make(inner, list, new THREE.MeshLambertMaterial({ color: "#f4f3ef" }), false);
  }
  return { group, count: boxes.length + cyls.length + glass.length + mesh.length + signs.length };
}

// Soft text labels (street names, house numbers, places) as camera-facing sprites.
// labels: [{ text, x, z, kind: "street" | "number" | "place", y? }]. Each kind fades in
// below its own camera distance, so house numbers only show close up.
export function createLabels(THREE, labels, heightAt, opts = {}) {
  const group = new THREE.Group();
  group.name = "stylised-labels";
  const style = {
    // screen: label height as a fraction of the viewport (constant on-screen size).
    place: { size: 30, color: "#4f6b57", weight: 600, height: 26, show: opts.placeDistance ?? 1800, screen: 0.021 },
    street: { size: 26, color: "#5b6168", weight: 500, height: 3, show: opts.streetDistance ?? 420, screen: 0.028 },
    number: { size: 22, color: "#7a7f86", weight: 600, height: 1.5, show: opts.numberDistance ?? 110, screen: 0.024 },
  };
  const items = [];
  for (const l of labels || []) {
    const st = style[l.kind] || style.street;
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    const font = `${st.weight} ${st.size * 2}px -apple-system, "Segoe UI", sans-serif`;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(l.text).width) + 24;
    c.width = w;
    c.height = st.size * 2 + 20;
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 8;
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.strokeText(l.text, w / 2, c.height / 2);
    ctx.fillStyle = st.color;
    ctx.fillText(l.text, w / 2, c.height / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    // House-number points sit inside the building footprints, so draw them over the walls.
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, sizeAttenuation: false, depthTest: l.kind !== "number" });
    const sp = new THREE.Sprite(mat);
    sp.position.set(l.x, (l.y ?? heightAt(l.x, l.z)) + st.height, l.z);
    sp.scale.set((st.screen * c.width) / c.height, st.screen, 1);
    sp.renderOrder = 10;
    group.add(sp);
    items.push({ sp, st, rank: l.kind === "place" ? 0 : l.kind === "street" ? 1 : 2 });
  }
  items.sort((a, b) => a.rank - b.rank);
  const v = new THREE.Vector3();
  // Fade by distance, then drop labels that would overlap one already placed (places
  // first, then streets, then numbers), in screen space.
  const update = (camera) => {
    const placed = [];
    for (const { sp, st } of items) {
      const d = camera.position.distanceTo(sp.position);
      let o = Math.min(1, Math.max(0, (st.show - d) / (st.show * 0.25)));
      if (o > 0.01) {
        v.copy(sp.position).project(camera);
        const w = (sp.scale.x * 2) / camera.aspect, h = sp.scale.y * 2;
        const box = [v.x - w / 2, v.x + w / 2, v.y - h / 2, v.y + h / 2];
        if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) o = 0;
        else if (placed.some((b) => b[0] < box[1] && b[1] > box[0] && b[2] < box[3] && b[3] > box[2])) o = 0;
        else placed.push(box);
      }
      sp.material.opacity = o;
      sp.visible = o > 0.01;
    }
  };
  return { group, update };
}

// Soft daylight: sky/ground fill plus one sun whose shadow box follows the view.
// mode "map" (default) turns the light with the camera (mapOffset degrees from the view
// direction), so walls facing the viewer stay bright and shadows stay visible.
// mode "sun" uses a fixed compass azimuth (for real sun positions).
export function createStylisedLighting(THREE, pal = DEFAULT_PALETTE, opts = {}) {
  const group = new THREE.Group();
  group.name = "stylised-lighting";
  const hemi = new THREE.HemisphereLight("#ffffff", "#dfe3e2", opts.fill ?? 2.0);
  const sun = new THREE.DirectionalLight("#fff8ef", opts.sun ?? 1.55);
  if ("intensity" in sun.shadow) sun.shadow.intensity = opts.shadowStrength ?? 0.55;
  sun.castShadow = true;
  sun.shadow.mapSize.set(opts.shadowSize ?? 4096, opts.shadowSize ?? 4096);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  group.add(hemi, sun, sun.target);
  const dir = new THREE.Vector3();
  const state = {
    mode: opts.mode ?? "map",
    azimuth: opts.azimuthDeg ?? 250,
    elevation: opts.elevationDeg ?? 42,
    mapOffset: opts.mapOffsetDeg ?? -110,
  };
  const aim = (az, el) => {
    const a = THREE.MathUtils.degToRad(az);
    const e = THREE.MathUtils.degToRad(el);
    // Azimuth from north, clockwise; north is -z.
    dir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  };
  const setSun = (az, el = state.elevation) => {
    state.mode = "sun";
    state.azimuth = az;
    state.elevation = el;
  };
  const setMapLight = (offsetDeg = state.mapOffset, el = state.elevation) => {
    state.mode = "map";
    state.mapOffset = offsetDeg;
    state.elevation = el;
  };
  // Call every frame. camera is only needed in "map" mode.
  const update = (target, viewRadius, camera) => {
    let az = state.azimuth;
    if (state.mode === "map" && camera) {
      const viewAz = THREE.MathUtils.radToDeg(Math.atan2(target.x - camera.position.x, -(target.z - camera.position.z)));
      az = viewAz + state.mapOffset;
    }
    aim(az, state.elevation);
    const r = Math.min(1600, Math.max(120, viewRadius));
    const cam = sun.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 1;
    cam.far = 3000;
    // Snap to shadow texels so edges don't shimmer while panning.
    const texel = (2 * r) / sun.shadow.mapSize.x;
    const tx = Math.round(target.x / texel) * texel;
    const tz = Math.round(target.z / texel) * texel;
    sun.target.position.set(tx, target.y, tz);
    sun.position.set(tx + dir.x * 1500, target.y + dir.y * 1500, tz + dir.z * 1500);
    cam.updateProjectionMatrix();
  };
  return { group, sun, hemi, update, setSun, setMapLight, state };
}

export function createStylisedMap(THREE, data, opts = {}) {
  const pal = { ...DEFAULT_PALETTE, ...(opts.palette || {}) };
  const heightAt = makeTerrainSampler(data.terrain);
  const root = new THREE.Group();
  root.name = "stylised-map";
  const t0 = performance.now();
  const ground = buildGround(THREE, data, heightAt, pal, opts);
  const t1 = performance.now();
  const buildings = buildBuildings(THREE, data, heightAt, pal);
  const trees = buildTrees(THREE, data, heightAt, pal);
  const street = buildStreetObjects(THREE, data, heightAt, pal);
  const t2 = performance.now();
  root.add(ground.group, buildings.mesh, trees.group, street.group);
  return {
    root,
    ground: ground.group,
    buildings: buildings.mesh,
    trees: trees.group,
    streetObjects: street.group,
    heightAt,
    palette: pal,
    // Sharpen the ground around `target` (a Vector3); returns true while work remains.
    refineGround: (target) => ground.refine(target),
    // The ground tiles ({ view, ppm }) and paintTile(tile, pxPerMetre), for a caller that schedules detail itself.
    groundTiles: ground.tiles,
    paintTile: ground.paint,
    groundPxPerMetre: ground.basePpm,
    // false: distant trees with plain crowns.
    setTreeDetail: trees.setDetail,
    stats: {
      buildingTriangles: buildings.triangles,
      trees: trees.count,
      streetObjects: street.count,
      groundTiles: ground.tiles.length,
      paintMs: Math.round(t1 - t0),
      meshMs: Math.round(t2 - t1),
    },
    dispose() {
      root.traverse((o) => {
        o.geometry?.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((mm) => mm.dispose());
      });
      ground.tiles.forEach((t) => t.mesh.material.map && t.mesh.material.map.dispose());
    },
  };
}
