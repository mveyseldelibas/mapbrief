// Format detection and file grouping. Pure functions (no DOM), unit-testable in Node.
// Adapted from DropGeo (MIT, same author), trimmed to the formats mapbrief reads.

export const SHP_SIDECARS = ['shp', 'shx', 'dbf', 'prj', 'cpg', 'qix', 'sbn', 'sbx', 'qpj'];

export function extOf(name) {
  const base = name.split(/[\/]/).pop() ?? name;
  const i = base.lastIndexOf('.');
  return i < 0 ? '' : base.slice(i + 1).toLowerCase();
}

export function stemOf(name) {
  const base = name.split(/[\/]/).pop() ?? name;
  const i = base.lastIndexOf('.');
  return i < 0 ? base : base.slice(0, i);
}

const ascii = (b, start, len) => String.fromCharCode(...Array.from(b.slice(start, start + len)));

/** Decide the format from the file name and the first bytes. Magic bytes win over extensions.
 *  Returns: geojson | geojsonseq | shapefile | gpkg | fgb | kml | kmz | gpx | csv | zip | unknown */
export function sniffFormat(name, head = new Uint8Array()) {
  const ext = extOf(name);
  if (head.length >= 16 && ascii(head, 0, 15) === 'SQLite format 3') return 'gpkg';
  if (head.length >= 3 && head[0] === 0x66 && head[1] === 0x67 && head[2] === 0x62) return 'fgb';
  if (head.length >= 4 && head[0] === 0x00 && head[1] === 0x00 && head[2] === 0x27 && head[3] === 0x0a) return 'shapefile';
  if (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b) return ext === 'kmz' ? 'kmz' : 'zip';
  switch (ext) {
    case 'shp': case 'dbf': return 'shapefile';
    case 'gpkg': return 'gpkg';
    case 'fgb': return 'fgb';
    case 'kml': return 'kml';
    case 'kmz': return 'kmz';
    case 'gpx': return 'gpx';
    case 'csv': case 'tsv': case 'txt': return 'csv';
    case 'zip': return 'zip';
    case 'geojsonl': case 'geojsons': case 'ndjson': return 'geojsonseq';
    case 'geojson': case 'json': return 'geojson';
  }
  const text = new TextDecoder().decode(head.slice(0, 2048)).trimStart();
  if (text.startsWith('{') || text.startsWith('[')) return 'geojson';
  if (text.startsWith('<')) {
    if (/<kml[\s>]/i.test(text)) return 'kml';
    if (/<gpx[\s>]/i.test(text)) return 'gpx';
  }
  return 'unknown';
}

/** What is inside a .zip? */
export function classifyZip(entryNames) {
  const exts = entryNames.filter((n) => !n.endsWith('/') && !/(^|\/)__MACOSX\//.test(n)).map(extOf);
  const has = (e) => exts.includes(e);
  if (has('shp')) return 'shapefile';
  if (has('gpkg')) return 'gpkg';
  if (has('kml')) return 'kmz';
  if (has('geojson') || has('json')) return 'geojson';
  if (has('fgb')) return 'fgb';
  if (has('gpx')) return 'gpx';
  if (has('csv')) return 'csv';
  return 'unknown';
}

/** Group dropped files: shapefile parts with the same stem form one group, everything else is its own group. */
export function groupFiles(files) {
  const shpStems = new Set(files.filter((f) => extOf(f.name) === 'shp').map((f) => stemOf(f.name).toLowerCase()));
  const groups = [];
  const byStem = new Map();
  for (const f of files) {
    const ext = extOf(f.name);
    const stem = stemOf(f.name);
    if (SHP_SIDECARS.includes(ext) && shpStems.has(stem.toLowerCase())) {
      let g = byStem.get(stem.toLowerCase());
      if (!g) {
        g = { kind: 'shapefile', stem, files: [] };
        byStem.set(stem.toLowerCase(), g);
        groups.push(g);
      }
      g.files.push(f);
    } else if (['shx', 'prj', 'cpg', 'qix', 'sbn', 'sbx', 'qpj'].includes(ext)) {
      continue; // orphan sidecar
    } else {
      groups.push({ kind: 'single', stem, files: [f] });
    }
  }
  return groups;
}

export const SUPPORTED_EXTENSIONS = ['geojson', 'json', 'geojsonl', 'ndjson', 'zip', 'shp', 'dbf', 'shx', 'prj', 'cpg', 'kml', 'kmz', 'gpx', 'csv', 'tsv', 'txt', 'gpkg', 'fgb'];
