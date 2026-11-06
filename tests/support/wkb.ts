import type { Geometry, Position } from 'geojson';

/** GeoJSON geometry -> ISO WKB (little endian, 2D). Returns null for empty/unsupported geometry. */
export function geometryToWkb(g: Geometry | null | undefined): Uint8Array | null {
  if (!g) return null;
  const chunks: number[] = [];
  const buf = new DataView(new ArrayBuffer(8));
  const u8 = (n: number) => chunks.push(n & 0xff);
  const u32 = (n: number) => {
    buf.setUint32(0, n, true);
    for (let i = 0; i < 4; i++) chunks.push(buf.getUint8(i));
  };
  const f64 = (n: number) => {
    buf.setFloat64(0, n, true);
    for (let i = 0; i < 8; i++) chunks.push(buf.getUint8(i));
  };
  const pos = (p: Position) => {
    f64(p[0]);
    f64(p[1]);
  };
  const ring = (r: Position[]) => {
    u32(r.length);
    r.forEach(pos);
  };
  const head = (type: number) => {
    u8(1);
    u32(type);
  };
  const write = (geom: Geometry): void => {
    switch (geom.type) {
      case 'Point':
        head(1);
        pos(geom.coordinates);
        break;
      case 'LineString':
        head(2);
        ring(geom.coordinates);
        break;
      case 'Polygon':
        head(3);
        u32(geom.coordinates.length);
        geom.coordinates.forEach(ring);
        break;
      case 'MultiPoint':
        head(4);
        u32(geom.coordinates.length);
        geom.coordinates.forEach((c) => write({ type: 'Point', coordinates: c }));
        break;
      case 'MultiLineString':
        head(5);
        u32(geom.coordinates.length);
        geom.coordinates.forEach((c) => write({ type: 'LineString', coordinates: c }));
        break;
      case 'MultiPolygon':
        head(6);
        u32(geom.coordinates.length);
        geom.coordinates.forEach((c) => write({ type: 'Polygon', coordinates: c }));
        break;
      case 'GeometryCollection':
        head(7);
        u32(geom.geometries.length);
        geom.geometries.forEach(write);
        break;
    }
  };
  write(g);
  return Uint8Array.from(chunks);
}

/** Bounding box [minX, minY, maxX, maxY] of a geometry, or null when empty. */
export function geometryBounds(g: Geometry | null | undefined): [number, number, number, number] | null {
  if (!g) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as number[];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  if (g.type === 'GeometryCollection') g.geometries.forEach((s) => {
    const b = geometryBounds(s);
    if (b) {
      minX = Math.min(minX, b[0]); minY = Math.min(minY, b[1]); maxX = Math.max(maxX, b[2]); maxY = Math.max(maxY, b[3]);
    }
  });
  else visit(g.coordinates);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}
