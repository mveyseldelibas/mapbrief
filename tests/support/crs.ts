// CRS helpers. Pure functions.

export const WGS84 = 'EPSG:4326';

/** Accepts "4326", "EPSG:4326", "epsg:4326", "EPSG::4326", "urn:ogc:def:crs:EPSG::4326" -> "EPSG:4326". */
export function parseCrsInput(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const m = /^(?:urn:ogc:def:crs:)?(?:epsg)?\s*:{0,2}\s*(\d{4,6})$/i.exec(s);
  if (m) return `EPSG:${Number(m[1])}`;
  const m2 = /^(?:OGC:)?CRS84$/i.exec(s);
  if (m2) return WGS84;
  return null;
}

export interface CrsMetaLike {
  auth_name?: string | null;
  auth_code?: string | number | null;
  name?: string | null;
  wkt?: string | null;
  proj4?: string | null;
}

export interface ResolvedCrs {
  /** Value passed to ST_Transform as the source CRS, or null if unknown. */
  source: string | null;
  /** Short human label, e.g. "EPSG:3035" or "ETRS89 / LAEA Europe". */
  label: string;
  isWgs84: boolean;
  known: boolean;
}

/** Turn the CRS block of ST_Read_Meta into something we can use. */
export function resolveCrs(meta: CrsMetaLike | null | undefined): ResolvedCrs {
  if (!meta) return { source: null, label: '', isWgs84: false, known: false };
  const auth = (meta.auth_name ?? '').toString().toUpperCase();
  const code = meta.auth_code != null ? String(meta.auth_code) : '';
  if (auth === 'EPSG' && /^\d+$/.test(code)) {
    const id = `EPSG:${code}`;
    return { source: id, label: id, isWgs84: id === WGS84, known: true };
  }
  if (auth === 'OGC' && /CRS84/i.test(code)) return { source: WGS84, label: 'OGC:CRS84', isWgs84: true, known: true };
  if (meta.wkt) return { source: meta.wkt, label: meta.name || 'custom (WKT)', isWgs84: false, known: true };
  if (meta.proj4) return { source: meta.proj4, label: meta.name || 'custom (PROJ)', isWgs84: false, known: true };
  return { source: null, label: '', isWgs84: false, known: false };
}

/** Do these bounds look like degrees? (used to assume WGS84 for CRS-less data) */
export function looksLikeLonLat(b: [number, number, number, number] | null): boolean {
  if (!b) return false;
  const [x0, y0, x1, y1] = b;
  return [x0, y0, x1, y1].every(Number.isFinite) && x0 >= -180.01 && x1 <= 180.01 && y0 >= -90.01 && y1 <= 90.01;
}


const GEOG_WGS84 =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';
const GEOG_TUREF =
  'GEOGCS["TUREF",DATUM["Turkish_National_Reference_Frame",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","1057"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","5252"]]';
const GEOG_ETRS89 =
  'GEOGCS["ETRS89",DATUM["European_Terrestrial_Reference_System_1989",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","6258"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4258"]]';
const WEBMERC_PRJ =
  'PROJCS["WGS_84_Pseudo_Mercator",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],UNIT["Meter",1.0]]';

const tm = (name: string, geog: string, lon0: number, k: number, code: number) =>
  `PROJCS["${name}",${geog},PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",${lon0}],PARAMETER["scale_factor",${k}],PARAMETER["false_easting",500000],PARAMETER["false_northing",${code >= 32700 && code < 32800 ? 10000000 : 0}],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Easting",EAST],AXIS["Northing",NORTH],AUTHORITY["EPSG","${code}"]]`;

/**
 * WKT for the .prj sidecar of a shapefile. We can describe a handful of very common CRS families without shipping the
 * whole EPSG database: WGS 84, Web Mercator, WGS 84 / UTM, TUREF / TM (Turkey), ETRS89 / LAEA Europe.
 * Anything else returns null (the caller warns that no .prj was written).
 */
export function knownPrjWkt(epsg: string): string | null {
  const m = /^EPSG:(\d+)$/.exec(epsg);
  if (!m) return null;
  const code = Number(m[1]);
  if (code === 4326) return 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  if (code === 3857) return WEBMERC_PRJ;
  if ((code >= 32601 && code <= 32660) || (code >= 32701 && code <= 32760)) {
    const zone = code % 100;
    const south = code >= 32700;
    return tm(`WGS 84 / UTM zone ${zone}${south ? 'S' : 'N'}`, GEOG_WGS84, zone * 6 - 183, 0.9996, code);
  }
  if (code >= 5253 && code <= 5259) {
    const lon0 = 27 + (code - 5253) * 3;
    return tm(`TUREF / TM${lon0}`, GEOG_TUREF, lon0, 1, code);
  }
  if (code === 3035) {
    return `PROJCS["ETRS89-extended / LAEA Europe",${GEOG_ETRS89},PROJECTION["Lambert_Azimuthal_Equal_Area"],PARAMETER["latitude_of_center",52],PARAMETER["longitude_of_center",10],PARAMETER["false_easting",4321000],PARAMETER["false_northing",3210000],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Northing",NORTH],AXIS["Easting",EAST],AUTHORITY["EPSG","3035"]]`;
  }
  return null;
}

/** Common CRSs offered in the UI (label, code). */
export const COMMON_CRS: { code: string; label: string }[] = [
  { code: 'EPSG:4326', label: 'WGS 84 (lon/lat)' },
  { code: 'EPSG:3857', label: 'Web Mercator' },
  { code: 'EPSG:32635', label: 'WGS 84 / UTM 35N' },
  { code: 'EPSG:32636', label: 'WGS 84 / UTM 36N' },
  { code: 'EPSG:5254', label: 'TUREF / TM30 (Turkey)' },
  { code: 'EPSG:5255', label: 'TUREF / TM33 (Turkey)' },
  { code: 'EPSG:5253', label: 'TUREF / TM27 (Turkey)' },
  { code: 'EPSG:2320', label: 'ED50 / 3-degree Gauss-Kruger (30E)' },
  { code: 'EPSG:23035', label: 'ED50 / UTM 35N' },
  { code: 'EPSG:3035', label: 'ETRS89 / LAEA Europe' },
  { code: 'EPSG:2154', label: 'RGF93 / Lambert-93' },
  { code: 'EPSG:27700', label: 'OSGB36 / British National Grid' },
  { code: 'EPSG:25832', label: 'ETRS89 / UTM 32N' },
];
