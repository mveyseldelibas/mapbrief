// Detect coordinate columns in tabular data. Adapted from DropGeo (MIT, same author). Pure functions.

const LAT = ['lat', 'latitude', 'latitud', 'enlem', 'y', 'ycoord', 'y_coord', 'ycoordinate', 'lat_dd', 'point_y', 'northing', 'latitude_deg'];
const LON = ['lon', 'lng', 'long', 'longitude', 'longitud', 'boylam', 'x', 'xcoord', 'x_coord', 'xcoordinate', 'lon_dd', 'point_x', 'easting', 'longitude_deg'];
const WKT = ['wkt', 'wkt_geom', 'geom_wkt', 'geometry_wkt', 'the_geom', 'geom', 'geometry', 'shape', 'wkt_geometry'];

const norm = (s) => s.trim().toLowerCase().replace(/[\s\-.]+/g, '_').replace(/^_+|_+$/g, '');

export function isWktString(s) {
  return /^\s*(SRID=\d+;)?\s*(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)\s*(Z|M|ZM)?\s*(\(|EMPTY)/i.test(s);
}

export function isNumeric(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return s !== '' && Number.isFinite(Number(s.replace(',', '.')));
}

/** "39,9334" -> 39.9334 ; NaN when not parseable. */
export function parseCoord(v) {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return NaN;
  const s = v.trim().replace(',', '.');
  return s === '' ? NaN : Number(s);
}

/** @returns {{kind:'latlon',lat:string,lon:string}|{kind:'wkt',column:string}|null} */
export function detectCoordColumns(headers, sample = []) {
  const byNorm = new Map();
  for (const h of headers) if (!byNorm.has(norm(h))) byNorm.set(norm(h), h);

  for (const k of WKT) {
    const col = byNorm.get(k);
    if (!col) continue;
    const vals = sample.map((r) => r[col]).filter((v) => v != null && v !== '');
    if (vals.length === 0 || vals.some((v) => isWktString(String(v)))) return { kind: 'wkt', column: col };
  }
  for (const h of headers) {
    const vals = sample.map((r) => r[h]).filter((v) => v != null && v !== '');
    if (vals.length > 0 && vals.every((v) => isWktString(String(v)))) return { kind: 'wkt', column: h };
  }

  const pick = (names) => {
    for (const n of names) if (byNorm.has(n)) return byNorm.get(n);
    for (const n of names.filter((x) => x.length >= 3)) {
      for (const [k, h] of byNorm) if (k.startsWith(n + '_') || k.endsWith('_' + n)) return h;
    }
    return null;
  };
  const lat = pick(LAT);
  const lon = pick(LON);
  if (lat && lon && lat !== lon) {
    const weak = [lat, lon].some((c) => ['x', 'y'].includes(norm(c)));
    if (!weak || sample.every((r) => isNumeric(r[lat]) && isNumeric(r[lon]))) return { kind: 'latlon', lat, lon };
  }
  return null;
}
