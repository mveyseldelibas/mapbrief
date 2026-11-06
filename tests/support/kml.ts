import type { Geometry, Position } from 'geojson';
import type { ExportData, OutFile } from './types.ts';
import { enc } from './types.ts';

const esc = (s: unknown) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const coords = (c: Position[]) => c.map((p) => (p.length > 2 ? `${p[0]},${p[1]},${p[2]}` : `${p[0]},${p[1]},0`)).join(' ');

function geomXml(g: Geometry): string {
  switch (g.type) {
    case 'Point':
      return `<Point><coordinates>${coords([g.coordinates])}</coordinates></Point>`;
    case 'LineString':
      return `<LineString><coordinates>${coords(g.coordinates)}</coordinates></LineString>`;
    case 'Polygon':
      return polygon(g.coordinates);
    case 'MultiPoint':
      return `<MultiGeometry>${g.coordinates.map((c) => geomXml({ type: 'Point', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiLineString':
      return `<MultiGeometry>${g.coordinates.map((c) => geomXml({ type: 'LineString', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiPolygon':
      return `<MultiGeometry>${g.coordinates.map(polygon).join('')}</MultiGeometry>`;
    case 'GeometryCollection':
      return `<MultiGeometry>${g.geometries.map(geomXml).join('')}</MultiGeometry>`;
  }
}

function polygon(rings: Position[][]): string {
  const [outer, ...holes] = rings;
  return (
    `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(outer ?? [])}</coordinates></LinearRing></outerBoundaryIs>` +
    holes.map((h) => `<innerBoundaryIs><LinearRing><coordinates>${coords(h)}</coordinates></LinearRing></innerBoundaryIs>`).join('') +
    '</Polygon>'
  );
}

/** KML is always WGS84 lon/lat. Attributes go into ExtendedData; the first text field becomes the placemark name. */
export function toKML(d: ExportData): OutFile[] {
  const nameField = d.fields.find((f) => f.kind === 'string' && /^(name|ad|adi|isim|title|label)$/i.test(f.name)) ?? d.fields.find((f) => f.kind === 'string');
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n',
    `<name>${esc(d.name)}</name>\n`,
    '<Style id="s"><LineStyle><color>ff2d7ff9</color><width>2</width></LineStyle><PolyStyle><color>662d7ff9</color></PolyStyle></Style>\n',
  ];
  for (const f of d.features) {
    if (!f.geometry) continue;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    out.push('<Placemark>');
    if (nameField && props[nameField.name] != null) out.push(`<name>${esc(props[nameField.name])}</name>`);
    out.push('<styleUrl>#s</styleUrl><ExtendedData>');
    for (const fld of d.fields) {
      const v = props[fld.name];
      if (v == null) continue;
      out.push(`<Data name="${esc(fld.name)}"><value>${esc(v)}</value></Data>`);
    }
    out.push('</ExtendedData>');
    out.push(geomXml(f.geometry));
    out.push('</Placemark>\n');
  }
  out.push('</Document></kml>\n');
  return [{ name: `${d.name}.kml`, data: enc(out.join('')), mime: 'application/vnd.google-earth.kml+xml' }];
}
