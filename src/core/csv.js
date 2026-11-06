// CSV / TSV parsing (RFC 4180 quoting) with delimiter detection.

export function detectDelimiter(text) {
  const head = text.slice(0, 20000).split(/\r?\n/).filter((l) => l.trim()).slice(0, 8);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = head.map((l) => parseLine(l, d).length);
    const first = counts[0] ?? 0;
    if (first < 2) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = consistent * 1000 + first;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

function parseLine(line, d) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** @returns {string[][]} rows of cells (empty trailing lines dropped) */
export function parseCsvRows(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"' && cur === '') q = true;
    else if (c === delimiter) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      cur = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

/** Parse into objects keyed by (de-duplicated) header names. */
export function parseCsv(text) {
  const delimiter = detectDelimiter(text);
  const rows = parseCsvRows(text, delimiter);
  if (rows.length < 1) return { headers: [], records: [], delimiter };
  const seen = new Map();
  const headers = rows[0].map((h, i) => {
    let name = h.trim() || `col_${i + 1}`;
    const k = name.toLowerCase();
    const c = seen.get(k) ?? 0;
    seen.set(k, c + 1);
    if (c > 0) name = `${name}_${c + 1}`;
    return name;
  });
  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const o = {};
    for (let i = 0; i < headers.length; i++) o[headers[i]] = (cells[i] ?? '').trim();
    records.push(o);
  }
  inferNumbers(headers, records, delimiter);
  return { headers, records, delimiter };
}

const INT = /^-?(0|[1-9]\d{0,14})$/;
const DEC = (comma) => (comma ? /^-?(0|[1-9]\d*)[.,]\d+$/ : /^-?(0|[1-9]\d*)\.\d+$/);

/** Columns whose every non-empty cell is a plain number become numbers. Leading zeros (ids, phone numbers) stay text. */
function inferNumbers(headers, records, delimiter) {
  const dec = DEC(delimiter !== ',');
  for (const h of headers) {
    let seen = 0;
    let ok = true;
    for (const r of records) {
      const v = r[h];
      if (v === '') continue;
      seen++;
      if (!(INT.test(v) || dec.test(v))) { ok = false; break; }
    }
    if (!ok || !seen) continue;
    for (const r of records) r[h] = r[h] === '' ? '' : Number(r[h].replace(',', '.'));
  }
}
