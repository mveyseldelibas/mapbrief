// Render the app icons (PNG) from the same SVG logo the page uses, with the system Edge or Chrome via playwright-core.
//   node scripts/make-icons.mjs            (E2E_CHANNEL=chrome to use Chrome)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { root } from './lib.mjs';

const out = resolve(root, 'public/icons');
mkdirSync(out, { recursive: true });
const pin = (fill) => `<path d="M16 6a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7z" fill="#fff"/><circle cx="16" cy="13" r="2.6" fill="${fill}"/>`;
const blue = '#1a6fd4';
// "any": rounded tile; "maskable": full bleed with the pin inside the 80% safe zone
const svg = {
  any: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${blue}"/>${pin(blue)}</svg>`,
  maskable: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${blue}"/><g transform="translate(16 16) scale(0.72) translate(-16 -16)">${pin(blue)}</g></svg>`,
};
const jobs = [['icon-192.png', 'any', 192], ['icon-512.png', 'any', 512], ['maskable-512.png', 'maskable', 512], ['apple-touch-icon.png', 'maskable', 180]];
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'msedge', headless: true });
for (const [name, kind, size] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg[kind].replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: resolve(out, name), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
  console.log(name);
}
await browser.close();
