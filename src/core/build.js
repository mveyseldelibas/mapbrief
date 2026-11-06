// Turns a dataset + settings into one self-contained HTML file.
import { gzipSync } from 'fflate';
import { VIEWER_CSS, VIEWER_JS, VIEWER_JS_SHA256 } from '../generated/viewer-template.js';
import { boundsOf, countVertices, familyCounts, optimizeGeometry } from './geom.js';
import { profileFields } from './profile.js';
import { toBase64 } from './sha256.js';

export const VERSION = '0.1.0';
export const OSM_TILE_HOST = 'https://tile.openstreetmap.org';

export const DEFAULT_SETTINGS = {
  title: '',
  description: '',
  color: '#e4572e',
  labelField: null,
  popupFields: [],
  includeFields: [],
  styleMode: 'single', // single | category | graduated
  styleField: null,
  decimals: 5,
  simplifyMeters: 0,
  compress: 'auto', // auto | true | false
  osm: true, // let the recipient switch on OpenStreetMap tiles (never loaded by default)
  madeWith: true,
  showLabels: true,
  search: true,
  lang: 'auto', // auto | en | tr
  source: '',
};

const GEOM_CODE = { Point: 0, MultiPoint: 1, LineString: 2, MultiLineString: 3, Polygon: 4, MultiPolygon: 5, GeometryCollection: 6 };
const encGeom = (g) => (g.type === 'GeometryCollection' ? [6, g.geometries.map(encGeom)] : [GEOM_CODE[g.type], g.coordinates]);

const LS = new RegExp(String.fromCharCode(0x2028), 'g');
const PS = new RegExp(String.fromCharCode(0x2029), 'g');

/** JSON that is safe inside a <script> element: never contains "<", ">", "&" or the JS line separators. */
export function jsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(LS, '\\u2028')
    .replace(PS, '\\u2029');
}

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function slugify(s, fallback = 'map') {
  const t = String(s || '')
    .replace(/İ/g, 'i').replace(/ı/g, 'i')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return t || fallback;
}

const isHex = (c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);

/** Select columns, round/simplify geometry. Returns rows ready to embed. */
export function prepareRows(dataset, settings) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const available = new Set(dataset.fields ?? profileFields(dataset.features).map((f) => f.name));
  const wanted = new Set([...(s.includeFields || []), ...(s.popupFields || [])]);
  if (s.labelField) wanted.add(s.labelField);
  if (s.styleMode !== 'single' && s.styleField) wanted.add(s.styleField);
  const ordered = (dataset.fields ?? [...available]).filter((n) => wanted.has(n));
  let dropped = 0;
  const rows = [];
  const kept = [];
  for (const f of dataset.features) {
    const g = optimizeGeometry(f.geometry, s.decimals, s.simplifyMeters);
    if (!g) { dropped++; continue; }
    kept.push({ geometry: g });
    const row = [encGeom(g)];
    for (const n of ordered) {
      const v = f.properties[n];
      row.push(v === undefined ? null : v);
    }
    rows.push(row);
  }
  return { cols: ordered, rows, dropped, features: kept };
}

/**
 * Build the output file.
 * @param {object} dataset result of readDataset (+ optional `fields` from profileFields)
 * @param {object} settings see DEFAULT_SETTINGS
 * @returns {{html:string, bytes:number, baseBytes:number, dataBytes:number, count:number, warnings:{code:string, level:'info'|'warn'|'danger', [k:string]:any}[], cols:string[], filename:string}}
 */
export function buildMapHtml(dataset, settings) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const warnings = [];
  const { cols, rows, dropped, features } = prepareRows(dataset, s);
  if (!rows.length) throw new Error('Nothing to show: no feature has a usable geometry.');
  if (dropped) warnings.push({ code: 'dropped', level: 'info', count: dropped });

  const color = isHex(s.color) ? s.color : DEFAULT_SETTINGS.color;
  const label = s.labelField && cols.includes(s.labelField) ? s.labelField : null;
  const popup = (s.popupFields || []).filter((n) => cols.includes(n));
  const styleField = s.styleMode !== 'single' && s.styleField && cols.includes(s.styleField) ? s.styleField : null;

  const meta = {
    v: 1,
    title: String(s.title || dataset.name || ''),
    desc: String(s.description || ''),
    color,
    label,
    popup,
    style: { mode: styleField ? s.styleMode : 'single', field: styleField },
    showLabels: !!s.showLabels,
    search: !!s.search,
    osm: !!s.osm,
    madeWith: !!s.madeWith,
    lang: s.lang === 'en' || s.lang === 'tr' ? s.lang : 'auto',
    source: String(s.source || ''),
    bbox: boundsOf(features),
    counts: familyCounts(features),
  };

  const payload = JSON.stringify({ cols, rows });
  const compress = s.compress === true || (s.compress === 'auto' && payload.length > 50_000);
  let dataObj;
  if (compress) {
    const gz = gzipSync(new TextEncoder().encode(payload), { level: 9 });
    dataObj = { ...meta, z: toBase64(gz) };
  } else {
    dataObj = { ...meta, cols, rows };
  }
  const dataJson = jsonForScript(dataObj);

  const imgSrc = ['data:', 'blob:', ...(meta.osm ? [OSM_TILE_HOST] : [])].join(' ');
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${VIEWER_JS_SHA256}'`,
    "style-src 'unsafe-inline'",
    `img-src ${imgSrc}`,
    "connect-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  const head =
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<meta name="generator" content="mapbrief ${VERSION}">` +
    `<title>${escapeHtml(meta.title || 'Map')}</title>` +
    `<style>${VIEWER_CSS}</style></head><body><div id="mb"></div>`;
  const dataTag = `<script type="application/json" id="mb-data">${dataJson}</script>`;
  const code = `<script>${VIEWER_JS}</script></body></html>\n`;
  const html = head + dataTag + code;
  const enc = new TextEncoder();
  const bytes = enc.encode(html).length;
  const dataBytes = enc.encode(dataTag).length;

  // ---- warnings -------------------------------------------------------------------------------------------------
  const MB = 1024 * 1024;
  if (bytes >= 25 * MB) warnings.push({ code: 'size', level: 'danger', bytes });
  else if (bytes >= 15 * MB) warnings.push({ code: 'size', level: 'warn', bytes });
  else if (bytes >= 5 * MB) warnings.push({ code: 'size', level: 'info', bytes });
  if (rows.length >= 100_000) warnings.push({ code: 'features', level: 'danger', count: rows.length });
  else if (rows.length >= 20_000) warnings.push({ code: 'features', level: 'warn', count: rows.length });
  const pii = (dataset.fieldProfile ?? profileFields(dataset.features)).filter((f) => f.pii.length && cols.includes(f.name));
  if (pii.length) warnings.push({ code: 'pii', level: 'warn', fields: pii.map((f) => ({ name: f.name, reasons: f.pii })) });
  const hidden = (dataset.fields ?? []).length - cols.length;
  if (hidden > 0) warnings.push({ code: 'hidden', level: 'info', count: hidden });

  return {
    html,
    bytes,
    baseBytes: bytes - dataBytes,
    dataBytes,
    count: rows.length,
    vertices: countVertices(features),
    compressed: compress,
    warnings,
    cols,
    filename: `${slugify(meta.title || dataset.name)}.html`,
  };
}
