// End-to-end tests in a real browser (the system Edge or Chrome, driven by playwright-core; no browser download).
//   npm run build && npm run e2e            (E2E_CHANNEL=chrome to use Chrome)
// Covers: the producer flow for every input format, the generated file opened from file:// while offline, zero external
// requests, opt-in OpenStreetMap, XSS probes, mobile viewport and touch, large-input warnings, geolocation and fullscreen.
import { chromium, devices } from 'playwright-core';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { root, serve, writeFixtures } from './lib.mjs';
import { buildMapHtml, readDataset, setDomParser, DEFAULT_SETTINGS } from '../src/index.js';

setDomParser(DOMParser);
const dist = resolve(root, 'dist');
if (!existsSync(resolve(dist, 'index.html'))) { console.error('Run "npm run build" first.'); process.exit(2); }
const tmp = mkdtempSync(join(tmpdir(), 'mapbrief-e2e-'));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`); };
const info = (name, detail) => console.log(`INFO  ${name}  - ${detail}`);
const section = async (name, fn) => { try { await fn(); } catch (e) { check(`${name} (threw)`, false, String(e).slice(0, 300)); } };

const { server, url: base } = await serve(dist);
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'msedge', headless: true });
const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const bytes = (s) => new TextEncoder().encode(s);

// ---------------------------------------------------------------------------------------------------------------
// A. producer app: every format, no foreign requests
await section('producer', async () => {
  const fixtures = await writeFixtures(join(tmp, 'fx'));
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, locale: 'en-US' });
  const page = await ctx.newPage();
  const foreign = [];
  const dialogs = [];
  const errors = [];
  page.on('request', (r) => { const u = r.url(); if (!(u.startsWith(base) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:'))) foreign.push(u); });
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  for (const [fmt, path] of Object.entries(fixtures)) {
    await page.goto(base);
    await page.setInputFiles('#file', path);
    await page.waitForSelector('#work:not([hidden])', { timeout: 20000 });
    const infoText = await page.textContent('#fileInfo');
    const rows = await page.locator('#colTable tbody tr').count();
    const size = await page.textContent('#sizeVal');
    check(`producer reads ${fmt}`, /\d+ features/.test(infoText) && size && size !== '…' && size !== '-', `${infoText.trim()} | ${rows} columns | ${size}`);
  }

  // example + full flow + download
  await page.goto(base);
  await page.click('[data-example="places.geojson"]');
  await page.waitForSelector('#work:not([hidden])');
  await page.fill('#title', 'E2E cities');
  await page.fill('#desc', 'Line one\nLine two <b>not bold</b>');
  await page.selectOption('#styleMode', 'category');
  await page.selectOption('#styleField', 'kind');
  await page.waitForFunction(() => document.getElementById('sizeVal').textContent.includes('KB'));
  const warnText = await page.textContent('.alert.warn');
  check('producer shows the "think before you send" warning', /read every value/.test(warnText));
  const built = await page.evaluate(() => window.__mapbriefApp.built.bytes);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const out = join(tmp, 'downloaded.html');
  await dl.saveAs(out);
  const html = readFileSync(out, 'utf8');
  check('download is one html file with the estimated size', html.startsWith('<!doctype html>') && Buffer.byteLength(html) === built, `${Buffer.byteLength(html)} bytes, filename ${dl.suggestedFilename()}`);
  check('download filename comes from the title', dl.suggestedFilename() === 'e2e-cities.html');
  check('title and description reached the file as data', html.includes('E2E cities') && html.includes('not bold'));
  // preview iframe renders the map
  const frame = page.frames().find((f) => f !== page.mainFrame());
  await frame.waitForSelector('#mb[data-ready="1"]', { timeout: 20000 });
  check('live preview renders the map', true);
  await page.screenshot({ path: join(tmp, 'producer.png') });

  // projected CSV asks for a CRS
  const [x, y] = [500000 + 1234, 4427000 + 4321]; // near 33E / 40N in UTM 36N
  writeFileSync(join(tmp, 'utm.csv'), `id,x,y\n1,${x},${y}\n2,${x + 1000},${y + 500}\n`);
  await page.goto(base);
  await page.setInputFiles('#file', join(tmp, 'utm.csv'));
  await page.waitForSelector('#crsBox:not([hidden])');
  await page.selectOption('#crsSelect', 'EPSG:32636');
  await page.click('#crsApply');
  await page.waitForSelector('#work:not([hidden])');
  const b = await page.evaluate(() => window.__mapbriefApp.ds.bounds);
  check('projected CSV is reprojected after choosing the CRS', Math.abs(b[0] - 33.0) < 0.2 && Math.abs(b[1] - 40.0) < 0.2, JSON.stringify(b.map((v) => +v.toFixed(3))));

  // unknown columns ask for lat/lon
  writeFileSync(join(tmp, 'odd.csv'), 'name,aa,bb\nx,40.1,29.2\ny,40.2,29.3\n');
  await page.goto(base);
  await page.setInputFiles('#file', join(tmp, 'odd.csv'));
  await page.waitForSelector('#colBox:not([hidden])');
  await page.selectOption('#latCol', 'aa');
  await page.selectOption('#lonCol', 'bb');
  await page.click('#colApply');
  await page.waitForSelector('#work:not([hidden])');
  check('CSV with unknown column names works after choosing columns', (await page.textContent('#fileInfo')).includes('2 features'));

  // hostile file in the producer itself
  const hostile = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { '<img src=x onerror="window.__pwned=1">': '<script>window.__pwned=2</script>', name: '"><svg onload=window.__pwned=3>' }, geometry: { type: 'Point', coordinates: [30, 40] } }] };
  writeFileSync(join(tmp, 'hostile.geojson'), JSON.stringify(hostile));
  await page.goto(base);
  await page.setInputFiles('#file', join(tmp, 'hostile.geojson'));
  await page.waitForSelector('#work:not([hidden])');
  await page.waitForTimeout(500);
  const injected = await page.evaluate(() => ({ pwned: window.__pwned, img: document.querySelectorAll('img[src="x"]').length, svg: document.querySelectorAll('svg[onload]').length, shown: document.getElementById('colTable').textContent.includes('<img src=x') }));
  check('producer shows hostile column names as text and runs nothing', injected.pwned === undefined && injected.img === 0 && injected.svg === 0 && injected.shown);

  check('producer made no requests outside its own origin', foreign.length === 0, foreign.slice(0, 3).join(', '));
  check('producer raised no dialogs or console errors', dialogs.length === 0 && errors.length === 0, [...dialogs, ...errors].slice(0, 3).join(' | '));
  await ctx.close();
  writeFileSync(join(tmp, 'path-downloaded.txt'), out);
});

// ---------------------------------------------------------------------------------------------------------------
// B. generated file from file://, offline
const exampleHtml = resolve(root, 'examples/output/europe.html');
const placesHtml = resolve(root, 'examples/output/places.html');
await section('offline file', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, offline: true, locale: 'en-US' });
  const page = await ctx.newPage();
  const reqs = [];
  const dialogs = [];
  const errors = [];
  page.on('request', (r) => reqs.push(r.url()));
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  await page.goto(pathToFileURL(placesHtml).href);
  await page.waitForSelector('#mb[data-ready="1"]');
  await page.waitForTimeout(600);
  const external = reqs.filter((u) => !/^(file|data|blob):/.test(u));
  check('opens from file:// while offline with no external request', external.length === 0, `${reqs.length} requests, external: ${external.join(', ') || 'none'}`);
  check('no console errors or warnings on load', errors.length === 0, errors.slice(0, 3).join(' | '));
  const stats = await page.evaluate(() => ({ canvases: document.querySelectorAll('canvas').length, count: window.__mapbrief.count, title: document.querySelector('#mb-head h1').textContent, countries: document.querySelectorAll('.mb-cname').length }));
  check('map, canvas layers and data are present', stats.canvases >= 2 && stats.count === 243 && stats.title === 'Cities of the world', JSON.stringify(stats));
  check('offline world map has country names', stats.countries > 5, `${stats.countries} labels at the initial zoom`);

  // search, popup
  await page.fill('.mb-search input', 'ankara');
  await page.waitForSelector('.mb-res button');
  const hit = await page.textContent('.mb-res button');
  check('search finds a city (case/diacritics folded)', /Ankara/.test(hit), hit.trim());
  await page.click('.mb-res button');
  await page.waitForSelector('.leaflet-popup .mb-pop');
  const pop = await page.textContent('.leaflet-popup .mb-pop');
  check('popup shows the title and the chosen fields', /Ankara/.test(pop) && /country/i.test(pop) && /population/i.test(pop), pop.replace(/\s+/g, ' ').slice(0, 90));
  await page.fill('.mb-search input', 'ist');
  await page.waitForSelector('.mb-res button');
  await page.fill('.mb-search input', 'ISTANBUL');
  await page.waitForSelector('.mb-res button');
  check('search is case-insensitive', /Istanbul|İstanbul/i.test(await page.textContent('.mb-res')));
  await page.fill('.mb-search input', 'zzzzzz');
  check('search reports no results', /No results/.test(await page.textContent('.mb-res')));
  await page.fill('.mb-search input', '');

  // legend, info
  check('legend is present with category colours', (await page.locator('#mb-legend .mb-lg div').count()) >= 2);
  await page.click('button[aria-label="About this map"]');
  check('info panel shows description and the offline note', /works offline|without internet/i.test(await page.textContent('#mb-info')));
  await page.keyboard.press('Escape');

  // OSM is not requested until the recipient asks for it (the context is offline, so tiles fail: toast)
  await page.click('button[aria-label="Background map"]');
  const osmReqBefore = reqs.filter((u) => u.includes('openstreetmap')).length;
  check('OpenStreetMap is not requested by default', osmReqBefore === 0);
  check('the OSM option explains where the IP address goes only after choosing it', !(await page.isVisible('#mb-base .mb-note')));
  await page.check('#mb-base input[value="osm"]');
  await page.waitForTimeout(800);
  check('choosing OSM shows the privacy note', await page.isVisible('#mb-base .mb-note'));
  check('offline OSM failure is reported to the user, page still works', /could not be loaded|offline/i.test(await page.textContent('#mb-toast')) && (await page.evaluate(() => window.__mapbrief.map.getZoom() > 0)));
  await page.check('#mb-base input[value="offline"]');
  check('dialogs raised', dialogs.length === 0);
  await page.screenshot({ path: join(tmp, 'viewer-desktop.png') });
  await ctx.close();
});

// C. OSM online path (stubbed network): requests happen only after opt-in and carry the OSM host
await section('osm opt-in', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: 'en-US' });
  const tiles = [];
  await ctx.route('https://tile.openstreetmap.org/**', (route) => { tiles.push(route.request().url()); route.fulfill({ status: 200, contentType: 'image/png', body: png1 }); });
  const other = [];
  await ctx.route((u) => !/^file:|^data:|^blob:/.test(u.href) && u.hostname !== 'tile.openstreetmap.org', (route) => { other.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(exampleHtml).href);
  await page.waitForSelector('#mb[data-ready="1"]');
  await page.waitForTimeout(500);
  check('no tile request before opt-in', tiles.length === 0);
  await page.click('button[aria-label="Background map"]');
  await page.check('#mb-base input[value="osm"]');
  await page.waitForFunction(() => document.querySelectorAll('.leaflet-tile-loaded').length > 0, null, { timeout: 15000 });
  check('tiles load from tile.openstreetmap.org only after opt-in', tiles.length > 0 && tiles.every((u) => /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(u)), `${tiles.length} tiles, e.g. ${tiles[0]}`);
  check('attribution to OpenStreetMap is shown', /OpenStreetMap/.test(await page.textContent('.leaflet-control-attribution')) && (await page.locator('.leaflet-control-attribution a[href="https://www.openstreetmap.org/copyright"]').count()) === 1);
  check('nothing else was requested', other.length === 0, other.join(', '));
  // an author who disables OSM gets no option and a CSP without the tile host
  const ds = await readDataset([{ name: 'p.geojson', bytes: readFileSync(resolve(root, 'examples/places.geojson')) }]);
  const noOsm = buildMapHtml(ds, { ...DEFAULT_SETTINGS, osm: false, labelField: 'name', popupFields: ['name'] });
  writeFileSync(join(tmp, 'noosm.html'), noOsm.html);
  await page.goto(pathToFileURL(join(tmp, 'noosm.html')).href);
  await page.waitForSelector('#mb[data-ready="1"]');
  await page.click('button[aria-label="Background map"]');
  check('OSM option is absent when the author turned it off', (await page.locator('#mb-base input[value="osm"]').count()) === 0);
  await ctx.close();
});

// D. XSS probes in the generated file
await section('xss', async () => {
  const NASTY = ['<script>window.__pwned=1</script>', '</script><script>window.__pwned=2</script>', '"><img src=x onerror="window.__pwned=3">', '<svg onload=window.__pwned=4>', "javascript:window.__pwned=5"];
  const fc = { type: 'FeatureCollection', features: NASTY.map((v, i) => ({ type: 'Feature', properties: { name: v, note: v, link: i === 4 ? v : 'https://example.org/' }, geometry: { type: 'Point', coordinates: [30 + i * 0.001, 40] } })) };
  const ds = await readDataset([{ name: 'x.geojson', bytes: bytes(JSON.stringify(fc)) }]);
  const r = buildMapHtml(ds, { ...DEFAULT_SETTINGS, title: NASTY[0], description: NASTY[2], source: NASTY[3], labelField: 'name', popupFields: ['name', 'note', 'link'], includeFields: [], styleMode: 'category', styleField: 'name' });
  const f = join(tmp, 'xss.html');
  writeFileSync(f, r.html);
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: 'en-US' });
  const page = await ctx.newPage();
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  const popups = [];
  ctx.on('page', (p) => popups.push(p.url()));
  await page.goto(pathToFileURL(f).href);
  await page.waitForSelector('#mb[data-ready="1"]');
  // open each popup by clicking the marker
  for (let i = 0; i < NASTY.length; i++) {
    const pt = await page.evaluate(([lat, lng]) => { const m = window.__mapbrief.map; m.setView([lat, lng], 17, { animate: false }); const p = m.latLngToContainerPoint([lat, lng]); return { x: p.x, y: p.y }; }, [40, 30 + i * 0.001]);
    await page.waitForTimeout(400);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForFunction((want) => document.querySelector('.leaflet-popup .mb-pop h3')?.textContent === want, NASTY[i], { timeout: 5000 }).catch(() => {});
    const text = await page.textContent('.leaflet-popup .mb-pop h3');
    check(`popup ${i + 1} shows the hostile value as plain text`, text === NASTY[i], text.slice(0, 50));
  }
  const dom = await page.evaluate(() => ({
    pwned: window.__pwned,
    imgs: document.querySelectorAll('img[src="x"]').length,
    svgs: document.querySelectorAll('svg[onload]').length,
    scripts: document.querySelectorAll('script').length,
    title: document.querySelector('#mb-head h1').textContent,
    jsLink: [...document.querySelectorAll('a')].some((a) => /^javascript:/i.test(a.getAttribute('href') || '')),
    docTitle: document.title,
  }));
  check('XSS: no script ran, nothing injected, no javascript: links', dom.pwned === undefined && dom.imgs === 0 && dom.svgs === 0 && dom.scripts === 2 && !dom.jsLink && dialogs.length === 0, JSON.stringify(dom));
  check('XSS: hostile title is text in the header and the tab title', dom.title === NASTY[0] && dom.docTitle === NASTY[0]);
  await ctx.close();
});

// E. mobile
await section('mobile', async () => {
  const dev = devices['Pixel 7'] ?? devices['Pixel 5'];
  const ctx = await browser.newContext({ ...dev, locale: 'en-US', offline: true });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(exampleHtml).href);
  await page.waitForSelector('#mb[data-ready="1"]');
  await page.waitForTimeout(500);
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, legendOpen: document.getElementById('mb-legend').open, zoomCtl: getComputedStyle(document.querySelector('.leaflet-control-zoom')).display, fs: !!document.querySelector('button[aria-label="Full screen"]') }));
  check('mobile: no horizontal overflow', m.sw <= m.iw, `${m.sw} <= ${m.iw}`);
  check('mobile: legend starts collapsed, zoom buttons hidden (pinch instead)', !m.legendOpen && m.zoomCtl === 'none');
  const box = await page.locator('.mb-tools .mb-btn').first().boundingBox();
  check('mobile: tool buttons are at least 44px', box.width >= 44 && box.height >= 44, `${box.width}x${box.height}`);
  // tap a country polygon (Germany) -> popup
  const pt = await page.evaluate(() => { const map = window.__mapbrief.map; map.setView([51, 10], 5, { animate: false }); const p = map.latLngToContainerPoint([51, 10]); return { x: p.x, y: p.y }; });
  await page.waitForTimeout(200);
  await page.touchscreen.tap(pt.x, pt.y);
  await page.waitForSelector('.leaflet-popup .mb-pop');
  check('mobile: tapping a polygon opens its popup', /Germany|Almanya/.test(await page.textContent('.leaflet-popup .mb-pop')));
  const popBox = await page.locator('.leaflet-popup').boundingBox();
  const vw = page.viewportSize();
  check('mobile: popup fits inside the screen', popBox.x >= 0 && popBox.x + popBox.width <= vw.width + 1 && popBox.y >= 0, JSON.stringify({ x: popBox.x, w: popBox.width, vw: vw.width }));
  await page.tap('#mb-legend summary');
  check('mobile: legend opens on tap', await page.evaluate(() => document.getElementById('mb-legend').open));
  await page.fill('.mb-search input', 'fran');
  await page.waitForSelector('.mb-res button');
  await page.tap('.mb-res button');
  await page.waitForFunction(() => /Fran/.test(document.querySelector('.leaflet-popup .mb-pop h3')?.textContent || ''));
  check('mobile: search then tap flies to the result and opens its popup', true);
  await page.screenshot({ path: join(tmp, 'viewer-mobile.png') });
  await ctx.close();

  // producer on a phone
  const ctx2 = await browser.newContext({ ...dev, locale: 'en-US' });
  const p2 = await ctx2.newPage();
  await p2.goto(base);
  await p2.tap('[data-example="europe.geojson"]');
  await p2.waitForSelector('#work:not([hidden])');
  const o = await p2.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, tabs: getComputedStyle(document.querySelector('.tabs')).display }));
  check('mobile producer: no horizontal overflow and tabs visible', o.sw <= o.iw && o.tabs !== 'none', JSON.stringify(o));
  await p2.tap('#tabPrev');
  const frame = p2.frames().find((f) => f !== p2.mainFrame());
  await frame.waitForSelector('#mb[data-ready="1"]', { timeout: 20000 });
  check('mobile producer: preview tab shows the map', await p2.isVisible('#frame'));
  await p2.screenshot({ path: join(tmp, 'producer-mobile.png') });
  await ctx2.close();
});

// F. large input: warnings (60k points, long text so the output is large too)
await section('large', async () => {
  const lines = ['id,name,note,note2,lat,lon'];
  const rnd = () => Array.from({ length: 28 }, () => Math.random().toString(36).slice(2, 12)).join('');
  for (let i = 0; i < 60000; i++) lines.push(`${i},Point ${i},${rnd()},${rnd()},${(39 + (i % 300) / 100).toFixed(5)},${(30 + Math.floor(i / 300) / 100).toFixed(5)}`);
  const f = join(tmp, 'large.csv');
  writeFileSync(f, lines.join('\n'));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(base);
  const t0 = Date.now();
  await page.setInputFiles('#file', f);
  await page.waitForSelector('#work:not([hidden])', { timeout: 90000 });
  await page.waitForSelector('#warns .alert[data-code="features"]', { timeout: 90000 });
  const lvl = await page.getAttribute('#warns .alert[data-code="features"]', 'data-level');
  check('large input: many-features warning is shown', lvl === 'warn', `60000 features, level ${lvl}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check('large input: size warning is shown (file over 15 MB)', (await page.locator('#warns .alert[data-code="size"]').count()) === 1, await page.textContent('#sizeVal'));
  check('large input: the long columns were not selected silently beyond the safe default', (await page.evaluate(() => window.__mapbriefApp.built.cols.length)) <= 6);
  check('large input: preview is paused instead of freezing the tab', await page.isVisible('#frameOff'));
  // reduce: untick the long column and lower decimals -> warning goes away
  await page.evaluate(() => { const a = window.__mapbriefApp; for (const c of ['note', 'note2']) { a.popup.delete(c); a.include.delete(c); } });
  await page.selectOption('#compress', 'true');
  await page.waitForFunction(() => window.__mapbriefApp.built && window.__mapbriefApp.built.bytes < 8 * 1024 * 1024, null, { timeout: 90000 });
  check('large input: unticking the long columns brings the file down and the warning goes away', (await page.locator('#warns .alert[data-code="size"]').count()) === 0, await page.textContent('#sizeVal'));
  await ctx.close();
});

// G. geolocation and fullscreen on file:// (honest report of what the browser does)
await section('geolocation', async () => {
  for (const grant of [true, false]) {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: 'en-US', geolocation: { latitude: 41.0, longitude: 29.0, accuracy: 25 }, permissions: grant ? ['geolocation'] : [] });
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(exampleHtml).href);
    await page.waitForSelector('#mb[data-ready="1"]');
    const secure = await page.evaluate(() => ({ secure: window.isSecureContext, geo: !!navigator.geolocation }));
    await page.click('button[aria-label="My location"]');
    await page.waitForFunction(() => document.querySelectorAll('.leaflet-interactive').length > 0 && !!document.querySelector('#mb-toast.mb-hidden') || !document.querySelector('#mb-toast.mb-hidden') && /not available/i.test(document.getElementById('mb-toast').textContent), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const outcome = await page.evaluate(() => ({ toast: document.getElementById('mb-toast').className.includes('mb-hidden') ? '' : document.getElementById('mb-toast').textContent, zoom: window.__mapbrief.map.getZoom(), center: window.__mapbrief.map.getCenter() }));
    info(`geolocation on file:// (permission ${grant ? 'granted' : 'denied'})`, `isSecureContext=${secure.secure}, api=${secure.geo}, zoom=${outcome.zoom}, center=${outcome.center.lat.toFixed(2)},${outcome.center.lng.toFixed(2)}, toast="${outcome.toast.slice(0, 60)}"`);
    if (grant) check('locate: with permission the map moves to the position', Math.abs(outcome.center.lat - 41.0) < 0.05 && outcome.zoom >= 15);
    else check('locate: without permission the user gets an explanation', /not available/i.test(outcome.toast));
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: 'en-US' });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(exampleHtml).href);
  await page.waitForSelector('#mb[data-ready="1"]');
  const has = await page.locator('button[aria-label="Full screen"]').count();
  let fs = null;
  if (has) {
    await page.click('button[aria-label="Full screen"]');
    await page.waitForTimeout(500);
    fs = await page.evaluate(() => !!document.fullscreenElement);
  }
  check('fullscreen button works where the browser supports it', has === 1 && fs === true, `button=${has}, fullscreenElement=${fs}`);
  await ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------
// PWA: installable manifest, offline after the first visit, files from the Android share sheet (share_target)
await section('pwa', async () => {
  const ctx = await browser.newContext({ locale: 'en-US' });
  const page = await ctx.newPage();
  await page.goto(base);
  const m = await page.evaluate(async () => (await fetch('./manifest.webmanifest')).json());
  check('pwa: manifest has name, standalone display and 192/512 icons',
    m.name === 'mapbrief' && m.display === 'standalone' && ['192x192', '512x512'].every((s) => m.icons.some((i) => i.sizes === s)));
  check('pwa: manifest declares a file share_target', m.share_target?.method === 'POST' && m.share_target.params.files[0].accept.includes('.kml'));
  const sw = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const name = keys.find((k) => k.startsWith('mapbrief-') && k !== 'mapbrief-share');
    return { name, cached: name ? (await (await caches.open(name)).keys()).length : 0 };
  });
  check('pwa: service worker precaches the app', sw.name && sw.cached > 5, `${sw.cached} files`);
  await page.reload();
  const shared = await page.evaluate(async () => {
    const fd = new FormData();
    const gj = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'A' }, geometry: { type: 'Point', coordinates: [29, 41] } }] });
    fd.append('files', new File([gj], 'shared.geojson', { type: 'application/geo+json' }));
    const res = await fetch('./share-target', { method: 'POST', body: fd });
    return res.url;
  });
  check('pwa: share_target POST redirects to ?shared=1', shared.endsWith('/?shared=1'), shared);
  await page.goto(new URL('./?shared=1', base).href);
  await page.waitForFunction(() => document.getElementById('fileName').textContent === 'shared.geojson', null, { timeout: 15000 });
  const after = await page.evaluate(async () => ({ url: location.search, left: (await (await caches.open('mapbrief-share')).keys()).length }));
  check('pwa: the shared file opens and its temporary copy is deleted', after.url === '' && after.left === 0, JSON.stringify(after));
  await ctx.setOffline(true);
  await page.goto(base);
  const offline = await page.evaluate(() => document.querySelector('h1')?.textContent || '');
  check('pwa: the app opens offline after the first visit', offline.length > 0, offline);
  await ctx.close();
});

await browser.close();
server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Artifacts in ${tmp}`);
if (!failed.length) {
  // keep screenshots for the shots script only when asked
  if (process.env.E2E_KEEP !== '1') rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed.length ? 1 : 0);
