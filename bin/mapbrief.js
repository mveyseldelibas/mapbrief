#!/usr/bin/env node
// mapbrief command line: turn a geodata file into one self-contained HTML map.
//   npx mapbrief places.geojson -o map.html --title "My map"
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DOMParser } from '@xmldom/xmldom';
import { readDataset, buildMapHtml, defaultColumns, setDomParser, DEFAULT_SETTINGS, SUPPORTED_EXTENSIONS, VERSION } from '../src/index.js';

setDomParser(DOMParser);

const HELP = `mapbrief ${VERSION}: one data file in, one self-contained HTML map out.

Usage
  mapbrief <file> [more shapefile parts...] [-o map.html] [options]

Input   GeoJSON, zipped Shapefile (or loose .shp/.dbf/.prj), KML, KMZ, GPX, CSV, GeoPackage, FlatGeobuf

Output
  -o, --output <file>       output file (default: <title or file name>.html)
      --title <text>        map title
      --description <text>  description shown in the info panel
      --description-file <f> read the description from a text file
      --source <text>       data source line shown in the info panel
      --color <#rrggbb>     base colour (default ${DEFAULT_SETTINGS.color})
      --lang <en|tr|auto>   language of the map page (default auto: the recipient's browser)

Columns (only the columns you choose are written into the file)
      --list-columns        print the columns, a data sample and personal-data hints, then exit
      --label <col>         label column (map labels, search, popup title)
      --popup <a,b,c>       columns shown in popups (default: a safe automatic choice)
      --include <a,b,c>     extra columns to embed without showing them (e.g. for colouring)
      --all-columns         embed every column (prints a warning if some look like personal data)
      --style <category|graduated>  colour by a column (needs --style-field)
      --style-field <col>

Size
      --decimals <n>        coordinate decimals, 1-8 (default ${DEFAULT_SETTINGS.decimals}; 5 is about 1 m)
      --simplify <metres>   simplify lines and polygons with this tolerance (default 0 = off)
      --no-compress         do not gzip the embedded data

Input details
      --crs <code>          source CRS when the file does not say (EPSG code or PROJ string)
      --layer <name>        layer of a GeoPackage
      --lat <col> --lon <col>   coordinate columns of a CSV;  --wkt <col> for a WKT column
      --encoding <name>     text encoding of a .dbf (default: auto)

Page options
      --no-osm              do not offer the optional OpenStreetMap background
      --no-labels           no permanent labels on the map
      --no-search           no search box
      --no-made-with        no "Made with mapbrief" link
  -h, --help                show this help
  -v, --version
`;

function fail(msg) {
  console.error(`mapbrief: ${msg}`);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      title: { type: 'string' },
      description: { type: 'string' },
      'description-file': { type: 'string' },
      source: { type: 'string' },
      color: { type: 'string' },
      lang: { type: 'string' },
      'list-columns': { type: 'boolean' },
      label: { type: 'string' },
      popup: { type: 'string' },
      include: { type: 'string' },
      'all-columns': { type: 'boolean' },
      style: { type: 'string' },
      'style-field': { type: 'string' },
      decimals: { type: 'string' },
      simplify: { type: 'string' },
      'no-compress': { type: 'boolean' },
      crs: { type: 'string' },
      layer: { type: 'string' },
      lat: { type: 'string' },
      lon: { type: 'string' },
      wkt: { type: 'string' },
      encoding: { type: 'string' },
      'no-osm': { type: 'boolean' },
      'no-labels': { type: 'boolean' },
      'no-search': { type: 'boolean' },
      'no-made-with': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
} catch (e) {
  fail(`${e.message}\nTry: mapbrief --help`);
}
const o = args.values;
if (o.help) { console.log(HELP); process.exit(0); }
if (o.version) { console.log(VERSION); process.exit(0); }
if (!args.positionals.length) { console.error(HELP); process.exit(1); }

const files = [];
for (const p of args.positionals) {
  if (!existsSync(p)) fail(`file not found: ${p}`);
  if (!statSync(p).isFile()) fail(`not a file: ${p}`);
  files.push({ name: basename(p), bytes: new Uint8Array(readFileSync(p)) });
}

const csvList = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

try {
  const ds = await readDataset(files, {
    crs: o.crs,
    layer: o.layer,
    latColumn: o.lat,
    lonColumn: o.lon,
    wktColumn: o.wkt,
    encoding: o.encoding,
  });

  if (o['list-columns']) {
    console.log(`${ds.name}: ${ds.features.length} features, format ${ds.format}${ds.layers ? `, layers: ${ds.layers.map((l) => l.name).join(', ')}` : ''}`);
    for (const f of ds.fieldProfile) {
      const hint = f.pii.length ? `  [may be personal data: ${f.pii.join(', ')}]` : '';
      console.log(`  ${f.name}  (${f.kind}, ${f.nonNull} values)  e.g. ${f.samples.join(' | ')}${hint}`);
    }
    process.exit(0);
  }
  if (ds.needsColumns) fail('no coordinate columns found. Use --lat and --lon (or --wkt).');
  if (ds.needsCrs) fail('the coordinates are not in degrees and the file does not say which CRS they use. Pass --crs, for example --crs EPSG:5254.');
  for (const n of ds.notes) console.error(`note: ${n}`);

  const def = defaultColumns(ds);
  const known = new Set(ds.fields);
  const check = (cols, what) => { for (const c of cols) if (!known.has(c)) fail(`${what}: no column named "${c}". Use --list-columns.`); };
  let popupFields = o.popup ? csvList(o.popup) : def.popupFields;
  let includeFields = csvList(o.include);
  let labelField = o.label ?? def.labelField;
  if (o['all-columns']) { popupFields = ds.fields; includeFields = ds.fields; }
  check(popupFields, '--popup');
  check(includeFields, '--include');
  if (labelField) check([labelField], '--label');
  if (o.style && !['category', 'graduated'].includes(o.style)) fail('--style must be category or graduated');
  if (o.style && !o['style-field']) fail('--style needs --style-field <column>');
  if (o['style-field']) check([o['style-field']], '--style-field');

  let description = o.description ?? '';
  if (o['description-file']) description = readFileSync(o['description-file'], 'utf8');
  const decimals = o.decimals != null ? Number(o.decimals) : DEFAULT_SETTINGS.decimals;
  if (!Number.isInteger(decimals) || decimals < 1 || decimals > 8) fail('--decimals must be an integer from 1 to 8');
  const simplify = o.simplify != null ? Number(o.simplify) : 0;
  if (!Number.isFinite(simplify) || simplify < 0) fail('--simplify must be a number of metres, 0 or more');
  if (o.color && !/^#[0-9a-fA-F]{6}$/.test(o.color)) fail('--color must look like #e4572e');
  if (o.lang && !['en', 'tr', 'auto'].includes(o.lang)) fail('--lang must be en, tr or auto');

  const result = buildMapHtml(ds, {
    title: o.title ?? ds.name,
    description,
    source: o.source ?? '',
    color: o.color ?? DEFAULT_SETTINGS.color,
    labelField,
    popupFields,
    includeFields,
    styleMode: o.style ?? 'single',
    styleField: o['style-field'] ?? null,
    decimals,
    simplifyMeters: simplify,
    compress: o['no-compress'] ? false : 'auto',
    osm: !o['no-osm'],
    showLabels: !o['no-labels'],
    search: !o['no-search'],
    madeWith: !o['no-made-with'],
    lang: o.lang ?? 'auto',
  });

  const out = resolve(o.output ?? result.filename);
  writeFileSync(out, result.html);
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1024).toFixed(0)} KB`);
  console.log(`${out}\n  ${result.count} features, ${result.cols.length} column(s) embedded${result.cols.length ? ` (${result.cols.join(', ')})` : ''}, ${kb(result.bytes)} (viewer ${kb(result.baseBytes)} + data ${kb(result.dataBytes)})`);
  for (const w of result.warnings) {
    if (w.code === 'pii') console.error(`WARNING: embedded column(s) that may hold personal data: ${w.fields.map((f) => `${f.name} (${f.reasons.join(', ')})`).join('; ')}. Anyone with the file can read them.`);
    else if (w.code === 'size') console.error(`WARNING: the file is ${kb(w.bytes)}. ${w.level === 'danger' ? 'Many mail services refuse files this large.' : 'It may open slowly on phones and exceed mail limits.'} Try --simplify, fewer --decimals or fewer columns.`);
    else if (w.code === 'features') console.error(`WARNING: ${w.count} features. Phones may become slow. Consider --simplify or splitting the data.`);
    else if (w.code === 'dropped') console.error(`note: ${w.count} feature(s) vanished after rounding/simplifying (too small).`);
  }
  if (result.warnings.some((w) => w.code === 'hidden')) console.error(`note: ${result.warnings.find((w) => w.code === 'hidden').count} column(s) were left out of the file on purpose. Use --popup / --include / --all-columns to add some.`);
  console.error(`Reminder: everything embedded is readable by whoever gets the file.`);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
