// Reading geodata files into one GeoJSON-like dataset. Pure JS, runs in the browser and in Node.
import { unzipSync } from 'fflate';
import { kml as kmlToGeoJSON, gpx as gpxToGeoJSON } from '@tmcw/togeojson';
import { classifyZip, extOf, groupFiles, SHP_SIDECARS, sniffFormat, stemOf } from './formats.js';
import { decodeText, htmlToText } from './text.js';
import { parseCsv } from './csv.js';
import { detectCoordColumns, parseCoord } from './coords.js';
import { readDbf } from './dbf.js';
import { readShp } from './shp.js';
import { parseGpkgBlob, parseWkt } from './wkb.js';
import { looksLikeLonLat, makeToLonLat, resolveCrs, WGS84 } from './crs.js';
import { boundsOf, mapPositions } from './geom.js';
import { profileFields } from './profile.js';

// ---------------------------------------------------------------------------------------------------------------
// environment hooks (the browser provides DOMParser; Node needs @xmldom/xmldom; sql.js is loaded lazily)

let domParserCtor = null;
export function setDomParser(ctor) { domParserCtor = ctor; }
function parseXml(text) {
  const Ctor = domParserCtor ?? globalThis.DOMParser;
  if (!Ctor) throw new Error('No XML parser available (call setDomParser with @xmldom/xmldom in Node).');
  const doc = new Ctor().parseFromString(text, 'text/xml');
  const err = doc.getElementsByTagName?.('parsererror');
  if (err && err.length) throw new Error('The XML file is not well formed.');
  return doc;
}

let sqlJsLoader = null;
export function setSqlJsLoader(fn) { sqlJsLoader = fn; }
async function getSqlJs() {
  if (!sqlJsLoader) sqlJsLoader = async () => (await import('sql.js')).default();
  return sqlJsLoader();
}

// ---------------------------------------------------------------------------------------------------------------

const safeKey = (k) => (k === '__proto__' ? '_proto_' : k);

/** Properties become plain JSON scalars (string | number | boolean | null). */
export function cleanProps(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const k of Object.keys(p)) {
    let v = p[k];
    if (v === undefined || v === '') v = null;
    else if (typeof v === 'bigint') v = Number(v);
    else if (v instanceof Date) v = v.toISOString();
    else if (typeof v === 'number' && !Number.isFinite(v)) v = null;
    else if (v !== null && typeof v === 'object') v = JSON.stringify(v);
    out[safeKey(String(k))] = v;
  }
  return out;
}

const STYLE_KEY = /^(styleUrl|styleHash|styleMapHash|stroke(-.*)?|fill(-.*)?|icon(-.*)?|marker-.*|visibility|open|_.*)$/;

/** Everything a reader returns before the shared post-processing. */
function result(partial) {
  return { features: [], crsHint: null, layers: null, layer: null, tabular: null, notes: [], encoding: null, ...partial };
}

// --- GeoJSON ----------------------------------------------------------------------------------------------------

function geojsonFeatures(obj) {
  if (Array.isArray(obj)) return obj.flatMap(geojsonFeatures);
  if (!obj || typeof obj !== 'object') return [];
  switch (obj.type) {
    case 'FeatureCollection': return (obj.features ?? []).flatMap(geojsonFeatures);
    case 'Feature': return [{ type: 'Feature', properties: cleanProps(obj.properties), geometry: obj.geometry ?? null }];
    case 'Topology': throw new Error('TopoJSON is not supported yet. Convert it to GeoJSON first.');
    case 'GeometryCollection':
    case 'Point': case 'MultiPoint': case 'LineString': case 'MultiLineString': case 'Polygon': case 'MultiPolygon':
      return [{ type: 'Feature', properties: {}, geometry: obj }];
    default: return [];
  }
}

function readGeojson(bytes, seq = false) {
  const { text } = decodeText(bytes, 'windows-1254');
  let obj;
  if (!seq) {
    try {
      obj = JSON.parse(text);
    } catch (e) {
      // maybe newline-delimited
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) throw new Error('The file is not valid JSON: ' + (e instanceof Error ? e.message : e));
      return readGeojson(bytes, true);
    }
  } else {
    obj = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
  }
  const features = geojsonFeatures(obj);
  let crsHint = null;
  const c = obj && !Array.isArray(obj) ? obj.crs : null;
  if (c?.properties?.name) crsHint = String(c.properties.name);
  if (!features.length) throw new Error('No features found in the GeoJSON.');
  return result({ features, crsHint });
}

// --- Shapefile --------------------------------------------------------------------------------------------------

function readShapefileParts(parts, opts) {
  const find = (e) => parts.find((p) => p.ext === e)?.bytes;
  const shp = find('shp');
  if (!shp) throw new Error('The shapefile has no .shp part.');
  const { geometries, skipped } = readShp(shp);
  const notes = [];
  if (skipped) notes.push(`${skipped} shape record(s) of an unsupported type were skipped.`);
  const dbfBytes = find('dbf');
  let rows = null;
  let encoding = null;
  if (dbfBytes) {
    const cpgBytes = find('cpg');
    const r = readDbf(dbfBytes, {
      cpg: cpgBytes ? new TextDecoder().decode(cpgBytes) : null,
      encoding: opts.encoding,
      fallback: opts.fallbackEncoding ?? 'windows-1254',
    });
    rows = r.rows;
    encoding = r.encoding;
  } else notes.push('No .dbf file: attributes are missing.');
  const features = [];
  for (let i = 0; i < geometries.length; i++) {
    if (rows && rows[i] === null) continue; // deleted record
    features.push({ type: 'Feature', properties: cleanProps(rows ? rows[i] : {}), geometry: geometries[i] });
  }
  const prj = find('prj');
  return result({ features, crsHint: prj ? new TextDecoder().decode(prj).trim() : null, notes, encoding });
}

// --- KML / GPX --------------------------------------------------------------------------------------------------

function cleanXmlProps(fc) {
  const features = [];
  for (const f of fc.features ?? []) {
    if (!f.geometry) continue;
    const props = {};
    for (const [k, v] of Object.entries(f.properties ?? {})) {
      if (STYLE_KEY.test(k)) continue;
      props[k] = typeof v === 'string' ? htmlToText(v) : v && typeof v === 'object' && typeof v.value === 'string' ? htmlToText(v.value) : v;
    }
    features.push({ type: 'Feature', properties: cleanProps(props), geometry: f.geometry });
  }
  return features;
}

function readKml(text) {
  const features = cleanXmlProps(kmlToGeoJSON(parseXml(text)));
  if (!features.length) throw new Error('No placemarks with geometry found in the KML.');
  return result({ features, crsHint: WGS84 });
}

function readGpx(text) {
  const features = cleanXmlProps(gpxToGeoJSON(parseXml(text)));
  if (!features.length) throw new Error('No waypoints, routes or tracks found in the GPX.');
  return result({ features, crsHint: WGS84 });
}

// --- CSV --------------------------------------------------------------------------------------------------------

function readCsv(bytes, opts) {
  const { text, encoding } = decodeText(bytes);
  const { headers, records } = parseCsv(text);
  if (!headers.length || !records.length) throw new Error('The CSV has no data rows.');
  const notes = [];
  const sample = records.slice(0, 60);
  let guess = opts.wktColumn
    ? { kind: 'wkt', column: opts.wktColumn }
    : opts.latColumn && opts.lonColumn
      ? { kind: 'latlon', lat: opts.latColumn, lon: opts.lonColumn }
      : detectCoordColumns(headers, sample);
  const tabular = { headers, guess, rows: records.length };
  if (!guess) return result({ features: [], tabular, notes, encoding, needsColumns: true });
  const features = [];
  let bad = 0;
  if (guess.kind === 'wkt') {
    for (const r of records) {
      let g = null;
      try { g = r[guess.column] ? parseWkt(r[guess.column]) : null; } catch { g = null; }
      if (!g) { bad++; continue; }
      const props = { ...r };
      delete props[guess.column];
      features.push({ type: 'Feature', properties: cleanProps(props), geometry: g });
    }
  } else {
    const lat = records.map((r) => parseCoord(r[guess.lat]));
    const lon = records.map((r) => parseCoord(r[guess.lon]));
    const fin = (a) => a.filter(Number.isFinite);
    // swapped columns?
    let swap = false;
    const okLat = fin(lat), okLon = fin(lon);
    if (okLat.some((v) => Math.abs(v) > 90) && okLon.every((v) => Math.abs(v) <= 90)) {
      swap = true;
      notes.push('Latitude and longitude columns looked swapped; they were swapped back.');
    }
    records.forEach((r, i) => {
      const x = swap ? lat[i] : lon[i];
      const y = swap ? lon[i] : lat[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) { bad++; return; }
      features.push({ type: 'Feature', properties: cleanProps(r), geometry: { type: 'Point', coordinates: [x, y] } });
    });
  }
  if (bad) notes.push(`${bad} row(s) without valid coordinates were skipped.`);
  if (!features.length) throw new Error('No row had usable coordinates.');
  return result({ features, tabular, notes, encoding });
}

// --- FlatGeobuf -------------------------------------------------------------------------------------------------

async function readFgb(bytes) {
  const { deserialize } = await import('flatgeobuf/geojson');
  let crsCode = null;
  const out = deserialize(bytes, undefined, (h) => { if (h?.crs?.code) crsCode = h.crs.code; });
  const features = [];
  const push = (f) => features.push({ type: 'Feature', properties: cleanProps(f.properties), geometry: f.geometry ?? null });
  if (out && typeof out[Symbol.asyncIterator] === 'function') for await (const f of out) push(f);
  else if (out && typeof out[Symbol.iterator] === 'function' && !Array.isArray(out.features)) for (const f of out) push(f);
  else for (const f of out?.features ?? out ?? []) push(f);
  if (!features.length) throw new Error('No features found in the FlatGeobuf file.');
  return result({ features, crsHint: crsCode ? `EPSG:${crsCode}` : null });
}

// --- GeoPackage -------------------------------------------------------------------------------------------------

async function readGpkg(bytes, opts) {
  const SQL = await getSqlJs();
  const db = new SQL.Database(bytes);
  try {
    const q = (sql, params = []) => {
      const st = db.prepare(sql);
      st.bind(params);
      const rows = [];
      while (st.step()) rows.push(st.getAsObject());
      st.free();
      return rows;
    };
    let contents;
    try {
      contents = q("SELECT table_name, srs_id FROM gpkg_contents WHERE data_type = 'features'");
    } catch {
      throw new Error('Not a valid GeoPackage (gpkg_contents is missing).');
    }
    if (!contents.length) throw new Error('The GeoPackage has no vector feature tables.');
    const layers = contents.map((c) => ({ name: String(c.table_name), count: Number(q(`SELECT count(*) AS n FROM "${String(c.table_name).replace(/"/g, '""')}"`)[0].n) }));
    const layer = opts.layer && layers.some((l) => l.name === opts.layer) ? opts.layer : layers[0].name;
    const gc = q('SELECT column_name, srs_id FROM gpkg_geometry_columns WHERE table_name = ?', [layer])[0];
    if (!gc) throw new Error(`No geometry column registered for "${layer}".`);
    const gname = String(gc.column_name);
    const rows = q(`SELECT * FROM "${layer.replace(/"/g, '""')}"`);
    const features = [];
    for (const r of rows) {
      const blob = r[gname];
      const props = {};
      for (const k of Object.keys(r)) {
        if (k === gname) continue;
        if (r[k] instanceof Uint8Array) continue; // other BLOB columns are not useful on a map
        props[k] = r[k];
      }
      const { geometry } = blob instanceof Uint8Array ? parseGpkgBlob(blob) : { geometry: null };
      features.push({ type: 'Feature', properties: cleanProps(props), geometry });
    }
    const srsId = Number(gc.srs_id);
    let crsHint = null;
    if (srsId === 4326) crsHint = WGS84;
    else if (srsId > 0) {
      const s = q('SELECT organization, organization_coordsys_id AS code, definition FROM gpkg_spatial_ref_sys WHERE srs_id = ?', [srsId])[0];
      if (s && String(s.organization).toUpperCase() === 'EPSG') crsHint = `EPSG:${s.code}`;
      else if (s && s.definition && s.definition !== 'undefined') crsHint = String(s.definition);
    }
    return result({ features, crsHint, layers, layer });
  } finally {
    db.close();
  }
}

// --- container handling -----------------------------------------------------------------------------------------

async function readOne(name, bytes, opts, depth = 0) {
  const fmt = sniffFormat(name, bytes.subarray(0, 4096));
  switch (fmt) {
    case 'geojson': return { fmt, ...readGeojson(bytes) };
    case 'geojsonseq': return { fmt, ...readGeojson(bytes, true) };
    case 'csv': return { fmt, ...readCsv(bytes, opts) };
    case 'kml': return { fmt, ...readKml(decodeText(bytes).text) };
    case 'gpx': return { fmt, ...readGpx(decodeText(bytes).text) };
    case 'fgb': return { fmt, ...(await readFgb(bytes)) };
    case 'gpkg': return { fmt, ...(await readGpkg(bytes, opts)) };
    case 'shapefile': {
      if (extOf(name) === 'dbf') throw new Error('A lone .dbf has no geometry. Drop the .shp together with its .dbf and .prj, or a zip.');
      return { fmt, ...readShapefileParts([{ ext: 'shp', bytes }], opts) };
    }
    case 'kmz':
    case 'zip': {
      if (depth > 0) throw new Error('Nested zip files are not supported.');
      const entries = unzipSync(bytes, { filter: (f) => !/(^|\/)(__MACOSX\/|\.)/.test(f.name) && !f.name.endsWith('/') });
      const names = Object.keys(entries);
      const inner = fmt === 'kmz' ? 'kmz' : classifyZip(names);
      if (inner === 'shapefile') {
        const stems = new Map();
        for (const n of names) {
          if (!SHP_SIDECARS.includes(extOf(n))) continue;
          const key = n.slice(0, n.length - extOf(n).length - 1);
          stems.set(key, [...(stems.get(key) ?? []), n]);
        }
        const keys = [...stems.keys()].filter((k) => stems.get(k).some((p) => extOf(p) === 'shp'));
        if (!keys.length) throw new Error('The zip has no .shp file.');
        const merged = keys.map((k) => readShapefileParts(stems.get(k).map((p) => ({ ext: extOf(p), bytes: entries[p] })), opts));
        const r = merged[0];
        for (const m of merged.slice(1)) {
          r.features = r.features.concat(m.features);
          r.notes = r.notes.concat(m.notes);
          r.crsHint = r.crsHint ?? m.crsHint;
        }
        if (keys.length > 1) r.notes.push(`The zip contains ${keys.length} shapefiles; they were merged into one map.`);
        return { fmt: 'shapefile', ...r };
      }
      if (inner === 'kmz') {
        const kmlName = names.find((n) => /(^|\/)doc\.kml$/i.test(n)) ?? names.find((n) => extOf(n) === 'kml');
        if (!kmlName) throw new Error('No .kml found inside the KMZ.');
        return { fmt: 'kml', ...readKml(decodeText(entries[kmlName]).text) };
      }
      if (inner === 'unknown') throw new Error('The zip contains no supported geodata.');
      const match = names.find((n) => sniffFormat(n) === inner || (inner === 'geojson' && ['json', 'geojson'].includes(extOf(n))));
      return readOne(match.split('/').pop(), entries[match], opts, depth + 1);
    }
    default:
      throw new Error(`Unsupported file type: ${name}`);
  }
}

// --- post-processing --------------------------------------------------------------------------------------------

/**
 * Read one dataset from the given files.
 * @param {{name:string, bytes:Uint8Array}[]} files  a single file, or the parts of one shapefile
 * @param {{layer?:string, crs?:string, encoding?:string, latColumn?:string, lonColumn?:string, wktColumn?:string}} [opts]
 * @returns {Promise<{name:string, format:string, features:object[], bounds:number[]|null, crs:{label:string, source:string}, needsCrs:boolean,
 *   layers:{name:string,count:number}[]|null, layer:string|null, tabular:object|null, needsColumns:boolean, notes:string[], encoding:string|null}>}
 */
export async function readDataset(files, opts = {}) {
  if (!files.length) throw new Error('No file given.');
  const groups = groupFiles(files);
  if (!groups.length) throw new Error('No readable file among the dropped files.');
  if (groups.some((x) => x.kind !== 'shapefile') && groups.length > 1) return readMany(groups, opts);
  const g = groups[0];
  let r;
  let name;
  if (g.kind === 'shapefile') {
    const shpGroups = groups.filter((x) => x.kind === 'shapefile');
    const parts = shpGroups.map((x) => readShapefileParts(x.files.map((f) => ({ ext: extOf(f.name), bytes: f.bytes })), opts));
    r = { fmt: 'shapefile', ...parts[0] };
    for (const m of parts.slice(1)) {
      r.features = r.features.concat(m.features);
      r.notes = r.notes.concat(m.notes);
      r.crsHint = r.crsHint ?? m.crsHint;
    }
    if (parts.length > 1) r.notes.push(`${parts.length} shapefiles were merged into one map.`);
    name = shpGroups.length > 1 ? stemOf(shpGroups[0].stem).replace(/_(point|line|polygon)s?$/i, '') : g.stem;
  } else {
    name = stemOf(g.files[0].name);
    r = await readOne(g.files[0].name, g.files[0].bytes, opts);
  }
  const notes = [...r.notes];

  // drop empty geometries
  const before = r.features.length;
  let features = r.features.filter((f) => f.geometry && f.geometry.type);
  if (features.length < before) notes.push(`${before - features.length} feature(s) without geometry were dropped.`);

  if (!features.length && !r.needsColumns) throw new Error('None of the features has a geometry.');

  // CRS: a user choice wins, then what the file declares. Degree-looking coordinates are never reprojected.
  let bounds = boundsOf(features);
  let needsCrs = false;
  let crsLabel = WGS84;
  const userCrs = opts.crs ? resolveCrs(opts.crs) : null;
  if (userCrs && !userCrs.def) throw new Error(userCrs.note ?? 'Unknown CRS');
  const hint = r.crsHint ? resolveCrs(r.crsHint) : null;
  const src = userCrs ?? hint;
  const degreeLooking = looksLikeLonLat(bounds);
  if (!userCrs && src?.note) notes.push(src.note);
  if (src?.def && !src.isWgs84 && (userCrs || !degreeLooking)) {
    const conv = makeToLonLat(src.def);
    features = features.map((f) => ({ ...f, geometry: mapPositions(f.geometry, conv) }));
    crsLabel = src.label;
    notes.push(`Reprojected from ${src.label} to WGS 84.`);
  } else if (!degreeLooking && features.length) {
    needsCrs = true;
  }
  bounds = boundsOf(features);
  if (!needsCrs && bounds && !looksLikeLonLat(bounds)) {
    throw new Error('Coordinates fall outside the valid longitude/latitude range after reprojection. Choose the correct coordinate system.');
  }
  const fieldProfile = profileFields(features);
  return {
    name,
    format: r.fmt,
    features,
    fields: fieldProfile.map((f) => f.name),
    fieldProfile,
    bounds,
    crs: { label: crsLabel, source: r.crsHint ?? null },
    needsCrs,
    layers: r.layers,
    layer: r.layer,
    tabular: r.tabular,
    needsColumns: !!r.needsColumns,
    notes,
    encoding: r.encoding,
  };
}


/**
 * Several datasets dropped together (e.g. a KML and a GeoJSON): each is read on its own, then they are combined into one
 * map. A "file" column (or "_file" if taken) holds the source file name, so the map can colour and filter by it. Files that
 * need a question answered (coordinate columns, coordinate system) or cannot be read are skipped with a note.
 */
async function readMany(groups, opts) {
  const parts = [];
  const notes = [];
  const { layer: _layer, ...rest } = opts;
  for (const g of groups) {
    const label = g.kind === 'shapefile' ? `${g.stem}.shp` : g.files[0].name;
    try {
      const d = await readDataset(g.files, rest);
      if (d.needsColumns) { notes.push(`${label} was skipped: open it on its own to choose the coordinate columns.`); continue; }
      if (d.needsCrs) { notes.push(`${label} was skipped: open it on its own to choose its coordinate system.`); continue; }
      parts.push({ label, d });
    } catch (e) {
      notes.push(`${label} was skipped: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!parts.length) throw new Error(notes.join(' ') || 'None of the files could be read.');
  if (parts.length === 1) return { ...parts[0].d, notes: [...parts[0].d.notes, ...notes] };

  const taken = new Set(parts.flatMap((p) => p.d.fields));
  let key = 'file';
  while (taken.has(key)) key = '_' + key;
  const features = [];
  const partNotes = [];
  for (const { label, d } of parts) {
    for (const f of d.features) features.push({ ...f, properties: { [key]: label, ...f.properties } });
    partNotes.push(`${label}: ${d.features.length} feature(s), ${d.format}${d.crs.label !== WGS84 ? ', ' + d.crs.label : ''}.`);
    if (d.layers && d.layers.length > 1) partNotes.push(`${label}: only the layer "${d.layer}" was used; open the file on its own to pick another.`);
    for (const n of d.notes) partNotes.push(`${label}: ${n}`);
  }
  const stems = [...new Set(parts.map((p) => stemOf(p.label)))];
  const fieldProfile = profileFields(features);
  return {
    name: stems.length > 2 ? `${stems[0]} + ${stems.length - 1}` : stems.join(' + '), // same-named .kml + .gpx: one name
    format: [...new Set(parts.map((p) => p.d.format))].join(' + '),
    features,
    fields: fieldProfile.map((f) => f.name),
    fieldProfile,
    bounds: boundsOf(features),
    crs: { label: WGS84, source: null },
    needsCrs: false,
    layers: null,
    layer: null,
    tabular: null,
    needsColumns: false,
    notes: [`${parts.length} files were combined into one map; the "${key}" column tells them apart.`, ...partNotes, ...notes],
    encoding: null,
    fileField: key,
  };
}
