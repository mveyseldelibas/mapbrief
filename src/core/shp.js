// ESRI Shapefile (.shp) geometry reader. Original implementation of the public ESRI specification.
import { pointInRing, ringArea } from './geom.js';

const BASE = new Map([
  [1, 'point'], [11, 'point'], [21, 'point'],
  [3, 'line'], [13, 'line'], [23, 'line'],
  [5, 'polygon'], [15, 'polygon'], [25, 'polygon'],
  [8, 'multipoint'], [18, 'multipoint'], [28, 'multipoint'],
]);

/**
 * Parse every record of a .shp file.
 * @param {Uint8Array} b
 * @returns {{geometries:(object|null)[], shapeType:number, skipped:number}}
 */
export function readShp(b) {
  if (b.length < 100) throw new Error('Unreadable .shp file (too short)');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getInt32(0, false) !== 9994) throw new Error('Not an ESRI shapefile (bad file code)');
  const shapeType = dv.getInt32(32, true);
  const geometries = [];
  let skipped = 0;
  let p = 100;
  while (p + 12 <= b.length) {
    const contentWords = dv.getInt32(p + 4, false);
    const start = p + 8;
    const end = start + contentWords * 2;
    if (contentWords < 2 || end > b.length) {
      if (end > b.length) skipped++;
      break;
    }
    const t = dv.getInt32(start, true);
    const kind = BASE.get(t);
    let g = null;
    if (t === 0) g = null;
    else if (!kind) { skipped++; }
    else if (kind === 'point') g = { type: 'Point', coordinates: [dv.getFloat64(start + 4, true), dv.getFloat64(start + 12, true)] };
    else if (kind === 'multipoint') {
      const n = dv.getInt32(start + 36, true);
      const pts = [];
      for (let i = 0; i < n; i++) pts.push([dv.getFloat64(start + 40 + i * 16, true), dv.getFloat64(start + 48 + i * 16, true)]);
      g = n === 1 ? { type: 'Point', coordinates: pts[0] } : { type: 'MultiPoint', coordinates: pts };
    } else {
      const numParts = dv.getInt32(start + 36, true);
      const numPoints = dv.getInt32(start + 40, true);
      const partsOff = start + 44;
      const ptsOff = partsOff + numParts * 4;
      const parts = [];
      for (let i = 0; i < numParts; i++) parts.push(dv.getInt32(partsOff + i * 4, true));
      const rings = [];
      for (let i = 0; i < numParts; i++) {
        const from = parts[i];
        const to = i + 1 < numParts ? parts[i + 1] : numPoints;
        const ring = [];
        for (let k = from; k < to; k++) ring.push([dv.getFloat64(ptsOff + k * 16, true), dv.getFloat64(ptsOff + k * 16 + 8, true)]);
        rings.push(ring);
      }
      g = kind === 'line' ? lineGeom(rings) : polygonGeom(rings);
    }
    geometries.push(g);
    p = end;
  }
  return { geometries, shapeType, skipped };
}

function lineGeom(parts) {
  const ls = parts.filter((r) => r.length >= 2);
  if (!ls.length) return null;
  return ls.length === 1 ? { type: 'LineString', coordinates: ls[0] } : { type: 'MultiLineString', coordinates: ls };
}

/** Shapefile rings: clockwise = outer, counter-clockwise = hole. Group holes under the outer ring that contains them. */
function polygonGeom(rings) {
  const outers = [];
  const holes = [];
  for (const r of rings) {
    if (r.length < 4) continue;
    if (ringArea(r) <= 0) outers.push({ ring: [...r].reverse(), holes: [] }); // clockwise (area<0) -> outer; store CCW per RFC 7946
    else holes.push([...r].reverse());
  }
  // ringArea sign: positive = CCW. Shapefile outer rings are CW (negative area).
  const polys = outers;
  for (const h of holes) {
    const host = polys.find((o) => pointInRing(h[0], o.ring)) ?? null;
    if (host) host.holes.push(h);
    else polys.push({ ring: h, holes: [] }); // orphan hole: some writers get orientation wrong, keep it as polygon
  }
  if (!polys.length) return null;
  const toCoords = (o) => [o.ring, ...o.holes];
  return polys.length === 1 ? { type: 'Polygon', coordinates: toCoords(polys[0]) } : { type: 'MultiPolygon', coordinates: polys.map(toCoords) };
}
