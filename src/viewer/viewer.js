// mapbrief viewer: runs inside every generated map page. No network access except the opt-in OpenStreetMap tiles.
// All data values are inserted with textContent / DOM APIs, never as HTML.
import L from 'leaflet';
import { gunzipSync, strFromU8 } from 'fflate';
import COUNTRIES from '../generated/countries.js';
import { STR } from './i18n.js';

const GEOM = ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'];
const CAT = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#9c755f'];
const RAMP = ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026'];
const GREY = '#9aa0a6';
const NODATA = '#d0d3d8';
const REPO = 'https://github.com/mveyseldelibas/mapbrief';

const b64ToU8 = (s) => {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};

const SVG = {
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  extent: '<svg viewBox="0 0 24 24"><path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/></svg>',
  locate: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function icon(svg) {
  // static, trusted markup only (constants above)
  const s = document.createElement('span');
  s.innerHTML = svg;
  return s.firstChild;
}
function btn(svg, label, cls = 'mb-btn') {
  const b = el('button', cls);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.appendChild(icon(svg));
  return b;
}

/** Fold case and diacritics (including Turkish dotted/dotless i) so "istanbul" finds "İstanbul". */
function fold(s) {
  return String(s)
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function decodeGeom(g) {
  const t = GEOM[g[0]];
  if (t === 'GeometryCollection') return { type: t, geometries: g[1].map(decodeGeom) };
  return { type: t, coordinates: g[1] };
}

function loadData() {
  const raw = document.getElementById('mb-data').textContent;
  const D = JSON.parse(raw);
  if (D.z) {
    const inner = JSON.parse(strFromU8(gunzipSync(b64ToU8(D.z))));
    D.cols = inner.cols;
    D.rows = inner.rows;
    delete D.z;
  }
  return D;
}

let NUMLOC = 'en';
function fmtNum(n) {
  if (!Number.isFinite(n)) return '';
  const a = Math.abs(n);
  if (a >= 1000) return Math.round(n).toLocaleString(NUMLOC);
  return String(Number(n.toPrecision(4)));
}

function main() {
  const D = loadData();
  const lang = D.lang === 'tr' || D.lang === 'en' ? D.lang : (navigator.language || 'en').toLowerCase().startsWith('tr') ? 'tr' : 'en';
  const T = STR[lang];
  NUMLOC = lang;
  document.documentElement.lang = lang;
  const cols = D.cols;
  const rows = D.rows;
  const colIdx = (name) => cols.indexOf(name);
  const labelIdx = D.label != null ? colIdx(D.label) : -1;
  const popupIdx = (D.popup || []).map(colIdx).filter((i) => i >= 0);
  const val = (i, c) => rows[i][c + 1];

  // ---- DOM skeleton -------------------------------------------------------------------------------------------
  const root = document.getElementById('mb');
  const mapDiv = el('div');
  mapDiv.id = 'map';
  root.appendChild(mapDiv);

  const head = el('div');
  head.id = 'mb-head';
  const bar = el('div', 'mb-bar');
  const h1 = el('h1', null, D.title || '');
  bar.appendChild(h1);
  const infoBtn = btn(SVG.info, T.info);
  bar.appendChild(infoBtn);
  head.appendChild(bar);

  const searchWrap = el('div', 'mb-search');
  searchWrap.appendChild(icon(SVG.search));
  const input = el('input');
  input.type = 'search';
  input.placeholder = T.search;
  input.setAttribute('aria-label', T.search);
  input.autocomplete = 'off';
  input.enterKeyHint = 'search';
  searchWrap.appendChild(input);
  const results = el('div', 'mb-res mb-hidden');
  searchWrap.appendChild(results);
  const searchable = D.search !== false && (labelIdx >= 0 || popupIdx.length > 0);
  if (searchable) head.appendChild(searchWrap);
  root.appendChild(head);

  const tools = el('div', 'mb-tools');
  const extentBtn = btn(SVG.extent, T.zoomAll);
  tools.appendChild(extentBtn);
  const locBtn = btn(SVG.locate, T.locate);
  if (navigator.geolocation) tools.appendChild(locBtn);
  const fsBtn = btn(SVG.full, T.fullscreen);
  const fsEnabled = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  if (fsEnabled) tools.appendChild(fsBtn);
  const baseBtn = btn(SVG.layers, T.basemap);
  tools.appendChild(baseBtn);
  root.appendChild(tools);

  const toastEl = el('div');
  toastEl.id = 'mb-toast';
  toastEl.className = 'mb-hidden';
  toastEl.setAttribute('role', 'status');
  root.appendChild(toastEl);
  let toastTimer = 0;
  const toast = (msg, ms = 6000) => {
    toastEl.textContent = msg;
    toastEl.classList.remove('mb-hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('mb-hidden'), ms);
  };

  // ---- map ----------------------------------------------------------------------------------------------------
  const map = L.map(mapDiv, { zoomControl: false, attributionControl: false, minZoom: 1, maxZoom: 19, worldCopyJump: true, zoomSnap: 0.5, zoomDelta: 1 });
  L.control.zoom({ position: 'topright' }).addTo(map);
  map.createPane('bg').style.zIndex = 150;
  const bgRenderer = L.canvas({ pane: 'bg', padding: 0.2 });
  const dataRenderer = L.canvas({ padding: 0.5, tolerance: 8 });

  // offline world basemap (Natural Earth, decoded from the embedded gzip)
  const world = JSON.parse(strFromU8(gunzipSync(b64ToU8(COUNTRIES))));
  const bgLayers = L.layerGroup();
  const cnameLayer = L.layerGroup();
  const cnames = [];
  const css = getComputedStyle(document.documentElement);
  const cs = { border: css.getPropertyValue('--border').trim() || '#b9b6a8', land: css.getPropertyValue('--land').trim() || '#eceae2' };
  for (const c of world.c) {
    const polys = c.g.map((poly) =>
      poly.map((flat) => {
        const ring = [];
        let x = 0, y = 0;
        for (let i = 0; i < flat.length; i += 2) {
          x += flat[i]; y += flat[i + 1];
          ring.push([y / world.q, x / world.q]);
        }
        return ring;
      }),
    );
    L.polygon(polys, { renderer: bgRenderer, pane: 'bg', interactive: false, stroke: true, weight: 0.8, color: cs.border, fillColor: cs.land, fillOpacity: 1 }).addTo(bgLayers);
    const lab = el('div', 'mb-cname', lang === 'tr' ? c.t : c.n);
    const m = L.marker([c.p[1], c.p[0]], { icon: L.divIcon({ html: lab, className: '', iconSize: [120, 16], iconAnchor: [60, 8] }), interactive: false, keyboard: false });
    cnames.push({ m, s: c.s });
  }
  const updateCountryNames = () => {
    const z = map.getZoom();
    for (const { m, s } of cnames) {
      const px = (s / 360) * 256 * Math.pow(2, z);
      const show = px >= 85;
      if (show && !cnameLayer.hasLayer(m)) cnameLayer.addLayer(m);
      else if (!show && cnameLayer.hasLayer(m)) cnameLayer.removeLayer(m);
    }
  };
  map.on('zoomend', updateCountryNames);

  // ---- styling ------------------------------------------------------------------------------------------------
  const style = D.style || { mode: 'single' };
  const sIdx = style.field != null ? colIdx(style.field) : -1;
  let legendItems = [];
  let colorOf = () => D.color || '#e4572e';
  if (style.mode === 'category' && sIdx >= 0) {
    const counts = new Map();
    for (let i = 0; i < rows.length; i++) {
      const v = val(i, sIdx);
      if (v === null || v === '') continue;
      const k = String(v);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const order = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map((e) => e[0]);
    const shown = order.slice(0, CAT.length);
    const map1 = new Map(shown.map((k, i) => [k, CAT[i]]));
    legendItems = shown.map((k, i) => ({ label: k, color: CAT[i] }));
    if (order.length > shown.length) legendItems.push({ label: T.other, color: GREY });
    if (counts.size < rows.length) legendItems.push({ label: T.noData, color: NODATA });
    colorOf = (i) => {
      const v = val(i, sIdx);
      if (v === null || v === '') return NODATA;
      return map1.get(String(v)) || GREY;
    };
  } else if (style.mode === 'graduated' && sIdx >= 0) {
    const nums = [];
    for (let i = 0; i < rows.length; i++) {
      const v = val(i, sIdx);
      if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
    }
    nums.sort((a, b) => a - b);
    if (nums.length) {
      const k = RAMP.length;
      const br = [];
      for (let c = 1; c < k; c++) {
        const v = nums[Math.min(nums.length - 1, Math.floor((c * nums.length) / k))];
        if (!br.length || v > br[br.length - 1]) br.push(v);
      }
      const colors = RAMP.slice(0, br.length + 1);
      const lo = nums[0], hi = nums[nums.length - 1];
      legendItems = colors.map((c, i) => ({
        color: c,
        label: `${fmtNum(i === 0 ? lo : br[i - 1])} – ${fmtNum(i === br.length ? hi : br[i])}`,
      }));
      if (nums.length < rows.length) legendItems.push({ label: T.noData, color: NODATA });
      colorOf = (i) => {
        const v = val(i, sIdx);
        if (typeof v !== 'number' || !Number.isFinite(v)) return NODATA;
        let c = 0;
        while (c < br.length && v >= br[c]) c++;
        return colors[c];
      };
    }
  }

  // ---- data layer ---------------------------------------------------------------------------------------------
  const layerOf = new Array(rows.length);
  const touch = matchMedia('(pointer: coarse)').matches;
  const fcFeatures = rows.map((r, i) => ({ type: 'Feature', id: i, properties: {}, geometry: decodeGeom(r[0]) }));
  const featuresLayer = L.geoJSON({ type: 'FeatureCollection', features: fcFeatures }, {
    renderer: dataRenderer,
    pointToLayer: (f, ll) => L.circleMarker(ll, { renderer: dataRenderer, radius: touch ? 8 : 6, weight: 1.5, color: '#ffffff', fillColor: colorOf(f.id), fillOpacity: 0.9 }),
    style: (f) => {
      const c = colorOf(f.id);
      const poly = f.geometry.type.indexOf('Polygon') >= 0;
      return { renderer: dataRenderer, color: poly ? c : c, weight: poly ? 1.6 : 3.5, opacity: 0.95, fillColor: c, fillOpacity: 0.45 };
    },
    onEachFeature: (f, layer) => {
      layerOf[f.id] = layer;
      layer.bindPopup(() => popupEl(f.id), { maxWidth: 340, autoPanPaddingTopLeft: [12, 140], autoPanPaddingBottomRight: [12, 90], closeButton: true });
    },
  });
  featuresLayer.addTo(map);

  function titleOf(i) {
    if (labelIdx >= 0) {
      const v = val(i, labelIdx);
      if (v !== null && v !== '') return String(v);
    }
    return `${T.unnamed} ${i + 1}`;
  }
  // Leaflet inserts string tooltip/popup content with innerHTML, so labels are always passed as DOM elements.
  function tipEl(i) {
    return el('span', null, titleOf(i));
  }
  function popupEl(i) {
    const wrap = el('div', 'mb-pop');
    wrap.appendChild(el('h3', null, titleOf(i)));
    const t = el('table');
    let any = false;
    for (const c of popupIdx) {
      if (c === labelIdx) continue;
      const v = val(i, c);
      if (v === null || v === '') continue;
      const tr = el('tr');
      tr.appendChild(el('th', null, cols[c]));
      const td = el('td');
      const s = String(v);
      if (/^https?:\/\/[^\s<>"']+$/i.test(s)) {
        const a = el('a', null, s.length > 60 ? s.slice(0, 57) + '…' : s);
        a.href = s;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        td.appendChild(a);
      } else td.textContent = s;
      tr.appendChild(td);
      t.appendChild(tr);
      any = true;
    }
    if (any) wrap.appendChild(t);
    return wrap;
  }

  // labels on the map
  const nLab = rows.length;
  let labelMinZoom = -1;
  if (labelIdx >= 0 && D.showLabels !== false) {
    labelMinZoom = nLab <= 15 ? 0 : nLab <= 60 ? 9 : nLab <= 150 ? 12 : -1;
    if (labelMinZoom >= 0) {
      featuresLayer.eachLayer((layer) => {
        layer.bindTooltip(tipEl(layer.feature.id), { permanent: true, direction: layer.getLatLng ? 'right' : 'center', offset: layer.getLatLng ? [8, 0] : [0, 0], className: 'mb-label', opacity: 1 });
      });
      const upd = () => root.classList.toggle('mb-nolabels', map.getZoom() < labelMinZoom);
      map.on('zoomend', upd);
      upd();
    }
  }
  if (labelIdx >= 0 && labelMinZoom < 0 && !touch) {
    featuresLayer.eachLayer((layer) => layer.bindTooltip(tipEl(layer.feature.id), { sticky: true, className: 'mb-label', opacity: 1 }));
  }

  // view
  const bb = D.bbox;
  const home = () => {
    if (!bb) return map.setView([20, 0], 2);
    if (bb[0] === bb[2] && bb[1] === bb[3]) return map.setView([bb[1], bb[0]], 13);
    map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]], { paddingTopLeft: [24, 130], paddingBottomRight: [24, 70], maxZoom: 17 });
  };
  home();
  extentBtn.addEventListener('click', home);

  // ---- basemap ------------------------------------------------------------------------------------------------
  let mode = 'offline';
  let osm = null;
  const attr = L.control.attribution({ prefix: false, position: 'bottomright' }).addTo(map);
  const setAttribution = () => {
    const parts = [];
    if (mode === 'osm') parts.push('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors');
    else if (mode === 'offline') parts.push(T.attrBase);
    parts.push('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
    if (D.madeWith !== false) parts.push(`<a href="${REPO}" target="_blank" rel="noopener noreferrer">${T.madeWith}</a>`);
    attr.getContainer().innerHTML = parts.join(' | ');
  };
  function setBase(m) {
    if (m === 'osm' && !D.osm) m = 'offline';
    mode = m;
    if (m === 'offline') {
      bgLayers.addTo(map);
      cnameLayer.addTo(map);
      updateCountryNames();
    } else {
      bgLayers.remove();
      cnameLayer.remove();
    }
    if (m === 'osm') {
      if (!osm) {
        osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '', crossOrigin: false });
        let warned = false;
        osm.on('tileerror', () => { if (!warned) { warned = true; toast(T.osmFail); } });
      }
      osm.addTo(map);
    } else if (osm) osm.remove();
    setAttribution();
    for (const r of baseRadios) r.checked = r.value === m;
    note.classList.toggle('mb-hidden', m !== 'osm');
  }

  const basePanel = el('div', 'mb-panel mb-hidden');
  basePanel.id = 'mb-base';
  basePanel.appendChild(el('h3', null, T.basemap));
  const baseRadios = [];
  const note = el('div', 'mb-note mb-hidden', T.osmNote);
  const opts = [['offline', T.bmOffline], ['plain', T.bmPlain]];
  if (D.osm) opts.push(['osm', T.bmOsm]);
  for (const [v, label] of opts) {
    const l = el('label');
    const r = el('input');
    r.type = 'radio';
    r.name = 'mb-bm';
    r.value = v;
    r.addEventListener('change', () => setBase(v));
    baseRadios.push(r);
    l.appendChild(r);
    l.appendChild(el('span', null, label));
    basePanel.appendChild(l);
    if (v === 'osm') basePanel.appendChild(note);
  }
  root.appendChild(basePanel);
  setBase('offline');

  // ---- legend -------------------------------------------------------------------------------------------------
  if (legendItems.length) {
    const lg = el('details', 'mb-panel');
    lg.id = 'mb-legend';
    if (!matchMedia('(max-width: 600px)').matches) lg.open = true;
    lg.appendChild(el('summary', null, T.legend));
    const body = el('div', 'mb-lg');
    if (style.field) body.appendChild(el('span', 'mb-by', `${T.colouredBy}: ${style.field}`));
    for (const it of legendItems) {
      const row = el('div');
      const sw = el('i');
      sw.style.background = it.color;
      row.appendChild(sw);
      row.appendChild(el('span', null, it.label));
      body.appendChild(row);
    }
    lg.appendChild(body);
    root.appendChild(lg);
  }

  // ---- info panel ---------------------------------------------------------------------------------------------
  const info = el('div', 'mb-panel mb-hidden');
  info.id = 'mb-info';
  const closeInfo = btn(SVG.close, T.close, 'mb-btn mb-x');
  info.appendChild(closeInfo);
  info.appendChild(el('h2', null, D.title || ''));
  if (D.desc) info.appendChild(el('p', null, D.desc));
  const cnt = D.counts || {};
  info.appendChild(el('p', 'mb-note', `${rows.length.toLocaleString(lang)} ${T.features}` + (cnt.point || cnt.line || cnt.polygon ? ` (${[cnt.point ? `${cnt.point} ●` : '', cnt.line ? `${cnt.line} ╱` : '', cnt.polygon ? `${cnt.polygon} ▭` : ''].filter(Boolean).join(', ')})` : '')));
  if (D.source) info.appendChild(el('p', 'mb-note', `${T.source}: ${D.source}`));
  info.appendChild(el('p', 'mb-note', T.offlineNote));
  if (D.madeWith !== false) {
    const p = el('p', 'mb-note');
    const a = el('a', null, T.madeWith);
    a.href = REPO;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    p.appendChild(a);
    info.appendChild(p);
  }
  root.appendChild(info);

  const closeAll = () => { info.classList.add('mb-hidden'); basePanel.classList.add('mb-hidden'); results.classList.add('mb-hidden'); };
  infoBtn.addEventListener('click', () => { const open = info.classList.contains('mb-hidden'); closeAll(); info.classList.toggle('mb-hidden', !open); });
  closeInfo.addEventListener('click', closeAll);
  baseBtn.addEventListener('click', () => { const open = basePanel.classList.contains('mb-hidden'); closeAll(); basePanel.classList.toggle('mb-hidden', !open); });
  map.on('click', closeAll);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
  if (D.desc && D.showInfoOnOpen) infoBtn.click();

  // ---- search -------------------------------------------------------------------------------------------------
  let index = null;
  function buildIndex() {
    index = rows.map((_, i) => {
      const parts = [];
      if (labelIdx >= 0) parts.push(val(i, labelIdx));
      for (const c of popupIdx) parts.push(val(i, c));
      return fold(parts.filter((v) => v !== null && v !== '').join(' \u0001 '));
    });
  }
  function runSearch() {
    const q = fold(input.value.trim());
    results.textContent = '';
    if (!q) { results.classList.add('mb-hidden'); return; }
    if (!index) buildIndex();
    const hits = [];
    for (let i = 0; i < index.length && hits.length < 30; i++) if (index[i].includes(q)) hits.push(i);
    results.classList.remove('mb-hidden');
    if (!hits.length) { results.appendChild(el('p', null, T.noResults)); return; }
    for (const i of hits) {
      const b = el('button');
      b.type = 'button';
      b.appendChild(el('span', null, titleOf(i)));
      const sub = popupIdx.filter((c) => c !== labelIdx).map((c) => val(i, c)).filter((v) => v !== null && v !== '').slice(0, 2).join(' · ');
      if (sub) b.appendChild(el('small', null, sub));
      b.addEventListener('click', () => { results.classList.add('mb-hidden'); input.blur(); goTo(i); });
      results.appendChild(b);
    }
  }
  /** Bounds of the biggest part of a multi-part shape, so overseas territories do not drag the view away. */
  function mainBounds(layer) {
    const ll = layer.getLatLngs();
    const area = (b) => Math.abs((b.getNorth() - b.getSouth()) * (b.getEast() - b.getWest()));
    if (Array.isArray(ll) && Array.isArray(ll[0]) && Array.isArray(ll[0][0]) && ll.length > 1) {
      let best = null;
      for (const poly of ll) {
        const b = L.latLngBounds(poly[0] || poly);
        if (!best || area(b) > area(best)) best = b;
      }
      if (best) return best;
    }
    return layer.getBounds();
  }
  function goTo(i) {
    const layer = layerOf[i];
    if (!layer) return;
    let at;
    if (layer.getLatLng) {
      at = layer.getLatLng();
      map.setView(at, Math.max(map.getZoom(), 15));
    } else {
      const b = mainBounds(layer);
      at = b.getCenter();
      map.fitBounds(b, { paddingTopLeft: [24, 140], paddingBottomRight: [24, 120], maxZoom: 17 });
    }
    setTimeout(() => layer.openPopup(at), 250);
  }
  input.addEventListener('input', runSearch);
  input.addEventListener('focus', () => { if (input.value) runSearch(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const b = results.querySelector('button'); if (b) b.click(); } });

  // ---- fullscreen ---------------------------------------------------------------------------------------------
  if (fsEnabled) {
    const d = document.documentElement;
    fsBtn.addEventListener('click', () => {
      const cur = document.fullscreenElement || document.webkitFullscreenElement;
      try {
        if (cur) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        else (d.requestFullscreen || d.webkitRequestFullscreen).call(d);
      } catch { toast(T.fsHint); }
    });
    const upd = () => {
      const cur = !!(document.fullscreenElement || document.webkitFullscreenElement);
      fsBtn.setAttribute('aria-label', cur ? T.exitFullscreen : T.fullscreen);
      fsBtn.title = cur ? T.exitFullscreen : T.fullscreen;
      setTimeout(() => map.invalidateSize(), 150);
    };
    document.addEventListener('fullscreenchange', upd);
    document.addEventListener('webkitfullscreenchange', upd);
  }

  // ---- geolocation (works only where the host page allows it) ---------------------------------------------------
  let meLayer = null;
  locBtn.addEventListener('click', () => {
    if (!navigator.geolocation) { toast(T.locateFail); return; }
    toast(T.locating, 15000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        toastEl.classList.add('mb-hidden');
        const ll = [pos.coords.latitude, pos.coords.longitude];
        if (meLayer) meLayer.remove();
        meLayer = L.layerGroup([
          L.circle(ll, { radius: pos.coords.accuracy, weight: 1, color: '#1a73e8', fillOpacity: 0.12, interactive: false }),
          L.circleMarker(ll, { radius: 8, weight: 3, color: '#ffffff', fillColor: '#1a73e8', fillOpacity: 1 }).bindTooltip(el('span', null, T.youAreHere), { className: 'mb-label' }),
        ]).addTo(map);
        map.setView(ll, Math.max(map.getZoom(), 15));
      },
      () => toast(T.locateFail, 9000),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });

  window.__mapbrief = { map, count: rows.length, setBase };
  document.getElementById('mb').setAttribute('data-ready', '1');
}

try {
  main();
} catch (e) {
  const r = document.getElementById('mb');
  r.textContent = 'This map could not be opened: ' + (e && e.message ? e.message : e);
  r.style.cssText = 'padding:24px;position:static;height:auto';
  console.error(e);
}
