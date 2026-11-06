// Geometry helpers: bounds, reprojection, coordinate rounding, simplification. Pure functions.

/** Apply fn to every position of a geometry, returning a new geometry (2D only). */
export function mapPositions(g, fn) {
  switch (g.type) {
    case 'Point': return { type: 'Point', coordinates: fn(g.coordinates) };
    case 'MultiPoint':
    case 'LineString': return { type: g.type, coordinates: g.coordinates.map(fn) };
    case 'MultiLineString':
    case 'Polygon': return { type: g.type, coordinates: g.coordinates.map((r) => r.map(fn)) };
    case 'MultiPolygon': return { type: g.type, coordinates: g.coordinates.map((p) => p.map((r) => r.map(fn))) };
    case 'GeometryCollection': return { type: 'GeometryCollection', geometries: g.geometries.map((x) => mapPositions(x, fn)) };
    default: return g;
  }
}

/** Visit every position. */
export function eachPosition(g, fn) {
  switch (g.type) {
    case 'Point': fn(g.coordinates); break;
    case 'MultiPoint':
    case 'LineString': g.coordinates.forEach(fn); break;
    case 'MultiLineString':
    case 'Polygon': g.coordinates.forEach((r) => r.forEach(fn)); break;
    case 'MultiPolygon': g.coordinates.forEach((p) => p.forEach((r) => r.forEach(fn))); break;
    case 'GeometryCollection': g.geometries.forEach((x) => eachPosition(x, fn)); break;
  }
}

/** [minX, minY, maxX, maxY] of finite coordinates, or null. */
export function boundsOf(features) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of features) {
    if (!f.geometry) continue;
    eachPosition(f.geometry, (p) => {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
      if (p[0] < x0) x0 = p[0];
      if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[1] > y1) y1 = p[1];
    });
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export function countVertices(features) {
  let n = 0;
  for (const f of features) if (f.geometry) eachPosition(f.geometry, () => n++);
  return n;
}

/** Counts per geometry family, e.g. { point: 3, line: 0, polygon: 12 }. */
export function familyCounts(features) {
  const c = { point: 0, line: 0, polygon: 0 };
  const visit = (g) => {
    if (g.type === 'Point' || g.type === 'MultiPoint') c.point++;
    else if (g.type === 'LineString' || g.type === 'MultiLineString') c.line++;
    else if (g.type === 'Polygon' || g.type === 'MultiPolygon') c.polygon++;
    else if (g.type === 'GeometryCollection') g.geometries.forEach(visit);
  };
  for (const f of features) if (f.geometry) visit(f.geometry);
  return c;
}

const round = (v, f) => Math.round(v * f) / f;

function dedupe(line, minPts) {
  const out = [];
  for (const p of line) {
    const q = out[out.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
  }
  return out.length >= minPts ? out : null;
}

/** Perpendicular-distance Douglas-Peucker on pre-scaled planar coordinates. Returns kept indices (sorted). */
function douglasPeucker(xs, ys, tol, keepClosed) {
  const n = xs.length;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b <= a + 1) continue;
    let max = -1;
    let idx = -1;
    const dx = xs[b] - xs[a];
    const dy = ys[b] - ys[a];
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      let d2;
      if (len2 === 0) {
        const ex = xs[i] - xs[a], ey = ys[i] - ys[a];
        d2 = ex * ex + ey * ey;
      } else {
        const t = Math.max(0, Math.min(1, ((xs[i] - xs[a]) * dx + (ys[i] - ys[a]) * dy) / len2));
        const ex = xs[i] - (xs[a] + t * dx), ey = ys[i] - (ys[a] + t * dy);
        d2 = ex * ex + ey * ey;
      }
      if (d2 > max) { max = d2; idx = i; }
    }
    if (max > tol2 && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  // a closed ring whose first/last point coincide must keep >= 4 points to stay a polygon
  if (keepClosed && out.length < 4 && n >= 4) return null;
  return out;
}

/** Simplify one line/ring (array of [x,y]) with tolerance in metres. */
function simplifyLine(line, tolMeters, isRing) {
  if (line.length <= (isRing ? 4 : 2)) return line;
  const lat0 = (line[0][1] + line[line.length >> 1][1]) / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110540;
  const xs = new Float64Array(line.length);
  const ys = new Float64Array(line.length);
  for (let i = 0; i < line.length; i++) { xs[i] = line[i][0] * kx; ys[i] = line[i][1] * ky; }
  const idx = douglasPeucker(xs, ys, tolMeters, isRing);
  if (!idx) return null;
  return idx.map((i) => line[i]);
}

/**
 * Round coordinates to `decimals` places, drop repeated vertices and, when `tolMeters` > 0, simplify.
 * Degenerate pieces (lines < 2 points, rings < 4 points) are removed; returns null if nothing is left.
 */
export function optimizeGeometry(g, decimals, tolMeters = 0) {
  if (!g) return null;
  const f = Math.pow(10, decimals);
  const pos = (p) => [round(p[0], f), round(p[1], f)];
  const line = (coords, ring) => {
    let l = coords.map(pos);
    if (tolMeters > 0 && l.length > (ring ? 4 : 2)) l = simplifyLine(l, tolMeters, ring);
    if (!l) return null;
    l = dedupe(l, ring ? 4 : 2);
    if (!l) return null;
    if (ring) {
      const a = l[0], b = l[l.length - 1];
      if (a[0] !== b[0] || a[1] !== b[1]) l.push([a[0], a[1]]);
    }
    return l;
  };
  const poly = (rings) => {
    // lost the outer ring -> drop the polygon (holes without an outer ring are meaningless)
    const outer = line(rings[0], true);
    if (!outer) return null;
    const out = [outer];
    for (let i = 1; i < rings.length; i++) {
      const h = line(rings[i], true);
      if (h) out.push(h);
    }
    return out;
  };
  switch (g.type) {
    case 'Point': return { type: 'Point', coordinates: pos(g.coordinates) };
    case 'MultiPoint': {
      const seen = new Set();
      const pts = [];
      for (const p of g.coordinates.map(pos)) { const k = p.join(','); if (!seen.has(k)) { seen.add(k); pts.push(p); } }
      return pts.length ? (pts.length === 1 ? { type: 'Point', coordinates: pts[0] } : { type: 'MultiPoint', coordinates: pts }) : null;
    }
    case 'LineString': {
      const l = line(g.coordinates, false);
      return l ? { type: 'LineString', coordinates: l } : null;
    }
    case 'MultiLineString': {
      const ls = g.coordinates.map((c) => line(c, false)).filter(Boolean);
      return ls.length ? (ls.length === 1 ? { type: 'LineString', coordinates: ls[0] } : { type: 'MultiLineString', coordinates: ls }) : null;
    }
    case 'Polygon': {
      const p = poly(g.coordinates);
      return p ? { type: 'Polygon', coordinates: p } : null;
    }
    case 'MultiPolygon': {
      const ps = g.coordinates.map(poly).filter(Boolean);
      return ps.length ? (ps.length === 1 ? { type: 'Polygon', coordinates: ps[0] } : { type: 'MultiPolygon', coordinates: ps }) : null;
    }
    case 'GeometryCollection': {
      const gs = g.geometries.map((x) => optimizeGeometry(x, decimals, tolMeters)).filter(Boolean);
      return gs.length ? { type: 'GeometryCollection', geometries: gs } : null;
    }
    default: return null;
  }
}

/** Is a point inside a ring (even-odd)? */
export function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function ringArea(ring) {
  let a = 0;
  for (let i = 0, n = ring.length; i < n - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}
