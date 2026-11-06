import { describe, expect, it } from 'vitest';
import proj4 from 'proj4';
import { sniffFormat, classifyZip, groupFiles } from '../src/core/formats.js';
import { detectDelimiter, parseCsv } from '../src/core/csv.js';
import { detectCoordColumns, parseCoord } from '../src/core/coords.js';
import { optimizeGeometry, boundsOf, ringArea } from '../src/core/geom.js';
import { parseWkt, parseWkb } from '../src/core/wkb.js';
import { resolveCrs, parseCrsInput, makeToLonLat, defForEpsg } from '../src/core/crs.js';
import { piiByName, piiByValue, isTckn, profileFields, suggestLabelField } from '../src/core/profile.js';
import { htmlToText } from '../src/core/text.js';
import { cpgToEncoding } from '../src/core/dbf.js';
import { geometryToWkb } from './support/wkb.ts';
import { knownPrjWkt } from './support/crs.ts';

describe('formats', () => {
  it('sniffs by magic bytes and extension', () => {
    expect(sniffFormat('a.bin', new TextEncoder().encode('SQLite format 3\0'))).toBe('gpkg');
    expect(sniffFormat('a.zip', Uint8Array.from([0x50, 0x4b, 3, 4]))).toBe('zip');
    expect(sniffFormat('a.kmz', Uint8Array.from([0x50, 0x4b, 3, 4]))).toBe('kmz');
    expect(sniffFormat('a.fgb', Uint8Array.from([0x66, 0x67, 0x62, 3]))).toBe('fgb');
    expect(sniffFormat('A.GEOJSON')).toBe('geojson');
    expect(sniffFormat('noext', new TextEncoder().encode('{"type":"Point"}'))).toBe('geojson');
    expect(sniffFormat('x', new TextEncoder().encode('<?xml?><gpx>'))).toBe('gpx');
    expect(sniffFormat('x.bin')).toBe('unknown');
  });
  it('classifies zips and groups shapefile parts', () => {
    expect(classifyZip(['a/b.shp', 'a/b.dbf'])).toBe('shapefile');
    expect(classifyZip(['__MACOSX/x.shp'])).toBe('unknown');
    const g = groupFiles([{ name: 'a.shp' }, { name: 'a.dbf' }, { name: 'a.prj' }, { name: 'b.csv' }, { name: 'orphan.prj' }]);
    expect(g.map((x) => x.kind + ':' + x.files.length)).toEqual(['shapefile:3', 'single:1']);
  });
});

describe('csv and coordinates', () => {
  it('detects delimiters and quoted newlines', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    const r = parseCsv('a,b\n"x\ny","he said ""hi"""\n');
    expect(r.records[0]).toEqual({ a: 'x\ny', b: 'he said "hi"' });
  });
  it('de-duplicates and fills header names', () => {
    expect(parseCsv('a,a,\n1,2,3').headers).toEqual(['a', 'a_2', 'col_3']);
  });
  it('guesses coordinate columns in English and Turkish', () => {
    expect(detectCoordColumns(['id', 'Latitude', 'Longitude'])).toMatchObject({ kind: 'latlon', lat: 'Latitude', lon: 'Longitude' });
    expect(detectCoordColumns(['ad', 'ENLEM', 'BOYLAM'])).toMatchObject({ kind: 'latlon' });
    expect(detectCoordColumns(['a', 'b'])).toBeNull();
    expect(detectCoordColumns(['x', 'y'], [{ x: 'a', y: 'b' }])).toBeNull();
    expect(parseCoord('39,93')).toBeCloseTo(39.93);
    expect(parseCoord('')).toBeNaN();
  });
});

describe('geometry optimisation', () => {
  it('rounds, removes repeated vertices and keeps valid polygons', () => {
    const g = optimizeGeometry({ type: 'Polygon', coordinates: [[[0, 0], [0.000001, 0.000001], [1, 0], [1, 1], [0, 1], [0, 0]]] }, 3);
    expect(g.coordinates[0]).toHaveLength(5);
    expect(g.coordinates[0][0]).toEqual(g.coordinates[0][4]);
  });
  it('drops collapsed rings and lines', () => {
    expect(optimizeGeometry({ type: 'Polygon', coordinates: [[[0, 0], [0.0001, 0], [0, 0.0001], [0, 0]]] }, 2)).toBeNull();
    expect(optimizeGeometry({ type: 'LineString', coordinates: [[1, 1], [1.0001, 1.0001]] }, 2)).toBeNull();
    expect(optimizeGeometry({ type: 'MultiPoint', coordinates: [[1, 1], [1.0001, 1]] }, 2)).toEqual({ type: 'Point', coordinates: [1, 1] });
  });
  it('simplifies within the tolerance and never removes the end points', () => {
    const line = { type: 'LineString', coordinates: Array.from({ length: 101 }, (_, i) => [30 + i * 0.001, 40 + (i % 2) * 0.00001]) };
    const s = optimizeGeometry(line, 6, 5);
    expect(s.coordinates.length).toBeLessThan(10);
    expect(s.coordinates[0]).toEqual([30, 40]);
    expect(s.coordinates.at(-1)).toEqual([30.1, 40]);
  });
  it('keeps polygon topology sane under strong simplification', () => {
    const circle = { type: 'Polygon', coordinates: [Array.from({ length: 361 }, (_, i) => [30 + 0.1 * Math.cos((i * Math.PI) / 180), 40 + 0.1 * Math.sin((i * Math.PI) / 180)])] };
    const s = optimizeGeometry(circle, 6, 200);
    expect(s.coordinates[0].length).toBeGreaterThanOrEqual(4);
    expect(s.coordinates[0].length).toBeLessThan(60);
    expect(Math.abs(ringArea(s.coordinates[0]))).toBeGreaterThan(Math.abs(ringArea(circle.coordinates[0])) * 0.9);
  });
  it('computes bounds ignoring non-finite values', () => {
    expect(boundsOf([{ geometry: { type: 'LineString', coordinates: [[1, 2], [3, 4]] } }, { geometry: null }])).toEqual([1, 2, 3, 4]);
  });
});

describe('WKT / WKB', () => {
  it('parses WKT variants', () => {
    expect(parseWkt('POINT (1 2)')).toEqual({ type: 'Point', coordinates: [1, 2] });
    expect(parseWkt('POINT Z (1 2 3)')).toEqual({ type: 'Point', coordinates: [1, 2] });
    expect(parseWkt('SRID=4326;LINESTRING(0 0, 1 1.5e0)')).toEqual({ type: 'LineString', coordinates: [[0, 0], [1, 1.5]] });
    expect(parseWkt('MULTIPOLYGON(((0 0,1 0,1 1,0 0)),((5 5,6 5,6 6,5 5)))').coordinates).toHaveLength(2);
    expect(parseWkt('MULTIPOINT((1 2),(3 4))').coordinates).toEqual([[1, 2], [3, 4]]);
    expect(parseWkt('POINT EMPTY')).toBeNull();
    expect(() => parseWkt('BOGUS (1 2)')).toThrow();
  });
  it('round-trips WKB written by the exporter', () => {
    const polys = { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[5, 5], [6, 5], [6, 6], [5, 5]]]] };
    expect(parseWkb(geometryToWkb(polys))).toEqual(polys);
    const line = { type: 'LineString', coordinates: [[1, 2], [3, 4]] };
    expect(parseWkb(geometryToWkb(line))).toEqual(line);
  });
});

describe('CRS', () => {
  it('parses EPSG references', () => {
    expect(parseCrsInput('4326')).toBe('EPSG:4326');
    expect(parseCrsInput('urn:ogc:def:crs:EPSG::3857')).toBe('EPSG:3857');
    expect(parseCrsInput('urn:ogc:def:crs:OGC:1.3:CRS84')).toBe('EPSG:4326');
    expect(parseCrsInput('hello')).toBeNull();
  });
  it('knows UTM, Web Mercator and the Turkish TM zones, and refuses unknown codes honestly', () => {
    const utm = makeToLonLat(defForEpsg('EPSG:32635'));
    const xy = proj4('EPSG:4326', defForEpsg(32635), [27.5, 38.5]);
    const back = utm(xy);
    expect(back[0]).toBeCloseTo(27.5, 7);
    expect(back[1]).toBeCloseTo(38.5, 7);
    // EPSG:3857 reference value: lon 30 -> x 3339584.72
    expect(proj4('EPSG:4326', defForEpsg(3857), [30, 0])[0]).toBeCloseTo(3339584.72, 1);
    // TM30: central meridian 30E has easting 500000
    expect(proj4('EPSG:4326', defForEpsg(5254), [30, 40])[0]).toBeCloseTo(500000, 3);
    expect(resolveCrs('EPSG:99999').def).toBeNull();
    expect(resolveCrs('EPSG:99999').note).toMatch(/not built in/);
  });
  it('understands a .prj WKT of a projected CRS and a geographic one', () => {
    const r = resolveCrs(knownPrjWkt('EPSG:5254'));
    expect(r.def).toBeTruthy();
    expect(r.isWgs84).toBe(false);
    expect(resolveCrs(knownPrjWkt('EPSG:4326')).isWgs84).toBe(true);
    expect(resolveCrs('GEOGCS["GCS_European_1950",DATUM["D_European_1950",SPHEROID["International_1924",6378388,297]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]]').note).toMatch(/different datum/);
  });
});

describe('personal data hints', () => {
  it('flags column names and values', () => {
    expect(piiByName('E-posta')).toBeTruthy();
    expect(piiByName('TCKN')).toBeTruthy();
    expect(piiByName('AdSoyad')).toBeTruthy();
    expect(piiByName('owner_name')).toBeTruthy();
    expect(piiByName('hotel_name')).toBeNull();
    expect(piiByName('name')).toBeNull();
    expect(piiByValue('a.b@c.org')).toBe('email');
    expect(piiByValue('TR330006100519786457841326')).toBe('iban');
    expect(piiByValue('0532 123 45 67')).toBe('phone');
    expect(piiByValue('192.168.0.12')).toBe('ip');
    expect(piiByValue(1234567890)).toBeNull();
    expect(piiByValue('hello')).toBeNull();
  });
  it('validates the national ID checksum', () => {
    expect(isTckn('10000000146')).toBe(true);
    expect(isTckn('10000000147')).toBe(false);
    expect(isTckn('01234567890')).toBe(false);
  });
  it('profiles columns and suggests a label column', () => {
    const feats = Array.from({ length: 6 }, (_, i) => ({ properties: { name: 'N' + i, pop: i * 10, flag: i % 2 === 0, mail: `a${i}@x.org`, empty: null } }));
    const p = profileFields(feats);
    expect(p.find((f) => f.name === 'pop')).toMatchObject({ kind: 'number', numMin: 0, numMax: 50 });
    expect(p.find((f) => f.name === 'flag').kind).toBe('boolean');
    expect(p.find((f) => f.name === 'empty').kind).toBe('empty');
    expect(p.find((f) => f.name === 'mail').pii).toContain('email');
    expect(suggestLabelField(p)).toBe('name');
  });
});

describe('text helpers', () => {
  it('turns HTML descriptions into plain text', () => {
    expect(htmlToText('<p>Hi<br/>there &amp; <b>you</b></p><script>x</script>')).toBe('Hi\nthere & you\nx');
    expect(htmlToText('plain')).toBe('plain');
  });
  it('maps code pages', () => {
    expect(cpgToEncoding('1254')).toBe('windows-1254');
    expect(cpgToEncoding('UTF-8')).toBe('utf-8');
    expect(cpgToEncoding('ISO-8859-9')).toBe('iso-8859-9');
    expect(cpgToEncoding('weird')).toBeNull();
  });
});
