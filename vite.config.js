import { defineConfig } from 'vite';
import { cpSync, existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, extname } from 'node:path';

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

export default defineConfig({
  base: './',
  plugins: [examples()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
