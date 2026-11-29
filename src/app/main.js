// mapbrief web app: read a file in the browser, choose what goes into it, download one self-contained HTML map.
import { readDataset, buildMapHtml, defaultColumns, setSqlJsLoader, DEFAULT_SETTINGS, COMMON_CRS, SUPPORTED_EXTENSIONS } from '../index.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { UI } from './i18n.js';

setSqlJsLoader(async () => {
  const init = (await import('sql.js')).default;
  return init({ locateFile: () => sqlWasmUrl });
});

const $ = (id) => document.getElementById(id);
const MB = 1024 * 1024;

const state = {
  lang: (navigator.language || 'en').toLowerCase().startsWith('tr') ? 'tr' : 'en',
  files: [],
  readOpts: {},
  ds: null,
  s: { ...DEFAULT_SETTINGS },
  include: new Set(),
  popup: new Set(),
  built: null,
  timer: 0,
  previewPaused: false,
};

const t = (k, vars) => {
  let s = UI[state.lang][k] ?? UI.en[k] ?? k;
  if (typeof s !== 'string') return s;
  if (vars) for (const [a, b] of Object.entries(vars)) s = s.replace(`{${a}}`, b);
  return s;
};
const fmtSize = (n) => (n >= MB ? `${(n / MB).toFixed(2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function applyI18n() {
  document.documentElement.lang = state.lang;
  for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
  for (const e of document.querySelectorAll('[data-i18n-ph]')) e.placeholder = t(e.dataset.i18nPh);
  for (const e of document.querySelectorAll('[data-i18n-aria]')) e.setAttribute('aria-label', t(e.dataset.i18nAria));
  for (const e of document.querySelectorAll('[data-i18n-title]')) e.title = t(e.dataset.i18nTitle);
  for (const b of document.querySelectorAll('.lang')) b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang));
  if (state.ds) { renderTable(); renderStyleFields(); renderWarnings(); updateDecHint(); }
}

function showError(msg) {
  const e = $('error');
  e.textContent = msg || '';
  e.hidden = !msg;
}

// ------------------------------------------------------------------------------------------------------------------
// loading

async function loadFiles(list) {
  showError('');
  const files = [];
  let total = 0;
  for (const f of list) {
    total += f.size;
    files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  const ext = (n) => (n.includes('.') ? n.split('.').pop().toLowerCase() : '');
  if (!files.some((f) => SUPPORTED_EXTENSIONS.includes(ext(f.name)) || !ext(f.name))) {
    showError(`${t('errRead')}: ${files.map((f) => f.name).join(', ')}`);
    return;
  }
  state.files = files;
  state.readOpts = {};
  state.inputBytes = total;
  await load(true);
}

async function load(fresh) {
  $('ask').hidden = true;
  $('crsBox').hidden = true;
  $('colBox').hidden = true;
  if (state.inputBytes > 300 * MB) { showError(t('w_input_huge', { size: fmtSize(state.inputBytes) })); return; }
  let ds;
  try {
    ds = await readDataset(state.files, state.readOpts);
  } catch (e) {
    showError(`${t('errRead')}: ${e instanceof Error ? e.message : e}`);
    return;
  }
  state.ds = ds;
  if (ds.needsColumns) { askColumns(ds); return; }
  if (ds.needsCrs) { askCrs(); return; }
  $('work').hidden = false;
  $('intro').hidden = true;
  if (fresh) initSettings(ds);
  $('fileName').textContent = state.files.map((f) => f.name).join(', ');
  $('fileInfo').textContent = `${ds.features.length.toLocaleString()} ${t('features')} · ${ds.format}${ds.crs.label && ds.crs.label !== 'EPSG:4326' ? ' · ' + ds.crs.label : ''}`;
  const notes = $('notes');
  notes.textContent = '';
  for (const n of ds.notes) {
    const li = document.createElement('li');
    li.textContent = n;
    notes.appendChild(li);
  }
  if (state.inputBytes > 50 * MB) {
    const li = document.createElement('li');
    li.textContent = t('w_input_big', { size: fmtSize(state.inputBytes) });
    notes.appendChild(li);
  }
  const lb = $('layerBox');
  lb.hidden = !(ds.layers && ds.layers.length > 1);
  if (!lb.hidden) {
    const sel = $('layerSel');
    sel.textContent = '';
    for (const l of ds.layers) sel.add(new Option(`${l.name} (${l.count})`, l.name));
    sel.value = ds.layer;
  }
  renderTable();
  renderStyleFields();
  syncControls();
  schedule(0);
}

function askCrs() {
  $('ask').hidden = false;
  $('crsBox').hidden = false;
  const sel = $('crsSelect');
  sel.textContent = '';
  for (const c of COMMON_CRS) sel.add(new Option(`${c.label} (${c.code})`, c.code));
  sel.value = 'EPSG:4326';
  sel.selectedIndex = Math.max(0, COMMON_CRS.findIndex((c) => c.code === 'EPSG:5254'));
}

function askColumns(ds) {
  $('ask').hidden = false;
  $('colBox').hidden = false;
  for (const id of ['latCol', 'lonCol']) {
    const sel = $(id);
    sel.textContent = '';
    for (const h of ds.tabular.headers) sel.add(new Option(h, h));
  }
  $('lonCol').selectedIndex = Math.min(1, ds.tabular.headers.length - 1);
}

function initSettings(ds) {
  const d = defaultColumns(ds);
  state.s = {
    ...DEFAULT_SETTINGS,
    title: ds.name.replace(/[_-]+/g, ' '),
    labelField: d.labelField,
    styleMode: 'single',
    styleField: null,
  };
  state.include = new Set(d.includeFields);
  state.popup = new Set(d.popupFields);
  if (ds.fileField) { // several files combined: one colour per file, and the file name in the popup
    state.s.styleMode = 'category';
    state.s.styleField = ds.fileField;
    state.include.add(ds.fileField);
    state.popup.add(ds.fileField);
  }
  state.previewPaused = false;
}

function syncControls() {
  const s = state.s;
  $('title').value = s.title;
  $('desc').value = s.description;
  $('source').value = s.source;
  $('color').value = s.color;
  $('lang').value = s.lang;
  $('decimals').value = String(s.decimals);
  $('simplify').value = String(s.simplifyMeters);
  $('compress').value = String(s.compress);
  $('optLabels').checked = s.showLabels;
  $('optSearch').checked = s.search;
  $('optOsm').checked = s.osm;
  $('optMade').checked = s.madeWith;
  $('styleMode').value = s.styleMode;
  updateDecHint();
}

function updateDecHint() {
  const d = Number($('decimals').value);
  $('decVal').textContent = String(d);
  const m = 111320 / Math.pow(10, d);
  $('decHint').textContent = `(≈ ${m >= 1 ? Math.round(m) + ' m' : m >= 0.01 ? (m * 100).toFixed(0) + ' cm' : '< 1 cm'})`;
}

// ------------------------------------------------------------------------------------------------------------------
// columns table

function required(name) {
  const s = state.s;
  return state.popup.has(name) || s.labelField === name || (s.styleMode !== 'single' && s.styleField === name);
}

function renderTable() {
  const body = $('colTable').querySelector('tbody');
  body.textContent = '';
  for (const f of state.ds.fieldProfile) {
    const tr = document.createElement('tr');
    const td0 = document.createElement('td');
    td0.className = 'n';
    const name = document.createElement('div');
    name.textContent = f.name;
    td0.appendChild(name);
    if (f.pii.length) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = '⚠ ' + f.pii.map(reasonText).join(', ');
      name.appendChild(b);
    }
    const small = document.createElement('small');
    small.textContent = f.samples.join(' · ');
    td0.appendChild(small);
    tr.appendChild(td0);

    const mk = (checked, disabled, onchange, type = 'checkbox') => {
      const td = document.createElement('td');
      td.className = 'c';
      const i = document.createElement('input');
      i.type = type;
      i.checked = checked;
      i.disabled = disabled;
      i.addEventListener('change', () => onchange(i));
      td.appendChild(i);
      tr.appendChild(td);
      return i;
    };
    const req = required(f.name);
    const inc = mk(state.include.has(f.name) || req, req, (i) => { i.checked ? state.include.add(f.name) : state.include.delete(f.name); changed(); });
    inc.setAttribute('aria-label', `${t('thInclude')}: ${f.name}`);
    const pop = mk(state.popup.has(f.name), false, (i) => {
      if (i.checked) { state.popup.add(f.name); state.include.add(f.name); } else state.popup.delete(f.name);
      renderTable();
      changed();
    });
    pop.setAttribute('aria-label', `${t('thPopup')}: ${f.name}`);
    const lab = mk(state.s.labelField === f.name, false, (i) => {
      if (i.checked) { state.s.labelField = f.name; state.include.add(f.name); } else if (state.s.labelField === f.name) state.s.labelField = null;
      renderTable();
      changed();
    }, 'radio');
    lab.name = 'label';
    lab.setAttribute('aria-label', `${t('thLabel')}: ${f.name}`);
    body.appendChild(tr);
  }
}

function reasonText(r) {
  if (r.startsWith('name:')) return t('reasonName') + ' "' + r.slice(5) + '"';
  return t('reasons')[r] ?? r;
}

function renderStyleFields() {
  const sel = $('styleField');
  const mode = $('styleMode').value;
  sel.textContent = '';
  sel.disabled = mode === 'single';
  sel.add(new Option(t('noColumn'), ''));
  for (const f of state.ds.fieldProfile) {
    if (mode === 'graduated' && f.kind !== 'number') continue;
    if (mode === 'category' && (f.kind === 'empty' || f.unique > 200)) continue;
    sel.add(new Option(f.name, f.name));
  }
  sel.value = state.s.styleField && [...sel.options].some((o) => o.value === state.s.styleField) ? state.s.styleField : '';
}

// ------------------------------------------------------------------------------------------------------------------
// building and preview

function currentSettings() {
  const s = state.s;
  const include = [...state.include];
  return {
    ...s,
    popupFields: [...state.popup],
    includeFields: include,
    simplifyMeters: Number(s.simplifyMeters) || 0,
    compress: s.compress === 'true' ? true : s.compress === 'false' ? false : 'auto',
    styleField: s.styleMode === 'single' ? null : s.styleField || null,
  };
}

function changed() {
  renderPiiBox();
  schedule(250);
}

function schedule(ms) {
  clearTimeout(state.timer);
  $('sizeVal').textContent = '…';
  state.timer = setTimeout(rebuild, ms);
}

function rebuild() {
  if (!state.ds) return;
  let r;
  try {
    r = buildMapHtml(state.ds, currentSettings());
  } catch (e) {
    $('sizeVal').textContent = '-';
    $('sizeDetail').textContent = e instanceof Error ? e.message : String(e);
    $('download').disabled = true;
    state.built = null;
    return;
  }
  $('download').disabled = false;
  state.built = r;
  $('shareOut').hidden = !canShareFile(r.filename);
  $('sizeVal').textContent = fmtSize(r.bytes);
  $('sizeDetail').textContent = `${r.count.toLocaleString()} ${t('features')} · ${r.cols.length} ${state.lang === 'tr' ? 'sütun' : 'columns'} · ${t('viewer')} ${fmtSize(r.baseBytes)} + ${t('data')} ${fmtSize(r.dataBytes)}`;
  renderWarnings();
  renderPiiBox();
  showFrame();
}

// A map drawn inside a hidden pane (the phone layout's Preview tab) gets a zero size and stays blank, so the preview is
// only drawn while visible and redrawn when the tab is opened.
function showFrame() {
  const r = state.built;
  if (!r) return;
  if (!$('previewPane').getClientRects().length) { state.frameStale = true; return; }
  state.frameStale = false;
  const big = r.bytes > 8 * MB;
  $('frameOff').hidden = !(big && state.previewPaused !== 'on');
  if (!big || state.previewPaused === 'on') $('frame').srcdoc = r.html;
  else $('frame').srcdoc = '';
}

function renderWarnings() {
  const box = $('warns');
  box.textContent = '';
  if (!state.built) return;
  for (const w of state.built.warnings) {
    let text = null;
    if (w.code === 'size') text = t(`w_size_${w.level}`, { size: fmtSize(w.bytes) });
    else if (w.code === 'features') text = t(`w_features_${w.level}`, { n: w.count.toLocaleString() });
    else if (w.code === 'dropped') text = t('w_dropped', { n: String(w.count) });
    if (!text) continue;
    const d = document.createElement('div');
    d.className = 'alert ' + (w.level === 'danger' ? 'danger' : w.level === 'warn' ? 'warn' : 'info');
    d.dataset.code = w.code;
    d.dataset.level = w.level;
    d.textContent = text;
    box.appendChild(d);
  }
}

function renderPiiBox() {
  const box = $('piiBox');
  if (!state.ds) return;
  const inc = new Set([...state.include, ...state.popup, ...(state.s.labelField ? [state.s.labelField] : []), ...(state.s.styleMode !== 'single' && state.s.styleField ? [state.s.styleField] : [])]);
  const hit = state.ds.fieldProfile.filter((f) => f.pii.length && inc.has(f.name));
  box.textContent = '';
  box.hidden = hit.length === 0;
  if (!hit.length) return;
  const b = document.createElement('strong');
  b.textContent = t('piiTitle') + ' ';
  box.appendChild(b);
  box.appendChild(document.createTextNode(hit.map((f) => `${f.name} (${f.pii.map(reasonText).join(', ')})`).join('; ') + '. ' + t('piiNote')));
}

function download() {
  if (!state.built) return;
  const blob = new Blob([state.built.html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = state.built.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// The phone's share sheet (WhatsApp, e-mail...) for the finished map, where the browser can share files.
function canShareFile(filename) {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['x'], filename, { type: 'text/html' })] });
  } catch {
    return false;
  }
}

async function shareOut() {
  if (!state.built) return;
  const file = new File([state.built.html], state.built.filename, { type: 'text/html' });
  try {
    await navigator.share({ files: [file], title: state.s.title || state.built.filename });
  } catch (e) {
    if (e && e.name === 'AbortError') return; // the user closed the share sheet
    download();
  }
}

// Files sent from the Android share sheet arrive through the service worker (manifest share_target) as ./?shared=N.
async function takeShared() {
  const params = new URLSearchParams(location.search);
  if (!params.has('shared')) return;
  history.replaceState(null, '', location.pathname);
  if (!('caches' in window)) return showError(t('errShared'));
  try {
    const cache = await caches.open('mapbrief-share');
    const files = [];
    for (const key of await cache.keys()) {
      const res = await cache.match(key);
      const blob = await res.blob();
      files.push(new File([blob], decodeURIComponent(res.headers.get('x-file-name') || 'shared'), { type: blob.type }));
      await cache.delete(key);
    }
    if (files.length) await loadFiles(files);
    else showError(t('errShared'));
  } catch (e) {
    showError(`${t('errShared')} (${e instanceof Error ? e.message : e})`);
  }
}

// "Add to home screen", only on phones and tablets. Chrome, Edge, Samsung Internet on Android: the button opens the
// browser's install dialog (beforeinstallprompt). iPhone/iPad: no page can install itself there, so the button points at
// Safari's Share button for "Add to Home Screen". When the app is already installed the header button stays, disabled;
// inside the installed app nothing is shown.
const install = { prompt: null, installed: false };
const UA = navigator.userAgent;
const isIos = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isIpad = isIos && (/iPad/.test(UA) || navigator.platform === 'MacIntel');
const iosInApp = isIos && !/Safari\//.test(UA); // a chat or social app's built-in browser: it has no "Add to Home Screen"
const iosOtherBrowser = isIos && /CriOS|EdgiOS|FxiOS/.test(UA); // Chrome/Edge/Firefox on iOS: Share sits in the address bar
const isMobile = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || /Android|iPhone|iPad|iPod|Mobi/i.test(UA) || isIos;
const standalone = () => (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const DISMISS_KEY = 'mapbrief.installDismissed';

function installDismissed() {
  try { return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < 7 * 864e5; } catch { return false; }
}

function updateInstallBar() {
  const show = isMobile && !standalone();
  const head = $('installHead');
  head.hidden = !show || !(install.prompt || install.installed || isIos);
  head.disabled = !(install.prompt || isIos);
  const label = t(install.prompt || isIos ? 'install' : 'installed');
  head.title = label;
  head.setAttribute('aria-label', label);
  $('installBar').hidden = !show || !install.prompt || installDismissed();
}

function toggleIosHint(open) {
  const hint = $('iosHint');
  hint.hidden = !open;
  if (!open) return;
  // the arrow points where Share is: bottom bar on iPhone Safari, top right on iPad and in Chrome/Edge/Firefox for iOS
  hint.classList.toggle('top', isIpad || iosOtherBrowser);
  hint.classList.toggle('inapp', iosInApp);
  $('iosHintText').textContent = t(iosInApp ? 'iosInApp' : 'iosHint');
}

async function installApp() {
  const p = install.prompt;
  if (!p) { if (isIos) toggleIosHint(true); return; }
  install.prompt = null;
  p.prompt();
  try { if ((await p.userChoice).outcome === 'accepted') install.installed = true; } catch { /* closed */ }
  updateInstallBar();
}

function bindInstall() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install.prompt = e; install.installed = false; updateInstallBar(); });
  window.addEventListener('appinstalled', () => { install.prompt = null; install.installed = true; updateInstallBar(); });
  $('install').addEventListener('click', installApp);
  $('installHead').addEventListener('click', installApp);
  $('iosHint').addEventListener('click', () => toggleIosHint(false));
  $('installClose').addEventListener('click', () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* private mode */ }
    $('installBar').hidden = true;
  });
  // Android Chrome tells a page whether its own app is on the home screen (manifest related_applications)
  if (isMobile && typeof navigator.getInstalledRelatedApps === 'function') {
    navigator.getInstalledRelatedApps().then((apps) => { if (apps.length) { install.installed = true; updateInstallBar(); } }).catch(() => {});
  }
  updateInstallBar();
}

function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {}); // the app still works without it, just not offline
}

// ------------------------------------------------------------------------------------------------------------------
// wiring

function bind() {
  for (const b of document.querySelectorAll('.lang')) b.addEventListener('click', () => { state.lang = b.dataset.lang; applyI18n(); if (state.built) rebuild(); });
  const drop = $('drop');
  const input = $('file');
  input.addEventListener('change', () => { if (input.files.length) loadFiles([...input.files]); input.value = ''; });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  for (const ev of ['dragenter', 'dragover']) window.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) window.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); });
  window.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) loadFiles([...e.dataTransfer.files]); });
  for (const b of document.querySelectorAll('[data-example]')) {
    b.addEventListener('click', async () => {
      try {
        const name = b.dataset.example;
        const res = await fetch(`./examples/${name}`);
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        await loadFiles([new File([blob], name)]);
      } catch (e) { showError(`${t('errRead')}: ${e.message}`); }
    });
  }
  $('otherFile').addEventListener('click', () => { $('work').hidden = true; $('intro').hidden = false; $('ask').hidden = true; state.ds = null; showError(''); });
  $('crsApply').addEventListener('click', () => { state.readOpts = { ...state.readOpts, crs: $('crsCustom').value.trim() || $('crsSelect').value }; load(true); });
  $('colApply').addEventListener('click', () => { state.readOpts = { ...state.readOpts, latColumn: $('latCol').value, lonColumn: $('lonCol').value }; load(true); });
  $('layerSel').addEventListener('change', () => { state.readOpts = { ...state.readOpts, layer: $('layerSel').value }; load(true); });

  const text = (id, key) => $(id).addEventListener('input', () => { state.s[key] = $(id).value; schedule(300); });
  text('title', 'title'); text('desc', 'description'); text('source', 'source'); text('color', 'color');
  $('lang').addEventListener('change', () => { state.s.lang = $('lang').value; schedule(0); });
  $('decimals').addEventListener('input', () => { state.s.decimals = Number($('decimals').value); updateDecHint(); schedule(200); });
  $('simplify').addEventListener('change', () => { state.s.simplifyMeters = Number($('simplify').value); schedule(0); });
  $('compress').addEventListener('change', () => { state.s.compress = $('compress').value; schedule(0); });
  const chk = (id, key) => $(id).addEventListener('change', () => { state.s[key] = $(id).checked; schedule(0); });
  chk('optLabels', 'showLabels'); chk('optSearch', 'search'); chk('optOsm', 'osm'); chk('optMade', 'madeWith');
  $('styleMode').addEventListener('change', () => {
    state.s.styleMode = $('styleMode').value;
    state.s.styleField = null;
    renderStyleFields();
    renderTable();
    schedule(0);
  });
  $('styleField').addEventListener('change', () => { state.s.styleField = $('styleField').value || null; renderTable(); changed(); });
  $('colsSafe').addEventListener('click', () => { const d = defaultColumns(state.ds); state.include = new Set(d.includeFields); state.popup = new Set(d.popupFields); state.s.labelField = d.labelField; renderTable(); changed(); });
  $('colsNone').addEventListener('click', () => { state.include.clear(); state.popup.clear(); state.s.labelField = null; state.s.styleMode = 'single'; $('styleMode').value = 'single'; renderStyleFields(); renderTable(); changed(); });
  $('download').addEventListener('click', download);
  $('shareOut').addEventListener('click', shareOut);
  $('previewOn').addEventListener('click', () => { state.previewPaused = 'on'; rebuild(); });

  const tabs = { tabSet: 'settings', tabPrev: 'previewPane' };
  const showTab = (id) => {
    for (const [btn, pane] of Object.entries(tabs)) {
      $(btn).setAttribute('aria-selected', String(btn === id));
      $(pane).setAttribute('hidden-mobile', String(btn !== id));
    }
    if (state.frameStale) showFrame();
  };
  window.addEventListener('resize', () => { if (state.frameStale) showFrame(); }); // e.g. a tablet turned to landscape
  $('tabSet').addEventListener('click', () => showTab('tabSet'));
  $('tabPrev').addEventListener('click', () => showTab('tabPrev'));
  showTab('tabSet');
}

bind();
bindInstall();
applyI18n();
registerServiceWorker();
takeShared();
window.__mapbriefApp = state; // handy for tests and debugging
