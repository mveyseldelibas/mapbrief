import { describe, expect, it } from 'vitest';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import initSqlJs from 'sql.js';
import proj4 from 'proj4';
import { readDataset } from '../src/index.js';
import { readDbf } from '../src/core/dbf.js';
import { toShapefileZip } from './support/shapefile.ts';
import { toGeoPackage } from './support/gpkg.ts';
import { toKML } from './support/kml.ts';
import { toFlatGeobuf } from './support/fgb.ts';
import { toGeoJSON } from './support/geojson.ts';
import { knownPrjWkt } from './support/crs.ts';
import { POINTS, SHAPES, toExportData } from './fixtures.js';

const bytes = (s) => new TextEncoder().encode(s);
const file = (name, data) => ({ name, bytes: data instanceof Uint8Array ? data : bytes(data) });
const close = (a, b, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('GeoJSON', () => {
  it('reads a FeatureCollection, keeps properties and Turkish text', async () => {
    const d = await readDataset([file('pts.geojson', JSON.stringify(POINTS))]);
    expect(d.features).toHaveLength(3);
    expect(d.fields).toEqual(['name', 'kind', 'seats', 'ok']);
    expect(d.features[0].properties.name).toBe('Café Şişli');
    expect(d.needsCrs).toBe(false);
    expect(d.name).toBe('pts');
  });
  it('accepts a bare geometry and newline-delimited features', async () => {
    const g = await readDataset([file('g.json', '{"type":"Point","coordinates":[1,2]}')]);
    expect(g.features).toHaveLength(1);
    const nd = await readDataset([
      file('x.ndjson', '{"type":"Feature","properties":{"a":1},"geometry":{"type":"Point","coordinates":[1,2]}}\n{"type":"Feature","properties":{"a":2},"geometry":{"type":"Point","coordinates":[3,4]}}'),
    ]);
    expect(nd.features).toHaveLength(2);
  });
  it('flattens nested property values to strings and renames __proto__', async () => {
    const d = await readDataset([file('n.geojson', '{"type":"Feature","properties":{"o":{"a":1},"__proto__":"x"},"geometry":{"type":"Point","coordinates":[1,2]}}')]);
    expect(d.features[0].properties.o).toBe('{"a":1}');
    expect(Object.keys(d.features[0].properties)).toContain('_proto_');
  });
  it('rejects TopoJSON and empty input with a clear message', async () => {
    await expect(readDataset([file('t.json', '{"type":"Topology","objects":{}}')])).rejects.toThrow(/TopoJSON/);
    await expect(readDataset([file('e.geojson', '{"type":"FeatureCollection","features":[]}')])).rejects.toThrow(/No features/);
  });
  it('flags coordinates outside degrees as needing a CRS, and reprojects when told', async () => {
    const [x, y] = proj4('EPSG:4326', '+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs', [33, 40]);
    const fc = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, y] } }] });
    const a = await readDataset([file('utm.geojson', fc)]);
    expect(a.needsCrs).toBe(true);
    const b = await readDataset([file('utm.geojson', fc)], { crs: 'EPSG:32636' });
    expect(b.needsCrs).toBe(false);
    close(b.features[0].geometry.coordinates[0], 33);
    close(b.features[0].geometry.coordinates[1], 40);
  });
});

describe('Shapefile', () => {
  const zip = (fc, name, crs, prj) => toShapefileZip(toExportData(fc, name, crs, prj))[0].data;
  it('reads a zipped shapefile (points, UTF-8 attributes)', async () => {
    const d = await readDataset([file('p.zip', zip(POINTS, 'p', 'EPSG:4326', knownPrjWkt('EPSG:4326')))]);
    expect(d.format).toBe('shapefile');
    expect(d.features).toHaveLength(3);
    expect(d.features.map((f) => f.properties.name)).toEqual(['Café Şişli', 'Çiğköfte Ğ', 'İğne Ö']);
    close(d.features[0].geometry.coordinates[0], 28.98);
    expect(d.features[2].properties.seats).toBeNull();
    expect(d.features[0].properties.ok).toBe(true);
  });
  it('reads polygons with holes, multipolygons and lines', async () => {
    const d = await readDataset([file('s.zip', zip(SHAPES, 's', 'EPSG:4326', knownPrjWkt('EPSG:4326')))]);
    // a shapefile holds one geometry family, so the writer keeps the dominant one; read what is there
    expect(d.features).toHaveLength(3);
    const poly = d.features.find((f) => f.geometry.type === 'Polygon');
    expect(poly.geometry.coordinates).toHaveLength(2);
    const multi = d.features.find((f) => f.geometry.type === 'MultiPolygon');
    expect(multi.geometry.coordinates).toHaveLength(2);
    expect(poly.properties.area_m2).toBeCloseTo(1000.5);
  });
  it('reprojects a TUREF TM30 shapefile through its .prj', async () => {
    const def = '+proj=tmerc +lat_0=0 +lon_0=30 +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs';
    const projected = { type: 'FeatureCollection', features: POINTS.features.map((f) => ({ ...f, geometry: { type: 'Point', coordinates: proj4('EPSG:4326', def, f.geometry.coordinates) } })) };
    const d = await readDataset([file('tm.zip', zip(projected, 'tm', 'EPSG:5254', knownPrjWkt('EPSG:5254')))]);
    expect(d.needsCrs).toBe(false);
    POINTS.features.forEach((f, i) => {
      close(d.features[i].geometry.coordinates[0], f.geometry.coordinates[0], 1e-5);
      close(d.features[i].geometry.coordinates[1], f.geometry.coordinates[1], 1e-5);
    });
  });
  it('decodes a legacy windows-1254 .dbf (cpg and language-driver guesses)', () => {
    const header = new Uint8Array(65);
    const dv = new DataView(header.buffer);
    dv.setUint32(4, 1, true);
    dv.setUint16(8, 65, true);
    dv.setUint16(10, 11, true);
    header.set(strToU8('AD'), 32);
    header[32 + 11] = 'C'.charCodeAt(0);
    header[32 + 16] = 10;
    header[64] = 0x0d;
    const out = new Uint8Array(65 + 11 + 1);
    out.set(header);
    out[65] = 0x20;
    out.fill(0x20, 66, 76);
    out.set([0xde, 0x69, 0xfe, 0x6c, 0x69], 66); // "Şişli" in windows-1254
    out[out.length - 1] = 0x1a;
    expect(readDbf(out, { cpg: '1254' }).rows[0].AD).toBe('Şişli');
    expect(readDbf(out, { encoding: 'windows-1254' }).rows[0].AD).toBe('Şişli');
    expect(readDbf(out, {}).encoding).not.toBe('utf-8');
  });
  it('reads loose .shp/.dbf/.prj/.shx parts dropped together', async () => {
    const entries = unzipSync(zip(SHAPES, 'loose', 'EPSG:4326', knownPrjWkt('EPSG:4326')));
    const files = Object.entries(entries).map(([n, b]) => file(n, b));
    const d = await readDataset(files);
    expect(d.features).toHaveLength(3);
    expect(d.name).toBe('loose');
  });
});

describe('KML, GPX', () => {
  it('reads KML written by the exporter and strips HTML from descriptions', async () => {
    const kml = toKML(toExportData(POINTS, 'k'))[0].data;
    const d = await readDataset([file('k.kml', kml)]);
    expect(d.features).toHaveLength(3);
    expect(d.features[0].properties.name).toBe('Café Şişli');
    const k2 = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>A</name><description><![CDATA[<b>Bold</b><br/>text &amp; more <script>alert(1)</script>]]></description><Point><coordinates>30,40,0</coordinates></Point></Placemark></Document></kml>';
    const d2 = await readDataset([file('d.kml', k2)]);
    expect(d2.features[0].properties.description).not.toMatch(/[<>]/);
    expect(d2.features[0].properties.description).toContain('Bold');
  });
  it('reads KMZ', async () => {
    const kml = toKML(toExportData(POINTS, 'k'))[0].data;
    const d = await readDataset([file('k.kmz', zipSync({ 'doc.kml': kml }))]);
    expect(d.features).toHaveLength(3);
  });
  it('reads GPX waypoints and tracks', async () => {
    const gpx = '<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="41.0" lon="29.0"><name>W1</name></wpt><trk><name>T1</name><trkseg><trkpt lat="41.0" lon="29.0"/><trkpt lat="41.1" lon="29.1"/></trkseg></trk></gpx>';
    const d = await readDataset([file('a.gpx', gpx)]);
    expect(d.features.map((f) => f.geometry.type).sort()).toEqual(['LineString', 'Point']);
  });
});

describe('CSV', () => {
  it('detects lat/lon columns, semicolon delimiter and decimal commas', async () => {
    const csv = 'ad;enlem;boylam;nufus\nAnkara;39,9334;32,8597;5000\n"İzmir; Konak";38,4189;27,1287;3000\n';
    const d = await readDataset([file('c.csv', csv)]);
    expect(d.features).toHaveLength(2);
    expect(d.features[1].properties.ad).toBe('İzmir; Konak');
    close(d.features[0].geometry.coordinates[0], 32.8597);
    expect(d.tabular.guess).toMatchObject({ kind: 'latlon', lat: 'enlem', lon: 'boylam' });
  });
  it('reads WKT columns and swaps swapped lat/lon with a note', async () => {
    const w = await readDataset([file('w.csv', 'id,wkt\n1,"POINT (30 40)"\n2,"POLYGON ((0 0,1 0,1 1,0 0))"\n')]);
    expect(w.features.map((f) => f.geometry.type)).toEqual(['Point', 'Polygon']);
    const sw = await readDataset([file('s2.csv', 'lat,lon\n100,41\n120,40.5\n')]);
    expect(sw.notes.join(' ')).toMatch(/swapped/);
  });
  it('reports unrecognised columns, honours explicit columns, skips bad rows', async () => {
    const csv = 'name,aa,bb\nx,1.5,2.5\ny,oops,3\n';
    const a = await readDataset([file('c.csv', csv)]).catch((e) => e);
    expect(a.needsColumns).toBe(true);
    const b = await readDataset([file('c.csv', csv)], { latColumn: 'aa', lonColumn: 'bb' });
    expect(b.features).toHaveLength(1);
    expect(b.notes.join(' ')).toMatch(/1 row/);
  });
  it('decodes windows-1254 text', async () => {
    const latin5 = Uint8Array.from([...bytes('ad,lat,lon\n'), 0xde, 0x69, 0xfe, 0x6c, 0x69, ...bytes(',41,29\n')]);
    const d = await readDataset([file('t.csv', latin5)]);
    expect(d.features[0].properties.ad).toBe('Şişli');
  });
});

describe('GeoPackage and FlatGeobuf', () => {
  it('reads a GeoPackage and lists layers', async () => {
    const SQL = await initSqlJs();
    const gpkg = (await toGeoPackage(toExportData(SHAPES, 'shapes'), SQL))[0].data;
    const d = await readDataset([file('s.gpkg', gpkg)]);
    expect(d.format).toBe('gpkg');
    expect(d.layers[0].name).toBe('shapes');
    expect(d.features).toHaveLength(3);
    expect(d.features[0].geometry.type).toMatch(/Polygon/);
    expect(d.features[0].properties.name).toBe('Square with hole');
  });
  it('reads FlatGeobuf', async () => {
    const fgb = toFlatGeobuf(toExportData(POINTS, 'p'))[0].data;
    const d = await readDataset([file('p.fgb', fgb)]);
    expect(d.features).toHaveLength(3);
    expect(d.features[0].properties.name).toBe('Café Şişli');
    close(d.features[1].geometry.coordinates[1], 41.02);
  });
  it('reads GeoJSON inside a zip', async () => {
    const gj = toGeoJSON(toExportData(POINTS, 'p'))[0].data;
    const d = await readDataset([file('p.zip', zipSync({ 'p.geojson': gj }))]);
    expect(d.features).toHaveLength(3);
  });
});

describe('error handling', () => {
  it('names unsupported files and a bare .dbf', async () => {
    await expect(readDataset([file('x.xyz', 'hello')])).rejects.toThrow(/Unsupported/);
    await expect(readDataset([file('x.dbf', new Uint8Array(100))])).rejects.toThrow(/\.dbf/);
  });
  it('rejects a zip without geodata', async () => {
    await expect(readDataset([file('z.zip', zipSync({ 'a.txt': strToU8('hi') }))])).rejects.toThrow(/no supported geodata/i);
  });
});

describe('several files at once', () => {
  it('combines a KML and a GeoJSON into one map with a file column', async () => {
    const kml = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>A</name><Point><coordinates>30,40,0</coordinates></Point></Placemark></Document></kml>';
    const d = await readDataset([file('yerler.kml', kml), file('pts.geojson', JSON.stringify(POINTS))]);
    expect(d.features).toHaveLength(4);
    expect(d.fileField).toBe('file');
    expect(d.features.map((f) => f.properties.file)).toEqual(['yerler.kml', 'pts.geojson', 'pts.geojson', 'pts.geojson']);
    expect(d.format).toBe('kml + geojson');
    expect(d.name).toBe('yerler + pts');
    expect(d.notes[0]).toMatch(/2 files were combined/);
    const same = await readDataset([file('a.kml', kml), file('a.geojson', JSON.stringify(POINTS))]);
    expect(same.name).toBe('a');
    expect(new Set(same.features.map((f) => f.properties.file))).toEqual(new Set(['a.kml', 'a.geojson']));
  });
  it('skips an unreadable file with a note and keeps the rest', async () => {
    const d = await readDataset([file('pts.geojson', JSON.stringify(POINTS)), file('photo.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))]);
    expect(d.features).toHaveLength(3);
    expect(d.fileField).toBeUndefined();
    expect(d.notes.some((n) => n.startsWith('photo.jpg was skipped'))).toBe(true);
  });
});
