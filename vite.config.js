import { defineConfig } from 'vite';
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, extname, relative } from 'node:path';

const EX = resolve(import.meta.dirname, 'examples');
const MIME = { '.geojson': 'application/geo+json', '.csv': 'text/csv', '.html': 'text/html', '.json': 'application/json' };

// examples/ is served at /examples in dev and copied into dist/examples on build
const examples = () => ({
  name: 'mapbrief-examples',
  configureServer(server) {
    server.middlewares.use('/examples', (req, res, next) => {
      const p = resolve(EX, '.' + decodeURIComponent((req.url || '/').split('?')[0]));
      if (!p.startsWith(EX) || !existsSync(p) || !statSync(p).isFile()) return next();
      res.setHeader('Content-Type', MIME[extname(p)] || 'application/octet-stream');
      res.end(readFileSync(p));
    });
  },
  closeBundle() {
    if (existsSync(EX)) cpSync(EX, resolve(import.meta.dirname, 'dist/examples'), { recursive: true });
  },
});

// dist/sw.js: the service worker with the list of every built file (precached for offline use) and a content hash as
// its version, so a new build replaces the old cache
const serviceWorker = () => ({
  name: 'mapbrief-service-worker',
  closeBundle() {
    const dist = resolve(import.meta.dirname, 'dist');
    if (!existsSync(resolve(dist, 'index.html'))) return;
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const p = resolve(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(relative(dist, p).split('\\').join('/'));
      }
    };
    walk(dist);
    const precache = ['./', ...files.filter((f) => f !== 'sw.js').sort()];
    const hash = createHash('sha256');
    for (const f of precache.slice(1)) hash.update(f).update(readFileSync(resolve(dist, f)));
    const template = readFileSync(resolve(import.meta.dirname, 'src/pwa/sw-template.js'), 'utf8');
    const sw = template.replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
      .replace('__PRECACHE__', JSON.stringify(precache));
    writeFileSync(resolve(dist, 'sw.js'), sw);
  },
});

export default defineConfig({
  base: './',
  plugins: [examples(), serviceWorker()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
