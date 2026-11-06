// Builds the example inputs in examples/ and the example maps in examples/output/ from Natural Earth data
// (public domain, https://www.naturalearthdata.com): populated places, Europe countries, rivers.
//
//   node scripts/make-examples.mjs [dir-with-ne-geojson]     (default: ../dropgeo/data-src, a sibling checkout)
//
// Needed files in that directory: places.geojson (ne_110m_populated_places_simple), countries.geojson
// (ne_110m_admin_0_countries), rivers.geojson (ne_110m_rivers_lake_centerlines).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { buildMapHtml, readDataset, setDomParser, DEFAULT_SETTINGS, optimizeGeometry } from '../src/index.js';

setDomParser(DOMParser);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(process.argv[2] ?? resolve(root, '../dropgeo/data-src'));
const read = (n) => JSON.parse(readFileSync(resolve(src, n), 'utf8'));
const out = resolve(root, 'examples');
mkdirSync(resolve(out, 'output'), { recursive: true });

const fc = (features) => ({ type: 'FeatureCollection', features });
const slim = (f, keep, dec) => ({
  type: 'Feature',
  properties: Object.fromEntries(keep.map(([from, to]) => [to, f.properties[from] ?? null])),
  geometry: optimizeGeometry(f.geometry, dec),
});

// 1) populated places (points)
const places = read('places.geojson').features.map((f) => slim(f, [['name', 'name'], ['adm0name', 'country'], ['featurecla', 'kind'], ['pop_max', 'population'], ['iso_a2', 'iso2']], 4));
writeFileSync(resolve(out, 'places.geojson'), JSON.stringify(fc(places)));
const csv = ['name,country,population,latitude,longitude', ...places.map((f) => [JSON.stringify(f.properties.name), JSON.stringify(f.properties.country), f.properties.population, f.geometry.coordinates[1], f.geometry.coordinates[0]].join(','))];
writeFileSync(resolve(out, 'places.csv'), csv.join('\n') + '\n');

// 2) countries of Europe (polygons)
const europe = read('countries.geojson').features
  .filter((f) => f.properties.CONTINENT === 'Europe' && f.geometry)
  .map((f) => slim(f, [['NAME_EN', 'name'], ['SUBREGION', 'subregion'], ['POP_EST', 'population'], ['INCOME_GRP', 'income_group']], 2));
writeFileSync(resolve(out, 'europe.geojson'), JSON.stringify(fc(europe)));

// 3) rivers (lines)
const rivers = read('rivers.geojson').features.map((f) => slim(f, [['name_en', 'name'], ['featurecla', 'kind'], ['scalerank', 'rank']], 3));
writeFileSync(resolve(out, 'rivers.geojson'), JSON.stringify(fc(rivers.filter((f) => f.geometry))));

// example maps
const enc = (s) => new TextEncoder().encode(s);
async function map(file, name, settings) {
  const ds = await readDataset([{ name: file, bytes: enc(readFileSync(resolve(out, file), 'utf8')) }]);
  const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS, ...settings });
  writeFileSync(resolve(out, 'output', name), r.html);
  console.log(`${name}: ${(r.bytes / 1024).toFixed(0)} KB, ${r.count} features`);
}
const NE = 'Natural Earth (public domain)';
await map('places.geojson', 'places.html', {
  title: 'Cities of the world',
  description: 'Natural Earth populated places. Search a city, tap a point for details. Colour shows the kind of place.\n\nThis file works offline.',
  source: NE, labelField: 'name', popupFields: ['name', 'country', 'kind', 'population'], styleMode: 'category', styleField: 'kind', decimals: 4,
});
await map('europe.geojson', 'europe.html', {
  title: 'Europe by population',
  description: 'Countries of Europe, coloured by estimated population.',
  source: NE, labelField: 'name', popupFields: ['name', 'subregion', 'population', 'income_group'], styleMode: 'graduated', styleField: 'population', decimals: 2,
});
await map('rivers.geojson', 'rivers.html', {
  title: 'Major rivers',
  description: 'Lines: the larger rivers and lake centre lines of the world.',
  source: NE, color: '#1a6fd4', labelField: 'name', popupFields: ['name', 'kind'], decimals: 3, lang: 'en',
});
