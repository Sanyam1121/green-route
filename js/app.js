/* Green Route app — UI, trips, search, reports, navigation, settings. Depends on Leaflet, Core, I18N. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18N.t(k, v);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  };
  const isPhone = () => matchMedia('(max-width:760px)').matches;
  let toastT; const toast = m => { const e = $('toast'); e.textContent = m; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 2800); };
  const status = (m, err) => { $('status').textContent = m || ''; $('status').className = err ? 'err' : ''; };
  const hint = m => { $('hint').hidden = !m; $('hint').textContent = m || ''; };

  /* ---------------- cities & options ---------------- */
  const CITIES = {
    jalandhar: { bbox: [31.27, 75.52, 31.38, 75.65], center: [31.325, 75.585] },
    ludhiana: { bbox: [30.84, 75.76, 30.95, 75.92], center: [30.900, 75.850] },
    amritsar: { bbox: [31.59, 74.81, 31.68, 74.93], center: [31.634, 74.873] },
    phagwara: { bbox: [31.20, 75.74, 31.25, 75.80], center: [31.224, 75.770] },
    mohali: { bbox: [30.65, 76.66, 30.75, 76.77], center: [30.704, 76.718] },
    chandigarh: { bbox: [30.68, 76.72, 30.79, 76.84], center: [30.737, 76.775] },
    patiala: { bbox: [30.29, 76.34, 30.38, 76.45], center: [30.339, 76.392] },
  };
  const opt = Object.assign({ wrongWay: false, gaps: true, blips: true, blipHide: [], vehicle: 'car', traffic: 'auto', lang: 'en', theme: 'auto', voice: true, likely: true, wait: 45, city: 'jalandhar', widths: false, chowks: true, look: 'game', rotate: true, tilt: true, night: true, rush: true, learn: true, jamAsk: true, fuel: true, fuelPrice: 100, carKmpl: 15, bikeKmpl: 45 }, store.get('gr-opt', {}));
  if (!CITIES[opt.city]) opt.city = 'jalandhar';
  const saveOpt = () => store.set('gr-opt', opt);

  const MODES = {
    best: { color: '#1f9d55', bg: 'var(--green)' },
    gali: { color: '#e8590c', bg: '#c2410c' },
    short: { color: '#3a6fd8', bg: 'var(--blue)' },
    few: { color: '#8a4fd8', bg: '#6a3fbf' }
  };
  // km/h by class: motorway,trunk,primary,secondary,tertiary | unclassified,residential,living_street,service,road
  //                | track,cycleway,path,pedestrian,footway,steps   (0 = not allowed)
  const BASE = {
    car: [60, 45, 35, 30, 25, 20, 16, 10, 10, 15, 0, 0, 0, 0, 0, 0],
    bike: [50, 40, 32, 28, 24, 22, 20, 16, 15, 18, 12, 0, 0, 0, 0, 0],
    cycle: [0, 15, 15, 15, 15, 15, 14, 12, 12, 12, 10, 16, 10, 6, 6, 0],
    walk: [0, 4.5, 4.8, 4.8, 4.8, 4.8, 4.8, 4.8, 4.8, 4.8, 4.5, 4.8, 4.8, 5, 5, 3]
  };
  const motor = () => opt.vehicle === 'car' || opt.vehicle === 'bike';
  const TRAFFIC = { light: [1, 1, 1, 1, 1], normal: [.9, .8, .8, .85, .9], heavy: [.7, .5, .5, .55, .7] };
  function autoTraffic(d = new Date()) {
    const m = d.getHours() * 60 + d.getMinutes(), sun = d.getDay() === 0;
    if (m < 7 * 60 || m >= 23 * 60) return 'light';
    if (!sun && ((m >= 8 * 60 + 30 && m < 11 * 60) || (m >= 17 * 60 && m < 20 * 60 + 30))) return 'heavy';
    return 'normal';
  }
  const trafficAt = d => opt.traffic === 'auto' ? autoTraffic(d) : opt.traffic;
  function speeds(gali, when) {
    const b = BASE[opt.vehicle] || BASE.car, tr = motor() ? TRAFFIC[trafficAt(when)] : [1, 1, 1, 1, 1];
    return b.map((v, i) => v * (i < 5 ? tr[i] * (gali ? 0.55 : 1) : 1) / 3.6);
  }
  const lightWait = () => opt.vehicle === 'walk' ? Math.round(opt.wait * 0.5) : opt.wait;

  /* ---------------- state ---------------- */
  let G = null, Z = null, A = null, B = null, results = {}, sel = 'best', editMode = false, dataNote = '';
  let fixes = store.get('gr-fixes', { add: [], del: [] }), shared = { add: [], del: [] };
  let reports = [], localReports = store.get('gr-local-reports', []), cleared = new Set();
  let relaxNarrow = false, photoSignals = [], pen = { car: null, bike: null }, block = null, reportPick = null, liveArea = null;

  /* ---------------- map ---------------- */
  const map = L.map('map', { preferCanvas: true, zoomControl: !('ontouchstart' in window) }).setView(CITIES[opt.city].center, 13);
  let sized = false; new ResizeObserver(() => { map.invalidateSize(); if (!sized && map.getSize().x > 50) { sized = true; map.setView(CITIES[opt.city].center, 13); } }).observe($('map'));
  // Base map: "game" = our own dark vector style (styles/game.json on OpenFreeMap tiles), "classic" = OpenStreetMap
  let baseLayer = null;
  const webgl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } })();
  // offline with this city saved: always use the vector map (that's what gets saved); the classic map needs the internet
  const gameOn = () => (opt.look === 'game' || (!navigator.onLine && !!(store.get('gr-offline', {})[opt.city]))) && webgl && !!L.maplibreGL;
  function setBase() {
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = gameOn()
      ? L.maplibreGL({ style: 'styles/game.json?v=34', updateInterval: 0, attribution: '&copy; <a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' })
      : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
    if (baseLayer._roundPoint) baseLayer._roundPoint = p => p; // sub-pixel placement keeps the basemap glued to the route line
    baseLayer.addTo(map);
    document.body.classList.toggle('game', gameOn());
  }
  setBase();
  const sigLayer = L.layerGroup().addTo(map), camLayer = L.layerGroup().addTo(map), repLayer = L.layerGroup().addTo(map),
    routeLayer = L.layerGroup().addTo(map), meLayer = L.layerGroup().addTo(map);
  const pin = (c, txt) => L.divIcon({ className: '', html: txt === 'B' ? `<div class="pin waypoint" style="--c:${c}"><span>B</span></div>` : `<div class="pin" style="background:${c}">${txt}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  // route colours: in the game look the chosen route is a glowing purple GPS line
  const GPS = '#c34dff';
  function drawLine(ll, color, on, layer, click) {
    if (gameOn()) {
      const parts = [];
      if (on) {
        parts.push(L.polyline(ll, { color: GPS, weight: 18, opacity: .22, interactive: false }).addTo(layer));
        parts.push(L.polyline(ll, { color: '#0b0f12', weight: 9, opacity: .9, interactive: false }).addTo(layer));
      }
      const l = L.polyline(ll, { color: on ? GPS : color, weight: on ? 6 : 3.5, opacity: on ? 1 : .45 }).addTo(layer);
      if (click) l.on('click', click);
      parts.push(l); l._grParts = parts;
      return l;
    }
    const casing = L.polyline(ll, { color: '#fff', weight: on ? 11 : 6, opacity: on ? .95 : .6, interactive: false }).addTo(layer);
    const l = L.polyline(ll, { color, weight: on ? 7 : 4, opacity: on ? 1 : .55 }).addTo(layer);
    if (click) l.on('click', click);
    l._grParts = [casing, l];
    return l;
  }
  let mA = null, mB = null;

  /* ---------------- data ---------------- */
  const idb = () => new Promise((res, rej) => { try { const r = indexedDB.open('greenroute', 2); r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('osm')) r.result.createObjectStore('osm'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
  async function cacheGet(k) { try { const db = await idb(); return await new Promise(r => { const q = db.transaction('osm').objectStore('osm').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); } catch (e) { return null; } }
  async function cachePut(k, v) { try { const db = await idb(); db.transaction('osm', 'readwrite').objectStore('osm').put(v, k); } catch (e) { } }
  async function getJSON(u) { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }

  async function loadCity(name, area) {
    G = null; status(t('loading')); results = {}; routeLayer.clearLayers(); $('result').innerHTML = '';
    let c = null;
    if (!area) {
      try { c = await getJSON(`data/v3/${name}.json`); } catch (e) { }
      if (!c) try { c = await getJSON(`data/v2/${name}.json`); } catch (e) { }
      if (!c && name === 'jalandhar') try { c = await getJSON('data/jalandhar.json'); } catch (e) { }
      if (c) dataNote = t('data_from', { d: new Date(c.updated).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'short' }) });
    }
    const bb = (area || CITIES[name].bbox).map(x => x.toFixed(4)).join(','), key = 'v3:' + bb;
    if (!c) { const k = await cacheGet(key); if (k && Date.now() - k.t < 7 * 864e5) c = k.d; }
    if (!c) {
      const q = `[out:json][timeout:120];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]["access"!~"^(private|no)$"]["area"!="yes"]["service"!~"^(parking_aisle|driveway|drive-through|emergency_access)$"](${bb});way["highway"~"^(track|cycleway|path|pedestrian|footway|steps)$"]["access"!~"^(private|no)$"]["area"!="yes"](${bb}););out body qt;node(w);out skel qt;(node["highway"="traffic_signals"](${bb});node["crossing"="traffic_signals"](${bb});node["highway"="speed_camera"](${bb}););out body qt;`;
      const eps = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass-api.de/api/interpreter'];
      for (let round = 0; round < 2 && !c; round++) for (const ep of eps) {
        try {
          status(t('downloading'));
          const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 90000);
          const r = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
          clearTimeout(tm); if (!r.ok) throw new Error(r.status);
          c = Core.toCompact((await r.json()).elements); dataNote = ''; break;
        } catch (e) { console.warn('overpass', ep, e); }
      }
      if (!c) { status(t('servers_busy'), true); return; }
      cachePut(key, { t: Date.now(), d: c });
    }
    try { const j = await getJSON('data/signals-extra.json'); shared = { add: j.add || [], del: j.del || [] }; } catch (e) { }
    photoSignals = []; community = { since: 0, l: [] }; commRecent = [];
    if (!area) try { photoSignals = (await getJSON(`data/v3/${name}-signals.json`)).s || []; } catch (e) { }
    if (!area) try { community = await getJSON(`data/v3/${name}-lights.json`); } catch (e) { }
    status(t('preparing')); await new Promise(r => setTimeout(r, 20));
    if (!area) { await loadPlaces(name); await loadChowks(name); drawBlips(); }
    let widths = null;
    if (!area) try { const wj = await getJSON(`data/v3/${name}-widths.json`); if (wj.roads_updated === c.updated) widths = wj.w; } catch (e) { }
    const g = Core.build(c, widths); Z = null; G = g; liveArea = area || null;
    applySignals(); drawCams(); loadReports(); drawWidths(); drawChowks();
    buildNoCar();
    if (!area) { pollCommunity(); sendOldFixes(); }
    if (!A || !B) idle();
    if (A && B) go();
  }

  function applySignals() {
    const kinds = new Map();
    for (const s of G.osmSig) kinds.set(s, 'sure');
    if (opt.likely) for (const s of G.likely) if (!kinds.has(s)) kinds.set(s, 'likely');
    const rl = [...reports, ...localReports].filter(r => r.t === 'redlight').map(r => [r.la, r.lo]);
    // traffic lights detected in Mapillary street photos count as confirmed
    for (const [la, lo] of photoSignals) { const n = Core.nearest(G, la, lo, true); if (n && n.m < 30) kinds.set(n.i, 'sure'); }
    // everyone's marks first, then this phone's own marks win
    const cm = communityLists();
    const del = list => { for (const [la, lo] of list) for (const s of [...kinds.keys()]) if (Core.hav(G.lat[s], G.lon[s], la, lo) < 45) kinds.delete(s); };
    const add = list => { for (const [la, lo] of list) { const n = Core.nearest(G, la, lo, true); if (n && n.m < 40) kinds.set(n.i, 'sure'); } };
    del([...shared.del, ...cm.del]); add([...shared.add, ...cm.add, ...rl]);
    del(fixes.del); add(fixes.add);
    Z = Core.zones(G, kinds);
    drawSignals();
  }
  function drawSignals() {
    sigLayer.clearLayers();
    const r = editMode ? 8 : 5;
    for (const c of Z.clusters) L.circleMarker([c.lat, c.lon], { radius: c.kind === 'sure' ? r : r - 1, color: '#fff', weight: 1.5, fillColor: c.kind === 'sure' ? '#e5383b' : '#f2a516', fillOpacity: 1, interactive: false }).addTo(sigLayer);
  }
  function camPoints() {
    const pts = G ? G.cams.map(i => [G.lat[i], G.lon[i]]) : [];
    for (const r of [...reports, ...localReports]) if (r.t === 'camera') pts.push([r.la, r.lo]);
    return pts;
  }
  function drawCams() {
    camLayer.clearLayers();
    for (const p of camPoints()) L.marker(p, { icon: L.divIcon({ className: '', html: '<div class="cam">📷</div>', iconSize: [24, 24], iconAnchor: [12, 12] }), interactive: false }).addTo(camLayer);
  }

  /* ---------------- shared reports (ntfy.sh, kept 12 h) ---------------- */
  const REPORT = {
    police: { icon: '👮', ttl: 2 }, jam: { icon: '🚗', ttl: 1 }, block: { icon: '⛔', ttl: 3 }, pothole: { icon: '🕳️', ttl: 12 },
    water: { icon: '🌊', ttl: 12 }, redlight: { icon: '🚦', ttl: 12, keep: true }, camera: { icon: '📷', ttl: 12, keep: true }, narrow: { icon: '↔️', ttl: 12, keep: true }
  };
  const topic = () => 'greenroute-pb7-' + opt.city;
  const inCity = (la, lo) => { const b = CITIES[opt.city].bbox; return la > b[0] - 0.1 && la < b[2] + 0.1 && lo > b[1] - 0.1 && lo < b[3] + 0.1; };
  async function loadReports() {
    try {
      const r = await fetch(`https://ntfy.sh/${topic()}/json?poll=1&since=12h`);
      if (!r.ok) throw new Error(r.status);
      const lines = (await r.text()).split('\n').filter(Boolean), list = [], now = Date.now() / 1000;
      cleared = new Set(); const ups = {}, parsed = [];
      for (const ln of lines) {
        let m; try { m = JSON.parse(ln); } catch (e) { continue; }
        if (m.event !== 'message' || typeof m.message !== 'string') continue;
        let d; try { d = JSON.parse(m.message); } catch (e) { continue; }
        if (d.t === 'clear' && typeof d.ref === 'string') { cleared.add(d.ref); continue; }
        if (d.t === 'up' && typeof d.ref === 'string') { ups[d.ref] = (ups[d.ref] || 0) + 1; continue; }
        parsed.push([m, d]);
      }
      for (const [m, d] of parsed) {
        if (!REPORT[d.t] || typeof d.la !== 'number' || typeof d.lo !== 'number' || !inCity(d.la, d.lo)) continue;
        const up = Math.min(ups[String(m.id)] || 0, 4);
        if (now - m.time > REPORT[d.t].ttl * 3600 * (1 + up * 0.25)) continue; // each "still there" keeps it up a bit longer
        const photo = m.attachment && typeof m.attachment.url === 'string' && /^https:\/\/ntfy\.sh\//.test(m.attachment.url) && (!m.attachment.expires || m.attachment.expires > now) ? m.attachment.url : '';
        list.push({ id: String(m.id), t: d.t, la: d.la, lo: d.lo, time: m.time, ups: ups[String(m.id)] || 0, photo });
      }
      reports = list.filter(x => !cleared.has(x.id));
      $('repState').textContent = t('reports_live', { n: reports.length });
    } catch (e) { console.warn('reports', e); $('repState').textContent = t('reports_offline'); }
    afterReports();
  }
  function afterReports() {
    if (!G) return;
    buildPenalties(); applySignals(); drawCams(); drawReports();
    if (A && B && !nav) go();
  }
  async function postReport(type, la, lo) {
    const msg = JSON.stringify({ t: type, la: +la.toFixed(6), lo: +lo.toFixed(6) });
    if (REPORT[type].keep) { localReports.push({ id: 'local' + Date.now(), t: type, la, lo, time: Date.now() / 1000, local: true }); store.set('gr-local-reports', localReports); }
    try {
      if (pendingPhoto) await sendPhotoReport(msg);
      else { const r = await fetch(`https://ntfy.sh/${topic()}`, { method: 'POST', body: msg }); if (!r.ok) throw new Error(r.status); }
      toast(t('report_sent'));
    } catch (e) { toast(REPORT[type].keep ? t('report_saved_local') : t('report_failed')); }
    loadReports();
  }
  async function clearReport(rep) {
    if (rep.local) { localReports = localReports.filter(x => x.id !== rep.id); store.set('gr-local-reports', localReports); }
    else try { await fetch(`https://ntfy.sh/${topic()}`, { method: 'POST', body: JSON.stringify({ t: 'clear', ref: rep.id }) }); } catch (e) { }
    reports = reports.filter(x => x.id !== rep.id); map.closePopup(); toast(t('report_removed')); afterReports();
  }
  function drawReports() {
    repLayer.clearLayers();
    const now = Date.now() / 1000;
    for (const r of [...reports, ...localReports.filter(x => x.t !== 'camera')]) {
      const m = L.marker([r.la, r.lo], { icon: L.divIcon({ className: '', html: `<div class="rep">${REPORT[r.t].icon}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(repLayer);
      const div = document.createElement('div'); div.className = 'pop';
      const ago = Math.max(1, Math.round((now - r.time) / 60));
      div.innerHTML = `<b>${esc(t('rep_' + r.t))}</b><small>${r.local ? esc(t('saved_on_device')) : esc(t('mins_ago', { n: ago < 60 ? ago + ' min' : Math.round(ago / 60) + ' h' }))}${r.ups ? ' · 👍 ' + r.ups : ''}</small>${r.photo ? `<img class="repimg" src="${esc(r.photo)}" alt="" loading="lazy">` : ''}${r.local ? '' : `<button class="upbtn">👍 ${esc(t('still_there'))}</button>`}<button class="nobtn">${esc(t('not_there'))}</button>`;
      div.querySelector('.nobtn').onclick = () => clearReport(r);
      if (div.querySelector('.upbtn')) div.querySelector('.upbtn').onclick = () => upvote(r);
      m.bindPopup(div);
    }
  }
  // Report effects on routing: blocked nodes, time penalties (car/bike), narrow-for-car
  function buildPenalties() {
    const N = G.N; block = new Uint8Array(N); pen.car = new Float32Array(N); pen.bike = new Float32Array(N);
    const cost = { pothole: 60, water: 180, jam: 180 };
    for (const r of [...reports, ...localReports]) {
      if (!['block', 'pothole', 'water', 'jam', 'narrow'].includes(r.t)) continue;
      const n = Core.nearest(G, r.la, r.lo, true); if (!n || n.m > 40) continue;
      if (r.t === 'block') block[n.i] = 1;
      else if (r.t === 'narrow') pen.car[n.i] += 400;
      else { pen.car[n.i] += cost[r.t]; pen.bike[n.i] += cost[r.t] * (r.t === 'jam' ? 0.4 : 1); }
    }
    addAvoidPen();
  }

  /* ---------------- trip ---------------- */
  function setPoint(which, ll, label, noGo) {
    ll = L.latLng(ll);
    const make = (c, tx, cb) => { const m = L.marker(ll, { icon: pin(c, tx), draggable: true, autoPan: true }).addTo(map); m.on('dragend', () => { cb(m.getLatLng()); go(); }); return m; };
    if (which === 'A') { A = ll; if (mA) mA.setLatLng(ll); else mA = make('#1f9d55', 'A', p => { A = p; $('qA').value = t('pinned'); }); $('qA').value = label || t('pinned'); }
    else { B = ll; if (mB) mB.setLatLng(ll); else mB = make('#e5383b', 'B', p => { B = p; $('qB').value = t('pinned'); }); $('qB').value = label || t('pinned'); }
    if (!A) hint(t('hint_start')); else if (!B) hint(isPhone() ? t('hint_dest_phone') : t('hint_dest')); else hint('');
    drawQuick();
    if (!noGo) go();
  }
  function routeOpts0(mode, when) {
    const sp = speeds(false, when), car = opt.vehicle === 'car';
    // divider gaps cost a wait (crossing traffic / U-turn); off in Settings if they cause bad routes
    const gapPen = { car: 30, bike: 15, cycle: 10, walk: 5 }[opt.vehicle] ?? 30;
    const base = { who: opt.vehicle, realSp: sp, narrowFactor: car ? 2.5 : 1, pen: car ? pen.car : pen.bike, block, narrowBlock: car && !relaxNarrow, gapPen, noGaps: !opt.gaps, wrongWay: opt.vehicle === 'bike' && !!opt.wrongWay, noCar: car && noCar.size ? noCar : null };
    if (mode === 'short') return { ...base, mode: 'short', costSp: sp };
    if (mode === 'few') return { ...base, mode: 'time', P: 900, costSp: sp };
    if (mode === 'gali') return { ...base, mode: 'time', P: lightWait() * 1.5, costSp: speeds(true, when) };
    return { ...base, mode: 'time', P: lightWait(), costSp: sp };
  }
  function go() {
    routeLayer.clearLayers(); results = {}; $('result').innerHTML = '';
    if (!G || !A || !B) { updateHash(); idle(); return; }
    if (stops.length) return goMulti();
    relaxNarrow = false;
    let mask = Core.usable(G, routeOpts('best'));
    const s = Core.nearest(G, A.lat, A.lng, mask), d = Core.nearest(G, B.lat, B.lng, mask);
    if (!s || !d || s.m > 800 || d.m > 800) { status(t('outside_area'), true); return; }
    if (s.i === d.i) { status(t('same_spot'), true); return; }
    // several nearby road points at both ends (e.g. either side of a divided road); one search picks the best pair
    const best = Core.route(G, Z, ends(A, mask, 'best'), ends(B, mask, 'best'), routeOpts('best'));
    if (!best && opt.vehicle === 'car' && !relaxNarrow) { relaxNarrow = true; return goRelaxed(); }
    if (!best) { status(t('no_route'), true); return; }
    results = { best };
    for (const m of ['gali', 'short', 'few']) results[m] = Core.route(G, Z, ends(A, mask, m), ends(B, mask, m), routeOpts(m));
    for (const m of Object.keys(results)) if (!results[m]) delete results[m];
    if (!results[sel]) sel = 'best';
    results._dst = best.path[best.path.length - 1];
    status(t('tap_compare'));
    updateHash(); saveRecent();
    render();
    if (isPhone()) sheet(false); // new route on a phone: compact card, map in view
    const bnd = L.latLngBounds([[A.lat, A.lng], [B.lat, B.lng]]);
    if (!paused() && (isPhone() || !map.getBounds().pad(-0.1).contains(bnd))) map.fitBounds(bnd, { padding: isPhone() ? [40, 40] : [60, 60], paddingBottomRight: isPhone() ? [30, Math.round($('panel').offsetHeight + 30)] : [60, 60] });
  }
  // nearby road points for a pin, with the cost of getting from the pin to each (metres for 'short', seconds otherwise)
  function ends(P, mask, mode) {
    const m = new Map();
    for (const c of Core.nearMany(G, P.lat, P.lng, 35, 6, mask)) m.set(c.i, mode === 'short' ? c.m : c.m / 1.4);
    return m;
  }
  // A car can't reach the spot without a very narrow lane: route anyway (lanes still cost more) and say so
  function goRelaxed() {
    const mask = Core.usable(G, routeOpts('best'));
    const s = Core.nearest(G, A.lat, A.lng, mask), d = Core.nearest(G, B.lat, B.lng, mask);
    const best = s && d && Core.route(G, Z, ends(A, mask, 'best'), ends(B, mask, 'best'), routeOpts('best'));
    if (!best) { status(t('no_route'), true); return; }
    results = { best, _dst: best.path[best.path.length - 1] };
    for (const m of ['gali', 'short', 'few']) { const r = Core.route(G, Z, ends(A, mask, m), ends(B, mask, m), routeOpts(m)); if (r) results[m] = r; }
    if (!results[sel]) sel = 'best';
    status(t('only_narrow'), true); updateHash(); saveRecent(); render();
  }
  const mins = r => Math.max(1, Math.round((r.time + sigWait(r)) / 60));
  const km = r => (r.len / 1000).toFixed(r.len < 10000 ? 1 : 0);
  const galiPct = r => Math.round(100 * r.small / Math.max(1, r.len));

  // the closest point to a pin on a road touching the route's first/last node; the line starts/ends there
  function snapOnRoad(node, la, lo) {
    const a = G.adj[node], cx = Math.cos(la * Math.PI / 180);
    let best = [G.lat[node], G.lon[node]], bd = Core.hav(la, lo, best[0], best[1]), via = -1;
    for (let k = 0; k < a.length; k += 3) {
      if (a[k + 2] & Core.GAP) continue;
      const v = a[k], ax = G.lon[node] * cx, ay = G.lat[node], bx = G.lon[v] * cx, by = G.lat[v], px = lo * cx, py = la;
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy; if (!L2) continue;
      const tt = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)), q = [ay + tt * dy, (ax + tt * dx) / cx];
      const d = Core.hav(la, lo, q[0], q[1]); if (d < bd - 0.5) { bd = d; best = q; via = v; }
    }
    return { p: best, via };
  }
  function routeLL(r) {
    const ll = r.path.map(i => [G.lat[i], G.lon[i]]), n = r.path.length;
    if (A && n > 1) { const s = snapOnRoad(r.path[0], A.lat, A.lng); if (s.via === r.path[1]) ll[0] = s.p; else if (s.via >= 0) ll.unshift(s.p); }
    if (B && n > 1) { const e = snapOnRoad(r.path[n - 1], B.lat, B.lng); if (e.via === r.path[n - 2]) ll[ll.length - 1] = e.p; else if (e.via >= 0) ll.push(e.p); }
    return ll;
  }
  function render() {
    routeLayer.clearLayers();
    const ids = Object.keys(MODES).filter(k => results[k]);
    for (const id of [...ids].sort((a, b) => (a === sel) - (b === sel))) {
      const r = results[id], ll = routeLL(r), on = id === sel;
      drawLine(ll, MODES[id].color, on, routeLayer, () => { sel = id; render(); });
    }
    { // dotted line from each pin to where the route meets the road
      const ll = routeLL(results[sel]);
      for (const [pin, q] of [[A, ll[0]], [B, ll[ll.length - 1]]]) if (pin && Core.hav(pin.lat, pin.lng, q[0], q[1]) > 8)
        L.polyline([[pin.lat, pin.lng], q], { color: gameOn() ? '#fff' : '#334', weight: 2.5, opacity: .7, dashArray: '2 7', lineCap: 'round', interactive: false }).addTo(routeLayer);
    }
    const cur = results[sel];
    for (const z of new Set(cur.signals)) { const c = Z.clusters[z]; L.circleMarker([c.lat, c.lon], { radius: 9, color: '#fff', weight: 2.5, fillColor: c.kind === 'sure' ? '#e5383b' : '#f2a516', fillOpacity: 1 }).bindTooltip(t(c.kind === 'sure' ? 'light_on_route' : 'likely_on_route')).addTo(routeLayer); }
    const sh = results.short || cur; let why;
    if (sel === 'short') why = cur.signals.length ? t('why_short', { l: t('lights', { n: cur.signals.length }) }) : t('why_short_none');
    else if (sel === 'gali') {
      const b = results.best, dm = mins(b) - mins(cur), ds = b.signals.length - cur.signals.length;
      why = (ds > 0 ? t('fewer_than_best', { n: ds }) : cur.signals.length ? t('same_lights_best') : t('no_lights_cap')) + ' ' + (dm > 0 ? t('min_quicker', { n: dm }) : dm < 0 ? t('min_slower', { n: -dm }) : t('same_time')) + ' ' + t('go_slow');
    } else {
      const ds = sh.signals.length - cur.signals.length, dk = (cur.len - sh.len) / 1000, dm = mins(sh) - mins(cur);
      if (ds <= 0 && Math.abs(dk) < 0.05) why = t('why_same_short');
      else if (ds > 0) why = t('why_skips', { n: ds, extra: dk > 0.05 ? t('km_more', { k: dk.toFixed(1) }) : t('same_dist') }) + (dm > 0 ? ' ' + t('saves_min', { n: dm }) : '');
      else why = dk > 0.05 ? t('why_longer_quicker', { k: dk.toFixed(1) }) : t('why_quickest');
    }
    const warn = cur.against > 0 ? `<div class="warn">⚠️ ${esc(t('wrong_warn', { m: Math.round(cur.against / 10) * 10 }))}</div>` : opt.vehicle !== 'car' ? '' : cur.tight > 40 ? `<div class="warn">${esc(t('tight_warn', { k: (cur.tight / 1000).toFixed(1), w: cur.minW.toFixed(1) }))}</div>`
      : cur.narrow > 100 ? `<div class="warn">${esc(t('narrow_warn', { k: (cur.narrow / 1000).toFixed(1) }))}</div>` : '';
    const repOn = reportsOnRoute(cur).filter(x => x.t !== 'redlight');
    const repWarn = repOn.length ? `<div class="warn">${esc(t('reports_on_route', { list: [...new Set(repOn.map(x => REPORT[x.t].icon + ' ' + t('rep_' + x.t)))].join(', ') }))}</div>` : '';
    const sameKey = r => r.path.length + '|' + r.len.toFixed(0);
    const same = {}; for (const id of ids) same[id] = ids.find(j => sameKey(results[j]) === sameKey(results[id]));
    $('result').innerHTML = `
      <div class="hero" style="background:${MODES[sel].bg}">
        <div class="k">${esc(t('mode_' + sel))}${sel === 'best' ? ' · ' + esc(t('recommended')) : ''}</div>
        <div class="t">${mins(cur)} ${esc(t('min'))}<small>${km(cur)} km · ${esc(t('lights', { n: cur.signals.length }))}</small></div>
        <div class="g">${esc(t(motor() ? 'pct_gali' : 'pct_lanes', { n: galiPct(cur) }))}</div>
        <div class="eta">${esc(t('arrive_by', { t: arriveAt(cur) }))}${fuelRs(cur) ? ' · ' + esc(t('fuel_cost', { r: fuelRs(cur) })) : ''}</div>
        ${(() => { const v = chowksOnRoute(cur).slice(0, 5).map(c => c.n); return v.length ? `<div class="via">${esc(t('via', { list: v.join(' → ') }))}</div>` : ''; })()}
        <div class="why">${esc(why)}</div>${warn}${repWarn}
        <div class="acts"><button class="go" id="startNav">▶ ${esc(t('start'))}</button><button id="share">${esc(t('share'))}</button></div>
        <a class="gm" id="gmaps" href="${navUrl(cur)}" target="_blank" rel="noopener">${esc(t('open_gmaps'))}</a>
      </div>
      <div class="alts">${ids.map(id => { const r = results[id], dup = same[id] !== id; return `<button class="alt${id === sel ? ' sel' : ''}" data-id="${id}"><i style="background:${MODES[id].color}"></i><b>${esc(t('short_' + id))}</b><span>${dup ? esc(t('same_as', { m: t('short_' + same[id]) })) : mins(r) + ' ' + esc(t('min')) + ' · ' + esc(t('lights_short', { n: r.signals.length }))}</span></button>`; }).join('')}</div>
      ${leaveRow()}${extraRow()}
      <div class="saverow"><span>${esc(t('save_dest'))}</span><button data-p="home">🏠 ${esc(t('home'))}</button><button data-p="work">💼 ${esc(t('work'))}</button><button data-p="other">⭐ ${esc(t('other'))}</button></div>`;
    for (const b of document.querySelectorAll('.alt')) b.onclick = () => { sel = b.dataset.id; render(); };
    for (const b of document.querySelectorAll('.saverow button')) b.onclick = () => savePlace(b.dataset.p);
    $('share').onclick = share; $('startNav').onclick = startNav;
    $('gmaps').onclick = () => recordTrip(cur);
    bindExtra();
    $('panel').classList.add('has-route');
  }
  // arrival clock time and a rough petrol cost for the selected route
  function arriveAt(r) { return new Date(Date.now() + mins(r) * 60000).toLocaleTimeString(opt.lang === 'en' ? 'en-IN' : opt.lang === 'hi' ? 'hi-IN' : 'pa-IN', { hour: 'numeric', minute: '2-digit' }); }
  function fuelRs(r) {
    if (!opt.fuel || !motor()) return 0;
    const kmpl = opt.vehicle === 'bike' ? +opt.bikeKmpl : +opt.carKmpl, price = +opt.fuelPrice;
    if (!(kmpl > 0) || !(price > 0)) return 0;
    return Math.max(1, Math.round(r.len / 1000 / kmpl * price));
  }
  // "Leave now or later?" — same trip at +15/+30/+60 minutes using the time-of-day traffic guess
  function leaveRow() {
    if (opt.traffic !== 'auto' || !results.best || !motor()) return '';
    const s = results.best.path[0], d = results._dst, now = Date.now(), out = [];
    for (const off of [0, 15, 30, 60]) {
      const when = new Date(now + off * 60000);
      const r = off === 0 ? results.best : Core.route(G, Z, s, d, routeOpts('best', when));
      if (r) out.push({ off, m: Math.max(1, Math.round((r.time + r.signals.length * lightWait()) / 60)), tr: autoTraffic(when) });
    }
    const bestM = Math.min(...out.map(x => x.m));
    if (Math.max(...out.map(x => x.m)) - bestM < 2) return '';
    return `<div class="leave"><span>${esc(t('leave'))}</span>${out.map(x => `<em class="${x.m === bestM ? 'win' : ''}"><b>${x.off ? '+' + x.off + ' ' + esc(t('min')) : esc(t('now'))}</b>${x.m} ${esc(t('min'))}</em>`).join('')}</div>`;
  }
  function reportsOnRoute(r) {
    const out = [];
    for (const rep of [...reports, ...localReports]) {
      let best = Infinity, at = 0;
      for (let k = 0; k < r.path.length; k += 1) { const d = Core.hav(rep.la, rep.lo, G.lat[r.path[k]], G.lon[r.path[k]]); if (d < best) { best = d; at = r.cum[k]; } }
      if (best < 35) out.push({ ...rep, at });
    }
    return out;
  }

  function navUrl(r) {
    const p = r.path, n = Math.min(8, Math.max(0, Math.floor(r.len / 500)));
    const smallIdx = []; for (let k = 1; k < p.length - 1; k++) if (((r.info[k] || 0) & 15) >= 5) smallIdx.push(k);
    const pool = smallIdx.length >= n ? smallIdx : p.map((_, k) => k).slice(1, -1);
    const wp = []; for (let k = 1; k <= n && pool.length; k++) { const i = p[pool[Math.floor(k * (pool.length - 1) / (n + 1))]]; wp.push(G.lat[i].toFixed(5) + ',' + G.lon[i].toFixed(5)); }
    const f = x => x.lat.toFixed(5) + ',' + x.lng.toFixed(5);
    return `https://www.google.com/maps/dir/?api=1&origin=${f(A)}&destination=${f(B)}${wp.length ? '&waypoints=' + encodeURIComponent(wp.join('|')) : ''}&travelmode=${({ bike: 'two-wheeler', cycle: 'bicycling', walk: 'walking' })[opt.vehicle] || 'driving'}`;
  }

  /* ---------------- share link ---------------- */
  function updateHash() {
    if (!A || !B) { if (location.hash) history.replaceState(null, '', location.pathname + location.search); return; }
    const p = new URLSearchParams({ c: opt.city, a: A.lat.toFixed(5) + ',' + A.lng.toFixed(5), b: B.lat.toFixed(5) + ',' + B.lng.toFixed(5), an: $('qA').value, bn: $('qB').value });
    history.replaceState(null, '', '#' + p.toString());
  }
  function fromHash() {
    if (!location.hash.includes('a=')) return false;
    const p = new URLSearchParams(location.hash.slice(1)), pa = (p.get('a') || '').split(',').map(Number), pb = (p.get('b') || '').split(',').map(Number);
    if (pa.length !== 2 || pb.length !== 2 || pa.some(isNaN) || pb.some(isNaN)) return false;
    setPoint('A', pa, p.get('an') || '', true); setPoint('B', pb, p.get('bn') || '', true);
    map.fitBounds([pa, pb], { padding: [50, 50] });
    return true;
  }
  async function share() {
    const r = results[sel], url = location.href;
    const text = `${$('qA').value || t('start_pt')} → ${$('qB').value || t('dest_pt')}: ${mins(r)} ${t('min')}, ${km(r)} km, ${t('lights', { n: r.signals.length })} (Green Route)`;
    if (navigator.share) { try { await navigator.share({ title: 'Green Route', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast(t('link_copied')); }
    catch (e) { location.href = 'https://wa.me/?text=' + encodeURIComponent(text + '\n' + url); }
  }

  /* ---------------- saved places & recent trips ---------------- */
  let places = store.get('gr-places', []), recent = store.get('gr-recent', []);
  const placeKey = () => places.filter(p => p.city === opt.city);
  function savePlace(kind) {
    if (!B) return;
    if (kind === 'other') {
      const row = document.querySelector('.saverow');
      row.innerHTML = `<input id="pname" maxlength="24" placeholder="${esc(t('place_name'))}" aria-label="${esc(t('place_name'))}"><button id="psave">${esc(t('save'))}</button>`;
      $('pname').focus();
      const done = () => { const n = $('pname').value.trim(); if (!n) return; addPlace(n, '⭐'); };
      $('psave').onclick = done; $('pname').onkeydown = e => { if (e.key === 'Enter') done(); };
      return;
    }
    addPlace(t(kind), kind === 'home' ? '🏠' : '💼', kind);
  }
  function addPlace(name, icon, kind) {
    places = places.filter(p => !(p.city === opt.city && (kind ? p.kind === kind : p.n === name)));
    places.push({ n: name, icon, kind: kind || '', la: +B.lat.toFixed(6), lo: +B.lng.toFixed(6), city: opt.city });
    store.set('gr-places', places); toast(t('place_saved', { n: name })); drawQuick(); drawPlacesList(); commuteKey = ''; drawCards();
    const row = document.querySelector('.saverow'); if (row) row.innerHTML = `<span>✓ ${esc(t('place_saved', { n: name }))}</span>`;
  }
  function saveRecent() {
    const e = { an: $('qA').value, bn: $('qB').value, a: [+A.lat.toFixed(5), +A.lng.toFixed(5)], b: [+B.lat.toFixed(5), +B.lng.toFixed(5)], city: opt.city };
    recent = [e, ...recent.filter(x => !(Core.hav(x.a[0], x.a[1], e.a[0], e.a[1]) < 50 && Core.hav(x.b[0], x.b[1], e.b[0], e.b[1]) < 50))].slice(0, 8);
    store.set('gr-recent', recent);
  }
  function drawQuick() {
    const q = $('quick'), list = placeKey();
    q.hidden = !!B || !list.length;
    q.innerHTML = list.map((p, i) => `<button data-i="${i}">${p.icon} ${esc(p.n)}</button>`).join('');
    for (const b of q.children) b.onclick = () => goPlace(list[+b.dataset.i]);
  }
  function goPlace(p) {
    if (!A) locate(true, () => setPoint('B', [p.la, p.lo], p.n));
    setPoint('B', [p.la, p.lo], p.n);
  }
  function drawPlacesList() {
    const list = placeKey();
    $('placesList').innerHTML = list.length ? list.map((p, i) => `<div class="prow"><span>${p.icon} ${esc(p.n)}</span><button data-i="${i}" aria-label="${esc(t('delete'))}">✕</button></div>`).join('') : `<small>${esc(t('no_places'))}</small>`;
    for (const b of $('placesList').querySelectorAll('button')) b.onclick = () => { const p = list[+b.dataset.i]; places = places.filter(x => x !== p); store.set('gr-places', places); drawPlacesList(); drawQuick(); };
  }

  /* ---------------- search: local place index + online search + voice ---------------- */
  const TYPE_ICON = { fuel: '⛽', ev: '🔌', hospital: '🏥', clinic: '🩺', pharmacy: '💊', atm: '🏧', bank: '🏦', school: '🏫', college: '🎓', restaurant: '🍽️', cafe: '☕', hotel: '🏨', police: '👮', bus: '🚌', train: '🚆', cinema: '🎬', market: '🛍️', park: '🌳', sport: '🏟️', govt: '🏛️', area: '🏘️', road: '🛣️', shop: '🏪', sight: '📍', office: '🏢', temple: '🛕', gurdwara: 'ੴ', mosque: '🕌', church: '⛪', chowk: '🔶', other: '📍' };
  // words that mean "find the nearest one of these" (English, Hinglish, Hindi, Punjabi)
  const CATS = {
    fuel: ['petrol pump', 'petrol', 'pump', 'fuel', 'diesel', 'cng', 'पेट्रोल पंप', 'पेट्रोल', 'ਪੈਟਰੋਲ ਪੰਪ', 'ਪੈਟਰੋਲ'],
    ev: ['ev charging', 'charging station', 'charging'],
    chowk: ['chowk', 'chowks', 'chauk', 'chownk', 'चौक', 'ਚੌਂਕ', 'ਚੌਕ'],
    hospital: ['hospital', 'aspatal', 'haspatal', 'hospitals', 'अस्पताल', 'हॉस्पिटल', 'ਹਸਪਤਾਲ'],
    clinic: ['clinic', 'doctor', 'doctors', 'dentist', 'डॉक्टर', 'ਡਾਕਟਰ'],
    pharmacy: ['chemist', 'medical store', 'medical', 'pharmacy', 'dawai', 'dawa', 'दवाई', 'केमिस्ट', 'ਦਵਾਈ', 'ਕੈਮਿਸਟ'],
    atm: ['atm', 'एटीएम', 'ਏਟੀਐਮ'], bank: ['bank', 'बैंक', 'ਬੈਂਕ'],
    temple: ['mandir', 'temple', 'मंदिर', 'ਮੰਦਰ'], gurdwara: ['gurdwara', 'gurudwara', 'gurduara', 'गुरुद्वारा', 'ਗੁਰਦੁਆਰਾ'],
    mosque: ['masjid', 'mosque', 'मस्जिद', 'ਮਸਜਿਦ'], church: ['church', 'girja', 'चर्च', 'ਚਰਚ'],
    school: ['school', 'स्कूल', 'ਸਕੂਲ'], college: ['college', 'university', 'कॉलेज', 'ਕਾਲਜ'],
    restaurant: ['restaurant', 'dhaba', 'khana', 'food', 'ढाबा', 'ਢਾਬਾ'], cafe: ['cafe', 'coffee', 'bakery', 'sweets', 'mithai', 'मिठाई', 'ਮਿਠਾਈ'],
    hotel: ['hotel', 'होटल', 'ਹੋਟਲ'], police: ['police station', 'police', 'thana', 'chowki', 'थाना', 'पुलिस', 'ਥਾਣਾ', 'ਪੁਲਿਸ'],
    bus: ['bus stand', 'bus stop', 'bus adda', 'बस स्टैंड', 'ਬੱਸ ਅੱਡਾ'], train: ['railway station', 'railway', 'station', 'train', 'रेलवे स्टेशन', 'ਰੇਲਵੇ ਸਟੇਸ਼ਨ'],
    park: ['park', 'garden', 'पार्क', 'ਪਾਰਕ'], market: ['market', 'bazaar', 'bazar', 'mall', 'बाज़ार', 'मार्केट', 'ਬਾਜ਼ਾਰ'],
    cinema: ['cinema', 'movie', 'theatre', 'pvr', 'सिनेमा', 'ਸਿਨੇਮਾ'], sport: ['gym', 'stadium', 'जिम', 'ਜਿਮ'], govt: ['post office', 'court', 'dc office']
  };
  const NEAR_WORDS = /\b(near me|nearby|nearest|closest|paas|pass|kol|nede|najdik|nazdeek)\b|पास|नज़दीक|ਨੇੜੇ|ਕੋਲ/g;
  let PL = [];
  async function loadPlaces(name) {
    PL = [];
    try {
      const j = await getJSON(`data/v3/${name}-places.json`);
      const mk = (n, la, lo, ty, alt, st) => { const key = norm(n + ' ' + (alt || '')); return { n, la, lo, ty, st: st || '', key, tok: key.split(' '), sk: key.split(' ').map(skel) }; };
      PL = j.p.map(p => mk(p[0], p[1], p[2], p[3], p[4], p[5]));
      // Localities and streets that only appear in shop/clinic addresses (e.g. "Urban Estate Phase II") become searchable too
      const have = new Set(PL.map(p => norm(p.n))), groups = new Map();
      for (const p of PL) {
        if (!p.st) continue;
        const nm = String(p.st).split(',')[0].replace(/\b(jalandhar|ludhiana|amritsar|phagwara|mohali|chandigarh|patiala|punjab)\b.*$/i, '').trim();
        if (nm.length < 4 || /^\d+$/.test(nm) || /^(near|opp|opposite|behind|beside|in front|nr\.?|h\.? ?no|house|shop|plot|sco|#)\b/i.test(nm) || have.has(norm(nm))) continue;
        const g = groups.get(norm(nm)) || { n: nm, pts: [] }; g.pts.push([p.la, p.lo]); groups.set(norm(nm), g);
      }
      for (const g of groups.values()) {
        const la = g.pts.reduce((a, x) => a + x[0], 0) / g.pts.length, lo = g.pts.reduce((a, x) => a + x[1], 0) / g.pts.length;
        if (g.pts.some(x => Core.hav(la, lo, x[0], x[1]) > 3000)) continue;
        PL.push(mk(g.n, +la.toFixed(5), +lo.toFixed(5), /\b(road|rd|marg|bazar|bazaar|chowk|street|gali)\b/i.test(g.n) ? 'road' : 'area', '', ''));
      }
    } catch (e) { }
  }
  // Devanagari / Gurmukhi → rough Latin, so "मॉडल टाउन" can match "Model Town"
  const TR = {};
  'अ a|आ a|इ i|ई i|उ u|ऊ u|ए e|ऐ ai|ओ o|औ au|क k|ख kh|ग g|घ gh|ङ n|च ch|छ chh|ज j|झ jh|ञ n|ट t|ठ th|ड d|ढ dh|ण n|त t|थ th|द d|ध dh|न n|प p|फ ph|ब b|भ bh|म m|य y|र r|ल l|व v|श sh|ष sh|स s|ह h|ड़ r|ढ़ rh|क़ q|ख़ kh|ग़ g|ज़ z|फ़ f|ा a|ि i|ी i|ु u|ू u|े e|ै ai|ो o|ौ au|ॉ o|ं n|ँ n|ः h|्  |ਅ a|ਆ a|ਇ i|ਈ i|ਉ u|ਊ u|ਏ e|ਐ ai|ਓ o|ਔ au|ਕ k|ਖ kh|ਗ g|ਘ gh|ਙ n|ਚ ch|ਛ chh|ਜ j|ਝ jh|ਞ n|ਟ t|ਠ th|ਡ d|ਢ dh|ਣ n|ਤ t|ਥ th|ਦ d|ਧ dh|ਨ n|ਪ p|ਫ ph|ਬ b|ਭ bh|ਮ m|ਯ y|ਰ r|ਲ l|ਵ v|ਸ s|ਸ਼ sh|ਹ h|ੜ r|ਜ਼ z|ਫ਼ f|ਖ਼ kh|ਗ਼ g|ਾ a|ਿ i|ੀ i|ੁ u|ੂ u|ੇ e|ੈ ai|ੋ o|ੌ au|ੰ n|ਂ n|ੱ |੍ '.split('|').forEach(x => { const [k, v] = x.split(' '); TR[k] = v || ''; });
  const CONS = /[\u0915-\u0939\u0958-\u095F\u0A15-\u0A39\u0A59-\u0A5E]/;
  TR['\u093C'] = ''; TR['\u0A3C'] = '';
  function translit(s) {
    let out = '';
    const ch = [...s.normalize('NFC')];
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (TR[c] === undefined) { out += c; continue; }
      out += TR[c];
      const nx = ch[i + 1];
      if (CONS.test(c) && nx && CONS.test(nx)) out += 'a'; // inherent vowel between consonants
    }
    return out;
  }
  const hasIndic = s => /[ऀ-ॿ਀-੿]/.test(s);
  function norm(s) { return String(s).toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').replace(/\s+/g, ' ').trim(); }
  const skel = w => w.length >= 3 && /^[a-z0-9]+$/.test(w) ? w.replace(/[aeiouwyh]/g, '').replace(/(.)\1+/g, '$1') : '';
  function localSearch(q, limit = 8) {
    const qs = [...new Set([norm(q), ...(hasIndic(q) ? [norm(translit(q))] : [])])].filter(Boolean);
    const here = nearRef(), out = [];
    for (const qn of qs) {
      const qt = qn.split(' '), qsk = qt.map(skel);
      for (const p of PL) {
        let score = 0, ok = true;
        for (let k = 0; k < qt.length; k++) {
          const w = qt[k];
          let best = 0;
          for (let j = 0; j < p.tok.length; j++) {
            const tk = p.tok[j];
            if (tk === w) { best = Math.max(best, 3); }
            else if (tk.startsWith(w)) best = Math.max(best, w.length >= 2 ? 2 : 1);
            else if (w.length >= 4 && tk.includes(w)) best = Math.max(best, 1);
            else if (qsk[k] && qsk[k].length >= 2 && p.sk[j] && p.sk[j].startsWith(qsk[k])) best = Math.max(best, 0.8);
          }
          if (!best) { ok = false; break; }
          score += best;
        }
        if (!ok) continue;
        if (p.key.startsWith(qn)) score += 2;
        const nn = norm(p.n), nsk = nn.split(' ').map(skel).join(' '), qskj = qsk.join(' ');
        if (nn === qn || (qskj.replace(/ /g, '') && nsk === qskj)) score += 4; // the whole name matches exactly
        else if (p.tok.length > qt.length) score -= 0.4 * (p.tok.length - qt.length);
        if (['area', 'market', 'train', 'bus', 'hospital', 'college', 'road'].includes(p.ty)) score += 0.7;
        if (p.ty === 'chowk') score += 1.2;
        const dkm = Core.hav(here[0], here[1], p.la, p.lo) / 1000;
        score -= Math.min(2, dkm / 6) + p.n.length / 80;
        out.push({ p, score });
      }
    }
    out.sort((a, b) => b.score - a.score);
    const seen = new Set(), res = [];
    for (const { p } of out) { const k = p.n + '|' + p.ty; if (seen.has(k)) continue; seen.add(k); res.push(placeItem(p, here)); if (res.length >= limit) break; }
    return res;
  }
  function nearRef() { if (lastFix) return [lastFix.lat, lastFix.lng]; if (A) return [A.lat, A.lng]; const c = map.getCenter(); return [c.lat, c.lng]; }
  const distLabel = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
  function placeItem(p, here) {
    const d = Core.hav(here[0], here[1], p.la, p.lo);
    return { name: p.n, sub: [t('ty_' + p.ty), p.st, distLabel(d)].filter(Boolean).join(' · '), lat: p.la, lon: p.lo, icon: TYPE_ICON[p.ty] || '📍', local: true };
  }
  // "petrol pump", "nearest hospital", "ATM paas", "गुरुद्वारा" → nearest places of that type
  function categoryOf(q) {
    const qn = norm(q).replace(NEAR_WORDS, ' ').replace(/\s+/g, ' ').trim();
    for (const [ty, words] of Object.entries(CATS)) for (const w of words) if (qn === norm(w)) return ty;
    return null;
  }
  function nearestOfType(ty, limit = 8) {
    const here = nearRef();
    if (ty === 'chowk') return CH.filter(c => c.n).map(c => ({ c, d: Core.hav(here[0], here[1], c.la, c.lo) })).sort((a, b) => a.d - b.d).slice(0, limit)
      .map(x => ({ name: x.c.n, sub: t('ty_chowk') + ' · ' + distLabel(x.d), lat: x.c.la, lon: x.c.lo, icon: TYPE_ICON.chowk, local: true }));
    return PL.filter(p => p.ty === ty).map(p => ({ p, d: Core.hav(here[0], here[1], p.la, p.lo) })).sort((a, b) => a.d - b.d).slice(0, limit).map(x => placeItem(x.p, here));
  }

  const ROMAN = { 1: 'i', 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v', 6: 'vi', 7: 'vii', 8: 'viii', 9: 'ix', 10: 'x' };
  function variants(q) {
    const base = q.replace(/[,\s]*(jalandhar|jullundur|ludhiana|amritsar|phagwara|mohali|sas nagar|chandigarh|patiala)(\s*city)?\s*$/i, '').trim() || q;
    const rom = base.replace(/\b(phase|ph|sector|block)\s*\.?\s*(\d{1,2})\b/gi, (m, w, n) => `${w} ${ROMAN[n] || n}`);
    const noNum = base.replace(/\b(phase|ph)\s*\.?\s*(\d{1,2}|[ivx]+)\b/gi, '').replace(/\s+/g, ' ').trim();
    const lat = hasIndic(base) ? translit(base) : '';
    return [...new Set([base, rom, noNum, lat].filter(x => x && x.length > 1))];
  }
  const searchBox = () => { const b = CITIES[opt.city].bbox; return [b[1] - 0.2, b[0] - 0.2, b[3] + 0.2, b[2] + 0.2]; };
  const distC = (la, lo) => Core.hav(la, lo, CITIES[opt.city].center[0], CITIES[opt.city].center[1]);
  async function photon(q, sig) {
    const c = CITIES[opt.city].center, b = searchBox();
    const j = await (await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${c[0]}&lon=${c[1]}&limit=6&lang=en&bbox=${b.join(',')}`, { signal: sig })).json();
    return j.features.map(f => { const p = f.properties; const sub = [p.street, p.district || p.locality, p.city || p.county].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i && v !== p.name).join(', '); return { name: p.name || p.street || 'Place', sub, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], icon: '🔎' }; });
  }
  async function nominatim(q, sig) {
    const b = searchBox();
    const n = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=in&bounded=1&viewbox=${b[0]},${b[3]},${b[2]},${b[1]}&q=${encodeURIComponent(q)}`, { signal: sig })).json();
    return n.map(x => { const parts = x.display_name.split(',').map(s => s.trim()); return { name: parts[0], sub: parts.slice(1, 4).join(', '), lat: +x.lat, lon: +x.lon, icon: '🔎' }; });
  }
  function mergeInto(items, list) {
    for (const it of list) {
      if (distC(it.lat, it.lon) > 40000) continue;
      if (items.some(x => norm(x.name) === norm(it.name) && Core.hav(x.lat, x.lon, it.lat, it.lon) < 400)) continue;
      items.push(it);
    }
    return items;
  }
  // Full search used by typing and by voice: saved places, local index, then online services
  async function findPlaces(q, sig, onUpdate) {
    // sentences typed or dictated with the keyboard mic: "Model Town jana hai", "ghar le chalo"
    const stripped = stripFiller(q);
    if (stripped && stripped !== norm(q)) q = stripped;
    const hw = norm(q);
    if (HOME_W.includes(hw) || WORK_W.includes(hw)) {
      const p = placeKey().find(x => x.kind === (HOME_W.includes(hw) ? 'home' : 'work'));
      if (p) { const r = [{ name: p.n, sub: t('saved_place'), lat: p.la, lon: p.lo, icon: p.icon }]; onUpdate && onUpdate(r); return r; }
    }
    const cat = categoryOf(q);
    if (cat && PL.length) { const r = nearestOfType(cat); if (r.length) { r.forEach(x => x.sub = t('nearest') + ' · ' + x.sub); onUpdate && onUpdate(r); return r; } }
    const qn = norm(q);
    let items = placeKey().filter(p => norm(p.n).startsWith(qn)).map(p => ({ name: p.n, sub: t('saved_place'), lat: p.la, lon: p.lo, icon: p.icon }));
    for (const v of variants(q)) mergeInto(items, localSearch(v));
    onUpdate && onUpdate(items);
    const vs = variants(q);
    await Promise.all(vs.slice(0, 3).map(v => photon(v, sig).then(r => { mergeInto(items, r); onUpdate && onUpdate(items); }).catch(() => { })));
    if (items.length < 3) {
      await new Promise(r => setTimeout(r, 400));
      if (sig && sig.aborted) return items;
      try { mergeInto(items, await nominatim(vs[1] || vs[0], sig)); } catch (e) { }
      onUpdate && onUpdate(items);
    }
    return items;
  }

  function setupSearch(which) {
    const inp = $('q' + which), drop = $('d' + which); let t1, ctl, items = [], seq = 0;
    const show = html => { drop.innerHTML = html; drop.hidden = !html; };
    const pick = i => { const it = items[i]; if (!it) return; show(''); inp.blur(); if (it.trip) { setPoint('A', it.trip.a, it.trip.an, true); setPoint('B', it.trip.b, it.trip.bn); return; } setPoint(which, [it.lat, it.lon], it.name); map.panTo([it.lat, it.lon]); };
    const row = (it, i) => `<button data-i="${i}"><b>${it.icon ? it.icon + ' ' : ''}${esc(it.name)}</b><small>${esc(it.sub || '')}</small></button>`;
    const startMenu = () => {
      items = [];
      let h = which === 'A' ? `<button class="loc" data-loc="1">◎ ${esc(t('use_location'))}</button>` : '';
      h += `<div class="chips">${['chowk', 'fuel', 'hospital', 'atm', 'pharmacy', 'gurdwara', 'temple', 'market', 'bus'].map(ty => `<button data-cat="${ty}">${TYPE_ICON[ty]} ${esc(t('ty_' + ty))}</button>`).join('')}</div>`;
      for (const p of placeKey()) items.push({ name: p.n, sub: t('saved_place'), lat: p.la, lon: p.lo, icon: p.icon });
      for (const r of recent.filter(r => r.city === opt.city).slice(0, 4)) items.push({ name: `${r.an || t('start_pt')} → ${r.bn || t('dest_pt')}`, sub: t('recent_trip'), trip: r, icon: '🕘' });
      show(h + items.map(row).join(''));
    };
    const draw = list => { items = list.slice(0, 10); show(items.length ? items.map(row).join('') : `<button disabled><small>${esc(t('searching'))}</small></button>`); };
    const run = q => {
      clearTimeout(t1); const my = ++seq;
      t1 = setTimeout(async () => {
        if (ctl) ctl.abort(); ctl = new AbortController();
        const res = await findPlaces(q, ctl.signal, r => { if (my === seq) draw(r); });
        if (my === seq && !res.length) show(`<button disabled><small>${esc(t('no_places_found'))}</small></button>`);
      }, PL.length ? 120 : 250);
    };
    inp.addEventListener('focus', () => { inp.select(); if (!inp.value || inp.value === t('pinned') || inp.value === t('my_location')) startMenu(); });
    inp.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inp) show(''); }, 200));
    inp.addEventListener('input', () => { const q = inp.value.trim(); if (q.length < 2) { startMenu(); return; } run(q); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); pick(0); } if (e.key === 'Escape') show(''); });
    drop.addEventListener('pointerdown', e => e.preventDefault());
    drop.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.loc) { show(''); inp.blur(); locate(true); }
      else if (b.dataset.cat) { inp.value = t('ty_' + b.dataset.cat); draw(nearestOfType(b.dataset.cat).map(x => (x.sub = t('nearest') + ' · ' + x.sub, x))); if (!items.length) show(`<button disabled><small>${esc(t('none_nearby'))}</small></button>`); }
      else pick(+b.dataset.i);
    });
    setupSearch.pick[which] = pick;
  }
  setupSearch.pick = {};

  /* ---------------- voice search: "ghar le chalo", "Model Town jana hai", "nearest petrol pump" ---------------- */
  const FILLER = ['take me to', 'take me', 'navigate to', 'directions to', 'direction to', 'route to', 'go to', 'show me', 'show', 'i want to go to', 'i want to go', 'please', 'plz', 'jaldi',
    'mujhe', 'mujhko', 'hame', 'hamein', 'humein', 'mainu', 'menu', 'manu', 'asi', 'assi', 'sanu', 'ji', 'bhai', 'paaji', 'yaar',
    'le chalo', 'lai chalo', 'le chal', 'lai chal', 'le jao', 'lai jao', 'chalo', 'chalna hai', 'chalna', 'jana hai', 'jaana hai', 'jana he', 'jana h', 'jana ae', 'jaana ae', 'jaana', 'jana', 'janda', 'jaanda', 'pahuncha do', 'pahunchao', 'pohncha do',
    'ka rasta', 'da rasta', 'ka raasta', 'da raasta', 'rasta', 'raasta', 'route', 'ki taraf', 'wal', 'tak', 'ko', 'nu', 'hai',
    'मुझे', 'हमें', 'ले चलो', 'ले चल', 'ले जाओ', 'चलो', 'चलना है', 'जाना है', 'जाना', 'पहुँचाओ', 'पहुंचाओ', 'का रास्ता', 'रास्ता', 'की तरफ़', 'की तरफ', 'तक', 'को', 'है', 'जी',
    'ਮੈਨੂੰ', 'ਸਾਨੂੰ', 'ਲੈ ਚੱਲੋ', 'ਲੈ ਚਲੋ', 'ਲੈ ਜਾਓ', 'ਚੱਲੋ', 'ਚਲੋ', 'ਜਾਣਾ ਹੈ', 'ਜਾਣਾ', 'ਦਾ ਰਸਤਾ', 'ਰਸਤਾ', 'ਵੱਲ', 'ਤੱਕ', 'ਨੂੰ', 'ਹੈ', 'ਜੀ'].sort((a, b) => b.length - a.length);
  const HOME_W = ['ghar', 'gher', 'home', 'house', 'घर', 'ਘਰ'], WORK_W = ['office', 'ofis', 'offc', 'daftar', 'dafter', 'kaam', 'work', 'dukaan', 'dukan', 'दफ़्तर', 'दफ्तर', 'ऑफिस', 'ऑफ़िस', 'ਦਫ਼ਤਰ', 'ਦਫਤਰ', 'ਆਫ਼ਿਸ'];
  function stripFiller(s) {
    let x = ' ' + norm(s) + ' ';
    for (const f of FILLER) x = x.split(' ' + norm(f) + ' ').join(' ');
    return x.replace(/\s+/g, ' ').trim();
  }
  async function voiceCommand(text) {
    $('micText').textContent = '“' + text + '”';
    let from = null, to = stripFiller(text);
    // "X se Y", "from X to Y", "X ton Y" → both ends
    const m = norm(text).match(/^(?:from )?(.+?) (?:se|to|ton|toh|से|ਤੋਂ) (.+)$/);
    if (m && !/^(go|take me|navigate|route)$/.test(m[1])) { const a = stripFiller(m[1]), b = stripFiller(m[2]); if (a && b) { from = a; to = b; } }
    if (!to) { voiceDone(t('voice_not_understood')); return; }
    const resolve = async q => {
      const qn = norm(q);
      if (HOME_W.includes(qn) || WORK_W.includes(qn)) {
        const kind = HOME_W.includes(qn) ? 'home' : 'work';
        const p = placeKey().find(x => x.kind === kind);
        if (!p) return { missing: kind };
        return { name: p.n, lat: p.la, lon: p.lo };
      }
      const sp = placeKey().find(x => norm(x.n) === qn); if (sp) return { name: sp.n, lat: sp.la, lon: sp.lo };
      const r = await findPlaces(q, null);
      return r[0] || null;
    };
    const dest = await resolve(to);
    if (!dest) { voiceDone(t('voice_no_place', { q: to })); return; }
    if (dest.missing) { voiceDone(t('voice_save_first', { p: t(dest.missing) })); return; }
    let src = null; if (from) src = await resolve(from);
    voiceDone(t('voice_going', { p: dest.name }), true);
    if (src && !src.missing) setPoint('A', [src.lat, src.lon], src.name, true);
    setPoint('B', [dest.lat, dest.lon], dest.name, !A);
    if (!A) locate(true);
    map.panTo([dest.lat, dest.lon]);
  }
  let rec = null;
  function voiceDone(msg, ok) {
    speak(msg); toast(msg);
    setTimeout(() => { $('micSheet').hidden = true; }, ok ? 600 : 1800);
    $('micState').textContent = msg;
  }
  // Brave and some other browsers expose the speech API but block the speech service behind it
  const voiceBlockedBrowser = () => !!navigator.brave || /Firefox|FxiOS|SamsungBrowser\/1[0-5]\b/.test(navigator.userAgent);
  function voiceFail(key) {
    if (rec) { rec.onend = null; try { rec.abort(); } catch (e) { } }
    $('micSheet').hidden = false;
    $('micState').textContent = t(key);
    $('micText').textContent = t('voice_type_tip');
    $('micCancel').textContent = t('type_instead');
    $('micCancel').onclick = () => { $('micSheet').hidden = true; $('micCancel').textContent = t('cancel'); $('micCancel').onclick = cancelVoice; $('qB').focus(); };
  }
  function cancelVoice() { try { rec && rec.abort(); } catch (e) { } $('micSheet').hidden = true; }
  function startVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || voiceBlockedBrowser()) { voiceFail(SR ? 'voice_browser_blocked' : 'voice_unsupported'); return; }
    try { speechSynthesis.cancel(); } catch (e) { }
    rec = new SR(); rec.lang = I18N.voiceLang(); rec.interimResults = true; rec.maxAlternatives = 1; rec.continuous = false;
    $('micSheet').hidden = false; $('micState').textContent = t('listening'); $('micText').textContent = t('voice_examples');
    $('micCancel').textContent = t('cancel'); $('micCancel').onclick = cancelVoice;
    let final = '', heard = '', failed = false; const started = Date.now();
    rec.onresult = e => { let s = ''; for (const r of e.results) { s += r[0].transcript; if (r.isFinal) final = s; } heard = s; $('micText').textContent = '“' + s + '”'; };
    rec.onerror = e => {
      failed = true;
      const map = { 'not-allowed': 'mic_denied', 'service-not-allowed': 'voice_browser_blocked', 'network': 'voice_browser_blocked', 'audio-capture': 'voice_no_mic', 'language-not-supported': 'voice_lang_unsupported' };
      if (e.error === 'no-speech') voiceDone(t('voice_no_speech'));
      else if (e.error === 'aborted') { }
      else voiceFail(map[e.error] || 'voice_browser_blocked');
    };
    rec.onend = () => {
      const said = (final || heard).trim();
      if (said) { voiceCommand(said); return; }
      if (failed || $('micSheet').hidden) return;
      // ended at once without any sound or error: the browser silently refused
      if (Date.now() - started < 1500) voiceFail('voice_browser_blocked'); else voiceDone(t('voice_no_speech'));
    };
    try { rec.start(); } catch (e) { voiceFail('voice_browser_blocked'); }
  }
  $('mic').onclick = startVoice;
  $('micCancel').onclick = cancelVoice;

  /* ---------------- location ---------------- */
  let lastFix = null;
  function locate(asStart, then) {
    if (!navigator.geolocation) { toast(t('no_geo')); return; }
    toast(t('finding_you'));
    navigator.geolocation.getCurrentPosition(p => {
      const ll = L.latLng(p.coords.latitude, p.coords.longitude); lastFix = ll;
      showMe(ll, p.coords.heading, p.coords.speed);
      // switch city automatically if the user is in another supported city
      const other = Object.keys(CITIES).find(k => { const b = CITIES[k].bbox; return ll.lat > b[0] && ll.lat < b[2] && ll.lng > b[1] && ll.lng < b[3]; });
      if (other && other !== opt.city) { switchCity(other).then(() => { if (asStart) setPoint('A', ll, t('my_location')); if (then) then(); }); return; }
      if (asStart) setPoint('A', ll, t('my_location'));
      if (then) then();
      if (!nav) map.setView(ll, Math.max(map.getZoom(), 15));
    }, () => toast(t('geo_denied')), { enableHighAccuracy: true, timeout: 10000 });
  }
  /* ---------------- live position: smooth movement, facing direction, rotating camera ---------------- */
  // me.mode outside navigation: off | follow (north up) | compass (map turns with you) | free (tracking, not following)
  const me = { target: null, disp: null, gpsHead: null, speed: 0, compass: null, head: null, mapRot: 0, mode: 'off' };
  map.createPane('meP'); map.getPane('meP').style.zIndex = 660;
  let meMarker = null, rafId = 0, lastFrame = 0, liveWatch = null, compassOn = false;
  const angLerp = (a, b, k) => { if (a == null) return b; const d = ((b - a) % 360 + 540) % 360 - 180; return (a + d * k + 360) % 360; };
  function showMe(ll, heading, speed) {
    const t = performance.now();
    me.target = L.latLng(ll); if (!me.disp) me.disp = me.target;
    // glide at a steady speed from where the arrow is now to the new fix, over about one fix interval
    me.from = me.disp; me.t0 = t; me.dur = me.lastFixT ? Math.max(250, Math.min(1500, t - me.lastFixT)) : 1; me.lastFixT = t;
    if (heading != null && !isNaN(heading)) me.gpsHead = heading;
    if (speed != null && !isNaN(speed)) me.speed = speed;
    if (!meMarker) meMarker = L.marker(me.target, { icon: L.divIcon({ className: '', html: '<div class="me"><b class="cone"></b><i></i><svg class="arw" viewBox="0 0 24 24"><path d="M12 2.5 19.5 21 12 16.6 4.5 21z"/></svg></div>', iconSize: [26, 26], iconAnchor: [13, 13] }), interactive: false, pane: 'meP' }).addTo(map);
    startLoop();
  }
  function hideMe() { if (meMarker) { map.removeLayer(meMarker); meMarker = null; } me.target = me.disp = me.from = null; me.head = null; me.lastFixT = 0; startLoop(); }
  // phone compass: which way the person is looking
  function onOri(e) {
    let hd = null;
    if (typeof e.webkitCompassHeading === 'number') hd = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number') hd = 360 - e.alpha;
    if (hd == null) return;
    const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    me.compass = angLerp(me.compass, (hd + so + 720) % 360, 0.3);
    startLoop();
  }
  // iPhone: Safari only allows the compass after a permission prompt that must come straight from a tap.
  // If asked at another moment it refuses silently, so we then ask again on the very next tap anywhere.
  let compassArmed = false, compassDenied = false;
  async function startCompass() {
    if (compassOn || compassDenied) return;
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      let res; try { res = await DOE.requestPermission(); } catch (e) { res = 'tap'; }
      if (res === 'tap') { armCompassTap(); return; }
      if (res !== 'granted') { compassDenied = true; toast(t('compass_denied')); return; }
    }
    addEventListener('deviceorientationabsolute', onOri, true); addEventListener('deviceorientation', onOri, true); compassOn = true;
  }
  function armCompassTap() {
    if (compassArmed) return; compassArmed = true;
    const go1 = () => { removeEventListener('touchend', go1, true); removeEventListener('click', go1, true); compassArmed = false; startCompass(); };
    addEventListener('touchend', go1, true); addEventListener('click', go1, true);
  }
  // moving fast: GPS direction is steadier; standing or walking slowly: the compass shows where you face
  function facing() {
    if (me.speed > 2 && me.gpsHead != null) return me.gpsHead;
    if (me.compass != null) return me.compass;
    if (me.gpsHead != null) return me.gpsHead;
    if (nav && nav.routeHead != null) return nav.routeHead;
    return null;
  }
  const isPaused = () => document.body.classList.contains('pausemap');
  const following = () => !isPaused() && (nav ? nav.follow : (me.mode === 'follow' || me.mode === 'compass'));
  const rotating = () => !isPaused() && (nav ? nav.follow && opt.rotate : me.mode === 'compass');
  const tilting = () => !!nav && nav.follow && opt.tilt && !isPaused() && !document.body.classList.contains('radar');
  // which way the MAP should face. Navigating: the road's direction (steady), or GPS direction when moving fast.
  // The shaky phone compass is only used for the map in compass mode; the beam on your dot always uses it.
  function mapTarget() {
    if (nav) { if (nav.snap && nav.lookHead != null) return nav.lookHead; if (me.speed > 3 && me.gpsHead != null) return me.gpsHead; if (nav.routeHead != null) return nav.routeHead; return me.head; }
    return me.head;
  }
  // a point a given distance along the route, and the road's direction there
  function routePoint(r, a) {
    const cum = r.cum, n = r.path.length; a = Math.max(0, Math.min(cum[n - 1], a));
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= a) lo = m; else hi = m; }
    const i = r.path[lo], j = r.path[hi], f = cum[hi] > cum[lo] ? (a - cum[lo]) / (cum[hi] - cum[lo]) : 0;
    return [G.lat[i] + (G.lat[j] - G.lat[i]) * f, G.lon[i] + (G.lon[j] - G.lon[i]) * f];
  }
  const routeBearing = (r, a, b) => { const p = routePoint(r, a), q = routePoint(r, b); return (Core.bearing(p[0], p[1], q[0], q[1]) + 360) % 360; };
  // Leaflet's latLngToLayerPoint rounds to whole pixels (that made the camera step 1 px at a time); this one doesn't
  const layerPt = ll => map.project(ll).subtract(map.getPixelOrigin());
  // camera pan by a sub-pixel amount without the full Leaflet "moveend" redraw every frame
  let panAcc = 0, moveEndT = 0;
  function syncGL() { const b = baseLayer; if (b && b._glMap && b._update) try { b._update(); b._glMap.redraw(); } catch (e) { } }
  function camPan(dx, dy) {
    if (!dx && !dy) return;
    map._rawPanBy(L.point(dx, dy)); map.fire('move'); syncGL();
    panAcc += Math.abs(dx) + Math.abs(dy); clearTimeout(moveEndT);
    const s = map.getSize();
    if (panAcc > Math.min(s.x, s.y) * 0.06) { panAcc = 0; map.fire('moveend'); }
    else moveEndT = setTimeout(() => { panAcc = 0; map.fire('moveend'); }, 250);
  }
  const angDist = (a, b) => Math.abs(((b - a) % 360 + 540) % 360 - 180);
  function startLoop() { if (!rafId) { lastFrame = performance.now(); rafId = requestAnimationFrame(frame); } }
  function frame(now) {
    rafId = 0;
    const dt = Math.min(120, now - lastFrame); lastFrame = now;
    let busy = false;
    if (nav && nav.snap && nav.aFix != null) {
      // navigating on the route: slide along the road at a steady speed, predicting between GPS fixes
      const r = nav.r, since = Math.min(1.5, (now - nav.tFix) / 1000);
      const goal = Math.min(r.len, nav.aFix + (nav.v || 0) * since), err = goal - nav.aShown;
      if (nav.aShown == null || err < -25 || err > 150) nav.aShown = goal;
      else if (err > 0) nav.aShown += err * (1 - Math.exp(-dt / 300));
      const a = nav.aShown, p = routePoint(r, a);
      me.disp = me.target = L.latLng(p[0], p[1]); me.from = null;
      nav.lookHead = routeBearing(r, a, a + 45);
      trimNavLine(a);
      me.head = angLerp(me.head, routeBearing(r, a - 6, a + 8), 1 - Math.exp(-dt / 160));
      busy = (nav.v || 0) > 0.3 || Math.abs(err) > 0.3;
    } else if (me.target) {
      if (me.from) {
        const f = Math.min(1, (now - me.t0) / me.dur);
        me.disp = L.latLng(me.from.lat + (me.target.lat - me.from.lat) * f, me.from.lng + (me.target.lng - me.from.lng) * f);
        if (f >= 1) me.from = null; else busy = true;
      } else me.disp = me.target;
      const f = facing();
      if (f != null) { const before = me.head; me.head = angLerp(me.head, f, 1 - Math.exp(-dt / 250)); busy = busy || before == null || angDist(f, me.head) > 0.5; }
    }
    // rotating: follow the target. Route lookahead is already smooth; GPS/compass get a small dead zone against wobble.
    let want = me.mapRot, tau = 600;
    if (rotating()) {
      const tg = mapTarget();
      if (tg != null) {
        if (nav && nav.snap) { me.rotGoal = tg; tau = 450; }
        else if (me.rotGoal == null || angDist(me.rotGoal, tg) > (nav ? 4 : 8)) me.rotGoal = tg;
        want = me.rotGoal;
      }
    }
    else if (isPaused() || (!nav && (me.mode !== 'free' || pointers.size === 0))) { want = 0; me.rotGoal = null; }
    else me.rotGoal = null;
    me.mapRot = angLerp(me.mapRot, want, 1 - Math.exp(-dt / tau));
    if (angDist(want, me.mapRot) > 0.05) busy = true; else me.mapRot = want;
    if (me.disp && following() && !zoomingNow && pointers.size < 2) {
      const c = map.layerPointToContainerPoint(layerPt(me.disp)), s = map.getSize(), dx = c.x - s.x / 2, dy = c.y - s.y / 2;
      if (Math.abs(dx) + Math.abs(dy) > s.x) map.setView(me.disp, map.getZoom(), { animate: false });
      else if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02) {
        // far off (just re-centred): glide back instead of jumping; close: stay exactly on the arrow
        const far = Math.hypot(dx, dy) > 4, k = far ? 1 - Math.exp(-dt / 220) : 1;
        camPan(dx * k, dy * k); if (far) busy = true;
      }
    }
    if (meMarker) { meMarker._latlng = me.disp; if (meMarker._icon && !zoomingNow) L.DomUtil.setPosition(meMarker._icon, layerPt(me.disp)); }
    if (applyCamera(dt)) busy = true;
    const el = meMarker && meMarker._icon, d = el && el.querySelector('.me');
    if (d) {
      d.style.setProperty('--h', (me.head || 0) + 'deg'); d.classList.toggle('dir', me.head != null);
      // the light beam shows where the PHONE faces (compass); while driving the arrow itself follows the road
      if (me.compass != null) d.style.setProperty('--ch', me.compass.toFixed(1) + 'deg');
      d.classList.toggle('look', me.compass != null && (!nav || ((nav.v || 0) < 1 && !(me.speed > 1.5))));
    }
    if (busy || (me.target && following() && rotating())) rafId = requestAnimationFrame(frame);
  }
  // zoom state: the camera waits while Leaflet animates a zoom or the user pinches
  let zoomingNow = false, zoomT = 0;
  const pointers = new Map();
  map.on('zoomstart', () => { zoomingNow = true; clearTimeout(zoomT); zoomT = setTimeout(() => { zoomingNow = false; startLoop(); }, 1500); }); // failsafe if zoomend never comes
  map.on('zoomend', () => { clearTimeout(zoomT); zoomT = setTimeout(() => { zoomingNow = false; startLoop(); }, 60); });
  // while following, zooming (pinch, wheel, double-tap) keeps you in the middle instead of fighting the camera
  function zoomAround() {
    const c = following() || document.body.classList.contains('rotmap') ? 'center' : true;
    map.options.touchZoom = c; map.options.scrollWheelZoom = c; map.options.doubleClickZoom = c;
  }
  // heading-up rotation and 3D tilt: the map sits in an oversized square (#rot) that we turn with CSS
  const rotEl = $('rot'), wrapEl = $('mapwrap');
  let camState = '';
  // The turned/tilted mode is switched on ONCE (start of navigation or compass mode) and kept until it ends,
  // so the map is never resized in the middle of a zoom or a drag. Tilt fades in and out with CSS.
  const cam = { tilt: 0, scale: 1, labelRot: null, h: 0 };
  const northEl = $('northBlip');
  function applyCamera(dt = 16) {
    const off0 = Math.min(Math.abs(me.mapRot), 360 - Math.abs(me.mapRot));
    const on = isPaused() ? off0 > 0.2 : (!!nav || me.mode === 'compass' || off0 > 0.2);
    const tilt = tilting();
    const radar = document.body.classList.contains('radar');
    const state = (on ? 'r' : '') + (nav ? 'n' : '') + (radar ? 'R' : '') + (isPaused() ? 'P' : '');
    zoomAround();
    document.body.classList.toggle('tilted', tilt);
    if (state !== camState && !zoomingNow && pointers.size === 0) {
      camState = state;
      document.body.classList.toggle('rotmap', on);
      if (on) { const w = wrapEl.clientWidth, hh = wrapEl.clientHeight, dd = Math.ceil(Math.hypot(w, hh) * (nav && !radar && !isPaused() ? 2.1 : 1.05)); rotEl.style.width = rotEl.style.height = dd + 'px'; map.dragging.disable(); }
      else { rotEl.style.width = rotEl.style.height = ''; map.dragging.enable(); }
      map.invalidateSize({ animate: false }); // keeps the same centre
      if (me.disp && following()) map.setView(me.disp, map.getZoom(), { animate: false });
      cam.h = wrapEl.clientHeight;
    }
    // everything eases in JS and is written as one transform, so nothing inside the map has to restyle per frame
    const kT = 1 - Math.exp(-dt / 280), kS = 1 - Math.exp(-dt / 1200);
    const tiltGoal = tilt ? 40 : 0;
    const kmh = nav ? (nav.v || me.speed || 0) * 3.6 : 0;
    const scaleGoal = nav && nav.follow && !radar ? 1 - 0.1 * Math.min(1, Math.max(0, (kmh - 15) / 35)) : 1; // zoom out a little when moving fast
    cam.tilt += (tiltGoal - cam.tilt) * kT; if (Math.abs(tiltGoal - cam.tilt) < 0.05) cam.tilt = tiltGoal;
    cam.scale += (scaleGoal - cam.scale) * kS; if (Math.abs(scaleGoal - cam.scale) < 0.0005) cam.scale = scaleGoal;
    if (on) {
      const shift = (cam.tilt / 40) * 0.18 * (cam.h || wrapEl.clientHeight);
      rotEl.style.transform = `translate(-50%,calc(-50% + ${shift.toFixed(2)}px)) perspective(1200px) rotateX(${cam.tilt.toFixed(2)}deg) rotateZ(${(-me.mapRot).toFixed(2)}deg) scale(${cam.scale.toFixed(4)})`;
    } else rotEl.style.transform = '';
    // labels stay upright: updated in small steps (cheap) and exactly once the turn settles
    const settled = angDist(me.rotGoal == null ? me.mapRot : me.rotGoal, me.mapRot) < 0.1;
    if (cam.labelRot == null || angDist(cam.labelRot, me.mapRot) > 1.5 || (settled && cam.labelRot !== me.mapRot)) { cam.labelRot = me.mapRot; rotEl.style.setProperty('--rot', (-me.mapRot).toFixed(1) + 'deg'); }
    drawNorth(on, cam.tilt); drawEdgeWaypoint(on, cam.tilt);
    return cam.tilt !== tiltGoal || cam.scale !== scaleGoal;
  }
  // destination off the screen: a purple waypoint marker pinned to the edge in its direction (like the game radar)
  const wpEl = $('edgeWp');
  function drawEdgeWaypoint(on, tilt) {
    if (!wpEl) return;
    const tgt = B && me.disp;
    if (!tgt || !nav || isPaused()) { wpEl.hidden = true; return; }
    const W = wrapEl.clientWidth, H = wrapEl.clientHeight, small = document.body.classList.contains('radar');
    const mpp = 40075016 * Math.cos(me.disp.lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8) / (cam.scale || 1);
    const dist = Core.hav(me.disp.lat, me.disp.lng, B.lat, B.lng);
    if (dist < mpp * Math.min(W, H) * 0.42) { wpEl.hidden = true; return; } // on screen already
    wpEl.hidden = false;
    const rx = W / 2 - (small ? 16 : 34), ry = H / 2 - (small ? 16 : 120);
    const a = (Core.bearing(me.disp.lat, me.disp.lng, B.lat, B.lng) - (on ? me.mapRot : 0)) * Math.PI / 180;
    let vx = Math.sin(a), vy = -Math.cos(a) * Math.cos(tilt * Math.PI / 180);
    const ln = Math.hypot(vx / rx, vy / ry) || 1;
    wpEl.style.transform = `translate(${(W / 2 + vx / ln - 12).toFixed(1)}px,${(H / 2 + vy / ln - 12).toFixed(1)}px)`;
  }
  // north blip on the screen edge, like a game radar
  function drawNorth(on, tilt) {
    if (!northEl) return;
    const show = on && (!!nav || me.mode === 'compass');
    northEl.hidden = !show; if (!show) return;
    // on an oval inside the screen (clear of the corner buttons and the top/bottom cards), in north's direction
    const W = wrapEl.clientWidth, H = wrapEl.clientHeight, small = document.body.classList.contains('radar');
    const rx = W / 2 - (small ? 16 : 34), ry = H / 2 - (small ? 16 : 120);
    const a = me.mapRot * Math.PI / 180;
    let vx = -Math.sin(a), vy = -Math.cos(a) * Math.cos(tilt * Math.PI / 180);
    const ln = Math.hypot(vx / rx, vy / ry) || 1;
    const nx = W / 2 + vx / ln, ny = H / 2 + vy / ln;
    northEl.style.transform = `translate(${(nx - 11).toFixed(1)}px,${(ny - 11).toFixed(1)}px)`;
  }
  addEventListener('resize', () => { camState = ''; startLoop(); });
  // touching the map while it follows/rotates hands control back to the user
  wrapEl.addEventListener('pointerdown', e => {
    if (e.target.closest('button,.leaflet-control,.leaflet-popup')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
  });
  wrapEl.addEventListener('pointermove', e => {
    const pt = pointers.get(e.pointerId); if (!pt || pointers.size > 1) return;
    if (!pt.moved) {
      if (Math.hypot(e.clientX - pt.x, e.clientY - pt.y) < 18) return; // a small slip of the thumb isn't a drag
      pt.moved = true; pt.lx = e.clientX; pt.ly = e.clientY;
      if (nav && nav.follow) { nav.follow = false; $('navCenter').hidden = false; lastTouch = Date.now(); startLoop(); }
      else if (!nav && (me.mode === 'follow' || me.mode === 'compass')) { me.mode = 'free'; drawMeBtn(); startLoop(); }
      return;
    }
    if (!document.body.classList.contains('rotmap')) return; // normal map: Leaflet drags it
    const dx = e.clientX - pt.lx, dy = e.clientY - pt.ly; pt.lx = e.clientX; pt.ly = e.clientY;
    const a = me.mapRot * Math.PI / 180, mx = dx * Math.cos(a) - dy * Math.sin(a), my = dx * Math.sin(a) + dy * Math.cos(a);
    camPan(-mx, -my);
  });
  const pointerUp = e => { pointers.delete(e.pointerId); lastTouch = Date.now(); if (!pointers.size) startLoop(); };
  // looked around while driving? the map comes back to you 8 s after your last touch (pinch-zoom alone doesn't let go)
  let lastTouch = 0;
  setInterval(() => {
    if (!nav || nav.follow || paused() || pointers.size || Date.now() - lastTouch < 8000) return;
    nav.follow = true; $('navCenter').hidden = true; camState = ''; startLoop();
  }, 1000);
  // safety: a gesture the browser cut short must never leave the camera thinking a finger is still down
  addEventListener('touchend', e => { if (!e.touches.length && pointers.size) { pointers.clear(); startLoop(); } }, { passive: true });
  addEventListener('blur', () => { pointers.clear(); });
  wrapEl.addEventListener('pointerup', pointerUp); wrapEl.addEventListener('pointercancel', pointerUp); wrapEl.addEventListener('pointerleave', pointerUp);
  // ◎ button: off → follow me → compass → off
  function startLive() {
    startCompass();
    if (liveWatch != null || !navigator.geolocation) return;
    liveWatch = navigator.geolocation.watchPosition(p => {
      if (nav) return;
      lastFix = L.latLng(p.coords.latitude, p.coords.longitude);
      showMe(lastFix, p.coords.heading, p.coords.speed);
    }, () => { toast(t('geo_denied')); stopLive(); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function stopLive() { if (liveWatch != null) navigator.geolocation.clearWatch(liveWatch); liveWatch = null; me.mode = 'off'; if (!nav) hideMe(); drawMeBtn(); }
  function drawMeBtn() { const b = $('me'); b.textContent = me.mode === 'compass' ? '🧭' : (me.mode === 'follow' ? '➤' : '◎'); b.classList.toggle('on', me.mode === 'follow' || me.mode === 'compass'); }
  function cycleMe() {
    if (me.mode === 'off' || me.mode === 'free') { me.mode = 'follow'; startLive(); startCompass(); toast(t('follow_on')); if (lastFix) map.setView(lastFix, Math.max(map.getZoom(), 16)); }
    else if (me.mode === 'follow') { me.mode = 'compass'; startCompass(); toast(me.compass == null && me.gpsHead == null ? t('compass_wait') : t('compass_on')); }
    else { stopLive(); toast(t('follow_off')); }
    drawMeBtn(); startLoop();
  }

  /* ---------------- navigation ---------------- */
  let nav = null, watchId = null, wakeLock = null;
  const ARROW = { left: { slight: '↖', turn: '↰', sharp: '↲', uturn: '↶' }, right: { slight: '↗', turn: '↱', sharp: '↳', uturn: '↷' } };
  function action(st) {
    if (st.type === 'arrive') return t('v_arrive_soon');
    const a = t('a_' + st.type + '_' + st.side) + (st.gap ? ' ' + t('at_gap') : '') + (st.gali ? ' ' + t('into_gali') : '');
    return st.chowk ? t('at_chowk', { c: st.chowk, a }) : a;
  }
  function distText(m) { return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : (m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50) + ' m'; }
  function speak(text) {
    if (!opt.voice || !('speechSynthesis' in window)) return;
    try {
      const u = new SpeechSynthesisUtterance(text), want = I18N.voiceLang();
      const vs = speechSynthesis.getVoices(), v = vs.find(x => x.lang.replace('_', '-') === want) || vs.find(x => x.lang.startsWith(want.slice(0, 2))) || vs.find(x => x.lang === 'en-IN');
      if (v) u.voice = v; u.lang = v ? v.lang : want; u.rate = 1;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch (e) { }
  }
  function navEvents(r) {
    const ev = [];
    r.signalAt.forEach((k, i) => { const c = chowkAt(G.lat[r.path[k]], G.lon[r.path[k]], 80); ev.push({ at: r.cum[k], kind: 'light', sure: Z.clusters[r.signals[i]].kind === 'sure', chowk: c && c.n }); });
    for (const [la, lo] of camPoints()) { let bd = Infinity, at = 0; for (let k = 0; k < r.path.length; k++) { const d = Core.hav(la, lo, G.lat[r.path[k]], G.lon[r.path[k]]); if (d < bd) { bd = d; at = r.cum[k]; } } if (bd < 40) ev.push({ at, kind: 'cam' }); }
    for (const rep of reportsOnRoute(r)) if (['police', 'pothole', 'water', 'jam', 'block'].includes(rep.t)) ev.push({ at: rep.at, kind: 'rep', t: rep.t });
    if (opt.vehicle === 'car') for (const [k, w] of r.tightAt || []) ev.push({ at: r.cum[k], kind: 'tight', w });
    return ev.sort((a, b) => a.at - b.at);
  }
  function setNavRoute(r) {
    nav.r = r; nav.steps = Core.steps(G, r); nav.ev = navEvents(r); nav.k = 0; nav.off = 0;
    nav.aFix = nav.aShown = null; nav.snap = false;
    for (const st of nav.steps) if (st.type !== 'arrive') { const c = chowkAt(G.lat[r.path[st.k]], G.lon[r.path[st.k]], 70); if (c) st.chowk = c.n; }
    nav.said = new Set();
    routeLayer.clearLayers();
    const ll = r.path.map(i => [G.lat[i], G.lon[i]]);
    nav.line = drawLine(ll, MODES[nav.mode].color, true, routeLayer); trimAt = -1;
    nav.sigMarks = [];
    for (const z of new Set(r.signals)) {
      const c = Z.clusters[z], m = L.circleMarker([c.lat, c.lon], { radius: 8, color: '#fff', weight: 2, fillColor: c.kind === 'sure' ? '#e5383b' : '#f2a516', fillOpacity: 1, interactive: false }).addTo(routeLayer);
      nav.sigMarks.push({ m, at: Core.project(G, r, c.lat, c.lon, 0).along, on: true });
    }
  }
  async function startNav() {
    const r = results[sel]; if (!r) return;
    nav = { mode: sel, follow: true, startShort: results.short, startCur: r, lastReroute: 0 };
    setNavRoute(r);
    startCompass();
    if (liveWatch != null) { navigator.geolocation.clearWatch(liveWatch); liveWatch = null; }
    document.body.classList.add('navigating');
    setRadar(false);
    recordTrip(r);
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { }
    speak(t('v_start', { n: mins(r) }));
    drawNav(0, r.len);
    if (navigator.geolocation && !window.__grSim) watchId = navigator.geolocation.watchPosition(onPos, () => toast(t('geo_denied')), { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
    { const p0 = r.path[0], p1 = r.path[Math.min(3, r.path.length - 1)];
      nav.routeHead = (Core.bearing(G.lat[p0], G.lon[p0], G.lat[p1], G.lon[p1]) + 360) % 360;
      if (!me.target) showMe([G.lat[p0], G.lon[p0]]);
      me.rotGoal = null;
      map.setView(me.target || [G.lat[p0], G.lon[p0]], 17, { animate: false }); }
    camState = ''; startLoop();
  }
  function stopNav(arrived) {
    if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null;
    try { wakeLock && wakeLock.release(); } catch (e) { } wakeLock = null;
    document.body.classList.remove('navigating');
    setRadar(false);
    nav = null; if (me.mode === 'off') hideMe(); else startLive(); startLoop();
    if (arrived) { toast(t('arrived')); drawSavings(); clearStops(); if (shareOn) { sendShare(lastFix ? lastFix.lat : 0, lastFix ? lastFix.lng : 0, true); stopShare(true); } }
    if (A && B) go();
  }
  function onPos(p) {
    if (!nav) return;
    const la = p.coords.latitude, lo = p.coords.longitude, acc = p.coords.accuracy || 20;
    const ll = L.latLng(la, lo); lastFix = ll;
    const pr = Core.project(G, nav.r, la, lo, nav.k);
    { const rp = nav.r.path, k = Math.min(pr.k, rp.length - 2); nav.routeHead = (Core.bearing(G.lat[rp[k]], G.lon[rp[k]], G.lat[rp[k + 1]], G.lon[rp[k + 1]]) + 360) % 360; }
    showMe(ll, p.coords.heading, p.coords.speed);
    if (acc < 40) watchStop(la, lo);
    navExtras(la, lo, acc);
    streetAhead(la, lo);
    // on the route: the arrow is drawn ON the road and glides along it at the measured speed
    { const tN = performance.now(), gs = p.coords.speed;
      if (pr.off < 30) {
        if (nav.aFix != null && nav.snap) { const dtf = (tN - nav.tFix) / 1000; if (dtf > 0.15) { const vm = Math.max(0, (pr.along - nav.aFix) / dtf), v = gs != null && !isNaN(gs) && gs > 0 ? gs : vm; nav.v = nav.v == null ? v : nav.v * 0.4 + Math.min(40, v) * 0.6; } }
        else if (nav.aShown == null) nav.aShown = pr.along;
        nav.aFix = pr.along; nav.tFix = tN; nav.snap = true;
      } else { nav.snap = false; nav.v = 0; } }
    if (nav.follow && map.getZoom() < 16) map.setZoom(17, { animate: false });
    // off route → find a new route from here
    if (pr.off > 45 && acc < 60) nav.off++; else nav.off = 0;
    if (!nav.snap) trimNavLine(pr.along);
    if ((nav.off >= 2 || pr.off > 90) && Date.now() - nav.lastReroute > 8000) {
      nav.lastReroute = Date.now();
      // skipped a gali we sent you into? ask if it was too narrow for the car
      if (opt.vehicle === 'car' && nav.steps) {
        const st = nav.steps.find(x => x.gali && x.at > pr.along - 60 && x.at < pr.along + 80);
        if (st) { const r0 = nav.r, i = r0.path[Math.min(st.k + 1, r0.path.length - 1)], j = r0.path[Math.min(st.k + 2, r0.path.length - 1)]; askNarrow((G.lat[i] + G.lat[j]) / 2, (G.lon[i] + G.lon[j]) / 2); }
      }
      const s = Core.nearest(G, la, lo, Core.usable(G, routeOpts(nav.mode)));
      const left2 = navStopsLeft(), msk = Core.usable(G, routeOpts(nav.mode));
      const r = s && (left2.length && B ? legsRoute([L.latLng(la, lo), ...left2.map(x => x.ll), B], nav.mode, msk) : Core.route(G, Z, s.i, B ? ends(B, msk, nav.mode) : results._dst, routeOpts(nav.mode)));
      if (r) { speak(t('v_reroute')); setNavRoute(r); return onPos(p); }
    }
    nav.k = pr.k;
    const along = pr.along, left = nav.r.len - along;
    if (left < 25 || (B && Core.hav(la, lo, B.lat, B.lng) < 25)) { speak(t('v_arrive')); return stopNav(true); }
    // voice: next turn
    const st = nav.steps.find(s => s.at > along + 5);
    if (st && st.type !== 'arrive') {
      const d = st.at - along, id = 's' + st.k;
      if (d < 220 && d > 60 && !nav.said.has(id + 'far')) { nav.said.add(id + 'far'); speak(t('v_in', { d: distText(d), a: action(st) })); }
      else if (d <= 40 && !nav.said.has(id + 'now')) { nav.said.add(id + 'now'); nav.said.add(id + 'far'); speak(cap(action(st))); }
    }
    // voice: red lights, cameras, reports ahead
    for (const e of nav.ev) {
      const d = e.at - along, id = e.kind + Math.round(e.at);
      if (d < 0 || nav.said.has(id)) continue;
      const lim = e.kind === 'rep' ? 300 : 150;
      if (d < lim) { nav.said.add(id); speak(e.kind === 'light' ? (e.chowk ? t('v_light_at', { c: e.chowk }) : t('v_light')) : e.kind === 'cam' ? t('v_cam') : e.kind === 'tight' ? t('v_tight', { w: Math.round(e.w) }) : t('v_rep_' + e.t)); break; }
    }
    drawNav(along, left);
  }
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  function drawNav(along, left) {
    const st = nav.steps.find(s => s.at > along + 5) || nav.steps[nav.steps.length - 1];
    const d = Math.max(0, st.at - along);
    const nextSt = nav.steps[nav.steps.indexOf(st) + 1];
    $('navArrow').textContent = st.type === 'arrive' ? '🏁' : ARROW[st.side][st.type];
    $('navDist').textContent = distText(d);
    $('navText').textContent = cap(action(st));
    $('navThen').textContent = nextSt && nextSt.at - st.at < 150 ? t('then', { a: action(nextSt) }) : '';
    const lightsLeft = nav.r.signalAt.filter(k => nav.r.cum[k] > along).length;
    const secLeft = nav.r.time * (left / Math.max(1, nav.r.len)) + lightsLeft * lightWait();
    const eta = new Date(Date.now() + secLeft * 1000).toLocaleTimeString(I18N.locale(), { hour: 'numeric', minute: '2-digit' });
    $('navLeft').textContent = `${Math.max(1, Math.round(secLeft / 60))} ${t('min')} · ${distText(left)} · ${t('lights_short', { n: lightsLeft })} · ${t('arrive_at', { t: eta })}`;
    $('navMute').textContent = opt.voice ? '🔊' : '🔇';
    $('barProg').style.width = (100 * Math.min(1, along / Math.max(1, nav.r.len))).toFixed(1) + '%';
    $('radarDist').textContent = '→ ' + fmtDist(Math.max(0, nav.r.len - along));
    $('barSpd').style.width = Math.min(100, (nav.v || me.speed || 0) * 3.6 / 60 * 100).toFixed(1) + '%';
  }
  map.on('dragstart', () => { if (nav) { nav.follow = false; $('navCenter').hidden = false; startLoop(); } });
  // test hook: drive along the current nav route
  window.GR = {
    // test drive along the route; optionally wait stopFor seconds once stopAt metres in (like a red light)
    simulate(speedKmh = 30, everyMs = 1000, stopAt = -1, stopFor = 0) {
      window.__grSim = true; if (!nav) startNav();
      let along = 0, waited = 0; const r0 = nav.r;
      const tick = () => {
        if (!nav) return; const r = nav.r;
        if (stopAt >= 0 && along >= stopAt && waited < stopFor * 1000) waited += everyMs; else along += speedKmh / 3.6 * everyMs / 1000;
        let k = 0; while (k < r.path.length - 1 && r.cum[k + 1] < along) k++;
        const i = r.path[k], j = r.path[Math.min(k + 1, r.path.length - 1)], f = Math.min(1, (along - r.cum[k]) / Math.max(1, r.cum[k + 1] - r.cum[k] || 1));
        onPos({ coords: { latitude: G.lat[i] + (G.lat[j] - G.lat[i]) * f, longitude: G.lon[i] + (G.lon[j] - G.lon[i]) * f, accuracy: 8 } });
        if (nav && r === r0) setTimeout(tick, everyMs);
      };
      tick();
    },
    state: () => ({ nav: !!nav, text: $('navText').textContent, dist: $('navDist').textContent, left: $('navLeft').textContent, said: nav ? [...nav.said] : [] })
  };

  /* ---------------- chowks ---------------- */
  let CH = [], chowkNames = store.get('gr-chowk-names', {});
  const chKey = c => c.la.toFixed(5) + ',' + c.lo.toFixed(5);
  async function loadChowks(name) {
    CH = [];
    try { CH = (await getJSON(`data/v3/${name}-chowks.json`)).c.map(x => ({ n: x[0], la: x[1], lo: x[2], kind: x[3], v: x[4] })); } catch (e) { }
    for (const c of CH) { const own = chowkNames[chKey(c)]; if (own) c.n = own; }
    // chowks are searchable like any place
    for (const c of CH) if (c.n) { const key = norm(c.n); PL.unshift({ n: c.n, la: c.la, lo: c.lo, ty: 'chowk', st: '', key, tok: key.split(' '), sk: key.split(' ').map(skel) }); }
  }
  // nearest named chowk to a point (for voice directions and the route summary)
  function chowkAt(la, lo, within = 60) {
    let best = null, bd = within;
    for (const c of CH) { if (!c.n || Math.abs(c.la - la) > 0.002 || Math.abs(c.lo - lo) > 0.002) continue; const d = Core.hav(la, lo, c.la, c.lo); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  function chowksOnRoute(r) {
    const out = [];
    for (let k = 0; k < r.path.length; k++) {
      const c = chowkAt(G.lat[r.path[k]], G.lon[r.path[k]], 45);
      if (c && !out.some(x => x === c || x.n === c.n)) out.push(c);
    }
    return out;
  }
  map.createPane('chowks'); map.getPane('chowks').style.zIndex = 620;
  const chowkLayer = L.layerGroup().addTo(map);
  function drawChowks() {
    chowkLayer.clearLayers();
    if (!opt.chowks || !CH.length) return;
    const z = map.getZoom(); if (z < 13) return;
    const b = map.getBounds().pad(0.1);
    for (const c of CH) {
      if (!b.contains([c.la, c.lo])) continue;
      if (!c.n && z < 15) continue;
      const big = !!c.n && (z >= 15 || c.v >= 6);
      const html = c.n ? (big ? `<div class="chowk"><i></i>${esc(c.n.replace(/ (Chowk|चौक|ਚੌਂਕ|ਚੌਕ)$/, ''))}</div>` : `<div class="chowk dot"><i></i></div>`) : `<div class="chowk dot un"><i></i></div>`;
      const m = L.marker([c.la, c.lo], { icon: L.divIcon({ className: '', html, iconSize: null, iconAnchor: [8, 8] }), pane: 'chowks', keyboard: false }).addTo(chowkLayer);
      m.on('click', e => { L.DomEvent.stop(e); chowkPopup(c, m); });
    }
  }
  function chowkPopup(c, m) {
    const div = document.createElement('div'); div.className = 'pop';
    div.innerHTML = `<b>${esc(c.n || t('unnamed_chowk'))}</b><small>${esc(t(c.kind === 'r' ? 'roundabout' : 'ty_chowk'))}</small>
      <button data-a="to">${esc(t('route_here'))}</button><button data-a="from">${esc(t('start_here'))}</button><button data-a="name">${esc(t(c.n ? 'rename_chowk' : 'name_chowk'))}</button>`;
    div.onclick = e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'to') { map.closePopup(); setPoint('B', [c.la, c.lo], c.n || t('ty_chowk')); }
      if (a === 'from') { map.closePopup(); setPoint('A', [c.la, c.lo], c.n || t('ty_chowk')); }
      if (a === 'name') {
        div.innerHTML = `<b>${esc(t('name_chowk'))}</b><input maxlength="40" value="${esc(c.n || '')}" placeholder="${esc(t('chowk_name_ph'))}"><button data-a="save">${esc(t('save'))}</button>`;
        const inp = div.querySelector('input'); inp.focus();
        div.querySelector('[data-a=save]').onclick = ev => {
          ev.stopPropagation(); let v = inp.value.trim(); if (!v) return;
          if (!/(chowk|chauk|चौक|ਚੌਂਕ|ਚੌਕ)$/i.test(v)) v += ' Chowk';
          c.n = v; chowkNames[chKey(c)] = v; store.set('gr-chowk-names', chowkNames);
          const key = norm(v); PL.unshift({ n: v, la: c.la, lo: c.lo, ty: 'chowk', st: '', key, tok: key.split(' '), sk: key.split(' ').map(skel) });
          map.closePopup(); drawChowks(); toast(t('chowk_saved', { n: v }));
        };
      }
    };
    L.popup({ offset: [0, -4] }).setLatLng([c.la, c.lo]).setContent(div).openOn(map);
  }
  // redraw once after the map settles (moveend also fires after every zoom)
  // at most every ~0.4 s, always once more at the end; skipped while a zoom is animating
  const settle = (fn, ms = 80) => { let tm = 0, last = 0; const run = () => { if (zoomingNow) { tm = setTimeout(run, 120); return; } last = Date.now(); tm = 0; fn(); };
    return () => { if (tm) return; const wait = Math.max(ms, 400 - (Date.now() - last)); tm = setTimeout(run, wait); }; };
  map.on('moveend', settle(drawChowks));

  /* ---------------- map blips: round game-style icons for useful places ---------------- */
  const BLIP = { // order = priority when icons crowd; z = smallest zoom where it shows
    police: { z: 13, bg: '#2f6fd6', svg: '<path d="M8 1.8l1.8 3.9 4.2.5-3.1 2.9.8 4.2L8 11.2l-3.7 2.1.8-4.2L2 6.2l4.2-.5z"/>' },
    fuel: { z: 13, bg: '#e0522f', svg: '<path d="M3 2.5h6.5v11H3z"/><path d="M4.3 4h3.9v3H4.3z" fill="#000b"/><path d="M9.5 5.5l2.2 1.6v4.4a.9.9 0 0 0 1.8 0V6L12 4.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' },
    train: { z: 12, bg: '#5d6d79', svg: '<rect x="4" y="2" width="8" height="9.5" rx="2"/><rect x="5.3" y="3.6" width="5.4" height="3" rx=".6" fill="#0007"/> <path d="M5 12.5l-1.5 2M11 12.5l1.5 2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' },
    bus: { z: 13, bg: '#e5a321', svg: '<rect x="3" y="2.5" width="10" height="9.5" rx="1.8"/><rect x="4.3" y="4" width="7.4" height="3.4" rx=".5" fill="#0006"/><circle cx="5.3" cy="13" r="1.2"/><circle cx="10.7" cy="13" r="1.2"/>' },
    ev: { z: 14, bg: '#2aa3b8', svg: '<path d="M9.2 1.8 4 9h3.5l-1 5.2L12 7H8.4z"/>' },
    hospital: { z: 15, cap: 18, bg: '#ffffff', c: '#ff4d4d', svg: '<path d="M6.3 2.5h3.4v3.8h3.8v3.4H9.7v3.8H6.3V9.7H2.5V6.3h3.8z" fill="#e23b3b"/>' },
    cinema: { z: 15, bg: '#c43d8a', svg: '<path d="M5.5 3.5v9l7-4.5z"/>' },
    market: { z: 15, cap: 15, bg: '#d9822b', svg: '<path d="M3.5 5.5h9l-.8 8h-7.4z"/><path d="M6 6V4.5a2 2 0 0 1 4 0V6" fill="none" stroke="currentColor" stroke-width="1.3"/>' },
    gurdwara: { z: 15, bg: '#e08a1e', svg: '<text x="8" y="12.2" text-anchor="middle" font-size="11" font-weight="700" font-family="Noto Sans Gurmukhi,sans-serif">ੴ</text>' },
    mosque: { z: 15, bg: '#2e9e5b', svg: '<text x="8" y="12.4" text-anchor="middle" font-size="12" font-family="sans-serif">☪</text>' },
    church: { z: 15, bg: '#5d6d79', svg: '<path d="M7 2h2v3.5h3v2H9V14H7V7.5H4v-2h3z"/>' },
    temple: { z: 16, cap: 15, bg: '#e08a1e', svg: '<text x="8" y="12.2" text-anchor="middle" font-size="11" font-weight="700" font-family="Noto Sans Devanagari,sans-serif">ॐ</text>' },
    atm: { z: 16, cap: 15, bg: '#3aa55a', svg: '<text x="8" y="12.4" text-anchor="middle" font-size="12" font-weight="800" font-family="system-ui,sans-serif">₹</text>' },
    pharmacy: { z: 16, bg: '#ffffff', c: '#3fcf7a', svg: '<path d="M6.3 2.5h3.4v3.8h3.8v3.4H9.7v3.8H6.3V9.7H2.5V6.3h3.8z" fill="#2e9e5b"/>' },
  };
  const BLIP_ORDER = Object.keys(BLIP);
  // game-style blip: a bare coloured symbol with a thin dark outline (no badge)
  const blipHtml = ty => { const d = BLIP[ty], c = d.c || (d.bg === '#ffffff' ? '#eee' : d.bg); return `<div class="blip" style="--b:${d.bg};color:${c}"><svg viewBox="0 0 16 16" fill="currentColor">${d.svg}</svg></div>`; };
  map.createPane('blips'); map.getPane('blips').style.zIndex = 615;
  const blipLayer = L.layerGroup().addTo(map);
  let blipCounts = {};
  function drawBlips() {
    blipLayer.clearLayers(); blipCounts = {};
    const pm = paused();
    if (!opt.blips || !PL.length) { if (pm) drawLegend(); return; }
    const z = map.getZoom(), b = map.getBounds().pad(0.15), hide = new Set(opt.blipHide || []);
    const cand = [];
    for (const p of PL) {
      const def = BLIP[p.ty]; if (!def || !b.contains([p.la, p.lo])) continue;
      blipCounts[p.ty] = (blipCounts[p.ty] || 0) + 1;
      if (hide.has(p.ty) || z < def.z - (pm ? 1 : 0)) continue;
      cand.push(p);
    }
    cand.sort((a, c) => BLIP_ORDER.indexOf(a.ty) - BLIP_ORDER.indexOf(c.ty));
    // one icon per ~40 px square, and busy types (hospitals, temples, ATMs) capped so they don't bury the rest
    const used = new Set(), cell = 40, per = {}; let n = 0;
    for (const p of cand) {
      const cap = BLIP[p.ty].cap; if (cap && (per[p.ty] || 0) >= cap) continue;
      const pt = map.latLngToLayerPoint([p.la, p.lo]), key = Math.floor(pt.x / cell) + ',' + Math.floor(pt.y / cell);
      if (used.has(key)) continue; used.add(key); per[p.ty] = (per[p.ty] || 0) + 1;
      const m = L.marker([p.la, p.lo], { icon: L.divIcon({ className: '', html: blipHtml(p.ty), iconSize: [22, 22], iconAnchor: [11, 11] }), pane: 'blips', keyboard: false, title: p.n }).addTo(blipLayer);
      m._grPlace = p;
      m.on('click', e => { L.DomEvent.stop(e); if (paused()) map.panTo([p.la, p.lo], { animate: true, duration: 0.35 }); else placePopup(p.n, t('ty_' + p.ty), [p.la, p.lo]); });
      if (++n >= 90) break;
    }
    pmHot = null;
    if (pm) { drawLegend(); pmSchedule(); }
  }
  function placePopup(name, sub, ll) {
    const div = document.createElement('div'); div.className = 'pop';
    div.innerHTML = `<b>${esc(name)}</b><small>${esc(sub)}</small><button data-a="to">${esc(t('route_here'))}</button>${nav ? '' : `<button data-a="from">${esc(t('start_here'))}</button>`}`;
    div.onclick = e => { const a = e.target.dataset.a; if (!a) return; map.closePopup(); setWaypoint(a === 'to' ? 'B' : 'A', ll, name); };
    L.popup({ offset: [0, -6] }).setLatLng(ll).setContent(div).openOn(map);
  }
  map.on('moveend', settle(drawBlips));

  /* ---------------- pause map: full screen, north up, legend, tap to set a waypoint ---------------- */
  function paused() { return document.body.classList.contains('pausemap'); }
  let pauseWasFollow = false;
  function openPause() {
    if (paused()) return;
    map.closePopup(); setRadar(false);
    pauseWasFollow = !!(nav && nav.follow); if (nav) nav.follow = false;
    if (me.mode === 'follow' || me.mode === 'compass') { me.mode = 'free'; drawMeBtn(); }
    me.mapRot = 0; me.rotGoal = null; camState = '';
    document.body.classList.add('pausemap'); document.body.classList.remove('lgopen');
    Object.assign(map.options, { zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 110 });
    const cs = $('citySel'); $('pmCity').textContent = cs && cs.selectedOptions[0] ? cs.selectedOptions[0].textContent : '';
    setTimeout(() => {
      map.invalidateSize({ animate: false });
      const r = nav ? nav.r : results && results[sel];
      if (r && r.path && r.path.length > 1) map.fitBounds(L.latLngBounds(r.path.map(i => [G.lat[i], G.lon[i]])), { paddingTopLeft: [50, 80], paddingBottomRight: [innerWidth > 760 ? 260 : 50, innerWidth > 760 ? 50 : 240], animate: false });
      else map.setZoom(Math.max(13, map.getZoom() - 1), { animate: false });
      drawBlips(); drawLegend(); pmShowTrip(); pmUpdate();
    }, 40);
    startLoop();
  }
  function closePause() {
    if (!paused()) return;
    map.closePopup();
    document.body.classList.remove('pausemap'); camState = '';
    Object.assign(map.options, { zoomSnap: 1, zoomDelta: 1, wheelPxPerZoomLevel: 60 });
    if (pmHot) { pmHot.classList.remove('hot'); pmHot = null; }
    setTimeout(() => {
      map.invalidateSize({ animate: false });
      if (nav && pauseWasFollow) { nav.follow = true; $('navCenter').hidden = true; if (me.disp) map.setView(me.disp, 17, { animate: false }); }
      else if (Math.round(map.getZoom()) !== map.getZoom()) map.setZoom(Math.round(map.getZoom()), { animate: false });
      else if (nav) $('navCenter').hidden = false;
      drawBlips(); startLoop();
    }, 40);
  }
  const LEGEND_FIXED = [
    ['route', '<i class="lg-line"></i>'], ['you', '<svg class="lg-arw" viewBox="0 0 24 24"><path d="M12 2.5 19.5 21 12 16.6 4.5 21z"/></svg>'],
    ['chowk', '<i class="lg-chowk"></i>'], ['light', '<i class="lg-dot" style="background:#e5383b"></i>'], ['likely', '<i class="lg-dot" style="background:#f2a516"></i>'],
  ];
  function drawLegend() {
    const on = opt.blips ? BLIP_ORDER.filter(x => !(opt.blipHide || []).includes(x)).length : 0;
    const hide = new Set(opt.blipHide || []);
    let h = LEGEND_FIXED.map(([k, ic]) => `<button class="lg ${k === 'chowk' && !opt.chowks ? 'off' : ''}" data-fixed="${k}" ${k === 'chowk' ? '' : 'disabled'}><span class="lg-ic">${ic}</span><span>${esc(t('lg_' + k))}</span></button>`).join('');
    h += `<div class="lg-sep">${esc(t('lg_places'))}</div>`;
    h += BLIP_ORDER.map(ty => `<button class="lg ${hide.has(ty) || !opt.blips ? 'off' : ''}" data-ty="${ty}"><span class="lg-ic">${blipHtml(ty)}</span><span>${esc(t('ty_' + ty))}</span><em>${blipCounts[ty] || ''}</em></button>`).join('');
    h += `<div class="lg-count">${on}/${BLIP_ORDER.length}</div>`;
    $('legendList').innerHTML = h;
  }
  $('legendList').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.fixed === 'chowk') { opt.chowks = !opt.chowks; $('chowksOn').checked = opt.chowks; saveOpt(); drawChowks(); drawLegend(); return; }
    const ty = b.dataset.ty; if (!ty) return;
    if (!opt.blips) { opt.blips = true; $('blipsOn').checked = true; opt.blipHide = BLIP_ORDER.filter(x => x !== ty); }
    else { const hs = new Set(opt.blipHide || []); hs.has(ty) ? hs.delete(ty) : hs.add(ty); opt.blipHide = [...hs]; }
    saveOpt(); drawBlips();
  });
  // set a waypoint (destination) or a start; during navigation a new waypoint restarts the route from where you are
  function setWaypoint(which, ll, name) {
    closePause();
    if (nav && which === 'B') { const here = lastFix || me.disp; stopNav(); if (here) setPoint('A', here, t('my_location'), true); }
    else if (nav) return;
    if (which === 'B' && !A && lastFix) setPoint('A', lastFix, t('my_location'), true);
    setPoint(which, ll, name);
  }
  function nearestName(ll) {
    let best = null, bd = 60;
    for (const p of PL) { if (Math.abs(p.la - ll.lat) > 0.001 || Math.abs(p.lo - ll.lng) > 0.001) continue; const d = Core.hav(p.la, p.lo, ll.lat, ll.lng); if (d < bd) { bd = d; best = p; } }
    const c = chowkAt(ll.lat, ll.lng, 60);
    return c ? c.n : best ? best.n : t('waypoint');
  }
  $('pauseBtn').onclick = openPause; $('navMap').onclick = openPause; $('pmClose').onclick = closePause;
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && paused()) { closePause(); return; }
    if (e.key === 'Enter' && paused() && !(e.target.closest && e.target.closest('input,textarea,select,button'))) { $('pmSet').click(); return; }
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey) paused() ? closePause() : openPause();
  }, true); // capture: Leaflet's keyboard handler would otherwise swallow Escape

  /* ---------------- offline: save a whole city (map tiles, labels, roads, places) on the phone ---------------- */
  const OFF_KEY = 'gr-offline';
  let offInfo = store.get(OFF_KEY, {}); // { city: { at, bytes, n, urls: [...] } }
  const TILEJSON = 'https://tiles.openfreemap.org/planet';
  const FONTS = ['Noto Sans Bold', 'Noto Sans Italic'], RANGES = ['0-255', '256-511', '2304-2559', '2560-2815', '8192-8447'];
  const tileXY = (la, lo, z) => { const n = 2 ** z, r = la * Math.PI / 180; return [Math.floor((lo + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
  let offBusy = false;
  async function downloadCity(city) {
    if (offBusy) return; if (!('caches' in window)) { toast(t('off_unsupported')); return; }
    if (!navigator.onLine) { toast(t('off_need_net')); return; }
    offBusy = true; drawOffline(0);
    try {
      try { navigator.storage && navigator.storage.persist && await navigator.storage.persist(); } catch (e) { }
      const tilesC = await caches.open('gr-tiles'), offC = await caches.open('gr-offline');
      const tjRes = await fetch(TILEJSON, { cache: 'no-cache' }); if (!tjRes.ok) throw new Error('tilejson');
      const tj = await tjRes.clone().json(); await tilesC.put(TILEJSON, tjRes);
      const tpl = tj.tiles[0], maxz = Math.min(14, tj.maxzoom || 14);
      const [s, w, n, e] = CITIES[city].bbox, pad = 0.03;
      const jobs = []; // [cache, url]
      for (let z = 5; z <= maxz; z++) {
        const [x0, y0] = tileXY(n + pad, w - pad, z), [x1, y1] = tileXY(s - pad, e + pad, z);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([tilesC, tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y)]);
      }
      for (const f of FONTS) for (const r of RANGES) jobs.push([tilesC, `https://tiles.openfreemap.org/fonts/${encodeURIComponent(f)}/${r}.pbf`]);
      const own = ['./', 'index.html', 'css/style.css', 'js/i18n.js', 'js/core.js', 'js/app.js', 'manifest.webmanifest', 'styles/game.json', 'data/signals-extra.json',
        `data/v3/${city}.json`, `data/v3/${city}-places.json`, `data/v3/${city}-widths.json`, `data/v3/${city}-chowks.json`, `data/v3/${city}-signals.json`];
      for (const u of own) jobs.push([offC, new URL(u, location.href).href]);
      for (const el of document.querySelectorAll('script[src^="https://unpkg.com"],link[href^="https://unpkg.com"]')) jobs.push([offC, el.src || el.href]);
      let done = 0, bytes = 0; const saved = [];
      const one = async ([c, u]) => {
        try {
          let r = await c.match(u);
          if (!r || c !== tilesC) { const f = await fetch(u, { cache: 'no-cache' }); if (f.ok) { await c.put(u, f.clone()); r = f; } }
          if (r) { bytes += (await r.clone().arrayBuffer()).byteLength; saved.push(u); }
        } catch (e) { }
        done++; if (done % 4 === 0 || done === jobs.length) drawOffline(done / jobs.length);
      };
      let i = 0; await Promise.all(Array.from({ length: 6 }, async () => { while (i < jobs.length) await one(jobs[i++]); }));
      const tilesOk = saved.filter(u => u.includes('/planet/')).length, tilesAll = jobs.filter(j => j[1].includes('/planet/')).length;
      if (tilesOk < tilesAll * 0.9) throw new Error('tiles ' + tilesOk + '/' + tilesAll);
      offInfo[city] = { at: Date.now(), bytes, n: saved.length, urls: saved }; store.set(OFF_KEY, offInfo);
      toast(t('off_done', { c: cityName(city), mb: (bytes / 1048576).toFixed(1) }));
    } catch (e) { toast(t('off_failed')); }
    offBusy = false; drawOffline();
  }
  async function removeCity(city) {
    const info = offInfo[city]; if (!info) return;
    const others = new Set(Object.entries(offInfo).filter(([k]) => k !== city).flatMap(([, v]) => v.urls || []));
    for (const name of ['gr-tiles', 'gr-offline']) { const c = await caches.open(name); for (const u of info.urls || []) if (!others.has(u)) await c.delete(u); }
    delete offInfo[city]; store.set(OFF_KEY, offInfo); drawOffline(); toast(t('off_removed', { c: cityName(city) }));
  }
  function cityName(c) { return t(c); }
  function drawOffline(progress) {
    const box = $('offBox'); if (!box) return;
    const info = offInfo[opt.city], c = esc(cityName(opt.city));
    if (offBusy) { const pc = Math.round((progress || 0) * 100); box.innerHTML = `<div class="offbar"><i style="width:${pc}%"></i></div><small>${esc(t('off_saving', { c: cityName(opt.city), p: pc }))}</small>`; return; }
    if (info) {
      const d = new Date(info.at).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'short' });
      box.innerHTML = `<small>✅ ${esc(t('off_saved', { c: cityName(opt.city), mb: (info.bytes / 1048576).toFixed(1), d }))}</small><div class="offbtns"><button id="offUpd">${esc(t('off_update'))}</button><button id="offDel">${esc(t('off_remove'))}</button></div>`;
      $('offUpd').onclick = () => downloadCity(opt.city); $('offDel').onclick = () => removeCity(opt.city);
    } else {
      box.innerHTML = `<button id="offGet">⬇️ ${esc(t('off_download', { c: cityName(opt.city) }))}</button>`;
      $('offGet').onclick = () => downloadCity(opt.city);
    }
  }
  // going offline: switch to the saved (game-look) map and say so; coming back: restore
  function onNet() {
    const off = !navigator.onLine; document.body.classList.toggle('offline', off);
    if (gameOn() !== document.body.classList.contains('game')) setBase();
    toast(off ? (offInfo[opt.city] ? t('off_now_saved') : t('off_now_unsaved')) : t('off_back'));
  }
  addEventListener('online', onNet); addEventListener('offline', onNet);
  if (!navigator.onLine) setTimeout(onNet, 500);
  drawOffline();

  /* ---------------- traffic lights marked by people (shared with everyone) ---------------- */
  // Each mark goes to a public ntfy.sh topic (instant for others, kept 12 h); a GitHub job every 3 hours adds the marks
  // to data/v3/<city>-lights.json so they last. A junction is a light while "light" marks outnumber "no light".
  const lightsTopic = () => 'greenroute-pb7-' + opt.city + '-lights';
  let community = { since: 0, l: [] }, commRecent = [];
  async function pollCommunity() {
    try {
      const r = await fetch(`https://ntfy.sh/${lightsTopic()}/json?poll=1&since=12h`); if (!r.ok) return;
      const out = [];
      for (const ln of (await r.text()).split('\n')) {
        let m, d; try { m = JSON.parse(ln); d = JSON.parse(m.message); } catch (e) { continue; }
        if (m.event !== 'message' || m.time <= (community.since || 0)) continue;
        if (['light', 'nolight', 'narrow', 'wide'].includes(d.t) && typeof d.la === 'number' && typeof d.lo === 'number' && inCity(d.la, d.lo)) out.push(d);
      }
      const changed = out.length !== commRecent.length; commRecent = out;
      if (changed && G) { applySignals(); buildNoCar(); if (A && B && !nav) go(); }
    } catch (e) { }
  }
  // marks within 40 m of each other are the same junction; add up their votes
  function communityLists() {
    const groups = [];
    const addVote = (la, lo, y, n) => { const g = groups.find(g => Core.hav(g[0], g[1], la, lo) < 40); if (g) { g[2] += y; g[3] += n; } else groups.push([la, lo, y, n]); };
    for (const [la, lo, y, n] of community.l || []) addVote(la, lo, y, n);
    for (const d of commRecent) if (d.t === 'light' || d.t === 'nolight') addVote(d.la, d.lo, d.t === 'light' ? 1 : 0, d.t === 'nolight' ? 1 : 0);
    return { add: groups.filter(g => g[2] > g[3]).map(g => [g[0], g[1]]), del: groups.filter(g => g[3] > g[2]).map(g => [g[0], g[1]]) };
  }
  function postLight(kind, la, lo) {
    fetch(`https://ntfy.sh/${lightsTopic()}`, { method: 'POST', body: JSON.stringify({ t: kind, la: +la.toFixed(6), lo: +lo.toFixed(6) }) }).catch(() => { });
  }
  // nearest real junction (3+ roads meet), so every phone's mark lands on the same point
  function nearestJunction(la, lo, max = 60) {
    if (!G) return null;
    let best = -1, bd = max; const dl = max / 111000 * 1.2, dlo = dl / Math.cos(la * Math.PI / 180);
    for (let i = 0; i < G.N; i++) {
      if (G.deg[i] < 3) continue; const a = G.lat[i], o = G.lon[i];
      if (Math.abs(a - la) > dl || Math.abs(o - lo) > dlo) continue;
      const d = Core.hav(la, lo, a, o); if (d < bd) { bd = d; best = i; }
    }
    return best < 0 ? null : { i: best, m: bd, la: G.lat[best], lo: G.lon[best] };
  }
  const lightAt = (la, lo) => Z && Z.clusters.find(c => Core.hav(c.lat, c.lon, la, lo) < 40);
  const placeName = (la, lo) => { const c = chowkAt(la, lo, 70); return c ? c.n : t('this_junction'); };
  function setLight(on, la, lo, post = true) {
    fixes.add = fixes.add.filter(([a, o]) => Core.hav(a, o, la, lo) >= 45);
    fixes.del = fixes.del.filter(([a, o]) => Core.hav(a, o, la, lo) >= 45);
    (on ? fixes.add : fixes.del).push([+la.toFixed(6), +lo.toFixed(6)]);
    store.set('gr-fixes', fixes); if (post) postLight(on ? 'light' : 'nolight', la, lo);
  }
  function afterLightChange() { applySignals(); if (A && B && !nav) go(); }
  // one place to mark: a junction near a point (tap, long-press, GPS or pasted coordinates)
  function markLight(on, la, lo, quiet) {
    const j = nearestJunction(la, lo, on ? 60 : 50);
    const c = lightAt(j ? j.la : la, j ? j.lo : lo);
    if (!on) { if (!c) { if (!quiet) toast(t('no_light_there')); return false; } const jj = nearestJunction(c.lat, c.lon, 45); setLight(false, jj ? jj.la : c.lat, jj ? jj.lo : c.lon); }
    else {
      if (!j) { if (!quiet) toast(t('no_junction')); return false; }
      if (c && c.kind === 'sure') { if (!quiet) toast(t('already_light', { c: placeName(j.la, j.lo) })); return false; }
      setLight(true, j.la, j.lo);
    }
    if (!quiet) { afterLightChange(); toast(on ? t('light_marked', { c: placeName(j.la, j.lo) }) : t('light_removed')); }
    return true;
  }
  // long-press the map (or right-click) anywhere: light here / no light here
  map.on('contextmenu', e => {
    if (!G || document.body.classList.contains('rotmap')) return;
    const j = nearestJunction(e.latlng.lat, e.latlng.lng, 60), c = lightAt(j ? j.la : e.latlng.lat, j ? j.lo : e.latlng.lng);
    const div = document.createElement('div'); div.className = 'pop';
    div.innerHTML = `<b>${esc(j ? placeName(j.la, j.lo) : t('no_junction'))}</b>` +
      (c ? `<button data-a="off">${esc(t('no_light_here'))}</button>` : '') + (j && !(c && c.kind === 'sure') ? `<button data-a="on">🚦 ${esc(t('light_here'))}</button>` : '');
    const ed = nearestEdge(e.latlng.lat, e.latlng.lng, 25);
    if (ed) div.innerHTML += isNoCarAt(e.latlng.lat, e.latlng.lng) ? `<button data-a="wide">✅ ${esc(t('cars_ok'))}</button>` : `<button data-a="narrow">🚫 ${esc(t('too_narrow'))}</button>`;
    div.onclick = ev => {
      const a = ev.target.dataset.a; if (!a) return; map.closePopup();
      if (a === 'narrow' || a === 'wide') markNarrow(a === 'narrow', e.latlng.lat, e.latlng.lng); else markLight(a === 'on', e.latlng.lat, e.latlng.lng);
    };
    L.popup().setLatLng(j ? [j.la, j.lo] : e.latlng).setContent(div).openOn(map);
  });
  // paste: coordinates, Google Maps links or 31°19'32"N 75°34'45"E — one light per line
  function parseCoords(text) {
    const pts = [], bad = [];
    const dms = (d, m, s, h) => (+d + m / 60 + s / 3600) * (/[SW]/i.test(h) ? -1 : 1);
    for (const raw of text.split(/\n|;/)) {
      const line = raw.trim(); if (!line) continue;
      let m = line.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || line.match(/[@=/](-?\d{1,2}\.\d{3,}),\s*\+?(-?\d{1,3}\.\d{3,})/) || line.match(/(-?\d{1,2}\.\d{3,})\s*[,\s]\s*\+?(-?\d{1,3}\.\d{3,})/);
      if (m) { pts.push([+m[1], +m[2]]); continue; }
      m = line.match(/(\d+)\s*°\s*(\d+)\s*['′]\s*([\d.]+)\s*["″]?\s*([NS])[\s,]+(\d+)\s*°\s*(\d+)\s*['′]\s*([\d.]+)\s*["″]?\s*([EW])/i);
      if (m) { pts.push([dms(m[1], m[2], m[3], m[4]), dms(m[5], m[6], m[7], m[8])]); continue; }
      bad.push(line);
    }
    return { pts, bad };
  }
  function addPasted() {
    const { pts, bad } = parseCoords($('lightsPaste').value);
    if (!pts.length && !bad.length) { toast(t('paste_empty')); return; }
    let added = 0, already = 0, far = 0, out = 0; const shown = [];
    for (const [la, lo] of pts) {
      if (!inCity(la, lo)) { out++; continue; }
      const j = nearestJunction(la, lo, 60); if (!j) { far++; continue; }
      const c = lightAt(j.la, j.lo); if (c && c.kind === 'sure') { already++; continue; }
      setLight(true, j.la, j.lo); added++; shown.push([j.la, j.lo]);
    }
    afterLightChange();
    const short = bad.filter(x => /goo\.gl|maps\.app/.test(x)).length;
    const parts = [t('paste_added', { n: added })];
    if (already) parts.push(t('paste_already', { n: already }));
    if (far) parts.push(t('paste_far', { n: far }));
    if (out) parts.push(t('paste_out', { n: out }));
    if (short) parts.push(t('paste_short', { n: short }));
    if (bad.length > short) parts.push(t('paste_bad', { n: bad.length - short }));
    $('pasteResult').textContent = parts.join(' · ');
    if (added) { $('lightsPaste').value = ''; toast(t('paste_added', { n: added })); if (shown.length) map.fitBounds(L.latLngBounds(shown).pad(0.3), { maxZoom: 16 }); if (isPhone()) $('panel').classList.add('min'); }
  }
  $('pasteAdd').onclick = addPasted;
  // while driving: one tap marks the junction you're at
  $('navLight').onclick = () => { const p = lastFix || me.disp; if (!p) { toast(t('no_junction')); return; } markLight(true, p.lat, p.lng); };
  // after waiting 20 s – 3 min next to a junction with no confirmed light: "was that a red light?"
  const asked = new Set(); let askTimer = 0;
  function watchStop(la, lo) {
    const now = Date.now(), s = nav.stopAt;
    if (s && Core.hav(s.la, s.lo, la, lo) < 15) return;
    if (s) { const secs = (now - s.t) / 1000; learnWait(s.la, s.lo, secs); if (secs >= 20 && secs <= 180) maybeAskLight(s.la, s.lo); }
    nav.stopAt = { la, lo, t: now };
  }
  function maybeAskLight(la, lo) {
    const j = nearestJunction(la, lo, 45); if (!j || asked.has(j.i)) return;
    const c = lightAt(j.la, j.lo); if (c && c.kind === 'sure') return;
    if (nav && nav.r && Core.hav(la, lo, G.lat[nav.r.path[nav.r.path.length - 1]], G.lon[nav.r.path[nav.r.path.length - 1]]) < 120) return; // arriving, not a light
    asked.add(j.i);
    $('askText').textContent = t('ask_light', { c: placeName(j.la, j.lo) });
    $('askYes').textContent = t('ask_yes'); $('askNo').textContent = t('ask_no');
    $('ask').hidden = false; clearTimeout(askTimer); askTimer = setTimeout(() => { $('ask').hidden = true; }, 15000);
    $('askYes').onclick = () => { $('ask').hidden = true; setLight(true, j.la, j.lo); applySignals(); toast(t('light_marked', { c: placeName(j.la, j.lo) })); };
    $('askNo').onclick = () => { $('ask').hidden = true; if (c) { setLight(false, j.la, j.lo); applySignals(); } };
  }
  function askNarrow(la, lo) {
    if (isNoCarAt(la, lo)) return;
    $('askText').textContent = t('ask_narrow');
    $('askYes').textContent = '🚫 ' + t('ask_narrow_yes'); $('askNo').textContent = t('ask_no');
    $('ask').hidden = false; clearTimeout(askTimer); askTimer = setTimeout(() => { $('ask').hidden = true; }, 15000);
    $('askYes').onclick = () => { $('ask').hidden = true; markNarrow(true, la, lo, true); toast(t('narrow_marked')); };
    $('askNo').onclick = () => { $('ask').hidden = true; };
  }
  // marks made before sharing existed: send them once
  function sendOldFixes() {
    const key = 'gr-fixes-sent-' + opt.city; if (store.get(key, 0)) return;
    for (const [la, lo] of fixes.add) if (inCity(la, lo)) postLight('light', la, lo);
    for (const [la, lo] of fixes.del) if (inCity(la, lo)) postLight('nolight', la, lo);
    store.set(key, 1);
  }
  setInterval(() => { if (G && navigator.onLine) pollCommunity(); }, 180000);

  /* ---------------- streets too narrow for cars (marked by people, shared) ---------------- */
  // nearest street segment to a point
  function nearestEdge(la, lo, max = 25) {
    if (!G) return null;
    const cx = Math.cos(la * Math.PI / 180), dl = max / 111000 * 2, dlo = dl / cx;
    let best = null, bd = max;
    for (let u = 0; u < G.N; u++) {
      if (Math.abs(G.lat[u] - la) > dl || Math.abs(G.lon[u] - lo) > dlo) continue;
      const a = G.adj[u];
      for (let k = 0; k < a.length; k += 3) {
        const v = a[k]; if (v < u || (a[k + 2] & Core.GAP)) continue;
        const ax = G.lon[u] * cx, ay = G.lat[u], dx = G.lon[v] * cx - ax, dy = G.lat[v] - ay, L2 = dx * dx + dy * dy; if (!L2) continue;
        const tt = Math.max(0, Math.min(1, ((lo * cx - ax) * dx + (la - ay) * dy) / L2));
        const d = Core.hav(la, lo, ay + tt * dy, (ax + tt * dx) / cx); if (d < bd) { bd = d; best = { u, v, m: d, la: ay + tt * dy, lo: (ax + tt * dx) / cx }; }
      }
    }
    return best;
  }
  // the whole street between the junctions at either end of an edge
  function streetChain(u, v) {
    const edges = [[u, v]];
    const walk = (from, at) => {
      for (let n = 0; n < 80 && G.deg[at] === 2; n++) {
        const a = G.adj[at]; let next = -1;
        for (let k = 0; k < a.length; k += 3) if (a[k] !== from && !(a[k + 2] & Core.GAP)) { next = a[k]; break; }
        if (next < 0) break; edges.push([at, next]); from = at; at = next;
      }
    };
    walk(u, v); walk(v, u);
    return edges;
  }
  let noCar = new Set(), narrowLines = [];
  function buildNoCar() {
    noCar = new Set(); narrowLines = [];
    if (!G) return;
    const groups = [];
    const vote = (la, lo, y, n) => { const g = groups.find(g => Core.hav(g[0], g[1], la, lo) < 15); if (g) { g[2] += y; g[3] += n; } else groups.push([la, lo, y, n]); };
    for (const [la, lo, y, n] of community.n || []) vote(la, lo, y, n);
    for (const d of commRecent) if (d.t === 'narrow' || d.t === 'wide') vote(d.la, d.lo, d.t === 'narrow' ? 1 : 0, d.t === 'wide' ? 1 : 0);
    for (const [la, lo] of fixes.narrow || []) vote(la, lo, 1000, 0);
    for (const [la, lo] of fixes.wide || []) vote(la, lo, 0, 1000);
    for (const [la, lo, y, n] of groups) {
      if (y <= n) continue;
      const e = nearestEdge(la, lo, 20); if (!e) continue;
      const ch = streetChain(e.u, e.v);
      for (const [a, b] of ch) { noCar.add(a * G.N + b); noCar.add(b * G.N + a); }
      narrowLines.push(ch.map(([a]) => [G.lat[a], G.lon[a]]).concat([[G.lat[ch[ch.length - 1][1]], G.lon[ch[ch.length - 1][1]]]]));
    }
    drawNarrow();
  }
  const narrowLayer = L.layerGroup().addTo(map);
  function drawNarrow() {
    narrowLayer.clearLayers();
    if (opt.vehicle !== 'car') return;
    for (const ll of narrowLines) L.polyline(ll, { color: '#e5383b', weight: 4, opacity: .85, dashArray: '1 7', lineCap: 'round', interactive: false }).addTo(narrowLayer);
  }
  function markNarrow(narrow, la, lo, quiet) {
    const e = nearestEdge(la, lo, 25); if (!e) { if (!quiet) toast(t('no_street')); return false; }
    fixes.narrow = (fixes.narrow || []).filter(([a, o]) => Core.hav(a, o, e.la, e.lo) >= 15);
    fixes.wide = (fixes.wide || []).filter(([a, o]) => Core.hav(a, o, e.la, e.lo) >= 15);
    (narrow ? fixes.narrow : fixes.wide).push([+e.la.toFixed(6), +e.lo.toFixed(6)]);
    store.set('gr-fixes', fixes); postLight(narrow ? 'narrow' : 'wide', e.la, e.lo);
    buildNoCar(); if (A && B && !nav) go();
    if (!quiet) toast(narrow ? t('narrow_marked') : t('wide_marked'));
    return true;
  }
  const isNoCarAt = (la, lo) => { const e = nearestEdge(la, lo, 25); return !!(e && noCar.has(e.u * G.N + e.v)); };

  /* ---------------- street / area name as you drive into it (bottom right, like the game) ---------------- */
  let stLast = null, stName = '', stT = 0, stBusy = false, stShownChowk = '';
  function showStreet(name, sub) {
    const el = $('streetName'); el.innerHTML = `<b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(stT); stT = setTimeout(() => el.classList.remove('show'), 5000);
  }
  async function streetAhead(la, lo) {
    const c = chowkAt(la, lo, 35);
    if (c && c.n !== stShownChowk) { stShownChowk = c.n; showStreet(c.n, t('lg_chowk')); }
    if (stBusy || !navigator.onLine || (stLast && Core.hav(stLast[0], stLast[1], la, lo) < 120)) return;
    stBusy = true; stLast = [la, lo];
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=${opt.lang === 'en' ? 'en' : opt.lang + ',en'}&lat=${la.toFixed(5)}&lon=${lo.toFixed(5)}`);
      const a = ((await r.json()).address) || {}, road = a.road || a.pedestrian;
      if (road && road !== stName) { stName = road; showStreet(road, a.neighbourhood || a.suburb || ''); }
    } catch (e) { }
    setTimeout(() => { stBusy = false; }, 8000); // at most one lookup every 8 s
  }

  /* ---------------- navigation: line shrinks behind you ---------------- */
  let trimAt = -1;
  function trimNavLine(a) {
    if (!nav || !nav.line || !nav.r) return;
    if (Math.abs(a - trimAt) < 1.5) return; trimAt = a;
    const r = nav.r, cum = r.cum, n = r.path.length;
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= a) lo = m; else hi = m; }
    const ll = [routePoint(r, a)]; for (let i = lo + 1; i < n; i++) ll.push([G.lat[r.path[i]], G.lon[r.path[i]]]);
    for (const pl of nav.line._grParts || [nav.line]) pl.setLatLngs(ll);
    for (const s of nav.sigMarks || []) if (s.on && s.at < a - 15) { routeLayer.removeLayer(s.m); s.on = false; }
  }

  /* ---------------- pause map v2: crosshair, place under the cursor, waypoint on the map, Quick GPS ---------------- */
  const pmCross = $('pmCross');
  let pmRaf = 0, pmHot = null, pmGeoT = 0, pmLastGeo = 0, pmTrip = false;
  const geoCache = new Map();
  const fmtDist = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
  function pmSchedule() { if (paused() && !pmRaf) pmRaf = requestAnimationFrame(() => { pmRaf = 0; pmUpdate(); }); }
  map.on('move zoom', pmSchedule);
  // what is under the crosshair: an icon, a chowk, or the street/area
  function pmUpdate() {
    if (!paused()) return;
    const c = map.getCenter(), cp = map.latLngToContainerPoint(c);
    let hot = null, hd = 24;
    blipLayer.eachLayer(m => { const d = map.latLngToContainerPoint(m.getLatLng()).distanceTo(cp); if (d < hd) { hd = d; hot = m; } });
    const hotEl = hot && hot._icon && hot._icon.querySelector('.blip');
    if (pmHot !== hotEl) { if (pmHot) pmHot.classList.remove('hot'); if (hotEl) hotEl.classList.add('hot'); pmHot = hotEl; }
    const mpp = 40075016 * Math.cos(c.lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8);
    const ch = !hot && chowkAt(c.lat, c.lng, Math.max(25, mpp * 22));
    const from = lastFix || me.disp || A;
    const away = from ? ' · ' + t('pm_away', { d: fmtDist(Core.hav(from.lat, from.lng, c.lat, c.lng)) }) : '';
    let icon = '', name, sub;
    if (hot) { const p = hot._grPlace; icon = blipHtml(p.ty); name = p.n; sub = t('ty_' + p.ty); pmCross.dataset.name = p.n; }
    else if (ch) { icon = '<i class="lg-chowk"></i>'; name = ch.n; sub = t('lg_chowk'); pmCross.dataset.name = ch.n; }
    else {
      const k = c.lat.toFixed(4) + ',' + c.lng.toFixed(4), g = geoCache.get(k);
      if (g) { name = g.name; sub = g.sub; }
      else { name = offlineName(c); sub = ''; clearTimeout(pmGeoT); pmGeoT = setTimeout(() => reverseGeo(c, k), 500); }
      pmCross.dataset.name = name;
    }
    $('pmIcon').innerHTML = icon; $('pmName').textContent = name; $('pmSub').textContent = (hot || ch ? sub || '' : '') + (hot || ch ? away : away.replace(/^ · /, ''));
    $('pmIcon').hidden = !icon;
    if (!hot && !ch && sub) pmAreaName = sub.split(',')[0];
    if (!pmAreaName) pmAreaName = offlineArea(c);
    $('pmArea').textContent = pmAreaName; $('pmArea').hidden = !pmAreaName;
    // scale bar: a round distance about 90 px long
    const nice = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find(x => x / mpp >= 70) || 10000;
    $('pmScaleBar').style.width = (nice / mpp).toFixed(0) + 'px'; $('pmScaleTxt').textContent = fmtDist(nice);
  }
  let pmAreaName = '';
  function offlineArea(c) {
    let best = null, bd = 2500;
    for (const p of PL) { if (p.ty !== 'area') continue; const d = Core.hav(p.la, p.lo, c.lat, c.lng); if (d < bd) { bd = d; best = p; } }
    return best ? best.n : '';
  }
  function offlineName(c) {
    const n = nearestName(c); if (n !== t('waypoint')) return n;
    let best = null, bd = 400;
    for (const p of PL) { if (p.ty !== 'road' && p.ty !== 'area') continue; const d = Core.hav(p.la, p.lo, c.lat, c.lng); if (d < bd) { bd = d; best = p; } }
    return best ? best.n : t('waypoint');
  }
  // street + area name from OpenStreetMap (at most about once a second, only when the cursor rests)
  async function reverseGeo(c, k) {
    if (!navigator.onLine || !paused()) return;
    const wait = 1100 - (Date.now() - pmLastGeo); if (wait > 0) { clearTimeout(pmGeoT); pmGeoT = setTimeout(() => reverseGeo(c, k), wait); return; }
    pmLastGeo = Date.now();
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=${opt.lang === 'en' ? 'en' : opt.lang + ',en'}&lat=${c.lat.toFixed(5)}&lon=${c.lng.toFixed(5)}`);
      const j = await r.json(), a = j.address || {};
      const name = a.road || a.pedestrian || a.amenity || a.neighbourhood || a.suburb || (j.name) || offlineName(c);
      const sub = [a.neighbourhood || a.suburb, a.city_district].filter((x, i, arr) => x && x !== name && arr.indexOf(x) === i).join(', ');
      geoCache.set(k, { name, sub }); if (geoCache.size > 300) geoCache.delete(geoCache.keys().next().value);
      const now = map.getCenter(); if (now.lat.toFixed(4) + ',' + now.lng.toFixed(4) === k) pmUpdate();
    } catch (e) { }
  }
  // set the waypoint at the crosshair; the purple route appears right here on the big map
  function waypointHere(ll, name) {
    if (!G) return;
    if (nav) {
      setPoint('B', ll, name, true);
      const here = lastFix || me.disp, mask = Core.usable(G, routeOpts(nav.mode));
      const r = here && Core.route(G, Z, ends(here, mask, nav.mode), ends(B, mask, nav.mode), routeOpts(nav.mode));
      if (r) { results[nav.mode] = r; results._dst = r.path[r.path.length - 1]; setNavRoute(r); pauseWasFollow = true; speak(t('v_reroute')); }
      pmShowTrip(); return;
    }
    if (!A) {
      if (lastFix) setPoint('A', lastFix, t('my_location'), true);
      else { locate(true, () => { setPoint('B', ll, name); pmShowTrip(); }); return; }
    }
    setPoint('B', ll, name);
    pmShowTrip();
  }
  function pmShowTrip() {
    const r = nav ? nav.r : results[sel];
    pmTrip = !!(r && B);
    $('pmClear').hidden = !pmTrip;
    $('pmTrip').hidden = !pmTrip;
    if (pmTrip) $('pmTrip').innerHTML = `<b>${esc($('qB').value || t('waypoint'))}</b><span>${km(r)} km · ${mins(r)} ${esc(t('min'))} · ${esc(t('lights', { n: r.signals.length }))}</span>`;
  }
  function clearWaypoint() {
    if (nav) stopNav();
    if (mB) { map.removeLayer(mB); mB = null; } B = null; $('qB').value = '';
    go(); pmShowTrip();
  }
  // Quick GPS: nearest petrol / police / hospital / ATM by driving time, not straight-line distance
  function quickGPS(ty) {
    if (!G || !PL.length) return;
    const from = lastFix || me.disp || A || map.getCenter();
    const cand = PL.filter(p => p.ty === ty).map(p => ({ p, d: Core.hav(from.lat, from.lng, p.la, p.lo) })).sort((a, b) => a.d - b.d).slice(0, 25);
    if (!cand.length) { toast(t('qg_none')); return; }
    const mask = Core.usable(G, routeOpts('best')), dm = new Map(), byNode = new Map();
    for (const c of cand) { const n = Core.nearest(G, c.p.la, c.p.lo, mask); if (!n || n.m > 150 || dm.has(n.i)) continue; dm.set(n.i, n.m / 1.4); byNode.set(n.i, c.p); }
    const r = dm.size && Core.route(G, Z, ends(L.latLng(from), mask, 'best'), dm, routeOpts('best'));
    const p = (r && byNode.get(r.path[r.path.length - 1])) || cand[0].p;
    map.flyTo([p.la, p.lo], Math.max(map.getZoom(), 15), { duration: 0.6 });
    waypointHere(L.latLng(p.la, p.lo), p.n);
    toast(t('qg_found', { ty: t('ty_' + ty), n: p.n }));
  }
  $('pmSet').onclick = () => { const c = map.getCenter(); waypointHere(c, pmCross.dataset.name || t('waypoint')); };
  $('pmClear').onclick = clearWaypoint;
  $('pmZoom').onclick = e => { const k = e.target.closest('kbd'); if (k) map.setZoom(map.getZoom() + (+k.dataset.z) * 0.5); };
  $('pmQuick').onclick = e => { const b = e.target.closest('button'); if (b) quickGPS(b.dataset.ty); };
  $('pmLegendBtn').onclick = () => document.body.classList.toggle('lgopen');
  // icons grow a little as you zoom in, like the game map
  function blipScale() { const z = map.getZoom(); wrapEl.style.setProperty('--bs', Math.max(0.75, Math.min(1.15, 0.75 + (z - 13) * 0.13)).toFixed(3)); }
  map.on('zoom', blipScale); blipScale();

  /* ---------------- street width layer ---------------- */
  map.createPane('widths'); map.getPane('widths').style.zIndex = 350; // under routes and markers
  const widthRenderer = L.canvas({ pane: 'widths' }), widthLayer = L.layerGroup().addTo(map);
  function drawWidths() {
    widthLayer.clearLayers();
    if (!opt.widths || !G || !G.widths) return;
    if (map.getZoom() < 15) { if (opt.widths) hint(t('zoom_for_widths')); return; }
    hint('');
    const b = map.getBounds().pad(0.1); let n = 0;
    for (let wi = 0; wi < G.ways.length && n < 4000; wi++) {
      const dm = G.widths[wi]; if (!dm) continue;
      const ns = G.ways[wi].slice(2);
      if (!ns.some(i => b.contains([G.lat[i], G.lon[i]]))) continue;
      const m = dm / 10, col = m < 3.5 ? '#e5383b' : m < 5 ? '#f2a516' : '#1f9d55';
      L.polyline(ns.map(i => [G.lat[i], G.lon[i]]), { color: col, weight: 4, opacity: .7, renderer: widthRenderer, pane: 'widths' }).bindTooltip(t('width_tip', { w: m.toFixed(1) })).addTo(widthLayer);
      n++;
    }
  }
  map.on('moveend', settle(drawWidths, 120));

  /* ---------------- savings ---------------- */
  function weekKey(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10); }
  let lastTripKey = '';
  function recordTrip(cur) {
    const key = location.hash; if (key === lastTripKey) return; lastTripKey = key;
    const sh = results.short || cur, s = store.get('gr-savings', {}), w = weekKey();
    const e = s[w] || { lights: 0, mins: 0, trips: 0 };
    e.lights += Math.max(0, sh.signals.length - cur.signals.length);
    e.mins += Math.max(0, mins(sh) - mins(cur)); e.trips++;
    s[w] = e; for (const k of Object.keys(s).sort().slice(0, -12)) delete s[k];
    store.set('gr-savings', s); drawSavings();
  }
  function drawSavings() {
    const s = store.get('gr-savings', {}), e = s[weekKey()], all = Object.values(s).reduce((a, x) => ({ lights: a.lights + x.lights, mins: a.mins + x.mins, trips: a.trips + x.trips }), { lights: 0, mins: 0, trips: 0 });
    $('savings').innerHTML = e && e.trips ? `<b>${esc(t('this_week'))}</b> ${esc(t('savings_line', { l: e.lights, m: e.mins, tr: e.trips }))}${all.trips > e.trips ? `<small>${esc(t('all_time', { l: all.lights, m: all.mins }))}</small>` : ''}` : `<small>${esc(t('savings_empty'))}</small>`;
    if (e && e.trips) { $('savings').insertAdjacentHTML('beforeend', `<button id="weekShare" class="weekshare">📤 ${esc(t('card_share'))}</button>`); $('weekShare').onclick = shareWeek; }
  }

  /* ---------------- idle state ---------------- */
  function idle() {
    $('panel').classList.remove('has-route');
    if (!G) return;
    const sure = Z.clusters.filter(c => c.kind === 'sure').length, lk = Z.clusters.length - sure;
    status(t('mapped', { s: sure, l: lk, c: G.cams.length + localReports.filter(r => r.t === 'camera').length }) + ' ' + dataNote);
    if (!A) hint(isPhone() ? t('hint_start_phone') : t('hint_start'));
    drawCards();
  }

  /* ---------------- map taps ---------------- */
  map.on('click', e => {
    if (paused()) { map.panTo(e.latlng, { animate: true, duration: 0.35 }); return; } // tap = move the crosshair there
    if (document.body.classList.contains('rotmap')) return; // taps on a turned map land in the wrong place
    if (pickMode) { handlePick(e.latlng); return; }
    if (reportPick) { const ty = reportPick; reportPick = null; hint(''); postReport(ty, e.latlng.lat, e.latlng.lng); return; }
    if (editMode) { toggleSignal(e.latlng); return; }
    if (nav) return;
    if (!A) setPoint('A', e.latlng); else setPoint('B', e.latlng);
  });
  function toggleSignal(ll) {
    if (!G) return;
    const c = lightAt(ll.lat, ll.lng);
    markLight(!c, ll.lat, ll.lng);
  }

  /* ---------------- report sheet ---------------- */
  function openReport() {
    const sh = $('repSheet');
    sh.querySelector('.grid').innerHTML = Object.keys(REPORT).map(k => `<button data-t="${k}"><span>${REPORT[k].icon}</span>${esc(t('rep_' + k))}</button>`).join('');
    sh.hidden = false;
    for (const b of sh.querySelectorAll('.grid button')) b.onclick = () => {
      const ty = b.dataset.t; sh.hidden = true;
      const fix = nav && lastFix ? lastFix : null;
      if (fix) { postReport(ty, fix.lat, fix.lng); return; }
      const where = $('repWhere'); where.hidden = false; pendingPhoto = null; drawPhotoBtn();
      $('repPhoto').onchange = async () => { const f = $('repPhoto').files[0]; $('repPhoto').value = ''; if (!f) return; try { pendingPhoto = await shrinkPhoto(f); } catch (e) { pendingPhoto = null; toast(t('photo_bad')); } drawPhotoBtn(); };
      $('repHere').onclick = () => { where.hidden = true; if (!navigator.geolocation) return toast(t('no_geo')); navigator.geolocation.getCurrentPosition(p => postReport(ty, p.coords.latitude, p.coords.longitude), () => toast(t('geo_denied')), { enableHighAccuracy: true, timeout: 10000 }); };
      $('repMap').onclick = () => { where.hidden = true; reportPick = ty; hint(t('tap_report_spot')); if (isPhone()) $('panel').classList.add('min'); };
      $('repCancel2').onclick = () => { where.hidden = true; pendingPhoto = null; };
    };
  }

  function setRadar(on) {
    document.body.classList.toggle('radar', !!on); camState = '';
    setTimeout(() => { map.invalidateSize(); if (nav && lastFix) map.setView(lastFix, on ? 17 : map.getZoom()); }, 60);
  }
  $('radarBtn').onclick = () => setRadar(!document.body.classList.contains('radar'));

  /* ---------------- theme, language, city ---------------- */
  function applyTheme() {
    // the game look always uses the dark interface unless the user picked Light
    const game = gameOn();
    const theme = opt.theme === 'auto' && game ? 'dark' : opt.theme;
    const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = theme === 'auto' ? '' : theme;
    document.body.classList.toggle('darkmap', dark && !game);
    document.querySelector('meta[name=theme-color]').content = game ? '#11181c' : '#1f9d55';
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  function applyLang() {
    I18N.set(opt.lang);
    for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
    for (const e of document.querySelectorAll('[data-i18n-ph]')) e.placeholder = t(e.dataset.i18nPh);
    for (const e of document.querySelectorAll('[data-i18n-al]')) e.setAttribute('aria-label', t(e.dataset.i18nAl));
    drawOpts(); drawSavings(); drawPlacesList(); drawAvoidList(); drawCards();
    if (G) { drawReports(); if (results.best) render(); else idle(); }
  }
  async function switchCity(c) {
    if (c === opt.city && G) return;
    opt.city = c; saveOpt(); $('citySel').value = c; clearStops(); drawPark(); drawAvoidList();
    A = B = null; if (mA) map.removeLayer(mA); if (mB) map.removeLayer(mB); mA = mB = null; $('qA').value = $('qB').value = '';
    map.setView(CITIES[c].center, 13); drawQuick(); drawOffline();
    if (gameOn() !== document.body.classList.contains('game')) setBase();
    await loadCity(c);
  }

  /* ---------------- controls ---------------- */
  function drawOpts() {
    for (const b of $('vehSeg').children) b.classList.toggle('on', b.dataset.v === opt.vehicle);
    $('trWrap').hidden = !motor();
    $('trSel').options[0].textContent = t('auto_tr', { t: t('tr_' + autoTraffic()) }); $('trSel').value = opt.traffic;
    $('citySel').value = opt.city; $('langSel').value = opt.lang; $('themeSel').value = opt.theme; $('lookSel').value = opt.look;
    $('widths').checked = opt.widths; $('chowksOn').checked = opt.chowks; $('blipsOn').checked = opt.blips; $('gapsOn').checked = opt.gaps; $('wrongOn').checked = opt.wrongWay; $('rotateOn').checked = opt.rotate; $('tiltOn').checked = opt.tilt;
    $('nightOn').checked = opt.night; $('rushOn').checked = opt.rush; $('learnOn').checked = opt.learn; $('jamOn').checked = opt.jamAsk;
    { const n = Object.values(waits).filter(w => w[1] >= 2).length; $('learnInfo').textContent = n ? t('learn_count', { n }) : t('learn_none'); }
    $('fuelOn').checked = opt.fuel; $('fuelIn').hidden = !opt.fuel; $('fuelPrice').value = opt.fuelPrice; $('carKmpl').value = opt.carKmpl; $('bikeKmpl').value = opt.bikeKmpl;
    $('voice').checked = opt.voice; $('likely').checked = opt.likely; $('wait').value = opt.wait; $('wv').textContent = opt.wait + ' s';
  }
  $('vehSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; opt.vehicle = b.dataset.v; saveOpt(); drawOpts(); drawNarrow(); go(); };
  $('trSel').onchange = () => { opt.traffic = $('trSel').value; saveOpt(); go(); };
  $('citySel').onchange = () => switchCity($('citySel').value);
  $('langSel').onchange = () => { opt.lang = $('langSel').value; saveOpt(); applyLang(); };
  $('themeSel').onchange = () => { opt.theme = $('themeSel').value; saveOpt(); applyTheme(); };
  $('lookSel').onchange = () => { opt.look = $('lookSel').value; saveOpt(); setBase(); applyTheme(); if (results.best) render(); drawChowks(); if (opt.look === 'game' && !gameOn()) toast(t('game_unsupported')); };
  $('rotateOn').onchange = () => { opt.rotate = $('rotateOn').checked; saveOpt(); startLoop(); };
  $('tiltOn').onchange = () => { opt.tilt = $('tiltOn').checked; saveOpt(); camState = ''; startLoop(); };
  $('chowksOn').onchange = () => { opt.chowks = $('chowksOn').checked; saveOpt(); drawChowks(); };
  $('wrongOn').onchange = () => { opt.wrongWay = $('wrongOn').checked; saveOpt(); if (A && B && !nav) go(); };
  $('gapsOn').onchange = () => { opt.gaps = $('gapsOn').checked; saveOpt(); if (A && B && !nav) go(); };
  $('blipsOn').onchange = () => { opt.blips = $('blipsOn').checked; if (opt.blips) opt.blipHide = []; saveOpt(); drawBlips(); };
  $('widths').onchange = () => { opt.widths = $('widths').checked; saveOpt(); if (opt.widths && !(G && G.widths)) toast(t('widths_none')); if (opt.widths && map.getZoom() < 15) map.setZoom(15); drawWidths(); };
  $('nightOn').onchange = () => { opt.night = $('nightOn').checked; saveOpt(); if (A && B && !nav) go(); };
  $('rushOn').onchange = () => { opt.rush = $('rushOn').checked; saveOpt(); if (A && B && !nav) go(); };
  $('learnOn').onchange = () => { opt.learn = $('learnOn').checked; saveOpt(); waitsVer++; if (A && B && !nav) go(); };
  $('learnReset').onclick = () => { waits = {}; store.set('gr-waits', waits); waitsVer++; drawOpts(); toast(t('learn_reset_done')); if (A && B && !nav) go(); };
  $('jamOn').onchange = () => { opt.jamAsk = $('jamOn').checked; saveOpt(); };
  $('sosBtn').onclick = openSOS;
  $('navShare').onclick = startShare;
  $('fuelOn').onchange = () => { opt.fuel = $('fuelOn').checked; $('fuelIn').hidden = !opt.fuel; saveOpt(); if (results.best) render(); };
  for (const [id, k] of [['fuelPrice', 'fuelPrice'], ['carKmpl', 'carKmpl'], ['bikeKmpl', 'bikeKmpl']]) $(id).onchange = () => { const v = parseFloat($(id).value); if (v > 0) { opt[k] = v; saveOpt(); if (results.best) render(); } else $(id).value = opt[k]; };
  $('voice').onchange = () => { opt.voice = $('voice').checked; saveOpt(); if (opt.voice) speak(t('v_test')); };
  $('likely').onchange = () => { opt.likely = $('likely').checked; saveOpt(); if (G) { applySignals(); idle(); go(); } };
  $('wait').oninput = () => { $('wv').textContent = $('wait').value + ' s'; };
  $('wait').onchange = () => { opt.wait = +$('wait').value; saveOpt(); go(); };
  $('edit').onclick = () => { editMode = !editMode; $('edit').classList.toggle('on', editMode); $('edit').textContent = t(editMode ? 'done_fixing' : 'fix_lights'); if (G) drawSignals(); hint(editMode ? t('hint_fix') : ''); if (editMode && isPhone()) $('panel').classList.add('min'); };
  $('copyfix').onclick = async () => { const s = JSON.stringify({ fixes, reports: localReports.map(({ t: ty, la, lo }) => ({ t: ty, la, lo })), chowks: chowkNames }); try { await navigator.clipboard.writeText(s); toast(t('fixes_copied')); } catch (e) { status(s); } };
  $('swap').onclick = () => { if (!A || !B) return; const a = A, qa = $('qA').value, qb = $('qB').value; setPoint('A', B, qb, true); setPoint('B', a, qa, true); go(); };
  $('clear').onclick = () => { A = B = null; if (mA) map.removeLayer(mA); if (mB) map.removeLayer(mB); mA = mB = null; $('qA').value = $('qB').value = ''; drawQuick(); go(); };
  $('area').onclick = () => { const b = map.getBounds(), s = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()]; if ((s[2] - s[0]) * (s[3] - s[1]) > 0.04) { toast(t('zoom_in_more')); return; } loadCity(opt.city, s); };
  // phone bottom sheet: compact (time + Start) or full; tap or swipe the handle, and moving the map tucks it away
  function sheet(open) { const pn = $('panel'); pn.classList.toggle('min', !open); if (!open) pn.scrollTop = 0; }
  $('handle').onclick = () => sheet($('panel').classList.contains('min'));
  {
    const pn = $('panel'); let y0 = null, st0 = 0;
    pn.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; st0 = pn.scrollTop; }, { passive: true });
    pn.addEventListener('touchmove', e => {
      if (y0 == null || !isPhone()) return;
      const dy = e.touches[0].clientY - y0;
      if (dy > 45 && st0 <= 0 && pn.scrollTop <= 0 && !pn.classList.contains('min')) { sheet(false); y0 = null; }
      else if (dy < -45 && pn.classList.contains('min')) { sheet(true); y0 = null; }
    }, { passive: true });
    pn.addEventListener('touchend', () => { y0 = null; }, { passive: true });
    const tuck = () => { if (isPhone() && !nav && pn.classList.contains('has-route') && !pn.classList.contains('min')) sheet(false); };
    map.on('dragstart', tuck); map.on('click', tuck);
  }
  $('locA').onclick = () => locate(true);
  $('me').onclick = cycleMe;
  $('repBtn').onclick = openReport;
  $('repCancel').onclick = () => { $('repSheet').hidden = true; };
  $('navStop').onclick = () => stopNav(false);
  $('navMute').onclick = () => { opt.voice = !opt.voice; saveOpt(); $('navMute').textContent = opt.voice ? '🔊' : '🔇'; };
  $('navCenter').onclick = () => { if (nav) { nav.follow = true; $('navCenter').hidden = true; if (me.disp) map.setView(me.disp, 17); startLoop(); } };
  $('navReport').onclick = openReport;
  document.addEventListener('visibilitychange', async () => { if (nav && document.visibilityState === 'visible' && 'wakeLock' in navigator) try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { } });
  setInterval(() => { if (G) loadReports(); }, 120000);

  let deferred = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('install').hidden = false; });
  $('install').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('install').hidden = true; };
  if ('serviceWorker' in navigator && !window.__grTest) navigator.serviceWorker.register('sw.js').catch(() => { });
  if ('speechSynthesis' in window) speechSynthesis.getVoices();


  /* ================= extras: stops, avoided roads, night & rush routing, learned waits, commute, parking,
     live location, jam prompts, report photos & votes, emergency, weekly card ================= */
  let stops = [], stopMarks = [], pickMode = null, pendingPhoto = null;
  let waits = store.get('gr-waits', {}), waitsVer = 0;           // "lat,lon" -> [sum seconds, count]
  let avoids = store.get('gr-avoid', []);                         // [{la, lo, n, city}]
  const wkey = (la, lo) => la.toFixed(4) + ',' + lo.toFixed(4);
  const isNight = when => { const h = (when || new Date()).getHours(); return h >= 19 || h < 6; };
  function learnedWait(c) { if (!opt.learn) return -1; const w = waits[wkey(c.lat, c.lon)]; return w && w[1] >= 2 ? Math.round(w[0] / w[1]) : -1; }
  function sigWait(r) {
    let s = 0;
    for (const z of r.signals) { const c = Z && Z.clusters[z], w = c ? learnedWait(c) : -1; s += w >= 0 ? w : lightWait(); }
    return s;
  }
  function learnWait(la, lo, secs) {
    if (!nav || !opt.learn || !Z || secs < 5 || secs > 240) return;
    let best = null, bd = 40;
    for (const c of Z.clusters) { if (Math.abs(c.lat - la) > 0.0006 || Math.abs(c.lon - lo) > 0.0006) continue; const d = Core.hav(la, lo, c.lat, c.lon); if (d < bd) { bd = d; best = c; } }
    if (!best) return;
    const k = wkey(best.lat, best.lon), w = waits[k] || [0, 0];
    if (w[1] >= 20) { w[0] = w[0] * 19 / 20; w[1] = 19; } // keep it fresh: old waits count less
    w[0] += secs; w[1]++; waits[k] = w; store.set('gr-waits', waits); waitsVer++;
  }
  let pzCache = null;
  function zoneWaits() {
    if (!Z || !opt.learn) return null;
    const key = waitsVer + ':' + opt.vehicle + ':' + opt.wait + ':' + Z.clusters.length;
    if (pzCache && pzCache.key === key) return pzCache;
    const b = new Float32Array(Z.clusters.length).fill(-1), g = new Float32Array(Z.clusters.length).fill(-1); let any = false;
    Z.clusters.forEach((c, i) => { const w = learnedWait(c); if (w >= 0) { b[i] = w; g[i] = w * 1.5; any = true; } });
    pzCache = any ? { key, b, g } : { key, b: null, g: null };
    return pzCache.b ? pzCache : null;
  }
  // roads near schools (weekday mornings and afternoons) and markets (evenings) get slow at those times
  let rushNodes = null, rushCache = {};
  function rushPen(when) {
    if (!G || !PL.length) return null;
    if (!rushNodes || rushNodes.N !== G.N) {
      const sch = new Set(), mkt = new Set();
      const add = (set, p) => { const n = Core.nearest(G, p.la, p.lo, true); if (!n || n.m > 80) return; set.add(n.i); const a = G.adj[n.i]; for (let k = 0; k < a.length; k += 3) set.add(a[k]); };
      for (const p of PL) { if (p.ty === 'school' || p.ty === 'college') add(sch, p); else if (p.ty === 'market') add(mkt, p); }
      rushNodes = { N: G.N, sch: [...sch], mkt: [...mkt] }; rushCache = {};
    }
    const d = when || new Date(), h = d.getHours() + d.getMinutes() / 60, wd = d.getDay();
    const s = wd >= 1 && wd <= 6 && ((h >= 7.5 && h <= 9.25) || (h >= 13 && h <= 15)), m = h >= 17 && h <= 21;
    const key = (s ? 's' : '') + (m ? 'm' : ''); if (!key) return null;
    if (rushCache[key]) return rushCache[key];
    const a = new Float32Array(G.N);
    if (s) for (const i of rushNodes.sch) a[i] += 45;
    if (m) for (const i of rushNodes.mkt) a[i] += 35;
    return (rushCache[key] = a);
  }
  const mergeCache = new WeakMap();
  function routeOpts(mode, when) {
    const o = routeOpts0(mode, when);
    if (mode === 'short' || !G) return o;
    if (opt.night && isNight(when)) o.costSp = Array.from(o.costSp, (v, i) => i >= 5 && i <= 9 ? v * 0.6 : v); // after dark: galiyan count as slower, main roads win
    const rp = opt.rush && motor() ? rushPen(when) : null;
    if (rp && o.pen) { let c = mergeCache.get(o.pen); if (!c || c.rp !== rp) { const m = new Float32Array(G.N); for (let i = 0; i < G.N; i++) m[i] = o.pen[i] + rp[i]; c = { rp, m }; mergeCache.set(o.pen, c); } o.pen = c.m; }
    if (mode !== 'few') { const pz = zoneWaits(); if (pz) o.Pz = mode === 'gali' ? pz.g : pz.b; }
    return o;
  }
  // avoided roads: the whole street (junction to junction) costs a lot more, so routes go around it when they can
  const avoidLayer = L.layerGroup().addTo(map);
  function addAvoidPen() {
    avoidLayer.clearLayers();
    if (!G) return;
    for (const a of avoids) {
      if (a.city !== opt.city) continue;
      const e = nearestEdge(a.la, a.lo, 30); if (!e) continue;
      const ch = streetChain(e.u, e.v), nodes = new Set();
      for (const [u, v] of ch) { nodes.add(u); nodes.add(v); L.polyline([[G.lat[u], G.lon[u]], [G.lat[v], G.lon[v]]], { color: '#e5383b', weight: 5, opacity: .75, dashArray: '6 8', interactive: false }).addTo(avoidLayer); }
      for (const n of nodes) { pen.car[n] += 150; pen.bike[n] += 150; }
    }
  }
  function refreshAvoid() { mergeCache.delete && 0; buildPenalties(); drawAvoidList(); if (A && B && !nav) go(); }
  function drawAvoidList() {
    const el = $('avoidList'); if (!el) return;
    const mine = avoids.filter(a => a.city === opt.city);
    el.innerHTML = mine.length ? mine.map((a, i) => `<div class="prow"><span>🚫 ${esc(a.n)}</span><button data-i="${i}" aria-label="${esc(t('delete'))}">✕</button></div>`).join('') : `<small>${esc(t('avoid_none'))}</small>`;
    for (const b of el.querySelectorAll('button')) b.onclick = () => { const a = mine[+b.dataset.i]; avoids = avoids.filter(x => x !== a); store.set('gr-avoid', avoids); refreshAvoid(); };
  }

  // stops on the way (up to 5), drawn as numbered pins; each leg starts where the last one ended
  function stopIcon(i) { return L.divIcon({ className: '', html: `<div class="stoppin">${i + 1}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }); }
  function drawStops() {
    stopMarks.forEach(m => map.removeLayer(m));
    stopMarks = stops.map((s, i) => { const m = L.marker(s.ll, { icon: stopIcon(i), draggable: true, autoPan: true }).addTo(map); m.on('dragend', () => { s.ll = m.getLatLng(); s.name = nearestName(s.ll); go(); }); return m; });
  }
  function addStop(ll, name, at) {
    if (stops.length >= 5) { toast(t('stops_max')); return; }
    const s = { ll: L.latLng(ll), name: name || nearestName(L.latLng(ll)) };
    if (at == null) stops.push(s); else stops.splice(at, 0, s);
    drawStops(); go();
  }
  function clearStops() { stops = []; drawStops(); }
  function legsRoute(pts, mode, mask) {
    const o = routeOpts(mode); let src = ends(pts[0], mask, mode), path = [];
    for (let i = 1; i < pts.length; i++) {
      const r = Core.route(G, Z, src, ends(pts[i], mask, mode), o); if (!r) return null;
      path = path.length ? path.concat(r.path.slice(1)) : r.path.slice(); src = r.path[r.path.length - 1];
    }
    return path.length > 1 ? Core.measure(G, Z, path, o.realSp, o) : null;
  }
  function goMulti() {
    relaxNarrow = false;
    const mask = Core.usable(G, routeOpts('best')), pts = [A, ...stops.map(s => s.ll), B];
    for (const m of ['best', 'gali', 'short', 'few']) { const r = legsRoute(pts, m, mask); if (r) results[m] = r; }
    if (!results.best) { status(t('no_route'), true); return; }
    if (!results[sel]) sel = 'best';
    results._dst = results.best.path[results.best.path.length - 1];
    status(t('tap_compare')); updateHash(); render();
    if (isPhone()) sheet(false);
    if (!paused()) map.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng])), { padding: [50, 50] });
  }
  function bestOrder() {
    if (stops.length < 2) return;
    const pts = [A, ...stops.map(s => s.ll), B], d = (a, b) => Core.hav(a.lat, a.lng, b.lat, b.lng);
    const idx = stops.map((_, i) => i + 1); let best = null, bc = Infinity;
    const perm = (arr, l) => { if (l === arr.length) { let c = d(pts[0], pts[arr[0]]); for (let i = 1; i < arr.length; i++) c += d(pts[arr[i - 1]], pts[arr[i]]); c += d(pts[arr[arr.length - 1]], pts[pts.length - 1]); if (c < bc) { bc = c; best = arr.slice(); } return; }
      for (let i = l; i < arr.length; i++) { [arr[l], arr[i]] = [arr[i], arr[l]]; perm(arr, l + 1); [arr[l], arr[i]] = [arr[i], arr[l]]; } };
    perm(idx, 0);
    stops = best.map(i => stops[i - 1]); drawStops(); go(); toast(t('order_done'));
  }
  // nearest petrol pump to the route, put in as a stop in the right place along the way
  function addFuelStop() {
    const r = results[sel]; if (!r || !PL.length) return;
    const pumps = PL.filter(p => p.ty === 'fuel'); let best = null, bd = 500, bk = 0;
    for (const p of pumps) for (let k = 0; k < r.path.length; k += 2) { const i = r.path[k]; if (Math.abs(G.lat[i] - p.la) > 0.005) continue; const dd = Core.hav(G.lat[i], G.lon[i], p.la, p.lo); if (dd < bd) { bd = dd; best = p; bk = k; } }
    if (!best) { toast(t('fuel_none')); return; }
    // where along the route each existing stop sits, so the pump goes in order
    const along = s => { let bk2 = 0, b2 = Infinity; for (let k = 0; k < r.path.length; k += 2) { const i = r.path[k]; const dd = Core.hav(G.lat[i], G.lon[i], s.ll.lat, s.ll.lng); if (dd < b2) { b2 = dd; bk2 = k; } } return bk2; };
    let at = stops.findIndex(s => along(s) > bk); if (at < 0) at = stops.length;
    addStop([best.la, best.lo], best.n, at); toast(t('fuel_added', { n: best.n, m: Math.round(bd) }));
  }
  function extraRow() {
    const list = stops.length ? `<div class="stoplist">${stops.map((s, i) => `<div><b>${i + 1}</b><span>${esc(s.name)}</span><button data-rm="${i}" aria-label="${esc(t('delete'))}">✕</button></div>`).join('')}${stops.length > 1 ? `<button class="mini" id="orderBtn">🔀 ${esc(t('best_order'))}</button>` : ''}</div>` : '';
    return `${list}<div class="extrabtns"><button id="addStopBtn">＋ ${esc(t('add_stop'))}</button><button id="fuelStopBtn">⛽ ${esc(t('fuel_stop'))}</button><button id="avoidBtn">🚫 ${esc(t('avoid_road'))}</button></div>`;
  }
  function bindExtra() {
    const q = id => document.getElementById(id);
    if (q('addStopBtn')) q('addStopBtn').onclick = () => { pickMode = 'stop'; hint(t('tap_stop')); if (isPhone()) sheet(false); };
    if (q('fuelStopBtn')) q('fuelStopBtn').onclick = addFuelStop;
    if (q('avoidBtn')) q('avoidBtn').onclick = () => { pickMode = 'avoid'; hint(t('tap_avoid')); if (isPhone()) sheet(false); };
    if (q('orderBtn')) q('orderBtn').onclick = bestOrder;
    for (const b of document.querySelectorAll('.stoplist [data-rm]')) b.onclick = () => { stops.splice(+b.dataset.rm, 1); drawStops(); go(); };
  }
  function handlePick(ll) {
    const m = pickMode; pickMode = null; hint('');
    if (m === 'stop') { addStop(ll); return; }
    if (m === 'avoid') {
      const e = nearestEdge(ll.lat, ll.lng, 30); if (!e) { toast(t('no_street')); return; }
      const n = nearestName(L.latLng(e.la, e.lo));
      avoids.push({ la: +e.la.toFixed(6), lo: +e.lo.toFixed(6), n, city: opt.city }); store.set('gr-avoid', avoids);
      refreshAvoid(); toast(t('avoid_added', { n }));
    }
  }

  // during navigation: stops reached, jam prompt, live location updates
  function navStopsLeft() { return nav ? stops.filter((s, i) => !(nav.stopDone || []).includes(i)) : []; }
  function navExtras(la, lo, acc) {
    if (!nav) return;
    nav.stopDone = nav.stopDone || [];
    stops.forEach((s, i) => { if (!nav.stopDone.includes(i) && Core.hav(la, lo, s.ll.lat, s.ll.lng) < 40) { nav.stopDone.push(i); speak(t('v_stop', { n: s.name })); toast(t('stop_reached', { n: s.name })); } });
    if (shareOn) sendShare(la, lo);
    if (!opt.jamAsk || acc > 50) return;
    const now = Date.now(); nav.trail = (nav.trail || []).filter(x => now - x.t < 240000); nav.trail.push({ t: now, la, lo });
    if (now - (nav.jamAsked || 0) < 900000) return;
    const old = nav.trail.find(x => now - x.t >= 150000); if (!old) return;
    const moved = Core.hav(old.la, old.lo, la, lo); if (moved > 200) return;            // crawling: under 200 m in 2½ minutes
    if (Z && Z.clusters.some(c => Core.hav(la, lo, c.lat, c.lon) < 70)) return;           // waiting at a light, not a jam
    if (B && Core.hav(la, lo, B.lat, B.lng) < 250) return;                                // arriving or parking
    const rp = nav.r.path, k = Math.min(nav.k, rp.length - 2), a = G.adj[rp[k]];
    let main = false; for (let j = 0; j < a.length; j += 3) if (a[j] === rp[k + 1] && (a[j + 2] & 15) <= 4) main = true;
    if (!main) return;
    nav.jamAsked = now;
    $('askText').textContent = t('ask_jam');
    $('askYes').textContent = '🚗 ' + t('ask_jam_yes'); $('askNo').textContent = t('ask_no');
    $('ask').hidden = false; clearTimeout(askTimer); askTimer = setTimeout(() => { $('ask').hidden = true; }, 15000);
    $('askYes').onclick = () => { $('ask').hidden = true; postReport('jam', la, lo); };
    $('askNo').onclick = () => { $('ask').hidden = true; };
  }

  // live location: a private ntfy topic only people with the link know; updates every 20 s, stops after 3 hours or on Stop
  let shareOn = null;
  function startShare() {
    if (!navigator.geolocation) { toast(t('no_geo')); return; }
    if (shareOn) { showShareSheet(); return; }
    const tp = 'gr-live-' + Array.from(crypto.getRandomValues(new Uint8Array(9)), b => (b % 36).toString(36)).join('');
    shareOn = { tp, last: 0, until: Date.now() + 3 * 3600e3, url: location.origin + location.pathname + '#live=' + tp };
    shareOn.watch = navigator.geolocation.watchPosition(p => sendShare(p.coords.latitude, p.coords.longitude), () => toast(t('geo_denied')), { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    drawSharePill(); showShareSheet();
  }
  function sendShare(la, lo, force) {
    if (!shareOn) return;
    const now = Date.now(); if (now > shareOn.until) { stopShare(); return; }
    if (!force && now - shareOn.last < 20000) return; shareOn.last = now;
    const r = nav && nav.r, msg = { la: +la.toFixed(5), lo: +lo.toFixed(5), ts: Math.round(now / 1000) };
    if (r && B) { msg.to = ($('qB').value || '').slice(0, 40); msg.eta = Math.max(1, Math.round((r.len - (nav.aFix || 0)) / Math.max(4, nav.v || 6) / 60)); }
    fetch('https://ntfy.sh/' + shareOn.tp, { method: 'POST', body: JSON.stringify(msg) }).catch(() => { });
  }
  function stopShare(arrived) {
    if (!shareOn) return;
    try { navigator.geolocation.clearWatch(shareOn.watch); } catch (e) { }
    fetch('https://ntfy.sh/' + shareOn.tp, { method: 'POST', body: JSON.stringify({ end: arrived ? 'arrived' : 'stopped', ts: Math.round(Date.now() / 1000) }) }).catch(() => { });
    shareOn = null; drawSharePill(); toast(t(arrived ? 'share_arrived' : 'share_stopped'));
  }
  function drawSharePill() {
    let p = $('sharePill');
    if (!shareOn) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('button'); p.id = 'sharePill'; document.body.appendChild(p); p.onclick = showShareSheet; }
    p.textContent = '📍 ' + t('sharing_live');
  }
  function sheetBox(html) {
    let sh = $('xSheet');
    if (!sh) { sh = document.createElement('div'); sh.id = 'xSheet'; sh.className = 'sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); document.body.appendChild(sh); sh.addEventListener('click', e => { if (e.target === sh) sh.hidden = true; }); }
    sh.innerHTML = `<div class="box">${html}<button class="xclose">${esc(t('close'))}</button></div>`; sh.hidden = false;
    sh.querySelector('.xclose').onclick = () => { sh.hidden = true; };
    return sh;
  }
  function showShareSheet() {
    if (!shareOn) return;
    const text = t('live_msg') + ' ' + shareOn.url;
    const sh = sheetBox(`<b>📍 ${esc(t('share_title'))}</b><p class="xnote">${esc(t('share_note'))}</p><div class="xlink">${esc(shareOn.url)}</div>
      <div class="xbtns"><a class="xwa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">WhatsApp</a><button id="shCopy">${esc(t('copy'))}</button>${navigator.share ? `<button id="shMore">${esc(t('share'))}</button>` : ''}<button id="shStop" class="danger">${esc(t('stop_sharing'))}</button></div>`);
    sh.querySelector('#shCopy').onclick = async () => { try { await navigator.clipboard.writeText(text); toast(t('link_copied')); } catch (e) { } };
    if (sh.querySelector('#shMore')) sh.querySelector('#shMore').onclick = () => navigator.share({ title: 'Green Route', text: t('live_msg'), url: shareOn.url }).catch(() => { });
    sh.querySelector('#shStop').onclick = () => { sh.hidden = true; stopShare(); };
  }
  // someone opened a live link: show their dot, refresh every 15 s
  function liveView(tp) {
    document.body.classList.add('liveview');
    const bar = document.createElement('div'); bar.id = 'liveBar'; bar.textContent = t('live_wait'); document.body.appendChild(bar);
    let mk = null, first = true;
    const tick = async () => {
      try {
        const txt = await (await fetch(`https://ntfy.sh/${tp}/json?poll=1&since=3h`)).text();
        const msgs = txt.split('\n').filter(Boolean).map(l => { try { const m = JSON.parse(l); return m.event === 'message' ? JSON.parse(m.message) : null; } catch (e) { return null; } }).filter(Boolean);
        const last = msgs[msgs.length - 1]; if (!last) return;
        if (last.end) { bar.textContent = t(last.end === 'arrived' ? 'live_arrived' : 'live_ended'); bar.className = 'done'; clearInterval(iv); }
        const pos = [...msgs].reverse().find(m => typeof m.la === 'number'); if (!pos) return;
        if (!mk) mk = L.marker([pos.la, pos.lo], { icon: L.divIcon({ className: '', html: '<div class="livedot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map); else mk.setLatLng([pos.la, pos.lo]);
        if (first) { map.setView([pos.la, pos.lo], 16); first = false; }
        if (!last.end) { const ago = Math.max(0, Math.round(Date.now() / 1000 - pos.ts)); bar.textContent = t('live_seen', { m: ago < 60 ? ago + ' s' : Math.round(ago / 60) + ' min' }) + (pos.to ? ' · ' + t('live_eta', { to: pos.to, n: pos.eta }) : ''); }
      } catch (e) { bar.textContent = t('live_offline'); }
    };
    tick(); const iv = setInterval(tick, 15000);
  }

  // emergency: big buttons, no thinking needed
  function openSOS() {
    const sh = sheetBox(`<b>🆘 ${esc(t('sos_title'))}</b>
      <div class="sosgrid"><a class="sos red" href="tel:112">📞 ${esc(t('sos_112'))}<small>112</small></a><a class="sos red" href="tel:108">🚑 ${esc(t('sos_108'))}<small>108</small></a>
      <button class="sos" id="sosHosp">🏥 ${esc(t('sos_hosp'))}</button><button class="sos" id="sosPol">👮 ${esc(t('sos_police'))}</button>
      <button class="sos wide" id="sosShare">📍 ${esc(t('sos_share'))}</button></div><p class="xnote">${esc(t('sos_note'))}</p>`);
    sh.querySelector('#sosHosp').onclick = () => { sh.hidden = true; quickGPS('hospital'); };
    sh.querySelector('#sosPol').onclick = () => { sh.hidden = true; quickGPS('police'); };
    sh.querySelector('#sosShare').onclick = () => { sh.hidden = true; startShare(); };
  }

  // commute and parking cards on the start panel
  let parked = store.get('gr-parked', null), parkMark = null;
  function drawPark() {
    if (parkMark) { map.removeLayer(parkMark); parkMark = null; }
    if (parked && parked.city === opt.city) parkMark = L.marker([parked.la, parked.lo], { icon: L.divIcon({ className: '', html: '<div class="parkpin">P</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map);
  }
  function parkHere() {
    const save = (la, lo) => { parked = { la, lo, t: Date.now(), city: opt.city, n: nearestName(L.latLng(la, lo)) }; store.set('gr-parked', parked); drawPark(); drawCards(); toast(t('parked_saved')); };
    if (lastFix) save(lastFix.lat, lastFix.lng);
    else if (navigator.geolocation) navigator.geolocation.getCurrentPosition(p => save(p.coords.latitude, p.coords.longitude), () => toast(t('geo_denied')), { enableHighAccuracy: true, timeout: 15000 });
    else toast(t('no_geo'));
  }
  let commuteKey = '';
  function drawCards() {
    const el = $('cards'); if (!el) return;
    const pl = placeKey(), home = pl.find(p => p.kind === 'home'), work = pl.find(p => p.kind === 'work');
    let html = '';
    if (home && work) {
      const am = new Date().getHours() < 14, from = am ? home : work, to = am ? work : home;
      html += `<div class="ccard" id="commute"><div class="ch"><b>${from.icon} → ${to.icon} ${esc(t('commute'))}</b><button id="cmGo">${esc(t('go'))}</button></div><div class="cm" id="cmTimes">${esc(t('commute_calc'))}</div></div>`;
      const key = from.la + ',' + to.la + ':' + Math.floor(Date.now() / 300000) + opt.vehicle;
      if (G && key !== commuteKey) { commuteKey = key; setTimeout(() => commuteTimes(from, to), 250); }
      setTimeout(() => { const b = $('cmGo'); if (b) b.onclick = () => { setPoint('A', [from.la, from.lo], from.n, true); setPoint('B', [to.la, to.lo], to.n); }; }, 0);
    } else if (pl.length) html += `<div class="ccard tip">🏠💼 ${esc(t('commute_tip'))}</div>`;
    if (parked && parked.city === opt.city) {
      const ago = Math.round((Date.now() - parked.t) / 60000), agoS = ago < 60 ? ago + ' min' : Math.round(ago / 60) + ' h';
      html += `<div class="ccard"><div class="ch"><b>🅿️ ${esc(t('parked_at', { n: parked.n, a: agoS }))}</b></div><div class="xbtns"><button id="pkWalk">🚶 ${esc(t('walk_to_car'))}</button><button id="pkDone">✓ ${esc(t('got_car'))}</button></div></div>`;
    } else html += `<button class="ccard parkbtn" id="pkHere">🅿️ ${esc(t('park_here'))}</button>`;
    el.innerHTML = html;
    if ($('pkHere')) $('pkHere').onclick = parkHere;
    if ($('pkDone')) $('pkDone').onclick = () => { parked = null; store.set('gr-parked', null); drawPark(); drawCards(); };
    if ($('pkWalk')) $('pkWalk').onclick = () => {
      const go2 = (la, lo) => { opt.vehicle = 'walk'; saveOpt(); drawOpts(); setPoint('A', [la, lo], t('my_location'), true); setPoint('B', [parked.la, parked.lo], '🅿️ ' + parked.n); };
      if (lastFix) go2(lastFix.lat, lastFix.lng); else locate(true, () => { if (lastFix) go2(lastFix.lat, lastFix.lng); });
    };
  }
  function commuteTimes(from, to) {
    const el = $('cmTimes'); if (!el || !G) return;
    const mask = Core.usable(G, routeOpts('best')), out = [], now = Date.now();
    for (const off of [0, 15, 30]) {
      const when = new Date(now + off * 60000), o = routeOpts('best', when);
      const r = Core.route(G, Z, ends(L.latLng(from.la, from.lo), mask, 'best'), ends(L.latLng(to.la, to.lo), mask, 'best'), o);
      if (r) out.push({ off, m: Math.max(1, Math.round((r.time + sigWait(r)) / 60)), l: r.signals.length });
    }
    if (!out.length) { el.textContent = t('no_route'); return; }
    const bm = Math.min(...out.map(x => x.m));
    el.innerHTML = out.map(x => `<span class="${x.m === bm ? 'win' : ''}"><small>${x.off ? '+' + x.off + ' ' + esc(t('min')) : esc(t('now'))}</small>${x.m} ${esc(t('min'))}</span>`).join('') +
      `<em>${esc(t('lights', { n: out[0].l }))}</em>`;
  }

  // weekly card: an image to share on WhatsApp / Instagram
  async function shareWeek() {
    const s = store.get('gr-savings', {}), e = s[weekKey()] || { lights: 0, mins: 0, trips: 0 };
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1350; const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 1350); g.addColorStop(0, '#120a2a'); g.addColorStop(1, '#05060d'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1350);
    const glow = x.createRadialGradient(540, 520, 40, 540, 520, 520); glow.addColorStop(0, 'rgba(176,82,255,.45)'); glow.addColorStop(1, 'rgba(176,82,255,0)'); x.fillStyle = glow; x.fillRect(0, 0, 1080, 1350);
    x.textAlign = 'center'; x.fillStyle = '#fff';
    x.font = '700 64px system-ui, sans-serif'; x.fillText('🚦 Green Route', 540, 150);
    x.fillStyle = '#c9b8ff'; x.font = '500 46px system-ui, sans-serif'; x.fillText(t('card_week'), 540, 300);
    x.fillStyle = '#fff'; x.font = '800 230px system-ui, sans-serif'; x.fillText(String(e.lights), 540, 560);
    x.font = '700 64px system-ui, sans-serif'; x.fillText(t('card_lights'), 540, 650);
    x.fillStyle = '#7CFFB2'; x.font = '800 150px system-ui, sans-serif'; x.fillText(String(e.mins), 540, 870);
    x.font = '700 60px system-ui, sans-serif'; x.fillText(t('card_mins'), 540, 950);
    x.fillStyle = '#c9b8ff'; x.font = '500 44px system-ui, sans-serif'; x.fillText(t('card_trips', { n: e.trips, c: t(opt.city) }), 540, 1080);
    x.fillStyle = '#8f86b3'; x.font = '500 36px system-ui, sans-serif'; x.fillText('sanyam1121.github.io/green-route', 540, 1260);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const file = new File([blob], 'green-route-week.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: t('card_text', { l: e.lights, m: e.mins }) + ' https://sanyam1121.github.io/green-route/' }); return; } catch (err) { if (err.name === 'AbortError') return; } }
    const url = URL.createObjectURL(blob);
    sheetBox(`<b>${esc(t('card_title'))}</b><img class="weekimg" src="${url}" alt=""><div class="xbtns"><a class="xwa" href="${url}" download="green-route-week.png">⬇ ${esc(t('card_save'))}</a></div>`);
  }

  // report photos (shrunk to ~100 KB, sent as an ntfy attachment) and "still there" votes
  async function shrinkPhoto(f) {
    const img = await createImageBitmap(f), sc = Math.min(1, 900 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.7));
  }
  async function sendPhotoReport(msg) {
    const ph = pendingPhoto; pendingPhoto = null; drawPhotoBtn();
    const r = await fetch(`https://ntfy.sh/${topic()}`, { method: 'PUT', body: ph, headers: { 'X-Message': msg, 'X-Filename': 'report.jpg' } });
    if (!r.ok) throw new Error(r.status);
  }
  function drawPhotoBtn() { const l = $('repPhotoLbl'); if (l) l.querySelector('span').textContent = pendingPhoto ? '✓ ' + t('photo_added') : t('add_photo'); }
  function upvote(rep) {
    fetch(`https://ntfy.sh/${topic()}`, { method: 'POST', body: JSON.stringify({ t: 'up', ref: rep.id }) }).catch(() => { });
    rep.ups = (rep.ups || 0) + 1; map.closePopup(); toast(t('thanks_confirm')); drawReports();
  }

  /* ---------------- start ---------------- */
  setupSearch('A'); setupSearch('B');
  { const lv = location.hash.match(/^#live=(gr-live-[a-z0-9]{6,20})$/); if (lv) liveView(lv[1]); }
  drawPark();
  const hp = new URLSearchParams(location.hash.slice(1)); if (CITIES[hp.get('c')]) opt.city = hp.get('c');
  applyTheme(); applyLang(); drawQuick();
  loadCity(opt.city).then(() => { if (G && !fromHash() && !A) idle(); if (A && B) go(); });
  window.GR.setTrip = (a, b, an, bn) => { setPoint('A', a, an, true); setPoint('B', b, bn); };
  window.GR.select = id => { sel = id; render(); };
  window.GR.ready = () => !!G && !!Z;
  Object.assign(window.GR, { pick: (m, ll) => { pickMode = m; handlePick(L.latLng(ll[0], ll[1])); }, addStop, clearStops, bestOrder, addFuelStop, openSOS, parkHere, drawCards, shareWeek, stopsN: () => stops.length, res: () => Object.values(results || {}).map(r => r && r.len ? Math.round(r.len) : null) });
  window.GR.voice = voiceCommand;
  window.GR.mid = f => { const r = results[sel]; const i = r.path[Math.floor(r.path.length * (f || 0.5))]; return [G.lat[i], G.lon[i]]; };
  window.GR.report = (ty, la, lo) => postReport(ty, la, lo);
  window.GR.pos = (la, lo) => onPos({ coords: { latitude: la, longitude: lo, accuracy: 10 } });
  window.GR.navPath = () => nav ? nav.r.path.length + ':' + Math.round(nav.r.len) + ':' + G.lat[nav.r.path[0]].toFixed(4) + ',' + G.lon[nav.r.path[0]].toFixed(4) : '';
})();
