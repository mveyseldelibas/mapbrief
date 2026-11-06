import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { gunzipSync, strFromU8 } from 'fflate';
import { buildMapHtml, readDataset, jsonForScript, slugify, DEFAULT_SETTINGS } from '../src/index.js';
import { VIEWER_JS, VIEWER_JS_SHA256 } from '../src/generated/viewer-template.js';
import { sha256, toBase64 } from '../src/core/sha256.js';

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

async function dataset(fc, name = 'd.geojson') {
  return readDataset([{ name, bytes: new TextEncoder().encode(JSON.stringify(fc)) }]);
}

const NASTY = [
  '<script>window.__pwned=1</script>',
  '</script><script>window.__pwned=2</script>',
  '"><img src=x onerror="window.__pwned=3">',
  "'-alert(1)-'",
  '<!-- <script>',
  `line${LS}sep${PS}para`,
  '&lt;b&gt; &amp; </title><svg onload=alert(1)>',
];

const evil = () => ({
  type: 'FeatureCollection',
  features: NASTY.map((v, i) => ({
    type: 'Feature',
    properties: { name: v, '<img src=x onerror=1>': v, secret_id: 'SECRET-' + i },
    geometry: { type: 'Point', coordinates: [30 + i * 0.1, 40] },
  })),
});

function embedded(html) {
  const m = /<script type="application\/json" id="mb-data">([\s\S]*?)<\/script>/.exec(html);
  expect(m).toBeTruthy();
  return JSON.parse(m[1]);
}

describe('sha256', () => {
  it('matches node crypto', () => {
    for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'Şişli '.repeat(1000)]) {
      const b = new TextEncoder().encode(s);
      expect(toBase64(sha256(b))).toBe(createHash('sha256').update(b).digest('base64'));
    }
  });
  it('the CSP hash of the viewer script is right', () => {
    expect(createHash('sha256').update(VIEWER_JS, 'utf8').digest('base64')).toBe(VIEWER_JS_SHA256);
  });
});

describe('escaping and embedding', () => {
  it('jsonForScript never emits <, >, & or line separators', () => {
    const j = jsonForScript({ a: NASTY });
    expect(j).not.toMatch(/[<>&]/);
    expect(j).not.toContain(LS);
    expect(j).not.toContain(PS);
    expect(JSON.parse(j).a).toEqual(NASTY);
  });

  it('hostile values stay data: exactly two script elements, nothing injected, values round-trip', async () => {
    const ds = await dataset(evil());
    const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS, title: '</title><script>window.__pwned=9</script>', description: '<img src=x onerror=alert(1)>', labelField: 'name', popupFields: ['name', '<img src=x onerror=1>'], includeFields: ['secret_id'] });
    const scripts = r.html.match(/<script/gi) || [];
    expect(scripts).toHaveLength(2);
    expect((r.html.match(/<\/script/gi) || []).length).toBe(2);
    expect(r.html.match(/<img/gi)).toBeNull();
    expect(r.html).not.toContain('<svg onload');
    // only one <title> and it is escaped
    expect(r.html.match(/<title>/g)).toHaveLength(1);
    expect(r.html).toContain('<title>&lt;/title&gt;&lt;script&gt;window.__pwned=9&lt;/script&gt;</title>');
    const d = embedded(r.html);
    expect(d.title).toBe('</title><script>window.__pwned=9</script>');
    expect(d.desc).toBe('<img src=x onerror=alert(1)>');
    const nameCol = d.cols.indexOf('name');
    expect(d.rows.map((row) => row[nameCol + 1])).toEqual(NASTY);
    expect(d.cols).toContain('<img src=x onerror=1>');
  });

  it('the CSP allows only the known script hash and no network except optional OSM tiles', async () => {
    const ds = await dataset(evil());
    const on = buildMapHtml(ds, { ...DEFAULT_SETTINGS, osm: true });
    const off = buildMapHtml(ds, { ...DEFAULT_SETTINGS, osm: false });
    const cspOn = /Content-Security-Policy" content="([^"]*)"/.exec(on.html)[1];
    const cspOff = /Content-Security-Policy" content="([^"]*)"/.exec(off.html)[1];
    expect(cspOn).toContain(`script-src 'sha256-${VIEWER_JS_SHA256}'`);
    expect(cspOn).not.toContain("'unsafe-inline' ;");
    expect(cspOn).toMatch(/script-src 'sha256-[^']+'(;|$)/);
    expect(cspOn).toContain("connect-src 'none'");
    expect(cspOn).toContain("default-src 'none'");
    expect(cspOn).toContain('img-src data: blob: https://tile.openstreetmap.org');
    expect(cspOff).not.toContain('openstreetmap');
    expect(embedded(off.html).osm).toBe(false);
  });

  it('every URL in the generated file is on the allowlist (links only, nothing auto-loaded)', async () => {
    const ds = await dataset(evil());
    const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS });
    const urls = new Set((r.html.match(/https?:\/\/[^\s"'`)<>\\]+/g) || []).map((u) => u.replace(/[,.;]+$/, '')));
    const allowed = [
      /^https:\/\/tile\.openstreetmap\.org/, // opt-in tiles
      /^https:\/\/www\.openstreetmap\.org\/copyright$/,
      /^https:\/\/leafletjs\.com$/,
      /^https:\/\/github\.com\/mveyseldelibas\/mapbrief$/,
      /^http:\/\/www\.w3\.org\/(1999\/xhtml|2000\/svg)$/, // XML namespaces, not requests
      /^http:\/\/www\.w3\.org\/1999\/xlink$/,
    ];
    const bad = [...urls].filter((u) => !allowed.some((re) => re.test(u)));
    expect(bad).toEqual([]);
  });

  it('only the selected columns are embedded; others never appear in the file', async () => {
    const ds = await dataset(evil());
    const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS, labelField: 'name', popupFields: ['name'], includeFields: [] });
    expect(r.cols).toEqual(['name']);
    expect(r.html).not.toContain('SECRET-0');
    expect(r.html).not.toContain('secret_id');
    expect(r.warnings.some((w) => w.code === 'hidden')).toBe(true);
    const r2 = buildMapHtml(ds, { ...DEFAULT_SETTINGS, includeFields: ['secret_id'] });
    expect(r2.html).toContain('SECRET-0');
  });

  it('rejects a non-hex colour and keeps a safe default', async () => {
    const ds = await dataset(evil());
    const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS, color: 'red;}</style><script>1</script>' });
    expect(embedded(r.html).color).toBe(DEFAULT_SETTINGS.color);
  });
});

describe('size, precision, compression', () => {
  const grid = (n) => ({
    type: 'FeatureCollection',
    features: Array.from({ length: n }, (_, i) => ({
      type: 'Feature',
      properties: { id: i, name: 'Feature number ' + i, group: 'g' + (i % 5), value: i * 1.5 },
      geometry: { type: 'Point', coordinates: [30 + (i % 100) * 0.0123456789, 40 + Math.floor(i / 100) * 0.0098765432] },
    })),
  });

  it('fewer decimals give a smaller file; compression shrinks it further and round-trips', async () => {
    const ds = await dataset(grid(3000));
    const base = { ...DEFAULT_SETTINGS, includeFields: ['id', 'name', 'group', 'value'] };
    const d7 = buildMapHtml(ds, { ...base, decimals: 7, compress: false });
    const d4 = buildMapHtml(ds, { ...base, decimals: 4, compress: false });
    const z = buildMapHtml(ds, { ...base, decimals: 4, compress: true });
    expect(d4.bytes).toBeLessThan(d7.bytes);
    expect(z.bytes).toBeLessThan(d4.bytes);
    expect(z.compressed).toBe(true);
    const meta = embedded(z.html);
    const inner = JSON.parse(strFromU8(gunzipSync(Uint8Array.from(Buffer.from(meta.z, 'base64')))));
    const plain = embedded(d4.html);
    expect(inner.cols).toEqual(plain.cols);
    expect(inner.rows).toEqual(plain.rows);
    expect(plain.rows[1][0][1][0]).toBeCloseTo(30.0123, 4);
  });

  it('auto compression turns on for larger data', async () => {
    const small = buildMapHtml(await dataset(grid(10)), { ...DEFAULT_SETTINGS, includeFields: ['name'] });
    const big = buildMapHtml(await dataset(grid(3000)), { ...DEFAULT_SETTINGS, includeFields: ['name'] });
    expect(small.compressed).toBe(false);
    expect(big.compressed).toBe(true);
  });

  it('warns about large output and many features', async () => {
    const fc = grid(21000);
    for (const f of fc.features) f.properties.blob = 'x'.repeat(300);
    const r = buildMapHtml(await dataset(fc), { ...DEFAULT_SETTINGS, compress: false, includeFields: ['name', 'value', 'group', 'blob'], decimals: 7 });
    expect(r.warnings.some((w) => w.code === 'features' && w.level === 'warn')).toBe(true);
    expect(r.warnings.some((w) => w.code === 'size')).toBe(true);
  });

  it('simplification removes vertices of a dense line', async () => {
    const line = { type: 'Feature', properties: { a: 1 }, geometry: { type: 'LineString', coordinates: Array.from({ length: 2000 }, (_, i) => [30 + i * 0.0001, 40 + Math.sin(i / 50) * 0.0005]) } };
    const ds = await dataset({ type: 'FeatureCollection', features: [line] });
    const a = buildMapHtml(ds, { ...DEFAULT_SETTINGS, simplifyMeters: 0 });
    const b = buildMapHtml(ds, { ...DEFAULT_SETTINGS, simplifyMeters: 10 });
    expect(b.vertices).toBeLessThan(a.vertices / 5);
    expect(b.vertices).toBeGreaterThanOrEqual(2);
  });

  it('flags personal-data looking columns that are included', async () => {
    const ds = await dataset({
      type: 'FeatureCollection',
      features: Array.from({ length: 5 }, (_, i) => ({ type: 'Feature', properties: { name: 'X' + i, telefon: '0532 123 45 6' + i, mail: `u${i}@example.com`, tc: '10000000146' }, geometry: { type: 'Point', coordinates: [30, 40 + i / 100] } })),
    });
    const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS, includeFields: ['name', 'telefon', 'mail', 'tc'] });
    const w = r.warnings.find((x) => x.code === 'pii');
    expect(w.fields.map((f) => f.name).sort()).toEqual(['mail', 'tc', 'telefon']);
  });

  it('slugify makes safe file names', () => {
    expect(slugify('Çay Bahçeleri / İstanbul')).toBe('cay-bahceleri-istanbul');
    expect(slugify('../../etc/passwd')).toBe('etc-passwd');
    expect(slugify('')).toBe('map');
  });
});
