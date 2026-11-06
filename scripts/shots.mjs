// Screenshots for the README and frames for the demo GIF/MP4 (scripts/make_demo.py assembles them).
//   npm run build && node scripts/shots.mjs [framesDir]
import { chromium, devices } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, serve } from './lib.mjs';

const frames = resolve(process.argv[2] ?? resolve(root, 'docs/frames'));
const img = resolve(root, 'docs/images');
mkdirSync(frames, { recursive: true });
mkdirSync(img, { recursive: true });
const { server, url } = await serve(resolve(root, 'dist'));
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'msedge', headless: true });
const europe = pathToFileURL(resolve(root, 'examples/output/europe.html')).href;
const places = pathToFileURL(resolve(root, 'examples/output/places.html')).href;

// producer
const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, locale: 'en-US', deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto(url);
await page.screenshot({ path: resolve(frames, 'p1.png') });
await page.click('[data-example="europe.geojson"]');
await page.waitForSelector('#work:not([hidden])');
await page.fill('#title', 'Europe by population');
await page.selectOption('#styleMode', 'graduated');
await page.selectOption('#styleField', 'population');
const f = page.frames().find((x) => x !== page.mainFrame());
await f.waitForSelector('#mb[data-ready="1"]');
await page.waitForTimeout(1200);
await page.screenshot({ path: resolve(frames, 'p2.png') });
await page.screenshot({ path: resolve(img, 'producer.png') });
await page.evaluate(() => document.querySelector('#colTable').scrollIntoView({ block: 'center' }));
await page.waitForTimeout(300);
await page.screenshot({ path: resolve(frames, 'p3.png') });
await ctx.close();

// viewer on desktop
const d = await browser.newContext({ viewport: { width: 1280, height: 760 }, locale: 'en-US', offline: true });
const dp = await d.newPage();
await dp.goto(europe);
await dp.waitForSelector('#mb[data-ready="1"]');
await dp.evaluate(() => { window.__mapbrief.map.setView([50, 12], 4, { animate: false }); });
await dp.waitForTimeout(500);
const pt = await dp.evaluate(() => { const p = window.__mapbrief.map.latLngToContainerPoint([51.2, 10.4]); return { x: p.x, y: p.y }; });
await dp.mouse.click(pt.x, pt.y);
await dp.waitForSelector('.leaflet-popup .mb-pop');
await dp.waitForTimeout(500);
await dp.screenshot({ path: resolve(img, 'viewer-desktop.png') });
await d.close();

// viewer on a phone (offline)
const dev = devices['Pixel 7'];
const m = await browser.newContext({ ...dev, locale: 'en-US', offline: true });
const mp = await m.newPage();
await mp.goto(places);
await mp.waitForSelector('#mb[data-ready="1"]');
await mp.evaluate(() => { window.__mapbrief.map.setView([40, 25], 4, { animate: false }); });
await mp.waitForTimeout(500);
await mp.screenshot({ path: resolve(frames, 'm1.png') });
await mp.fill('.mb-search input', 'ankara');
await mp.waitForSelector('.mb-res button');
await mp.waitForTimeout(300);
await mp.screenshot({ path: resolve(frames, 'm2.png') });
await mp.tap('.mb-res button');
await mp.waitForSelector('.leaflet-popup .mb-pop');
await mp.waitForTimeout(900);
await mp.screenshot({ path: resolve(frames, 'm3.png') });
await mp.screenshot({ path: resolve(img, 'viewer-mobile.png') });
await m.close();

await browser.close();
server.close();
console.log('screenshots and frames written');
