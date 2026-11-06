// Helpers shared by the browser scripts (e2e, shots): static server, fixtures in every input format.
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8 } from 'fflate';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.geojson': 'application/geo+json', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png',
};

/** Serve a folder on 127.0.0.1 with a free port. */
export function serve(dir) {
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      let p = resolve(dir, '.' + decodeURIComponent(req.url.split('?')[0]));
      if (!p.startsWith(dir)) { res.statusCode = 403; return res.end(); }
      if (existsSync(p) && statSync(p).isDirectory()) p = resolve(p, 'index.html');
      if (!existsSync(p)) { res.statusCode = 404; return res.end('not found'); }
      res.setHeader('Content-Type', MIME[extname(p)] || 'application/octet-stream');
      res.end(readFileSync(p));
    });
    server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

/** Write one small dataset in every supported format into `dir`. Returns { format: path }. */
export async function writeFixtures(dir) {
  mkdirSync(dir, { recursive: true });
  const { toShapefileZip } = await import('../tests/support/shapefile.ts');
  const { toGeoPackage } = await import('../tests/support/gpkg.ts');
  const { toKML } = await import('../tests/support/kml.ts');
  const { toFlatGeobuf } = await import('../tests/support/fgb.ts');
  const { toGeoJSON } = await import('../tests/support/geojson.ts');
  const { knownPrjWkt } = await import('../tests/support/crs.ts');
  const { default: initSqlJs } = await import('sql.js');
  const fc = JSON.parse(readFileSync(resolve(root, 'examples/places.geojson'), 'utf8')).features.slice(0, 40);
  const fields = [{ name: 'name', kind: 'string' }, { name: 'country', kind: 'string' }, { name: 'kind', kind: 'string' }, { name: 'population', kind: 'integer' }, { name: 'iso2', kind: 'string' }];
  const data = { name: 'cities', fields, features: fc, crs: 'EPSG:4326', prjWkt: knownPrjWkt('EPSG:4326') };
  const out = {};
  const put = (key, name, bytes) => { const p = resolve(dir, name); writeFileSync(p, bytes); out[key] = p; };
  put('geojson', 'cities.geojson', toGeoJSON(data)[0].data);
  put('shapefile', 'cities_shp.zip', toShapefileZip(data)[0].data);
  put('kml', 'cities.kml', toKML(data)[0].data);
  put('kmz', 'cities.kmz', zipSync({ 'doc.kml': toKML(data)[0].data }));
  put('fgb', 'cities.fgb', toFlatGeobuf(data)[0].data);
  put('gpkg', 'cities.gpkg', (await toGeoPackage(data, await initSqlJs()))[0].data);
  put('csv', 'cities.csv', 'name,country,population,lat,lon\n' + fc.map((f) => `"${f.properties.name}","${f.properties.country}",${f.properties.population},${f.geometry.coordinates[1]},${f.geometry.coordinates[0]}`).join('\n') + '\n');
  const gpx = '<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1">' + fc.slice(0, 10).map((f) => `<wpt lat="${f.geometry.coordinates[1]}" lon="${f.geometry.coordinates[0]}"><name>${f.properties.name.replace(/&/g, '&amp;')}</name></wpt>`).join('') + '</gpx>';
  put('gpx', 'cities.gpx', strToU8(gpx));
  return out;
}
