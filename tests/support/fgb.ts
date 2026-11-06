import { serialize } from 'flatgeobuf/geojson';
import type { FeatureCollection } from 'geojson';
import type { ExportData, OutFile } from './types.ts';

export function toFlatGeobuf(d: ExportData): OutFile[] {
  const epsg = /^EPSG:(\d+)$/.exec(d.crs);
  const fc: FeatureCollection = {
    type: 'FeatureCollection',
    features: d.features.filter((f) => f.geometry),
  };
  const data = serialize(fc, epsg ? Number(epsg[1]) : 4326);
  return [{ name: `${d.name}.fgb`, data, mime: 'application/octet-stream' }];
}
