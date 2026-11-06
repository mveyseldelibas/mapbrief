// Public API of mapbrief (also used by the CLI and the web app).
export { readDataset, setDomParser, setSqlJsLoader, cleanProps } from './core/read.js';
export { buildMapHtml, prepareRows, DEFAULT_SETTINGS, jsonForScript, escapeHtml, slugify, VERSION } from './core/build.js';
export { profileFields, suggestLabelField, defaultColumns, piiByName, piiByValue, isTckn } from './core/profile.js';
export { COMMON_CRS, resolveCrs, parseCrsInput } from './core/crs.js';
export { optimizeGeometry, boundsOf, countVertices, familyCounts } from './core/geom.js';
export { sniffFormat, SUPPORTED_EXTENSIONS } from './core/formats.js';
