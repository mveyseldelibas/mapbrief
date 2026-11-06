// DBF (shapefile attribute table) reader with legacy code page handling.
// Encoding rules adapted from DropGeo (MIT, same author): .cpg first, then valid UTF-8, then the language-driver byte.

const LDID = {
  0x01: 'ibm437', 0x02: 'ibm850', 0x03: 'windows-1252', 0x57: 'windows-1252', 0x58: 'windows-1252', 0x59: 'windows-1252',
  0x4d: 'gbk', 0x4e: 'euc-kr', 0x4f: 'big5', 0x7a: 'gbk', 0x7b: 'shift_jis', 0x7c: 'euc-kr',
  0xc8: 'windows-1250', 0xc9: 'windows-1251', 0xca: 'windows-1254', 0xcb: 'windows-1253', 0x64: 'ibm852', 0x65: 'ibm866', 0x26: 'ibm866',
};

/** Map the text of a .cpg ("UTF-8", "1254", "CP1252", "ISO-8859-9") to a TextDecoder label, or null. */
export function cpgToEncoding(cpg) {
  const s = String(cpg).trim().toLowerCase().replace(/^"|"$/g, '');
  if (!s) return null;
  if (/^utf-?8$/.test(s)) return 'utf-8';
  if (/^\d{3,5}$/.test(s)) {
    const n = Number(s);
    if (n >= 1250 && n <= 1258) return `windows-${n}`;
    if (n === 65001) return 'utf-8';
    if (n === 437) return 'ibm437';
    if (n === 850) return 'ibm850';
    if (n === 936) return 'gbk';
    if (n === 950) return 'big5';
    if (n === 932) return 'shift_jis';
    if (n === 949) return 'euc-kr';
    if (n === 28599) return 'iso-8859-9';
    return null;
  }
  const m = /^(?:cp|windows-?)(\d{3,4})$/.exec(s);
  if (m) return cpgToEncoding(m[1]);
  if (/^(iso-?8859-\d+|latin-?\d)$/.test(s)) return s.replace(/^iso8859/, 'iso-8859').replace(/^latin-?1$/, 'iso-8859-1');
  if (/^(ascii|us-ascii)$/.test(s)) return 'windows-1252';
  return null;
}

/** @returns {{fields:{name:string,type:string,length:number,decimals:number,offset:number}[], count:number, headerLen:number, recLen:number, ldid:number}|null} */
export function parseDbfHeader(b) {
  if (b.length < 33) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = v.getUint32(4, true);
  const headerLen = v.getUint16(8, true);
  const recLen = v.getUint16(10, true);
  const fields = [];
  let off = 1;
  for (let p = 32; p + 32 <= headerLen && b[p] !== 0x0d; p += 32) {
    let end = p;
    while (end < p + 11 && b[end] !== 0) end++;
    fields.push({
      name: new TextDecoder('latin1').decode(b.subarray(p, end)),
      type: String.fromCharCode(b[p + 11]),
      length: b[p + 16],
      decimals: b[p + 17],
      offset: off,
    });
    off += b[p + 16];
  }
  if (headerLen + count * recLen > b.length + 1) return null;
  return { fields, count, headerLen, recLen, ldid: b[29] };
}

function utf8Valid(b, info, charFields) {
  const strict = new TextDecoder('utf-8', { fatal: true });
  const limit = Math.min(info.count, 20000);
  for (let r = 0; r < limit; r++) {
    const base = info.headerLen + r * info.recLen;
    for (const f of charFields) {
      try { strict.decode(b.subarray(base + f.offset, base + f.offset + f.length)); } catch { return false; }
    }
  }
  return true;
}

/**
 * Read all rows. Field names are decoded with the same encoding as values (names are normally ASCII).
 * @param {Uint8Array} b
 * @param {{cpg?:string|null, encoding?:string, fallback?:string}} [opts]
 * @returns {{rows:(Record<string,any>|null)[], fields:string[], encoding:string}} deleted records are `null`
 */
export function readDbf(b, opts = {}) {
  const info = parseDbfHeader(b);
  if (!info) throw new Error('Unreadable .dbf attribute table');
  const charFields = info.fields.filter((f) => f.type === 'C');
  let encoding = opts.encoding?.toLowerCase();
  if (!encoding) {
    const fromCpg = opts.cpg ? cpgToEncoding(opts.cpg) : null;
    if (fromCpg && fromCpg !== 'utf-8') encoding = fromCpg;
    else if (utf8Valid(b, info, charFields)) encoding = 'utf-8';
    else encoding = LDID[info.ldid] ?? opts.fallback ?? 'windows-1252';
  }
  let dec;
  try { dec = new TextDecoder(encoding); } catch { encoding = opts.fallback ?? 'windows-1252'; dec = new TextDecoder(encoding); }
  const names = info.fields.map((f) => dec.decode(new TextEncoder().encode(f.name)).trim() || f.name);
  const rows = new Array(info.count);
  for (let r = 0; r < info.count; r++) {
    const base = info.headerLen + r * info.recLen;
    if (b[base] === 0x2a) { rows[r] = null; continue; }
    const row = {};
    info.fields.forEach((f, k) => {
      const raw = b.subarray(base + f.offset, base + f.offset + f.length);
      let end = raw.length;
      while (end > 0 && (raw[end - 1] === 0x20 || raw[end - 1] === 0)) end--;
      let start = 0;
      let val = null;
      switch (f.type) {
        case 'C': {
          val = dec.decode(raw.subarray(0, end));
          if (val === '') val = null;
          break;
        }
        case 'N': case 'F': {
          const t = new TextDecoder('latin1').decode(raw).trim();
          if (t === '' || /^\*+$/.test(t)) val = null;
          else { const n = Number(t); val = Number.isFinite(n) ? n : null; }
          break;
        }
        case 'L': {
          const c = String.fromCharCode(raw[0] ?? 0x3f).toUpperCase();
          val = 'YT'.includes(c) ? true : 'NF'.includes(c) ? false : null;
          break;
        }
        case 'D': {
          const t = new TextDecoder('latin1').decode(raw).trim();
          val = /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : null;
          break;
        }
        default: // memo, binary etc.: not supported, skip
          start = end;
          val = null;
      }
      row[names[k]] = val;
    });
    rows[r] = row;
  }
  return { rows, fields: names, encoding };
}
