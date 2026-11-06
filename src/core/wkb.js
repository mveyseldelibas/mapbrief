// WKB / EWKB / GeoPackage binary geometry and WKT readers (2D output; Z and M are dropped).

/** @returns {object|null} GeoJSON geometry */
export function parseWkb(bytes, offset = 0) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = offset;
  const readGeom = () => {
    const le = dv.getUint8(p++) === 1;
    let t = dv.getUint32(p, le);
    p += 4;
    let hasZ = false;
    let hasM = false;
    if (t & 0x80000000) hasZ = true;
    if (t & 0x40000000) hasM = true;
    if (t & 0x20000000) p += 4; // EWKB SRID
    t &= 0x0fffffff;
    if (t >= 3000) { hasZ = hasM = true; t -= 3000; }
    else if (t >= 2000) { hasM = true; t -= 2000; }
    else if (t >= 1000) { hasZ = true; t -= 1000; }
    const dim = 2 + (hasZ ? 1 : 0) + (hasM ? 1 : 0);
    const pt = () => {
      const x = dv.getFloat64(p, le);
      const y = dv.getFloat64(p + 8, le);
      p += 8 * dim;
      return [x, y];
    };
    const pts = () => {
      const n = dv.getUint32(p, le);
      p += 4;
      const a = new Array(n);
      for (let i = 0; i < n; i++) a[i] = pt();
      return a;
    };
    const rings = () => {
      const n = dv.getUint32(p, le);
      p += 4;
      const a = new Array(n);
      for (let i = 0; i < n; i++) a[i] = pts();
      return a;
    };
    const subs = () => {
      const n = dv.getUint32(p, le);
      p += 4;
      const a = [];
      for (let i = 0; i < n; i++) a.push(readGeom());
      return a;
    };
    switch (t) {
      case 1: {
        const c = pt();
        return Number.isNaN(c[0]) ? null : { type: 'Point', coordinates: c };
      }
      case 2: return { type: 'LineString', coordinates: pts() };
      case 3: return { type: 'Polygon', coordinates: rings() };
      case 4: return { type: 'MultiPoint', coordinates: subs().filter(Boolean).map((g) => g.coordinates) };
      case 5: return { type: 'MultiLineString', coordinates: subs().filter(Boolean).map((g) => g.coordinates) };
      case 6: return { type: 'MultiPolygon', coordinates: subs().filter(Boolean).map((g) => g.coordinates) };
      case 7: return { type: 'GeometryCollection', geometries: subs().filter(Boolean) };
      default: throw new Error('unsupported WKB geometry type ' + t);
    }
  };
  try {
    return readGeom();
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

/** GeoPackage geometry blob (header + WKB). @returns {{geometry:object|null, srsId:number}} */
export function parseGpkgBlob(b) {
  if (!b || b.length < 8 || b[0] !== 0x47 || b[1] !== 0x50) return { geometry: null, srsId: 0 };
  const flags = b[3];
  const le = (flags & 1) === 1;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const srsId = dv.getInt32(4, le);
  const envInd = (flags >> 1) & 7;
  const envLen = [0, 32, 48, 48, 64][envInd] ?? 0;
  if ((flags >> 4) & 1) return { geometry: null, srsId }; // empty geometry
  return { geometry: parseWkb(b, 8 + envLen), srsId };
}

const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const COORD_RE = new RegExp(`^${NUM}(?:\\s+${NUM}){1,3}`);

/** Minimal WKT parser: POINT, LINESTRING, POLYGON, MULTI*, GEOMETRYCOLLECTION. Z/M ordinates are dropped. */
export function parseWkt(input) {
  const s = input.trim().replace(/^SRID=\d+;/i, '');
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const word = () => {
    ws();
    const m = /^[A-Za-z]+/.exec(s.slice(i));
    if (!m) throw new Error('WKT: keyword expected');
    i += m[0].length;
    return m[0].toUpperCase();
  };
  const eat = (c) => {
    ws();
    if (s[i] !== c) throw new Error(`WKT: "${c}" expected at ${i}`);
    i++;
  };
  const coord = () => {
    ws();
    const m = COORD_RE.exec(s.slice(i));
    if (!m) throw new Error('WKT: coordinate expected');
    i += m[0].length;
    const p = m[0].split(/\s+/).map(Number);
    return [p[0], p[1]];
  };
  const list = (item) => {
    eat('(');
    const out = [item()];
    ws();
    while (s[i] === ',') { i++; out.push(item()); ws(); }
    eat(')');
    return out;
  };
  const coordOrParen = () => {
    ws();
    if (s[i] === '(') { i++; const c = coord(); eat(')'); return c; }
    return coord();
  };
  const geom = () => {
    const kw = word();
    ws();
    const m = /^(ZM|Z|M)(?![A-Za-z])/i.exec(s.slice(i));
    if (m) { i += m[0].length; ws(); }
    if (/^EMPTY/i.test(s.slice(i))) { i += 5; return null; }
    switch (kw) {
      case 'POINT': return { type: 'Point', coordinates: list(coord)[0] };
      case 'LINESTRING': return { type: 'LineString', coordinates: list(coord) };
      case 'POLYGON': return { type: 'Polygon', coordinates: list(() => list(coord)) };
      case 'MULTIPOINT': return { type: 'MultiPoint', coordinates: list(coordOrParen) };
      case 'MULTILINESTRING': return { type: 'MultiLineString', coordinates: list(() => list(coord)) };
      case 'MULTIPOLYGON': return { type: 'MultiPolygon', coordinates: list(() => list(() => list(coord))) };
      case 'GEOMETRYCOLLECTION': return { type: 'GeometryCollection', geometries: list(geom).filter(Boolean) };
      default: throw new Error('WKT: unsupported type ' + kw);
    }
  };
  return geom();
}
