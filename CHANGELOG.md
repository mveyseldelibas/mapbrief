# Changelog

## 0.1.0 (unreleased)

First version.

- Web app (static, no server): drop GeoJSON, zipped or loose Shapefile, KML, KMZ, GPX, CSV/TSV, GeoPackage or FlatGeobuf, choose title, colour, label, popup columns and which columns go into the file, download one `.html`.
- Generated map: Leaflet, styles, data and a small Natural Earth world basemap are embedded. No CDN. Works offline, from `file://`, on phones (touch, popups, search, legend, full screen, optional location).
- Optional OpenStreetMap raster background, never loaded unless the recipient switches it on.
- Personal-data hints for columns, size estimate with warnings, coordinate rounding and simplification, optional gzip of the embedded data.
- Defence in depth: values are inserted as text, data JSON is script-safe, and a Content-Security-Policy with a script hash and `connect-src 'none'` is embedded.
- Command line: `npx mapbrief file.geojson -o map.html`.
- English and Turkish interfaces.
