# Contributing

Small, focused changes are welcome. Keep the generated map small and offline by design: no CDN, no network calls, no tracking.

```bash
npm install
npm test            # unit tests (vitest)
npm run build       # builds the viewer template, then the web app into dist/
npm run e2e         # browser tests; needs Edge or Chrome installed (E2E_CHANNEL=chrome)
```

- The map page lives in `src/viewer/`. After changing it run `npm run build:viewer`; the generated `src/generated/viewer-template.js` is committed so that `npx mapbrief` works without a build.
- Insert data values into the page with `textContent` or DOM APIs only. Leaflet treats string tooltip/popup content as HTML, so pass elements.
- Any new input format needs a reader in `src/core/`, a round-trip test in `tests/read.test.js` and a line in the README.
- Do not use real or institutional data in tests or examples. Example data must be openly licensed with attribution.
- No dependencies that load code or data from the network at run time.
