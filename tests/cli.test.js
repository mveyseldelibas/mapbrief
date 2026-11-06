import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bin = resolve('bin/mapbrief.js');
const places = resolve('examples/places.geojson');
const run = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });

describe('command line', () => {
  it('writes one self-contained html file and prints a summary', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'mb-cli-')), 'map.html');
    const r = run(places, '-o', out, '--title', 'CLI test', '--label', 'name', '--popup', 'name,country', '--no-made-with');
    expect(r.status).toBe(0);
    expect(existsSync(out)).toBe(true);
    const html = readFileSync(out, 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('CLI test');
    expect(html).not.toContain('population');
    expect(r.stdout).toMatch(/243 features, 2 column\(s\)/);
    expect(r.stderr).toMatch(/left out of the file on purpose/);
    expect(r.stderr).toMatch(/Reminder/);
  });
  it('lists columns with personal-data hints', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'mb-cli-')), 'p.csv');
    writeFileSync(f, 'name,telefon,lat,lon\nA,0532 123 45 67,40,30\nB,0533 123 45 68,41,31\n');
    const r = run(f, '--list-columns');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/telefon.*may be personal data/);
  });
  it('keeps personal-looking columns out by default and warns when forced in', () => {
    const d = mkdtempSync(join(tmpdir(), 'mb-cli-'));
    const f = join(d, 'p.csv');
    writeFileSync(f, 'name,telefon,lat,lon\nA,0532 123 45 67,40,30\nB,0533 123 45 68,41,31\n');
    const a = run(f, '-o', join(d, 'a.html'));
    expect(readFileSync(join(d, 'a.html'), 'utf8')).not.toContain('0532 123');
    expect(a.status).toBe(0);
    const b = run(f, '-o', join(d, 'b.html'), '--all-columns');
    expect(readFileSync(join(d, 'b.html'), 'utf8')).toContain('0532 123');
    expect(b.stderr).toMatch(/WARNING.*personal data/);
  });
  it('fails with clear messages', () => {
    expect(run('nope.geojson').stderr).toMatch(/file not found/);
    expect(run(places, '--popup', 'missing').stderr).toMatch(/no column named "missing"/);
    expect(run(places, '--decimals', '12').stderr).toMatch(/--decimals/);
    expect(run(places, '--color', 'red').stderr).toMatch(/--color/);
    expect(run('--help').stdout).toMatch(/Usage/);
  });
  it('asks for a CRS when coordinates are not degrees', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'mb-cli-')), 'u.csv');
    writeFileSync(f, 'x,y\n501234,4431321\n502234,4431821\n');
    expect(run(f).stderr).toMatch(/--crs/);
    const ok = run(f, '--crs', 'EPSG:32636', '-o', f.replace('.csv', '.html'));
    expect(ok.status).toBe(0);
  });
});
