// GeoPackage writer built on sql.js (SQLite compiled to WASM). Implements the OGC GeoPackage 1.3 core tables.
import type { SqlJsStatic } from 'sql.js';
import type { Feature } from 'geojson';
import type { ExportData, FieldKind, OutFile } from './types.ts';
import { geometryBounds, geometryToWkb } from './wkb.ts';

const WGS84_WKT =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

const SQL_TYPE: Record<FieldKind, string> = {
  string: 'TEXT',
  integer: 'INTEGER',
  double: 'REAL',
  boolean: 'BOOLEAN',
  date: 'DATE',
  datetime: 'DATETIME',
};

const q = (s: string) => '"' + s.replace(/"/g, '""') + '"';

function geomTypeName(features: Feature[]): string {
  const types = new Set<string>();
  for (const f of features) if (f.geometry) types.add(f.geometry.type.toUpperCase());
  if (types.size === 0) return 'GEOMETRY';
  if (types.size === 1) return [...types][0];
  const base = new Set([...types].map((t) => t.replace('MULTI', '')));
  if (base.size === 1 && !base.has('GEOMETRYCOLLECTION')) return 'MULTI' + [...base][0];
  return 'GEOMETRY';
}

export function gpkgGeometryBlob(g: Feature['geometry'], srsId: number): Uint8Array | null {
  const wkb = geometryToWkb(g);
  if (!wkb) return null;
  const out = new Uint8Array(8 + wkb.length);
  out[0] = 0x47; out[1] = 0x50; out[2] = 0; out[3] = 0x01; // 'GP', version 0, flags: little endian, no envelope
  new DataView(out.buffer).setInt32(4, srsId, true);
  out.set(wkb, 8);
  return out;
}

export async function toGeoPackage(d: ExportData, SQL: SqlJsStatic): Promise<OutFile[]> {
  const db = new SQL.Database();
  const epsg = /^EPSG:(\d+)$/.exec(d.crs);
  const srsId = epsg ? Number(epsg[1]) : -1;
  const table = d.name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'layer';
  db.run('PRAGMA application_id = 1196444487; PRAGMA user_version = 10300;');
  db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);`);
  db.run(`INSERT INTO gpkg_spatial_ref_sys VALUES ('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian coordinate reference system'), ('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system');`);
  db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['WGS 84 geodetic', 4326, 'EPSG', 4326, WGS84_WKT, 'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid']);
  if (srsId !== 4326 && srsId !== -1) {
    db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', [d.crs, srsId, 'EPSG', srsId, d.prjWkt || 'undefined', null]);
  }
  db.run(`CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));`);
  db.run(`CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name), CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id));`);

  const used = new Set(['fid', 'geom']);
  const cols = d.fields.map((f) => {
    let n = f.name;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${f.name}_${i}`;
    used.add(n.toLowerCase());
    return { src: f.name, name: n, type: SQL_TYPE[f.kind] };
  });
  db.run(`CREATE TABLE ${q(table)} (fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB${cols.map((c) => `, ${q(c.name)} ${c.type}`).join('')});`);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  db.run('BEGIN');
  const stmt = db.prepare(`INSERT INTO ${q(table)} (geom${cols.map((c) => ', ' + q(c.name)).join('')}) VALUES (?${cols.map(() => ',?').join('')})`);
  for (const f of d.features) {
    const b = geometryBounds(f.geometry);
    if (b) {
      minX = Math.min(minX, b[0]); minY = Math.min(minY, b[1]); maxX = Math.max(maxX, b[2]); maxY = Math.max(maxY, b[3]);
    }
    const props = (f.properties ?? {}) as Record<string, unknown>;
    stmt.run([
      gpkgGeometryBlob(f.geometry, srsId),
      ...cols.map((c) => {
        const v = props[c.src];
        if (v == null) return null;
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (typeof v === 'number' || typeof v === 'string') return v;
        return String(v);
      }),
    ] as never);
  }
  stmt.free();
  db.run('COMMIT');

  const has = Number.isFinite(minX);
  db.run(`INSERT INTO gpkg_contents (table_name, data_type, identifier, min_x, min_y, max_x, max_y, srs_id) VALUES (?,?,?,?,?,?,?,?)`, [
    table, 'features', table, has ? minX : null, has ? minY : null, has ? maxX : null, has ? maxY : null, srsId,
  ]);
  db.run(`INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,0,0)`, [table, 'geom', geomTypeName(d.features), srsId]);
  const data = db.export();
  db.close();
  return [{ name: `${d.name}.gpkg`, data, mime: 'application/geopackage+sqlite3' }];
}
