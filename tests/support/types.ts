import type { Feature } from 'geojson';

export type FieldKind = 'string' | 'integer' | 'double' | 'boolean' | 'date' | 'datetime';

export interface ExportField {
  name: string;
  kind: FieldKind;
}

/** Everything a pure writer needs. Features are already reprojected to `crs`. */
export interface ExportData {
  name: string;
  fields: ExportField[];
  features: Feature[];
  /** e.g. "EPSG:4326" */
  crs: string;
  /** WKT for .prj files when known. */
  prjWkt?: string | null;
}

export interface OutFile {
  name: string;
  data: Uint8Array;
  mime: string;
}

export const enc = (s: string) => new TextEncoder().encode(s);

/** Map a DuckDB column type to a portable field kind. */
export function kindOfDuckType(t: string): FieldKind {
  const u = t.toUpperCase();
  if (/^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT)$/.test(u)) return 'integer';
  if (/^(FLOAT|DOUBLE|REAL)$/.test(u) || u.startsWith('DECIMAL')) return 'double';
  if (u === 'BOOLEAN') return 'boolean';
  if (u === 'DATE') return 'date';
  if (u.startsWith('TIMESTAMP')) return 'datetime';
  return 'string';
}
