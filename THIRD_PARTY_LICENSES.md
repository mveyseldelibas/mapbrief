# Third-party licences

mapbrief is MIT-licensed. Every generated map file embeds Leaflet, fflate and a Natural Earth extract. The web app and the command line additionally use the packages below.

| Component | Licence | Where |
| --- | --- | --- |
| [Leaflet](https://leafletjs.com) 1.9.4 | BSD-2-Clause | embedded in every generated map |
| [fflate](https://github.com/101arrowz/fflate) | MIT | embedded in every generated map (gunzip); web app and CLI (zip, gzip) |
| [Natural Earth](https://www.naturalearthdata.com) 1:110m Admin 0 Countries | public domain | embedded in every generated map (rounded to 0.01 degree) |
| [proj4js](https://github.com/proj4js/proj4js) (with wkt-parser, mgrs) | MIT | web app and CLI, reprojection |
| [sql.js](https://github.com/sql-js/sql.js) | MIT | web app and CLI, reading GeoPackage (WebAssembly build of SQLite, public domain) |
| [flatgeobuf](https://github.com/flatgeobuf/flatgeobuf) (flatbuffers Apache-2.0, zstd-wasm MIT, slice-source BSD-3-Clause, repeater MIT) | BSD-3-Clause | web app and CLI, reading FlatGeobuf |
| [@tmcw/togeojson](https://github.com/placemark/togeojson) | BSD-2-Clause | web app and CLI, reading KML and GPX |
| [@xmldom/xmldom](https://github.com/xmldom/xmldom) | MIT | command line only (XML parser for Node) |
| OpenStreetMap tiles | ODbL data, tile usage policy applies | not embedded; fetched only if the recipient switches the option on |

Development only: vite, vitest, esbuild, playwright-core. The test helpers in `tests/support/` (shapefile, GeoPackage, KML, FlatGeobuf writers) are taken from DropGeo, MIT, same author.

Example data in `examples/` is derived from Natural Earth (public domain). No attribution is required; it is given anyway.
