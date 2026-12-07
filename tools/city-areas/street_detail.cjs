// Street detail (road paint, kerbs, crossings, furniture) for a Brussels city area, from UrbIS street surfaces and
// raw OpenStreetMap, in the area's Lambert-local frame (x east, z south, metres). merge.py runs it.
// Usage: node tools/city-areas/street_detail.cjs <surfaces.geojson> <osm_lambert.json> <X0> <Y0> <half> <out.json>
// OSM nodes must carry their Belgian Lambert 72 position as x, y (merge.py adds them with pyproj).
const { readFileSync, writeFileSync } = require("node:fs");

function distanceToSegment(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lengthSquared)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

function insideRing(point, ring) {
  const [x, z] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[j];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

// Street lamps: every mapped highway=street_lamp, then lamps along lit roads and paths where none is mapped (most
// lamps are not mapped one by one), about every LAMP_SPACING metres, just off the carriageway. Residential streets
// count as lit unless tagged lit=no.
const LAMP_SPACING = 28;
const LIT_ROAD_HALF = { trunk: 7, primary: 6, secondary: 5.5, tertiary: 4.5, unclassified: 3.5, residential: 3.5, living_street: 3, service: 2.5 };
const LIT_PATHS = new Set(["pedestrian", "footway", "path", "cycleway", "bridleway"]);
function streetLamps(nodes, ways, pavedRoads, onSurface, segments, inBlock) {
  const lamps = [];
  const near = (p, d) => lamps.some(({point}) => Math.hypot(point[0] - p[0], point[1] - p[1]) < d);
  for (const {point, tags = {}} of nodes.values()) {
    if (tags.highway === "street_lamp" && inBlock(point) && !near(point, 2)) lamps.push({ point, mapped: true });
  }
  for (const way of ways) {
    const t = way.tags;
    const cls = String(t.highway).replace(/_link$/, "");
    // Residential streets are lit almost everywhere, tagged or not; other roads and paths only when tagged lit=yes.
    const lit = t.lit === "yes" || (!t.lit && (cls === "residential" || cls === "living_street"));
    if (!lit || t.tunnel === "yes" || t.covered === "yes") continue;
    const road = LIT_ROAD_HALF[cls];
    const path = LIT_PATHS.has(cls) && t.footway !== "sidewalk" && t.footway !== "crossing";
    if (!road && !path) continue;
    if (cls === "service" && t.service === "parking_aisle") continue;
    let carry = LAMP_SPACING / 2;
    for (const [a, b] of segments(way)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      for (let d = carry; d < len; d += LAMP_SPACING) {
        const c = [a[0] + ux * d, a[1] + uz * d];
        // Right-hand side: step out until off the carriageway, then a little more onto the pavement.
        let p = null;
        if (road) {
          for (let off = 2; off <= 14; off += 0.75) {
            const q = [c[0] - uz * off, c[1] + ux * off];
            if (!pavedRoads.length && off >= road + 0.8) { p = q; break; }
            if (pavedRoads.length && !onSurface(q, pavedRoads)) { p = [c[0] - uz * (off + 0.6), c[1] + ux * (off + 0.6)]; break; }
          }
        } else {
          p = [c[0] - uz * 1.4, c[1] + ux * 1.4];
        }
        if (p && inBlock(p) && !near(p, LAMP_SPACING * 0.6)) lamps.push({ point: p.map((v) => Number(v.toFixed(2))) });
      }
      carry = (((carry - len) % LAMP_SPACING) + LAMP_SPACING) % LAMP_SPACING;
    }
  }
  return lamps;
}

function buildStreetDetail(summary, streetSurfaces, elements, half) {
  const { X0, Y0 } = summary.origin_epsg31370;
  const local = ([x, y]) => [Number((x - X0).toFixed(3)), Number((Y0 - y).toFixed(3))];
  const inBlock = ([x, z]) => Math.abs(x) <= half && Math.abs(z) <= half;
  const nodes = new Map(elements.filter(({type}) => type === "node")
    .map((node) => [node.id, { ...node, point: local([node.x, node.y]) }]));
  const ways = elements.filter(({type, tags}) => type === "way" && tags?.highway)
    .map((way) => ({ ...way, points: way.nodes.map((id) => nodes.get(id)?.point ?? null) }));
  const roads = ways.filter(({tags}) => tags.highway === "residential");
  const sidewalks = ways.filter(({tags}) => tags.footway === "sidewalk" && tags.surface);
  const surfaceKinds = { S: "asphalt", I: "asphalt", SW: "paving", M: "island" };
  const surfaces = streetSurfaces.features.flatMap(({properties, geometry}) => {
    const kind = surfaceKinds[properties.TYPE];
    if (!kind || properties.LVL !== 0 || !["Polygon", "MultiPolygon"].includes(geometry?.type)) return [];
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    return polygons.map((polygon) => ({ kind, rings: polygon.map((ring) => ring.map(local)) }))
      .filter(({rings: [ring]}) => [0, 1].every((axis) => ring.some((point) => point[axis] >= -half)
        && ring.some((point) => point[axis] <= half)));
  });
  const pavedRoads = surfaces.filter(({kind}) => kind === "asphalt");
  const onSurface = (p, candidates) => candidates.some(({rings: [outer, ...holes]}) =>
    insideRing(p, outer) && !holes.some((hole) => insideRing(p, hole)));
  const segments = ({points}) => points.slice(1).map((b, i) => [points[i], b])
    .filter(([a,b]) => a && b && (a[0] !== b[0] || a[1] !== b[1]));
  const roadSegments = roads.flatMap(segments);

  function nearbyHeading(p, candidates, range = Infinity) {
    let best = range;
    let heading = null;
    for (const [a,b] of candidates) {
      const distance = distanceToSegment(p, a, b);
      if (distance < best) {
        best = distance;
        heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      }
    }
    return heading;
  }

  const sidewalkFinishes = sidewalks.flatMap((way) => segments(way).map(([a,b]) => ({
    point: [(a[0]+b[0])/2, (a[1]+b[1])/2],
    material: way.tags.surface === "asphalt" ? "asphalt" : "paving",
  })));
  for (const surface of surfaces) {
    if (surface.kind !== "paving") continue;
    const tagged = sidewalkFinishes.filter(({point}) => onSurface(point,[surface]));
    if (tagged.filter(({material}) => material === "asphalt").length > tagged.length/2) {
      surface.finish = "asphalt";
    }
  }

  // The UrbIS polygons already define the sidewalk boundary. Draw OSM footways separately
  // only where the corresponding surface isn't already represented.
  const paths = ways.filter(({tags}) => tags.highway === "footway" && tags.footway !== "crossing")
    .flatMap((way) => segments(way).filter(([a,b]) => (inBlock(a) || inBlock(b))
      && !onSurface([(a[0]+b[0])/2, (a[1]+b[1])/2], surfaces))
      .map(([a,b]) => ({ a, b, material: way.tags.surface === "asphalt" ? "asphalt" : "paving" })));

  const crossWays = ways.filter(({tags}) => tags.footway === "crossing");
  const pathCrossNodes = new Set(crossWays.flatMap(({nodes}) => nodes));
  const isZebra = (tags) => tags?.["crossing:markings"] === "zebra";
  const crossings = crossWays.flatMap((way) => {
    const points = way.points.filter(Boolean);
    if (points.length < 2 || !points.some(inBlock)) return [];
    const zebra = isZebra(way.tags) || (way.tags["crossing:markings"] !== "no"
      && way.nodes.some((id) => isZebra(nodes.get(id)?.tags)));
    return [{ a: points[0], b: points.at(-1), zebra }];
  });

  // For a tagged crossing node without a mapped path, infer the paint extent from
  // its road polygon and the local road heading. Skip nodes without both.
  for (const {id, point, tags} of nodes.values()) {
    if (tags?.highway !== "crossing" || pathCrossNodes.has(id) || !inBlock(point)
        || !isZebra(tags) || !onSurface(point, pavedRoads)) continue;
    const heading = nearbyHeading(point, roadSegments, 4);
    if (heading === null) continue;
    const across = [-Math.sin(heading), Math.cos(heading)];
    const edge = (direction) => {
      for (let d = 0.25; d <= 8; d += 0.25) {
        const sample = [point[0] + across[0] * d * direction, point[1] + across[1] * d * direction];
        if (!onSurface(sample, pavedRoads)) return sample;
      }
      return null;
    };
    const a = edge(-1), b = edge(1);
    if (a && b) crossings.push({ a, b, zebra: true });
  }
  const crossSegments = crossWays.flatMap(segments);
  const crossNodes = new Set(crossWays.flatMap(({nodes}) => nodes));
  const crossingPoints = [
    ...crossings.map((c) => [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2]),
    ...elements
      .filter(({type, tags}) => type === "node" && tags?.highway === "crossing")
      .map(({id}) => nodes.get(id)?.point)
      .filter(Boolean),
  ];
  const nearCrossing = (p, dist = 5.5) => crossingPoints.some((c) => Math.hypot(p[0] - c[0], p[1] - c[1]) < dist);

  const roadWays = ways.filter(({tags}) =>
    ["residential", "unclassified", "living_street", "primary", "secondary", "tertiary", "service"].includes(tags.highway));
  const roadWaySegments = roadWays.flatMap(segments);
  const roundaboutCenters = [];
  for (const way of roadWays.filter(({tags}) => tags.junction === "roundabout")) {
    const pts = way.points.filter(Boolean);
    if (!pts.length) continue;
    roundaboutCenters.push([
      pts.reduce((s, p) => s + p[0], 0) / pts.length,
      pts.reduce((s, p) => s + p[1], 0) / pts.length,
    ]);
  }

  // Map road node ID -> incident directed segments for give_way heading resolution
  const nodeIncidents = new Map();
  for (const way of roadWays) {
    for (let i = 0; i < way.nodes.length - 1; i++) {
      const idA = way.nodes[i], idB = way.nodes[i + 1];
      const a = nodes.get(idA)?.point, b = nodes.get(idB)?.point;
      if (!a || !b || (a[0] === b[0] && a[1] === b[1])) continue;
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (!nodeIncidents.has(idA)) nodeIncidents.set(idA, []);
      if (!nodeIncidents.has(idB)) nodeIncidents.set(idB, []);
      nodeIncidents.get(idA).push({ heading, to: b, isOut: true, way });
      nodeIncidents.get(idB).push({ heading, to: a, isOut: false, way });
    }
  }

  const trafficCalming = [], furniture = [], kerbs = [], trees = [];
  const giveWays = [], sharrows = [], roadMarkings = [], parkingBays = [];
  const sidewalkSegments = sidewalks.flatMap(segments);

  for (const {id, point, tags = {}} of nodes.values()) {
    if (!inBlock(point)) continue;
    if (tags.natural === "tree") trees.push({ id, point, leafType: tags.leaf_type || null });
    if (["cushion", "hump", "table"].includes(tags.traffic_calming)) {
      const angle = nearbyHeading(point, roadWaySegments, 6);
      if (angle !== null) trafficCalming.push({ point, kind: tags.traffic_calming, angle });
    }
    if (tags.amenity === "bicycle_parking") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({
        point,
        kind: "bicycle_parking",
        subtype: tags.bicycle_parking || "stands",
        capacity: Number(tags.capacity) || null,
        covered: tags.covered === "yes",
        colour: tags.colour || null,
        name: tags.name || null,
        ref: tags.ref || null,
        angle,
      });
    } else if (tags.amenity === "bicycle_repair_station") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: "bicycle_repair_station", angle });
    } else if (tags.amenity === "bicycle_rental") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: "bicycle_rental", name: tags.name || null, angle });
    } else if (tags.amenity === "vending_machine" && tags.vending === "excrement_bags") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: "dog_bag_dispenser", angle });
    } else if (["bench", "waste_basket", "recycling"].includes(tags.amenity)) {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: tags.amenity, angle });
    } else if (["bollard", "gate"].includes(tags.barrier)) {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: tags.barrier, angle });
    } else if (tags.tourism === "information" || tags.information === "board") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: "info_board", name: tags.name || null, angle });
    } else if (tags.tourism === "artwork") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: "artwork", name: tags.name || null, angle });
    } else if (tags.railway === "tram_stop" || tags.highway === "bus_stop") {
      const angle = nearbyHeading(point, [...sidewalkSegments, ...roadWaySegments], 12) ?? 0;
      furniture.push({ point, kind: tags.railway === "tram_stop" ? "tram_stop" : "bus_stop", name: tags.name || null, angle });
    }
    if (tags.barrier === "kerb") {
      const direction = nearbyHeading(point, crossSegments, 1.5);
      const angle = direction === null ? nearbyHeading(point, roadSegments, 8) : direction + Math.PI/2;
      if (angle !== null) kerbs.push({ point, kind: tags.kerb || "unknown", tactile: tags.tactile_paving === "yes", angle });
    }
    if (tags.highway === "give_way") {
      const incidents = (nodeIncidents.get(id) || []).filter((inc) => inc.way.tags?.junction !== "roundabout");
      let angle = null;
      if (incidents.length) {
        angle = incidents[0].heading;
        if (tags.direction === "backward") {
          angle += Math.PI;
        } else if (roundaboutCenters.length) {
          // Point toward nearest roundabout center if close to roundabout
          const nearestRbt = roundaboutCenters.reduce((best, c) =>
            Math.hypot(c[0] - point[0], c[1] - point[1]) < Math.hypot(best[0] - point[0], best[1] - point[1]) ? c : best);
          if (Math.hypot(nearestRbt[0] - point[0], nearestRbt[1] - point[1]) < 35) {
            const toRbt = [nearestRbt[0] - point[0], nearestRbt[1] - point[1]];
            if (Math.cos(angle) * toRbt[0] + Math.sin(angle) * toRbt[1] < 0) angle += Math.PI;
          }
        }
      } else {
        angle = nearbyHeading(point, roadWaySegments, 6);
      }
      if (angle !== null) {
        const right = [-Math.sin(angle), Math.cos(angle)];
        let signPoint = [point[0] + right[0] * 3.4, point[1] + right[1] * 3.4];
        for (let d = 0.5; d <= 6.5; d += 0.25) {
          const s = [point[0] + right[0] * d, point[1] + right[1] * d];
          if (!onSurface(s, pavedRoads)) {
            signPoint = [s[0] + right[0] * 0.55, s[1] + right[1] * 0.55];
            break;
          }
        }
        giveWays.push({ point, angle, signPoint });
      }
    }
  }

  // Helper to sample along a road way with offset and deduplication
  function sampleAlongWay(way, step, endPad, callback) {
    for (const [a, b] of segments(way)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < Math.max(4, endPad * 1.2)) continue;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const usable = len - 2 * endPad;
      const count = Math.max(1, Math.floor(usable / step) + 1);
      for (let i = 0; i < count; i++) {
        const d = count === 1 ? len / 2 : endPad + (usable * i) / (count - 1);
        const t = d / len;
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        callback(p, angle, len);
      }
    }
  }

  for (const way of roadWays) {
    const tags = way.tags || {};
    const isRoundabout = tags.junction === "roundabout";
    const isSharrowRoad = tags["cycleway:both:lane"] === "pictogram" || tags["cycleway:lane"] === "pictogram"
      || tags["cycleway:both"] === "shared_lane";
    if (isSharrowRoad) {
      sampleAlongWay(way, 18, 8, (p, angle) => {
        if (nearCrossing(p, 5.5)) return;
        const right = [-Math.sin(angle), Math.cos(angle)];
        const dirs = tags["cycleway:both"] ? [[1.15, angle], [-1.15, angle + Math.PI]] : [[1.15, angle]];
        for (const [latOff, hdg] of dirs) {
          const sp = [p[0] + right[0] * latOff, p[1] + right[1] * latOff];
          if (!inBlock(sp) || !onSurface(sp, pavedRoads)) continue;
          if (sharrows.some((s) => Math.hypot(s.point[0] - sp[0], s.point[1] - sp[1]) < 10
              && Math.cos(s.angle - hdg) > 0.5)) continue;
          sharrows.push({ point: sp, angle: hdg });
        }
      });
    }

    if (tags.oneway === "yes" && !isRoundabout) {
      sampleAlongWay(way, 22, 6, (p, angle) => {
        if (nearCrossing(p, 5) || !inBlock(p) || !onSurface(p, pavedRoads)) return;
        if (!roadMarkings.some((m) => m.kind === "oneway_arrow" && Math.hypot(m.point[0] - p[0], m.point[1] - p[1]) < 12)) {
          roadMarkings.push({ point: p, angle, kind: "oneway_arrow" });
        }
        if (tags["oneway:bicycle"] === "no") {
          const right = [-Math.sin(angle), Math.cos(angle)];
          const bp = [p[0] - right[0] * 1.25, p[1] - right[1] * 1.25];
          if (inBlock(bp) && onSurface(bp, pavedRoads)
              && !roadMarkings.some((m) => m.kind === "contraflow_bike" && Math.hypot(m.point[0] - bp[0], m.point[1] - bp[1]) < 12)) {
            roadMarkings.push({ point: bp, angle: angle + Math.PI, kind: "contraflow_bike" });
          }
        }
      });
    }

    if (isRoundabout) {
      for (const [a, b] of segments(way)) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1.5) continue;
        const p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (inBlock(p) && onSurface(p, pavedRoads)
            && !roadMarkings.some((m) => m.kind === "roundabout_arrow" && Math.hypot(m.point[0] - p[0], m.point[1] - p[1]) < 9)) {
          roadMarkings.push({ point: p, angle, kind: "roundabout_arrow" });
        }
      }
    }

    if (tags.maxspeed === "30" && !isRoundabout) {
      sampleAlongWay(way, 45, 10, (p, angle) => {
        if (nearCrossing(p, 6) || !inBlock(p) || !onSurface(p, pavedRoads)) return;
        if (!roadMarkings.some((m) => m.kind === "zone30" && Math.hypot(m.point[0] - p[0], m.point[1] - p[1]) < 35)) {
          roadMarkings.push({ point: p, angle, kind: "zone30" });
        }
      });
    }

    const parkSides = [];
    if (tags["parking:both"] === "street_side" && tags["parking:both:orientation"] === "parallel") {
      parkSides.push(1, -1);
    } else {
      if (tags["parking:right"] === "street_side" && tags["parking:right:orientation"] === "parallel") parkSides.push(1);
      if (tags["parking:left"] === "street_side" && tags["parking:left:orientation"] === "parallel") parkSides.push(-1);
    }
    if (parkSides.length) {
      const bayLen = 5.0, bayW = 1.9;
      sampleAlongWay(way, 5.6, 6.5, (p, angle) => {
        if (nearCrossing(p, 5.5)) return;
        const right = [-Math.sin(angle), Math.cos(angle)];
        const fwd = [Math.cos(angle), Math.sin(angle)];
        for (const side of parkSides) {
          let edgeD = null;
          for (let d = 1.8; d <= 6.2; d += 0.25) {
            const sample = [p[0] + right[0] * side * d, p[1] + right[1] * side * d];
            if (!onSurface(sample, pavedRoads)) {
              edgeD = d - 0.25;
              break;
            }
          }
          if (edgeD === null || edgeD < 2.2) continue;
          const centerD = edgeD - bayW / 2 - 0.12;
          const bp = [p[0] + right[0] * side * centerD, p[1] + right[1] * side * centerD];
          if (!inBlock(bp)) continue;
          const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [
            bp[0] + fwd[0] * u * (bayLen / 2) + right[0] * v * (bayW / 2),
            bp[1] + fwd[1] * u * (bayLen / 2) + right[1] * v * (bayW / 2),
          ]);
          if (corners.every((c) => onSurface(c, pavedRoads))
              && !parkingBays.some((b) => Math.hypot(b.point[0] - bp[0], b.point[1] - bp[1]) < 4.6)) {
            parkingBays.push({ point: bp, angle, length: bayLen, width: bayW });
          }
        }
      });
    }
  }

  const lit = [];
  for (const way of roads.filter(({tags}) => tags.lit === "yes")) {
    for (const [a,b] of segments(way)) {
      const length = Math.hypot(b[0]-a[0], b[1]-a[1]);
      const count = Math.max(1, Math.ceil(length/20));
      for (let i=0; i<count; i++) {
        const t = (i+0.5)/count;
        const point = [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t];
        if (inBlock(point) && !lit.some((light) => Math.hypot(light.point[0]-point[0], light.point[1]-point[1]) < 12)) {
          lit.push({ point, angle: Math.atan2(b[1]-a[1], b[0]-a[0]) });
        }
      }
    }
  }
  const lamps = streetLamps(nodes, ways, pavedRoads, onSurface, segments, inBlock);
  return {
    origin: [X0,Y0], half, surfaces, paths, crossings, kerbs,
    trafficCalming, furniture, lit, lamps, trees, giveWays, sharrows, roadMarkings, parkingBays,
  };
}

if (require.main === module) {
  const [surfacesPath, osmPath, X0, Y0, half, out] = process.argv.slice(2);
  const data = buildStreetDetail(
    { origin_epsg31370: { X0: Number(X0), Y0: Number(Y0) } },
    JSON.parse(readFileSync(surfacesPath, "utf8")),
    JSON.parse(readFileSync(osmPath, "utf8")).elements,
    Number(half),
  );
  writeFileSync(out, JSON.stringify(data));
  console.log("[street] " + Object.entries(data).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k} ${v.length}`).join(", "));
}
module.exports = { buildStreetDetail };
