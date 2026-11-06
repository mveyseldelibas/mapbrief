// Coordinate reference systems via proj4. We ship a small set of definitions instead of the whole EPSG database.
// Anything else must be supplied as a PROJ string or WKT (or reprojected to WGS 84 beforehand).
import proj4 from 'proj4';

export const WGS84 = 'EPSG:4326';

const ELL = '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';

/** Common CRSs offered in the UI. */
export const COMMON_CRS = [
  { code: 'EPSG:4326', label: 'WGS 84 (lon/lat)' },
  { code: 'EPSG:3857', label: 'Web Mercator' },
  { code: 'EPSG:32635', label: 'WGS 84 / UTM 35N' },
  { code: 'EPSG:32636', label: 'WGS 84 / UTM 36N' },
  { code: 'EPSG:32637', label: 'WGS 84 / UTM 37N' },
  { code: 'EPSG:5253', label: 'TUREF / TM27 (Turkey)' },
  { code: 'EPSG:5254', label: 'TUREF / TM30 (Turkey)' },
  { code: 'EPSG:5255', label: 'TUREF / TM33 (Turkey)' },
  { code: 'EPSG:5256', label: 'TUREF / TM36 (Turkey)' },
  { code: 'EPSG:5257', label: 'TUREF / TM39 (Turkey)' },
  { code: 'EPSG:5258', label: 'TUREF / TM42 (Turkey)' },
  { code: 'EPSG:5259', label: 'TUREF / TM45 (Turkey)' },
  { code: 'EPSG:3035', label: 'ETRS89 / LAEA Europe' },
  { code: 'EPSG:25832', label: 'ETRS89 / UTM 32N' },
  { code: 'EPSG:25833', label: 'ETRS89 / UTM 33N' },
  { code: 'EPSG:2154', label: 'RGF93 / Lambert-93' },
  { code: 'EPSG:27700', label: 'OSGB36 / British National Grid' },
];

/** "4326", "EPSG:4326", "urn:ogc:def:crs:EPSG::4326", "CRS84" -> "EPSG:4326" (or the code); null if not an EPSG reference. */
export function parseCrsInput(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  if (/^(?:urn:ogc:def:crs:)?(?:OGC)?:{0,2}(?:1\.3:)?CRS84$/i.test(s)) return WGS84;
  const m = /^(?:urn:ogc:def:crs:)?(?:epsg)?\s*:{0,2}\s*(?:\d+(?:\.\d+)*:)?(\d{4,6})$/i.exec(s);
  if (m) return `EPSG:${Number(m[1])}`;
  return null;
}

/** PROJ definition string for an EPSG code we know, else null. */
export function defForEpsg(code) {
  const n = typeof code === 'number' ? code : Number(String(code).replace(/^EPSG:/i, ''));
  if (n === 4326 || n === 4258 || n === 4269 || n === 4283 || n === 7844) return '+proj=longlat +datum=WGS84 +no_defs';
  if (n === 3857 || n === 900913 || n === 102100 || n === 102113) return '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs';
  if (n >= 32601 && n <= 32660) return `+proj=utm +zone=${n - 32600} +datum=WGS84 +units=m +no_defs`;
  if (n >= 32701 && n <= 32760) return `+proj=utm +zone=${n - 32700} +south +datum=WGS84 +units=m +no_defs`;
  if (n >= 25828 && n <= 25838) return `+proj=utm +zone=${n - 25800} ${ELL}`;
  if (n >= 5253 && n <= 5259) return `+proj=tmerc +lat_0=0 +lon_0=${27 + (n - 5253) * 3} +k=1 +x_0=500000 +y_0=0 ${ELL}`;
  if (n === 3035) return `+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 ${ELL}`;
  if (n === 2154) return `+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 ${ELL}`;
  if (n === 27700) return '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs';
  return null;
}

/** Datums that, for map display, equal WGS 84 (differences are below ~2 m). */
const WGS84_LIKE = /WGS[_ ]?(19)?84|ETRS[_ ]?89|NAD[_ ]?83|GRS[_ ]?1980|TUREF|ITRF|GDA94|GDA2020|SIRGAS/i;

/**
 * Resolve a CRS description (EPSG code, PROJ string or WKT) into something proj4 understands.
 * `def` null with isWgs84 false means "unusable"; `note` explains why.
 * @returns {{def:string|null, isWgs84:boolean, label:string, note?:string}}
 */
export function resolveCrs(input) {
  if (input == null || input === '') return { def: null, isWgs84: false, label: '' };
  const s = String(input).trim();
  const epsg = parseCrsInput(s);
  if (epsg) {
    const def = defForEpsg(epsg);
    if (!def) return { def: null, isWgs84: false, label: epsg, note: `${epsg} is not built in. Supply a PROJ string or reproject to WGS 84 first.` };
    return { def, isWgs84: /^\+proj=longlat/.test(def), label: epsg };
  }
  if (/^\+proj=/.test(s)) return { def: s, isWgs84: /^\+proj=longlat/.test(s) && /datum=WGS84|ellps=WGS84/.test(s), label: 'PROJ' };
  if (/^(GEOGCS|GEOGCRS|GEODCRS|PROJCS|PROJCRS|COMPD_CS|BOUNDCRS)\b/i.test(s)) {
    const name = /^[A-Z_]+\["([^"]*)"/i.exec(s)?.[1] ?? 'WKT';
    if (/^GEOG|^GEODCRS/i.test(s)) {
      if (WGS84_LIKE.test(s)) return { def: '+proj=longlat +datum=WGS84 +no_defs', isWgs84: true, label: name };
      return { def: '+proj=longlat +datum=WGS84 +no_defs', isWgs84: true, label: name, note: `Geographic CRS "${name}" uses a different datum than WGS 84; coordinates were used as they are (the offset can reach tens of metres).` };
    }
    const auth = /AUTHORITY\["EPSG","(\d+)"\]\s*\]\s*$/i.exec(s)?.[1];
    if (auth && defForEpsg(auth)) return { def: defForEpsg(auth), isWgs84: false, label: `EPSG:${auth}` };
    try {
      proj4(s); // validates
      return { def: s, isWgs84: false, label: name };
    } catch {
      return { def: null, isWgs84: false, label: name, note: `Could not understand the projection "${name}".` };
    }
  }
  return { def: null, isWgs84: false, label: s, note: `Unknown CRS "${s}".` };
}

/** @returns {(p:number[])=>number[]} converting source coordinates to lon/lat */
export function makeToLonLat(def) {
  const conv = proj4(def, 'EPSG:4326');
  return (p) => {
    const r = conv.forward([p[0], p[1]]);
    return [r[0], r[1]];
  };
}

/** Do these bounds [minX,minY,maxX,maxY] look like degrees? */
export function looksLikeLonLat(b) {
  if (!b) return false;
  const [x0, y0, x1, y1] = b;
  return [x0, y0, x1, y1].every(Number.isFinite) && x0 >= -180.01 && x1 <= 180.01 && y0 >= -90.01 && y1 <= 90.01;
}
