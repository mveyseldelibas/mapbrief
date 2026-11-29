# mapbrief

**Turn a geodata file into one self-contained `.html` map you can send over WhatsApp or e-mail.**
The other person opens it in any browser: no app, no account, and it works without internet. Your data never goes to a server.

[Türkçe](README.tr.md) · [Web app](https://mveyseldelibas.github.io/mapbrief/) · MIT

![Demo: a KML file becomes one .html map, shared over WhatsApp and opened offline on another phone](docs/images/demo.gif)

## Why

A GIS person has a layer. The person who needs to see it (a manager, a village head, a client, a journalist) does not have GIS, and should not have to create an account or install anything. Hosted tools (ArcGIS Online, Felt and similar) want an account and a cloud copy of the data. QGIS plugins that export web maps want QGIS on the sender's side and usually a web server on the other. mapbrief is deliberately narrow: **drop a file in the browser, get one `.html` file, send it.**

- **One file.** Leaflet, styles, your data and a small offline world map are inside. No CDN, no tiles required, no server.
- **Offline.** Opens from `file://` on a phone without signal. Search, popups, legend and full screen work.
- **Private.** The file is read in your browser tab. Nothing is uploaded. The output makes no network request unless the recipient switches on the optional OpenStreetMap background.
- **You decide what leaves.** Only the columns you tick are written into the file.
- **Phone first.** Touch-sized controls, popups that fit, a collapsed legend, search with Turkish-aware matching.

| Producer (web app) | Opened on a phone |
| --- | --- |
| ![producer](docs/images/producer.png) | ![mobile](docs/images/viewer-mobile.png) |

![viewer](docs/images/viewer-desktop.png)

## Use it

**Web app:** open `index.html` from the build (`npm run build`, then serve `dist/`) or the GitHub Pages site. Drop a file, adjust, press **Download .html**.

**On a phone, as an app:** the web app is a PWA. Open the GitHub Pages site and tap **Add to home screen** at the top (Android Chrome, Edge, Samsung Internet; the button is greyed out once installed). On iPhone and iPad the same button points at Safari's Share button → **Add to Home Screen** (Apple lets no page install itself). After the first visit it opens and works without internet.

- **Android:** once added to the Home screen, mapbrief appears in the share sheet. In WhatsApp, Gmail or Files, share a `.kml`, `.geojson`, `.gpx`, `.zip`... with **mapbrief** and it opens straight away. When the map is ready, **Share…** sends the `.html` to WhatsApp or e-mail without saving it first.
- **iPhone:** iOS does not let web apps receive files from the share sheet. Save the file to the Files app first, then pick it in mapbrief. **Share…** works for sending the finished map.
- Shared files pass only through the browser's local storage on the phone and are deleted as soon as they are read.

**Command line** (Node 18+):

```bash
npx mapbrief places.geojson -o map.html --title "My places" --label name --popup name,type
npx mapbrief survey.zip --crs EPSG:5254 --simplify 5 --decimals 5     # zipped shapefile in a projected CRS
npx mapbrief data.csv --list-columns                                   # see columns and personal-data hints first
```

(`npx mapbrief` works once the package is published; until then use `node bin/mapbrief.js`.) Run `mapbrief --help` for all options.

Input: GeoJSON, zipped Shapefile (or loose `.shp` `.dbf` `.prj`), KML, KMZ, GPX, CSV/TSV (lat/lon, Turkish `enlem`/`boylam`, or a WKT column), GeoPackage (pick the layer), FlatGeobuf.

## Personal data: read this before sending

The recipient can read **everything** you include, also columns that popups do not show, because the data sits in the file as text. Columns you leave unticked are not in the file at all. By default mapbrief selects a label column and up to six ordinary columns and leaves out columns that look like personal data (names of people, phone numbers, e-mail, national ID numbers with a valid checksum, IBAN, addresses, IPs). This check is a heuristic. It cannot see everything. Look at the column list yourself. The page repeats this warning in the producer, the CLI prints it after every run.

## Size

The producer shows the exact file size while you change settings. A map with a few hundred features is about 250 KB (232 KB of that is the viewer and the world map). You can reduce coordinate decimals (5 is about 1 m, the default), simplify lines and polygons (Douglas-Peucker, tolerance in metres), drop columns, and gzip the embedded data (automatic above 50 KB of data). Warnings appear at 5 MB (slow on old phones), 15 MB and 25 MB (typical mail limits), and from 20,000 features (phones get slow; canvas rendering is used).

## The optional OpenStreetMap background

Off by default and never loaded on its own. If you leave the option enabled, the recipient can choose **OpenStreetMap (needs internet)** in the background menu. Only then the browser requests tiles from `tile.openstreetmap.org`, which means **the recipient's IP address and the area they look at are sent to OpenStreetMap**. The attribution "© OpenStreetMap contributors" is shown with a link to the copyright page, as the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) requires. That policy is meant for light use. A file opened from disk sends no `Referer`, so OSM cannot tell where requests come from; if you distribute a map to many people, use your own tile service. You can turn the option off completely (`--no-osm`): then no OSM address appears in the file's Content-Security-Policy either.

## How safe is the output file?

- Data values are inserted into the page as text (`textContent`), never as HTML. The embedded JSON cannot contain `<`, `>`, `&` or line separators.
- The file carries a `Content-Security-Policy`: only the viewer script (by SHA-256 hash) may run, `connect-src 'none'`, no frames, no forms. Even a bug in escaping could not run injected script.
- Tests: hostile values (`<script>`, `</script>`, `"><img onerror>`, `javascript:` links, in values, column names, title, description) are shown as plain text and nothing executes (browser test, found and fixed a real issue: Leaflet treats string tooltips as HTML). A static check lists every URL in an output file; only the optional links and tile host are allowed. A browser test opens the file from `file://` with the network switched off and asserts zero external requests.

## What it is not

- Not a web GIS: one dataset per map, no editing, no time slider, no server-side anything.
- Not for secrets. Anyone with the file has the data.
- Rendering uses Leaflet canvas. Tens of thousands of shapes work, hundreds of thousands do not on phones.

## Known limits

- **Offline basemap is coarse.** It is Natural Earth 1:110m country outlines (rounded to about 1 km), so zoomed in you only see your own data on a plain background. Switch on OSM for streets (needs internet).
- **Geolocation** is attempted only where the browser offers it, and on failure the user gets an explanation. Verified: desktop Edge (Chromium) from `file://`, with permission given and denied. Not verified on real phones or inside chat apps' built-in viewers, which may block it.
- **Browsers tested:** Edge (Chromium) on Windows, including phone emulation with touch. Not tested on real iOS/Safari or Firefox. iPhone Safari has no element full-screen API, so that button is hidden there by feature detection.
- **Chat apps:** some apps open HTML attachments in an in-app viewer with scripts disabled. Send as a document and tell people to open it in the browser if the map does not appear.
- **CRS:** a small built-in set (WGS 84, Web Mercator, UTM zones, ETRS89 UTM, TUREF/TM zones, LAEA Europe, Lambert-93, British National Grid) plus anything given as a PROJ string or found as WKT in a `.prj`. No EPSG database, no datum shift grids; geographic CRSs with other datums are used as-is with a note.
- Not supported yet: TopoJSON, DXF, GeoParquet, several layers in one map, KML styles/icons (colours are chosen in mapbrief), 3D/time.
- Messages from the readers (notes after loading) are English only.

## Similar tools

mapbrief is one of several ways to share a map; these may suit you better.

- **ArcGIS Online, Felt, Mapbox Studio, Google My Maps:** hosted, collaborative, richer maps; they need accounts and keep your data in their cloud.
- **qgis2web** and **Instant WebGIS Viewer** (QGIS plugins): export web maps from a QGIS project with far more styling control; you need QGIS, and the output is usually a folder to host.
- **kepler.gl**, **geojson.io**, **uMap**, **folium / leaflet-based Python tools:** exploration, editing or notebook workflows; exports commonly depend on a CDN or a hosted service.
- **Mapshaper** and **QGIS** itself convert and simplify data; mapbrief does not try to replace them.

mapbrief's narrow bet is: a single offline file, made without installing anything, with an explicit "what leaves my computer" step.

## Develop

```bash
npm install
npm test            # 61 unit/CLI tests
npm run build       # viewer template, then the web app into dist/
npm run e2e         # browser tests with the system Edge/Chrome (62 checks)
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Layout: `src/core` (readers, geometry, build), `src/viewer` (the map page), `src/app` (web app), `bin` (CLI), `scripts` (build, examples, browser tests), `examples` (open data and generated maps).

## Credits and licences

MIT, see [LICENSE](LICENSE). Third-party components: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). World outlines: Natural Earth (public domain). Example data in `examples/` is derived from Natural Earth. Map tiles, if the recipient switches them on: © OpenStreetMap contributors (ODbL). Some test helpers come from DropGeo (MIT, same author).
