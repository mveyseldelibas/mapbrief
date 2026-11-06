// Shared test fixtures: small synthetic datasets (no real or institutional data).
export const POINTS = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Café Şişli', kind: 'cafe', seats: 24, ok: true }, geometry: { type: 'Point', coordinates: [28.98, 41.06] } },
    { type: 'Feature', properties: { name: 'Çiğköfte Ğ', kind: 'food', seats: 8, ok: false }, geometry: { type: 'Point', coordinates: [29.01, 41.02] } },
    { type: 'Feature', properties: { name: 'İğne Ö', kind: 'cafe', seats: null, ok: true }, geometry: { type: 'Point', coordinates: [29.1, 41.1] } },
  ],
};

export const SHAPES = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Square with hole', area_m2: 1000.5 }, geometry: { type: 'Polygon', coordinates: [[[30, 40], [30.2, 40], [30.2, 40.2], [30, 40.2], [30, 40]], [[30.05, 40.05], [30.05, 40.1], [30.1, 40.1], [30.1, 40.05], [30.05, 40.05]]] } },
    { type: 'Feature', properties: { name: 'Two parts', area_m2: 5 }, geometry: { type: 'MultiPolygon', coordinates: [[[[31, 40], [31.1, 40], [31.1, 40.1], [31, 40.1], [31, 40]]], [[[31.5, 40], [31.6, 40], [31.6, 40.1], [31.5, 40.1], [31.5, 40]]]] } },
    { type: 'Feature', properties: { name: 'A road', area_m2: null }, geometry: { type: 'LineString', coordinates: [[30, 41], [30.1, 41.05], [30.2, 41.0]] } },
  ],
};

export const toExportData = (fc, name, crs = 'EPSG:4326', prjWkt = null) => {
  const keys = [];
  for (const f of fc.features) for (const k of Object.keys(f.properties)) if (!keys.includes(k)) keys.push(k);
  const kindOf = (k) => {
    const vals = fc.features.map((f) => f.properties[k]).filter((v) => v !== null);
    if (vals.every((v) => typeof v === 'boolean')) return 'boolean';
    if (vals.every((v) => Number.isInteger(v))) return 'integer';
    if (vals.every((v) => typeof v === 'number')) return 'double';
    return 'string';
  };
  return { name, fields: keys.map((k) => ({ name: k, kind: kindOf(k) })), features: fc.features, crs, prjWkt };
};
