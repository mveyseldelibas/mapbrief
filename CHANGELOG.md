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
- Installable web app (PWA): manifest and icons, offline after the first visit (service worker with a precached build), Android share-sheet target for geodata files, and a **Share…** button that sends the finished `.html` through the phone's share sheet.
- Several files at once (for example a KML and a GeoJSON) are combined into one map; a `file` column holds each feature's source file and the map is coloured by it. Files that cannot be read are skipped with a note.
- The file picker no longer filters by extension, because phones hid `.kml`, `.gpx`, `.gpkg` and `.fgb` files they had no type for. Files are checked after picking.
- **Add to home screen** on phones and tablets where the browser can install directly (Chrome, Edge, Samsung Internet on Android): a bar and a phone-icon button in the header open the install dialog. Closing the bar hides it for 7 days; the header button stays. When the app is already installed the button is disabled. On iPhone and iPad, where no page can install itself, the header button points at Safari's Share button ("Add to Home Screen"); in a chat app's built-in browser it says to open the page in Safari first. Not shown on computers or inside the installed app.
- Phone layout: the settings no longer push the page wider than the screen, and the preview map is drawn when its tab opens (it was blank until **Home** was tapped).
