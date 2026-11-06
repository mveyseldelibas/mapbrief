// ESRI Shapefile writer (.shp/.shx/.dbf/.prj/.cpg) packed into a .zip. Original implementation of the public spec.
import { zipSync } from 'fflate';
import type { Feature, Geometry, Position } from 'geojson';
import type { ExportData, ExportField, OutFile } from './types.ts';
import { enc } from './types.ts';

type Family = 'point' | 'line' | 'polygon';
const SHAPE_TYPE: Record<Family, number> = { point: 1, line: 3, polygon: 5 };
const MULTIPOINT = 8;

function familyOf(g: Geometry | null): Family | null {
  if (!g) return null;
  switch (g.type) {
    case 'Point':
    case 'MultiPoint':
      return 'point';
    case 'LineString':
    case 'MultiLineString':
      return 'line';
    case 'Polygon':
    case 'MultiPolygon':
      return 'polygon';
    default:
      return null;
  }
}

function signedArea(ring: Position[]): number {
  let a = 0;
  for (let i = 0, n = ring.length; i < n - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}

/** Shapefile rings: outer = clockwise, holes = counter-clockwise (opposite of RFC 7946). */
function orient(ring: Position[], clockwise: boolean): Position[] {
  const isCw = signedArea(ring) < 0;
  return isCw === clockwise ? ring : [...ring].reverse();
}

function partsOf(g: Geometry, fam: Family): Position[][] {
  if (fam === 'line') return g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  if (fam === 'polygon') {
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    const parts: Position[][] = [];
    for (const poly of polys) poly.forEach((r, i) => parts.push(orient(r, i === 0)));
    return parts;
  }
  return [];
}

function shapeRecord(g: Geometry | null, fam: Family, multiPoint: boolean): Uint8Array {
  if (!g) {
    const v = new DataView(new ArrayBuffer(4));
    v.setInt32(0, 0, true);
    return new Uint8Array(v.buffer);
  }
  if (fam === 'point' && !multiPoint) {
    const p = (g as Extract<Geometry, { type: 'Point' }>).coordinates;
    const v = new DataView(new ArrayBuffer(20));
    v.setInt32(0, 1, true);
    v.setFloat64(4, p[0], true);
    v.setFloat64(12, p[1], true);
    return new Uint8Array(v.buffer);
  }
  if (fam === 'point') {
    const pts: Position[] = g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : [];
    const v = new DataView(new ArrayBuffer(40 + pts.length * 16));
    v.setInt32(0, MULTIPOINT, true);
    const [x0, y0, x1, y1] = bbox(pts);
    v.setFloat64(4, x0, true); v.setFloat64(12, y0, true); v.setFloat64(20, x1, true); v.setFloat64(28, y1, true);
    v.setInt32(36, pts.length, true);
    pts.forEach((p, i) => { v.setFloat64(40 + i * 16, p[0], true); v.setFloat64(48 + i * 16, p[1], true); });
    return new Uint8Array(v.buffer);
  }
  const parts = partsOf(g, fam);
  const nPts = parts.reduce((s, p) => s + p.length, 0);
  const size = 44 + parts.length * 4 + nPts * 16;
  const v = new DataView(new ArrayBuffer(size));
  v.setInt32(0, SHAPE_TYPE[fam], true);
  const [x0, y0, x1, y1] = bbox(parts.flat());
  v.setFloat64(4, x0, true); v.setFloat64(12, y0, true); v.setFloat64(20, x1, true); v.setFloat64(28, y1, true);
  v.setInt32(36, parts.length, true);
  v.setInt32(40, nPts, true);
  let idx = 0;
  parts.forEach((p, i) => { v.setInt32(44 + i * 4, idx, true); idx += p.length; });
  let off = 44 + parts.length * 4;
  for (const p of parts) for (const c of p) { v.setFloat64(off, c[0], true); v.setFloat64(off + 8, c[1], true); off += 16; }
  return new Uint8Array(v.buffer);
}

function bbox(pts: Position[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : [0, 0, 0, 0];
}

function buildShpShx(features: Feature[], fam: Family): { shp: Uint8Array; shx: Uint8Array } {
  const multiPoint = fam === 'point' && features.some((f) => f.geometry?.type === 'MultiPoint');
  const recs: Uint8Array[] = features.map((f) => shapeRecord(f.geometry, fam, multiPoint));
  const shpLen = 100 + recs.reduce((s, r) => s + 8 + r.length, 0);
  const shp = new Uint8Array(shpLen);
  const shx = new Uint8Array(100 + recs.length * 8);
  const sv = new DataView(shp.buffer);
  const xv = new DataView(shx.buffer);
  const type = multiPoint ? MULTIPOINT : SHAPE_TYPE[fam];
  const all: Position[] = [];
  for (const f of features) {
    const g = f.geometry;
    if (!g) continue;
    if (fam === 'point') all.push(...(g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : []));
    else all.push(...partsOf(g, fam).flat());
  }
  const [x0, y0, x1, y1] = bbox(all);
  for (const [v, len] of [[sv, shpLen], [xv, shx.length]] as [DataView, number][]) {
    v.setInt32(0, 9994, false);
    v.setInt32(24, len / 2, false);
    v.setInt32(28, 1000, true);
    v.setInt32(32, type, true);
    v.setFloat64(36, x0, true); v.setFloat64(44, y0, true); v.setFloat64(52, x1, true); v.setFloat64(60, y1, true);
  }
  let off = 100;
  recs.forEach((r, i) => {
    sv.setInt32(off, i + 1, false);
    sv.setInt32(off + 4, r.length / 2, false);
    shp.set(r, off + 8);
    xv.setInt32(100 + i * 8, off / 2, false);
    xv.setInt32(104 + i * 8, r.length / 2, false);
    off += 8 + r.length;
  });
  return { shp, shx };
}

// ---- DBF ----

export function dbfFieldNames(fields: ExportField[]): string[] {
  const used = new Set<string>();
  return fields.map((f) => {
    let base = f.name.normalize('NFC').replace(/[^\p{L}\p{N}_]/gu, '_');
    // DBF names are 10 BYTES; keep it to 10 chars of ASCII-ish to be safe across readers
    let n = base.slice(0, 10) || 'field';
    while (enc(n).length > 10) n = n.slice(0, -1);
    let k = 1;
    while (used.has(n.toLowerCase())) {
      const suffix = String(k++);
      n = n.slice(0, 10 - suffix.length) + suffix;
    }
    used.add(n.toLowerCase());
    return n;
  });
}

function buildDbf(features: Feature[], fields: ExportField[]): Uint8Array {
  const names = dbfFieldNames(fields);
  const enc8 = (s: string) => enc(s);
  const specs = fields.map((f) => {
    switch (f.kind) {
      case 'integer': return { type: 'N', len: 18, dec: 0 };
      case 'double': return { type: 'N', len: 24, dec: 15 };
      case 'boolean': return { type: 'L', len: 1, dec: 0 };
      case 'date': return { type: 'D', len: 8, dec: 0 };
      default: {
        let max = 1;
        for (const ft of features) {
          const v = ft.properties?.[f.name];
          if (v != null) max = Math.max(max, enc8(String(v)).length);
        }
        return { type: 'C', len: Math.min(254, max), dec: 0 };
      }
    }
  });
  const recLen = 1 + specs.reduce((s, x) => s + x.len, 0);
  const headLen = 32 + fields.length * 32 + 1;
  const out = new Uint8Array(headLen + features.length * recLen + 1);
  const v = new DataView(out.buffer);
  const now = new Date();
  out[0] = 3; out[1] = now.getFullYear() - 1900; out[2] = now.getMonth() + 1; out[3] = now.getDate();
  v.setUint32(4, features.length, true);
  v.setUint16(8, headLen, true);
  v.setUint16(10, recLen, true);
  out[29] = 0x00; // language driver unset; .cpg says UTF-8
  fields.forEach((_, i) => {
    const o = 32 + i * 32;
    out.set(enc8(names[i]), o);
    out[o + 11] = specs[i].type.charCodeAt(0);
    out[o + 16] = specs[i].len;
    out[o + 17] = specs[i].dec;
  });
  out[headLen - 1] = 0x0d;
  let off = headLen;
  for (const ft of features) {
    out[off] = 0x20;
    let p = off + 1;
    fields.forEach((f, i) => {
      const s = specs[i];
      const raw = ft.properties?.[f.name];
      let bytes: Uint8Array;
      let right = false;
      if (raw == null || raw === '') bytes = new Uint8Array();
      else if (s.type === 'N') {
        const num = Number(raw);
        right = true;
        bytes = Number.isFinite(num) ? enc8(s.dec ? num.toFixed(Math.min(s.dec, Math.max(0, s.len - 2 - String(Math.trunc(num)).length))) : String(Math.trunc(num))) : new Uint8Array();
      } else if (s.type === 'L') bytes = enc8(raw ? 'T' : 'F');
      else if (s.type === 'D') bytes = enc8(String(raw).replace(/-/g, '').slice(0, 8));
      else bytes = enc8(String(raw));
      if (bytes.length > s.len) bytes = bytes.slice(0, s.len);
      out.fill(0x20, p, p + s.len);
      if (right) out.set(bytes, p + s.len - bytes.length);
      else out.set(bytes, p);
      p += s.len;
    });
    off += recLen;
  }
  out[out.length - 1] = 0x1a;
  return out;
}

/**
 * Write a zipped shapefile. A shapefile holds one geometry family, so a mixed layer is split into
 * `<name>_point`, `<name>_line`, `<name>_polygon` sets inside the same zip.
 */
export function toShapefileZip(d: ExportData): OutFile[] {
  const byFam: Record<Family, Feature[]> = { point: [], line: [], polygon: [] };
  for (const f of d.features) {
    const fam = familyOf(f.geometry);
    if (fam) byFam[fam].push(f);
  }
  const fams = (Object.keys(byFam) as Family[]).filter((k) => byFam[k].length > 0);
  if (fams.length === 0) {
    // attribute-only table: emit a point shapefile whose shapes are all null so the .dbf is still readable
    byFam.point = d.features;
    fams.push('point');
  }
  const files: Record<string, Uint8Array> = {};
  for (const fam of fams) {
    const feats = byFam[fam];
    const base = fams.length > 1 ? `${d.name}_${fam}` : d.name;
    const { shp, shx } = buildShpShx(feats, fam);
    files[`${base}.shp`] = shp;
    files[`${base}.shx`] = shx;
    files[`${base}.dbf`] = buildDbf(feats, d.fields);
    files[`${base}.cpg`] = enc('UTF-8');
    if (d.prjWkt) files[`${base}.prj`] = enc(d.prjWkt);
  }
  return [{ name: `${d.name}.zip`, data: zipSync(files, { level: 6 }), mime: 'application/zip' }];
}
