import type { ExportData, OutFile } from './types.ts';
import { enc } from './types.ts';

/** RFC 7946 GeoJSON (always WGS84). Built piecewise to avoid one giant JSON.stringify call. */
export function toGeoJSON(d: ExportData): OutFile[] {
  const parts: string[] = [`{"type":"FeatureCollection","name":${JSON.stringify(d.name)},"features":[\n`];
  d.features.forEach((f, i) => parts.push((i ? ',\n' : '') + JSON.stringify(f)));
  parts.push('\n]}\n');
  return [{ name: `${d.name}.geojson`, data: enc(parts.join('')), mime: 'application/geo+json' }];
}
