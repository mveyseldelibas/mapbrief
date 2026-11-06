// Column profiling: types, samples and a heuristic personal-data check. The check is a hint, never a guarantee.

const fold = (s) =>
  String(s)
    .replace(/İ/g, 'i').replace(/ı/g, 'i').replace(/Ş/g, 's').replace(/ş/g, 's').replace(/Ğ/g, 'g').replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u').replace(/ü/g, 'u').replace(/Ö/g, 'o').replace(/ö/g, 'o').replace(/Ç/g, 'c').replace(/ç/g, 'c')
    .toLowerCase();

/** Whole-token matches (after splitting on non-alphanumerics and camelCase). */
const PII_TOKENS = new Set([
  'tc', 'tckn', 'tcno', 'kimlik', 'ssn', 'passport', 'pasaport', 'iban',
  'email', 'eposta', 'mail', 'phone', 'telefon', 'tel', 'gsm', 'cep', 'mobile', 'fax',
  'address', 'adres', 'surname', 'soyad', 'soyadi', 'lastname', 'firstname', 'fullname', 'adsoyad',
  'dogum', 'birth', 'birthday', 'birthdate', 'dob', 'salary', 'maas',
  'plaka', 'plate', 'owner', 'sahip', 'malik', 'customer', 'musteri', 'patient', 'hasta', 'username', 'kullanici',
]);
/** Substring matches on the joined, folded column name. */
const PII_JOINED = ['adsoyad', 'adisoyadi', 'adisoyad', 'tcno', 'tckn', 'fullname', 'firstname', 'lastname', 'birthdate', 'dogumtarihi', 'kimlikno', 'telefon', 'eposta', 'emailaddress'];

export function piiByName(name) {
  const spaced = String(name).replace(/([a-z])([A-Z])/g, '$1 $2');
  const tokens = fold(spaced).split(/[^a-z0-9]+/).filter(Boolean);
  const hit = tokens.find((t) => PII_TOKENS.has(t));
  if (hit) return hit;
  const joined = fold(name).replace(/[^a-z0-9]/g, '');
  return PII_JOINED.find((j) => joined.includes(j)) ?? null;
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[A-Za-z]{2,}$/;
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const PHONE = /^(?:\+\d{1,3}[\s.-]?)?(?:\(?0?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{2}[\s.-]?\d{2}$/;

/** Turkish national ID number checksum (11 digits). */
export function isTckn(v) {
  const s = String(v).trim();
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = s.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  if ((((odd * 7 - even) % 10) + 10) % 10 !== d[9]) return false;
  return d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

export function piiByValue(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isInteger(v) && isTckn(v) ? 'national-id' : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (EMAIL.test(s)) return 'email';
  if (isTckn(s)) return 'national-id';
  if (IBAN.test(s.replace(/\s+/g, '')) && s.replace(/\s+/g, '').length >= 15) return 'iban';
  if (IPV4.test(s)) return 'ip';
  if (PHONE.test(s) && /[+\s().-]|^0/.test(s)) return 'phone';
  return null;
}

/**
 * @param {{properties:Record<string, any>}[]} features
 * @returns {{name:string, kind:'number'|'string'|'boolean'|'mixed'|'empty', nonNull:number, unique:number, uniqueCapped:boolean, samples:string[], maxLen:number, pii:string[], numMin?:number, numMax?:number}[]}
 */
export function profileFields(features) {
  const order = [];
  const info = new Map();
  const CAP = 500;
  const total = features.length;
  const stepLimit = 5000;
  const step = Math.max(1, Math.floor(total / stepLimit));
  for (let n = 0; n < total; n++) {
    const props = features[n].properties || {};
    for (const k of Object.keys(props)) {
      let f = info.get(k);
      if (!f) {
        f = { name: k, num: 0, str: 0, bool: 0, nonNull: 0, set: new Set(), capped: false, samples: [], maxLen: 0, pii: new Map(), nmin: Infinity, nmax: -Infinity, checked: 0 };
        info.set(k, f);
        order.push(k);
      }
      const v = props[k];
      if (v === null || v === '' || v === undefined) continue;
      f.nonNull++;
      if (typeof v === 'number') { f.num++; if (v < f.nmin) f.nmin = v; if (v > f.nmax) f.nmax = v; }
      else if (typeof v === 'boolean') f.bool++;
      else f.str++;
      const sv = String(v);
      if (sv.length > f.maxLen) f.maxLen = sv.length;
      if (!f.capped) {
        f.set.add(sv);
        if (f.set.size > CAP) f.capped = true;
      }
      if (f.samples.length < 3 && !f.samples.includes(sv)) f.samples.push(sv.length > 40 ? sv.slice(0, 37) + '…' : sv);
      if (n % step === 0) {
        f.checked++;
        const hit = piiByValue(v);
        if (hit) f.pii.set(hit, (f.pii.get(hit) || 0) + 1);
      }
    }
  }
  return order.map((k) => {
    const f = info.get(k);
    const kind = f.nonNull === 0 ? 'empty' : f.num === f.nonNull ? 'number' : f.bool === f.nonNull ? 'boolean' : f.str === f.nonNull ? 'string' : 'mixed';
    const pii = [];
    const byName = piiByName(k);
    if (byName) pii.push(`name:${byName}`);
    for (const [kindName, count] of f.pii) if (count >= 3 || count / Math.max(1, f.checked) >= 0.2) pii.push(kindName);
    return {
      name: k, kind, nonNull: f.nonNull, unique: f.set.size, uniqueCapped: f.capped, samples: f.samples, maxLen: f.maxLen, pii,
      ...(kind === 'number' ? { numMin: f.nmin, numMax: f.nmax } : {}),
    };
  });
}

/** Best guess for the "label" column. */
export function suggestLabelField(fields) {
  const pref = /^(name|ad|adi|isim|title|label|baslik|nameascii|name_en|ad_soyad)$/i;
  const byName = fields.find((f) => f.kind === 'string' && pref.test(f.name) && f.pii.every((p) => !p.startsWith('name:')));
  if (byName) return byName.name;
  const cand = fields.filter((f) => f.kind === 'string' && f.pii.length === 0 && f.unique > 1);
  cand.sort((a, b) => b.unique - a.unique);
  return cand[0]?.name ?? null;
}

/**
 * Safe starting selection: a label column plus up to `max` ordinary columns.
 * Columns that look like personal data, empty columns, coordinate columns of a CSV and very long texts are left out.
 * @param {{fieldProfile:object[], tabular?:{guess?:object}|null}} dataset
 */
export function defaultColumns(dataset, max = 6) {
  const g = dataset.tabular?.guess;
  const coord = new Set(g && g.kind === 'latlon' ? [g.lat, g.lon] : []);
  const ok = dataset.fieldProfile.filter((f) => f.kind !== 'empty' && f.pii.length === 0 && !coord.has(f.name) && f.maxLen <= 300);
  const label = suggestLabelField(dataset.fieldProfile);
  const chosen = [];
  if (label) chosen.push(label);
  for (const f of ok) if (chosen.length < max && !chosen.includes(f.name)) chosen.push(f.name);
  return { labelField: label, popupFields: chosen, includeFields: chosen };
}
