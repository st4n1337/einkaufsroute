import { buildIndex, matchItem, parseList, suggest, normalize } from './matcher.js';
import { createRouter } from './router.js';
import { hint, arrivalHeading } from './guide.js';
import { renderMap, svgPoint, zoneAt, TURN_ICONS } from './map.js';
import { parseCSV, detectColumns, toItems } from './importer.js';

/* ---------- state ---------- */
const KEY = 'einkaufsroute.v1';
const KEY_EXPORT = 'einkaufsroute.export.v1';
const DEFAULT = { list: [], history: {}, itemDept: {}, itemZone: {}, deptZone: {}, frozenLast: true, walk: null, shelfZones: {} };

function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? { ...fallback, ...JSON.parse(v) } : { ...fallback }; } catch { return { ...fallback }; }
}
const S = load(KEY, DEFAULT);
let EXPORT = (() => { try { return JSON.parse(localStorage.getItem(KEY_EXPORT) || '[]'); } catch { return []; } })();
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* storage full or blocked */ } }
function saveExport() { try { localStorage.setItem(KEY_EXPORT, JSON.stringify(EXPORT)); } catch { toast('Speicher voll: Export zu groß'); } }

const ui = { screen: S.walk ? (S.walk.finished ? 'done' : 'walk') : 'home', mode: 'type', query: '', sel: 0, plan: null };
let store, departments, index, router, wakeLock = null;

const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet-root');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const icon = (d, size = 20, color = 'currentColor', sw = 2.2) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  logo: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h7"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v1M14 20h1M17 20h4v-3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 9v6M10 9v6M13 9v6M17 9v6"/>',
};

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------- domain helpers ---------- */
const zoneById = (id) => store.zones.find((z) => z.id === id);
const deptLabel = (id) => (index.byId[id] ? index.byId[id].label : '');
const ctx = () => ({ index, overrides: S.itemDept, exportItems: EXPORT, history: S.history });

function zoneForDept(deptId) {
  return S.deptZone[deptId] || store.departmentZones[deptId] || null;
}
function resolve(item) {
  if (item.product) {
    const z = S.shelfZones[item.product.shelf] || null;
    return { zoneId: z, shelf: item.product.shelf };
  }
  const norm = normalize(item.name);
  if (S.itemZone[norm]) return { zoneId: S.itemZone[norm] };
  const deptId = S.itemDept[norm] || item.deptId;
  return { zoneId: deptId ? zoneForDept(deptId) : null, deptId };
}

function addItem(name, opts = {}) {
  const clean = String(name).trim();
  if (!clean) return;
  const norm = normalize(clean);
  const existing = S.list.find((i) => normalize(i.name) === norm);
  if (existing) { existing.qty += opts.qty || 1; save(); return; }
  let deptId = opts.deptId || null;
  let product = opts.product || null;
  if (!deptId && !product) {
    const m = matchItem(clean, ctx());
    deptId = m.deptId;
    product = m.product || null;
  }
  const display = clean.charAt(0).toUpperCase() + clean.slice(1);
  S.list.push({ id: uid(), name: display, qty: opts.qty || 1, deptId, product });
  const h = S.history[norm] || { display, count: 0, deptId };
  h.count += 1; h.display = display; if (deptId) h.deptId = deptId;
  S.history[norm] = h;
  save();
}

function buildPlan(startCell, items, heading) {
  const groups = new Map();
  const unknown = [];
  for (const it of items) {
    const r = resolve(it);
    if (!r.zoneId || !zoneById(r.zoneId)) { unknown.push(it.id); continue; }
    if (!groups.has(r.zoneId)) groups.set(r.zoneId, []);
    groups.get(r.zoneId).push(it.id);
  }
  const zones = [...groups.keys()].map(zoneById);
  const lastZoneId = S.frozenLast && groups.has('tiefkuehl') ? 'tiefkuehl' : null;
  const plan = router.plan(startCell, zones, { lastZoneId });
  return { ...plan, stops: plan.stops.map((s) => ({ ...s, itemIds: groups.get(s.zoneId) })), unknown, heading };
}

/* ---------- render ---------- */
function render() {
  releaseWake();
  if (ui.screen === 'home') $app.innerHTML = homeView();
  else if (ui.screen === 'route') $app.innerHTML = routeView();
  else if (ui.screen === 'walk') { $app.innerHTML = walkView(); requestWake(); }
  else if (ui.screen === 'done') $app.innerHTML = doneView();
  if (ui.screen === 'home' && ui.mode === 'type') renderSuggestions();
}

function topBar() {
  return `<div class="top">
    <div class="brand"><span class="logo">${icon(I.logo, 22, '#0D1411', 2.4)}</span>Einkaufsroute</div>
    <div style="display:flex;gap:8px;align-items:center">
      <span class="chip-store">${icon(I.pin, 13, '#C8F169')}${esc(store.chip || store.short)}</span>
      <button class="icon-btn" data-act="share" aria-label="App teilen">${icon(I.qr, 18)}</button>
    </div>
  </div>`;
}

function homeView() {
  const recent = Object.entries(S.history)
    .filter(([n]) => !S.list.some((i) => normalize(i.name) === n))
    .sort((a, b) => b[1].count - a[1].count).slice(0, 6);
  const listRows = S.list.map((it) => {
    const r = resolve(it);
    const z = r.zoneId ? zoneById(r.zoneId) : null;
    const where = z ? `<span class="zn">${esc(z.label)}${r.shelf ? ' · ' + esc(r.shelf) : ''}</span>` : `<button class="zn amber" data-act="assign" data-id="${it.id}">Wo?</button>`;
    return `<div class="row"><span class="nm">${esc(it.name)}${it.qty > 1 ? ` <span class="q">×${it.qty}</span>` : ''}</span>${where}<button class="x" data-act="remove" data-id="${it.id}" aria-label="${esc(it.name)} entfernen">${icon(I.x, 14, '#7F9488', 2.4)}</button></div>`;
  }).join('');
  const zonesCount = new Set(S.list.map((i) => resolve(i).zoneId).filter(Boolean)).size;
  const unknown = S.list.filter((i) => !resolve(i).zoneId).length;
  return `${topBar()}
  <div style="display:flex;flex-direction:column;gap:8px">
    <h1>Was brauchst<br>du heute?</h1>
    <p class="sub">Liste rein, wir planen den kürzesten Weg vom Eingang zur Kasse.</p>
  </div>
  <div class="seg" role="group" aria-label="Eingabeart">
    <button data-act="mode" data-mode="type" aria-pressed="${ui.mode === 'type'}">Tippen</button>
    <button data-act="mode" data-mode="paste" aria-pressed="${ui.mode === 'paste'}">Liste einfügen</button>
  </div>
  ${ui.mode === 'type' ? `
    ${recent.length ? `<div style="display:flex;flex-direction:column;gap:8px"><span class="label">Zuletzt gekauft</span><div class="chips">${recent.map(([n, h]) => `<button class="chip" data-act="recent" data-norm="${esc(n)}">+ ${esc(h.display)}</button>`).join('')}</div></div>` : ''}
    <div class="search" id="search">
      <div class="search-box">${icon(I.search, 18, '#9DB0A5')}
        <label for="q" class="sr">Artikel hinzufügen</label>
        <input id="q" type="text" inputmode="search" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" placeholder="Artikel tippen, z. B. Nudeln" value="${esc(ui.query)}" role="combobox" aria-expanded="false" aria-controls="sugg" aria-autocomplete="list">
        <button class="add-btn" data-act="add-query">Dazu</button>
      </div>
      <div class="sugg" id="sugg" role="listbox" aria-label="Vorschläge"></div>
    </div>` : `
    <div class="card paste-card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <label for="paste" class="label">Einkaufsliste</label>
        <button class="btn-ghost" data-act="paste-clip">Aus Zwischenablage</button>
      </div>
      <textarea id="paste" class="paste" placeholder="Tomaten, Gurke&#10;2x Milch&#10;Brot&#10;…">${esc(ui.pasteText || '')}</textarea>
      <button class="cta" data-act="paste-add" style="min-height:48px;font-size:15px">Übernehmen</button>
    </div>`}
  <div style="display:flex;flex-direction:column;gap:8px">
    <div class="list-head"><b>Deine Liste · ${S.list.length}</b><span>${S.list.length ? `${zonesCount} Stopps${unknown ? ` · <span style="color:var(--amber)">${unknown} ohne Ort</span>` : ''} · <button data-act="clear" style="background:none;border:0;color:var(--muted);text-decoration:underline;padding:6px 0;font-size:12.5px">Leeren</button>` : ''}</span></div>
    <div class="card list">${listRows || '<div class="empty">Noch leer. Tippe oben einen Artikel oder füge deine ganze Liste ein.</div>'}</div>
  </div>
  <label class="toggle"><span class="tt"><b>Tiefkühl zuletzt</b><span>Bleibt kalt bis zur Kasse</span></span><input type="checkbox" data-act="frozen" ${S.frozenLast ? 'checked' : ''}></label>
  <div class="spacer"></div>
  <button class="cta" data-act="plan" ${S.list.length ? '' : 'disabled'}>Route berechnen ${icon(I.arrow, 20, '#0D1411', 2.4)}</button>
  <div class="foot"><button data-act="settings">Einstellungen</button><a href="impressum.html">Impressum</a></div>`;
}

function renderSuggestions() {
  const box = document.getElementById('sugg');
  const wrap = document.getElementById('search');
  const input = document.getElementById('q');
  if (!box || !wrap) return;
  const q = ui.query.trim();
  if (!q) { box.innerHTML = ''; wrap.classList.remove('open'); input && input.setAttribute('aria-expanded', 'false'); return; }
  const list = suggest(q, ctx(), 5);
  ui.sugg = list;
  if (ui.sel > list.length) ui.sel = 0;
  const p = normalize(q);
  const hl = (d) => {
    const n = normalize(d);
    return n.startsWith(p) && p.length <= d.length ? `<b>${esc(d.slice(0, q.length))}</b>${esc(d.slice(q.length))}` : esc(d);
  };
  box.innerHTML = list.map((s, i) => {
    const z = s.product ? (S.shelfZones[s.product.shelf] ? zoneById(S.shelfZones[s.product.shelf]).label : 'Regal ' + s.product.shelf) : s.deptId ? (zoneForDept(s.deptId) ? zoneById(zoneForDept(s.deptId)).label : deptLabel(s.deptId)) : 'Ort lernen';
    return `<button role="option" id="opt${i}" data-act="pick" data-i="${i}" aria-selected="${i === ui.sel}"><span class="t"><span class="n">${hl(s.display)}</span><span class="d">${esc(z)}</span></span>${s.frequent ? '<span class="badge">Oft gekauft</span>' : ''}</button>`;
  }).join('') + `<button class="own" role="option" data-act="add-query" aria-selected="${ui.sel === list.length}">„${esc(q)}“ hinzufügen</button>`;
  wrap.classList.add('open');
  input && input.setAttribute('aria-expanded', 'true');
}

function routeView() {
  const plan = ui.plan;
  const items = (ids) => ids.map((id) => S.list.find((i) => i.id === id)).filter(Boolean);
  const all = plan.stops.flatMap((s) => s.path.slice(1)).concat(plan.toCheckout.path.slice(1));
  const route = [plan.stops.length ? plan.stops[0].path[0] : store.entrance, ...all];
  const markers = plan.stops.map((s, i) => ({ cell: s.cell, label: String(i + 1), kind: 'todo' }));
  const itemCount = S.list.length;
  const minutes = Math.max(3, Math.round(plan.total / 55 + itemCount * 0.5));
  const map = renderMap(store, { width: 174, route, markers, highlight: plan.stops.map((s) => s.zoneId), label: `Marktplan mit Route über ${plan.stops.length} Stopps zur Kasse` });
  const unknownItems = items(plan.unknown);
  const rows = plan.stops.map((s, i) => {
    const z = zoneById(s.zoneId);
    const its = items(s.itemIds);
    return `<div class="stop"><span class="num">${i + 1}</span><div class="st"><b>${esc(z.label)}${z.status !== 'verified' ? '<span class="q-mark" title="Ort noch nicht bestätigt">?</span>' : ''}</b><span>${esc(its.map((it) => it.name + (it.qty > 1 ? ' ×' + it.qty : '')).join(', '))}</span></div><span class="m">${s.meters} m</span></div>`;
  }).join('');
  return `<div class="head-row">
      <button class="icon-btn" data-act="go" data-to="home" aria-label="Zurück zur Liste">${icon(I.back, 20)}</button>
      <div class="ht"><h2>Deine Route</h2><span>${esc(store.short)}</span></div>
    </div>
    <div class="card map-card">${map}
      <div class="stats">
        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="stat"><div class="v">${plan.stops.length}</div><div class="k">Stopps · ${itemCount} Artikel</div></div>
          <div class="stat"><div class="v">${plan.total}<small> m</small></div><div class="k">Laufweg, ca.</div></div>
          <div class="stat"><div class="v">~${minutes}<small> min</small></div><div class="k">geschätzt</div></div>
        </div>
        <div class="legend">
          <span><span style="width:11px;height:11px;border-radius:50%;border:2px solid #EEF3EF"></span>Eingang</span>
          <span><span style="width:11px;height:11px;border-radius:3px;background:#EEF3EF"></span>Kasse</span>
          <span><span style="width:14px;height:3px;border-radius:2px;background:#C8F169"></span>Dein Weg</span>
        </div>
      </div>
    </div>
    <div class="card list">${rows}
      <div class="stop"><span class="num" style="background:#EEF3EF;border-radius:8px">${icon(I.check, 15, '#0D1411', 2.4)}</span><div class="st"><b>Kasse</b>${unknownItems.length ? `<span style="color:var(--amber)">Ohne Ort: ${esc(unknownItems.map((i) => i.name).join(', '))}</span>` : '<span>Fertig</span>'}</div><span class="m">${plan.toCheckout.meters} m</span></div>
    </div>
    <button class="cta" data-act="start">Los geht's ${icon(I.arrow, 20, '#0D1411', 2.4)}</button>`;
}

function walkState() {
  const W = S.walk;
  const stop = W.stops[W.idx] || null;
  const target = stop ? zoneById(stop.zoneId) : null;
  const toCell = target ? target.anchor : store.checkout;
  const path = router.path(W.pos, toCell) || [W.pos, toCell];
  return { W, stop, target, path };
}

function walkView() {
  const { W, stop, target, path } = walkState();
  const total = W.stops.length;
  const h = hint(W.heading, path, target || { label: 'Kasse', anchor: store.checkout, rect: [1, 57, 13, 60] });
  const turnIcon = TURN_ICONS[h.turn] || TURN_ICONS.straight;
  // Rest of the route after the current target.
  const rest = [];
  let cur = toCellOf(stop);
  for (let k = W.idx + 1; k < total; k++) { const z = zoneById(W.stops[k].zoneId); rest.push(router.path(cur, z.anchor)); cur = z.anchor; }
  rest.push(router.path(cur, store.checkout));
  const markers = W.stops.map((s, k) => ({ cell: zoneById(s.zoneId).anchor, label: String(k + 1), kind: k < W.idx ? 'done' : k === W.idx ? 'target' : 'dim' }));
  const mini = renderMap(store, { width: 128, route: path, routeWidth: 1.1, walked: W.trail, rest, markers, position: W.pos, highlight: target ? [target.id] : [], target: target && target.id, label: target ? `Plan: nächster Weg zu ${target.label}` : 'Plan: Weg zur Kasse' });
  const bars = W.stops.map((_, k) => `<i class="${k < W.idx ? 'on' : k === W.idx ? 'cur' : ''}"></i>`).join('');
  const left = S.list.filter((i) => !W.checked[i.id] && !W.missing.includes(i.id)).length;
  const nextUp = W.stops.slice(W.idx + 1, W.idx + 5).map((s, k) => `<div class="it"><span class="num ring ${k ? 'dim' : ''}">${W.idx + 2 + k}</span><span style="${k ? 'color:#B9C9BF' : ''}">${esc(zoneById(s.zoneId).label)}</span></div>`).join('');
  const more = total - (W.idx + 5);
  let now = '';
  if (stop) {
    const its = stop.itemIds.map((id) => S.list.find((i) => i.id === id)).filter(Boolean);
    const got = its.filter((i) => W.checked[i.id]).length;
    now = `<div class="card now">
      <div class="nh"><b>Jetzt holen</b><span>${got} von ${its.length}</span></div>
      ${its.map((it) => { const r = resolve(it); return `<label class="check"><input type="checkbox" data-act="tick" data-id="${it.id}" ${W.checked[it.id] ? 'checked' : ''}><span class="cn">${esc(it.name)}${it.qty > 1 ? ' ×' + it.qty : ''}</span>${r.shelf ? `<span class="shelf">Regal ${esc(r.shelf)}</span>` : ''}</label>`; }).join('')}
      <button class="link-amber" data-act="notfound">Etwas nicht gefunden?</button>
    </div>`;
  } else {
    const unknown = (W.unknown || []).map((id) => S.list.find((i) => i.id === id)).filter(Boolean);
    now = `<div class="card now"><div class="nh"><b>Alles drin?</b><span>Ab zur Kasse</span></div>
      ${unknown.length ? `<p class="note" style="margin:0 0 8px">Ohne Ort auf der Liste: ${esc(unknown.map((i) => i.name).join(', '))}. Unterwegs gesehen? Dann einfach mitnehmen.</p>` : '<p class="note" style="margin:0 0 8px">Alle Stopps erledigt.</p>'}
    </div>`;
  }
  return `<div class="head-row">
      <button class="icon-btn" data-act="walk-menu" aria-label="Menü: Route beenden oder neu planen">${icon(I.menu, 18)}</button>
      <div class="prog"><div class="pt"><b>${stop ? `Stopp ${W.idx + 1} von ${total}` : 'Zur Kasse'}</b><span>${left} Artikel übrig</span></div><div class="bars">${bars}</div></div>
    </div>
    <div class="hint">
      <div class="ic">${icon(turnIcon, 40, '#C8F169', 2.4)}</div>
      <div class="tx"><div class="tt">${esc(h.title)}</div><div class="dd">${esc(h.detail)}</div><span class="mm">ca. ${h.meters} m</span></div>
    </div>
    <div class="mini">
      <div class="mapbox" data-act="here" title="Auf dem Plan zeigen, wo du bist">${mini}</div>
      <div class="next-list"><span class="label">Danach</span>${nextUp || '<div class="it" style="color:#B9C9BF">Kasse</div>'}${more > 0 ? `<span class="more">+ ${more} weitere bis zur Kasse</span>` : ''}</div>
    </div>
    ${now}
    <div style="display:flex;flex-direction:column;gap:10px">
      ${stop ? `<button class="cta big" data-act="gotit">${icon(I.check, 22, '#0D1411', 2.6)} Hab ich, weiter</button>
      <div class="grid2"><button class="btn2" data-act="skip">Überspringen</button><button class="btn2" data-act="here">${icon(TURN_ICONS.here, 16, '#C8F169')} Ich bin hier</button></div>`
      : `<button class="cta big" data-act="finish">${icon(I.check, 22, '#0D1411', 2.6)} An der Kasse</button>`}
    </div>`;
}
const toCellOf = (stop) => (stop ? zoneById(stop.zoneId).anchor : store.checkout);

function doneView() {
  const W = S.walk;
  const missing = (W.missing || []).concat(W.unknown || []).map((id) => S.list.find((i) => i.id === id)).filter(Boolean);
  const got = S.list.length - missing.length;
  return `${topBar()}
    <div class="done-hero"><div class="tt">Fertig.<br>Ab nach Hause.</div><div style="font-size:14px">${got} von ${S.list.length} Artikeln · ca. ${W.walked || 0} m gelaufen</div></div>
    ${missing.length ? `<div style="display:flex;flex-direction:column;gap:8px"><span class="label">Nicht gefunden</span><div class="card list">${missing.map((i) => `<div class="row"><span class="nm">${esc(i.name)}</span><button class="zn amber" data-act="assign" data-id="${i.id}">Ort lernen</button></div>`).join('')}</div></div>` : ''}
    <div class="spacer"></div>
    <button class="cta" data-act="newlist">Neue Liste</button>
    <button class="btn2" data-act="keeplist">Liste behalten</button>`;
}

/* ---------- actions ---------- */
function go(screen) { ui.screen = screen; render(); window.scrollTo(0, 0); }

function startWalk() {
  const plan = ui.plan;
  S.walk = { stops: plan.stops.map((s) => ({ zoneId: s.zoneId, itemIds: s.itemIds })), unknown: plan.unknown, idx: 0, pos: store.entrance.slice(), heading: [0, -1], checked: {}, missing: [], skipped: {}, trail: [], walked: 0 };
  save();
  go('walk');
}

function advance(markMissing) {
  const { W, stop, path } = walkState();
  if (!stop) return;
  for (const id of stop.itemIds) {
    if (markMissing && !W.checked[id]) { if (!W.missing.includes(id)) W.missing.push(id); } else W.checked[id] = true;
  }
  W.trail.push(path);
  W.walked += Math.round(path.length);
  W.heading = arrivalHeading(path) || W.heading;
  W.pos = zoneById(stop.zoneId).anchor.slice();
  W.idx += 1;
  save();
  render();
  window.scrollTo(0, 0);
}

function skipStop() {
  const W = S.walk;
  const stop = W.stops[W.idx];
  if (!stop) return;
  if (W.skipped[stop.zoneId]) {
    W.stops.splice(W.idx, 1);
    for (const id of stop.itemIds) if (!W.missing.includes(id)) W.missing.push(id);
    toast('Stopp gestrichen');
  } else {
    W.skipped[stop.zoneId] = true;
    W.stops.splice(W.idx, 1);
    W.stops.push(stop);
    toast('Kommt später nochmal dran');
  }
  save();
  render();
}

function setPosition(cell) {
  const W = S.walk;
  W.pos = cell;
  W.heading = null;
  const remaining = W.stops.slice(W.idx);
  if (remaining.length > 1) {
    const zones = remaining.map((s) => zoneById(s.zoneId));
    const lastZoneId = S.frozenLast && remaining.some((s) => s.zoneId === 'tiefkuehl') ? 'tiefkuehl' : null;
    const plan = router.plan(cell, zones, { lastZoneId });
    W.stops = W.stops.slice(0, W.idx).concat(plan.stops.map((p) => remaining.find((s) => s.zoneId === p.zoneId)));
  }
  save();
  render();
  toast('Route neu berechnet');
}

/* ---------- sheets ---------- */
function openSheet(html, bind) {
  $sheet.innerHTML = `<div class="sheet-back" data-sheet-close><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  const back = $sheet.firstElementChild;
  back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('[data-close]')) closeSheet(); });
  document.addEventListener('keydown', escClose);
  bind && bind($sheet.querySelector('.sheet'));
  const f = $sheet.querySelector('input,button');
  f && f.focus({ preventScroll: true });
}
function escClose(e) { if (e.key === 'Escape') closeSheet(); }
function closeSheet() { $sheet.innerHTML = ''; document.removeEventListener('keydown', escClose); stopScan(); }
const sheetHead = (title) => `<div class="sh"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Schließen">${icon(I.x, 16)}</button></div>`;

function zonePickSheet(title, note, onPick, extra = '') {
  openSheet(`${sheetHead(title)}<p class="note" style="margin:0">${esc(note)}</p>
    <div class="card map-pick" style="padding:12px">${renderMap(store, { id: 'pickmap', width: 340, zoneLabels: true, position: ui.screen === 'walk' && S.walk ? S.walk.pos : null, label: 'Plan zum Antippen' })}</div>${extra}`, (el) => {
    const svg = el.querySelector('#pickmap');
    svg.addEventListener('click', (e) => {
      const p = svgPoint(svg, e);
      if (!p) return;
      const z = zoneAt(store, p[0], p[1]);
      onPick(z, p);
    });
  });
}

function assignSheet(itemId) {
  const it = S.list.find((i) => i.id === itemId);
  if (!it) return;
  const norm = normalize(it.name);
  const opts = (filter) => departments
    .filter((d) => !filter || normalize(d.label + ' ' + d.words).includes(normalize(filter)))
    .map((d) => { const z = zoneForDept(d.id); return `<button class="opt" data-dept="${d.id}">${esc(d.label)}<span>${z ? esc(zoneById(z).label) : 'Ort noch offen'}</span></button>`; }).join('');
  openSheet(`${sheetHead(`Wo finde ich „${it.name}“?`)}
    <button class="btn2" data-onmap>${icon(I.pin, 16, '#C8F169')} Direkt auf dem Plan zeigen</button>
    <label class="sr" for="dq">Abteilung suchen</label><input id="dq" type="search" placeholder="Abteilung suchen, z. B. Haushalt">
    <div class="card list" id="dlist">${opts('')}</div>`, (el) => {
    el.querySelector('#dq').addEventListener('input', (e) => { el.querySelector('#dlist').innerHTML = opts(e.target.value); });
    el.querySelector('[data-onmap]').addEventListener('click', () => {
      zonePickSheet(`Wo liegt „${it.name}“?`, 'Tippe auf den Bereich im Plan. Wird für dieses Produkt gemerkt.', (z) => {
        if (!z) { toast('Bitte einen Bereich antippen'); return; }
        S.itemZone[norm] = z.id; save(); closeSheet(); afterLearn(); toast(`Gemerkt: ${z.label}`);
      });
    });
    el.querySelector('#dlist').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dept]');
      if (!b) return;
      const d = b.dataset.dept;
      S.itemDept[norm] = d;
      it.deptId = d;
      if (S.history[norm]) S.history[norm].deptId = d;
      save();
      if (!zoneForDept(d)) {
        zonePickSheet(`Wo liegt ${deptLabel(d)}?`, 'Einmal antippen, dann gilt es für die ganze Abteilung.', (z) => {
          if (!z) { toast('Bitte einen Bereich antippen'); return; }
          S.deptZone[d] = z.id; save(); closeSheet(); afterLearn(); toast(`Gemerkt: ${deptLabel(d)} → ${z.label}`);
        });
      } else { closeSheet(); afterLearn(); toast('Gemerkt'); }
    });
  });
}
function afterLearn() {
  if (ui.screen === 'walk' && S.walk) {
    // Newly placed items join the walk if their zone is still ahead.
    const W = S.walk;
    W.unknown = (W.unknown || []).filter((id) => {
      const it = S.list.find((i) => i.id === id);
      const z = it && resolve(it).zoneId;
      if (!z) return true;
      const ahead = W.stops.slice(W.idx).find((s) => s.zoneId === z);
      if (ahead) ahead.itemIds.push(id); else W.stops.splice(W.idx + 1, 0, { zoneId: z, itemIds: [id] });
      return false;
    });
    save();
  }
  render();
}

function hereSheet() {
  const canScan = 'BarcodeDetector' in window && EXPORT.some((e) => e.ean);
  zonePickSheet('Wo bist du gerade?', 'Tippe auf den Bereich, in dem du stehst. Die restliche Route wird neu berechnet.', (z, p) => {
    const cell = z ? z.anchor.slice() : router.nearestWalkable(p[0], p[1]);
    closeSheet();
    if (cell) setPosition(cell);
  }, canScan ? `<button class="btn2" data-scan>${icon(I.scan, 18, '#C8F169')} Produkt im Regal scannen</button><video class="scan" playsinline muted hidden></video>` : '');
  if (canScan) $sheet.querySelector('[data-scan]').addEventListener('click', startScan);
}

let scanStream = null, scanTimer = null;
async function startScan() {
  const video = $sheet.querySelector('video.scan');
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.hidden = false;
    video.srcObject = scanStream;
    await video.play();
    const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    scanTimer = setInterval(async () => {
      try {
        const codes = await det.detect(video);
        if (!codes.length) return;
        const code = codes[0].rawValue.replace(/\D/g, '');
        const prod = EXPORT.find((e) => e.ean === code);
        if (!prod) { toast('Produkt nicht in den Marktdaten'); return; }
        const zid = S.shelfZones[prod.shelf];
        if (!zid) { toast(`Regal ${prod.shelf} ist noch keinem Bereich zugeordnet`); return; }
        closeSheet();
        setPosition(zoneById(zid).anchor.slice());
      } catch { /* keep scanning */ }
    }, 400);
  } catch { toast('Kamera nicht verfügbar'); }
}
function stopScan() {
  clearInterval(scanTimer); scanTimer = null;
  if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; }
}

function shareSheet() {
  const url = location.href.split('#')[0].split('?')[0].replace(/index\.html$/, '');
  let svg = '';
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch { svg = '<p style="color:#000;padding:20px">QR nicht verfügbar</p>'; }
  openSheet(`${sheetHead('App teilen')}
    <div class="qr" aria-label="QR-Code zur App">${svg}</div>
    <div class="url">${esc(url)}</div>
    <div class="grid2">${navigator.share ? '<button class="btn2" data-native>Teilen</button>' : ''}<button class="btn2" data-copy ${navigator.share ? '' : 'style="grid-column:1/-1"'}>Link kopieren</button></div>
    <p class="note" style="margin:0">Jeder mit dem Link oder QR-Code kann die App öffnen. Deine Liste und was die App gelernt hat, bleiben auf deinem Handy. Tipp: im Browser „Zum Home-Bildschirm“ wählen, dann gibt es ein eigenes App-Icon.</p>`, (el) => {
    const n = el.querySelector('[data-native]');
    n && n.addEventListener('click', () => navigator.share({ title: 'Einkaufsroute Lahr', text: 'Einkaufsliste rein, kürzester Weg durch den Markt raus.', url }).catch(() => {}));
    el.querySelector('[data-copy]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); toast('Link kopiert'); } catch { toast(url); }
    });
  });
}

function settingsSheet() {
  const shelves = [...new Set(EXPORT.map((e) => e.shelf).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  const learned = Object.keys(S.itemDept).length + Object.keys(S.itemZone).length + Object.keys(S.deptZone).length;
  const zoneOpts = (sel) => `<option value="">Bereich wählen…</option>` + store.zones.map((z) => `<option value="${z.id}" ${sel === z.id ? 'selected' : ''}>${esc(z.label)}</option>`).join('');
  openSheet(`${sheetHead('Einstellungen')}
    <div class="card" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px">
      <b style="font-size:14.5px">Marktdaten (optional)</b>
      <p class="note" style="margin:0">CSV-Export vom Markt mit Artikelname, EAN und Regal. Bleibt nur auf diesem Gerät. ${EXPORT.length ? `<br><b style="color:var(--text)">${EXPORT.length} Artikel geladen, ${shelves.length} Regale.</b>` : ''}</p>
      <label class="btn2" style="cursor:pointer">CSV auswählen<input type="file" accept=".csv,text/csv,text/plain" data-csv class="sr"></label>
      ${EXPORT.length ? '<button class="btn2" data-clear-export>Marktdaten entfernen</button>' : ''}
    </div>
    ${shelves.length ? `<div class="card" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px"><b style="font-size:14.5px">Regale den Bereichen zuordnen</b>
      <p class="note" style="margin:0">${shelves.filter((s) => !S.shelfZones[s]).length} von ${shelves.length} noch offen.</p>
      ${shelves.slice(0, 300).map((s) => `<label style="display:flex;align-items:center;gap:10px;font-size:14px"><span style="flex:none;width:90px">Regal ${esc(s)}</span><select data-shelf="${esc(s)}">${zoneOpts(S.shelfZones[s])}</select></label>`).join('')}
    </div>` : ''}
    <div class="card" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px">
      <b style="font-size:14.5px">Gelerntes</b>
      <p class="note" style="margin:0">${learned} Zuordnungen von dir, ${Object.keys(S.history).length} Artikel im Verlauf.</p>
      <div class="grid2"><button class="btn2" data-reset-learn>Zuordnungen löschen</button><button class="btn2" data-reset-hist>Verlauf löschen</button></div>
    </div>
    <p class="note" style="margin:0">${esc(store.note)} Fehler gefunden? Artikel antippen und neu zuordnen.</p>
    <div class="foot" style="justify-content:flex-start"><a href="impressum.html">Impressum &amp; Datenschutz</a></div>`, (el) => {
    const f = el.querySelector('[data-csv]');
    f.addEventListener('change', async () => {
      const file = f.files[0];
      if (!file) return;
      let text = await file.text();
      if (text.includes('\uFFFD')) { try { text = new TextDecoder('windows-1252').decode(await file.arrayBuffer()); } catch { /* keep utf-8 */ } }
      const { rows } = parseCSV(text);
      if (rows.length < 2) { toast('Datei leer oder unlesbar'); return; }
      const cols = detectColumns(rows[0]);
      if (cols.name === undefined) { toast('Keine Spalte für Artikelname gefunden'); return; }
      EXPORT = toItems(rows.slice(1), cols).map((x) => ({ ...x, norm: normalize(x.name) }));
      saveExport();
      toast(`${EXPORT.length} Artikel geladen`);
      settingsSheet();
    });
    const ce = el.querySelector('[data-clear-export]');
    ce && ce.addEventListener('click', () => { EXPORT = []; saveExport(); settingsSheet(); });
    el.querySelectorAll('[data-shelf]').forEach((s) => s.addEventListener('change', () => { S.shelfZones[s.dataset.shelf] = s.value || undefined; save(); }));
    el.querySelector('[data-reset-learn]').addEventListener('click', () => { S.itemDept = {}; S.itemZone = {}; S.deptZone = {}; save(); settingsSheet(); render(); toast('Zuordnungen gelöscht'); });
    el.querySelector('[data-reset-hist]').addEventListener('click', () => { S.history = {}; save(); settingsSheet(); render(); });
  });
}

function walkMenuSheet() {
  openSheet(`${sheetHead('Route')}
    <div class="card list">
      <button class="opt" data-a="overview">Routenübersicht<span>Plan mit allen Stopps</span></button>
      <button class="opt" data-a="edit">Liste bearbeiten<span>Route wird danach neu geplant</span></button>
      <button class="opt" data-a="end" style="color:var(--amber)">Einkauf beenden<span>Zur Zusammenfassung</span></button>
    </div>`, (el) => {
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      closeSheet();
      if (a.dataset.a === 'overview') { ui.plan = buildPlan(S.walk.pos, S.list.filter((i) => !S.walk.checked[i.id] && !S.walk.missing.includes(i.id))); ui.returnToWalk = true; go('route'); }
      if (a.dataset.a === 'edit') { S.walk = null; save(); go('home'); }
      if (a.dataset.a === 'end') finish();
    });
  });
}

function finish() {
  const W = S.walk;
  const { path } = walkState();
  if (!W.stops[W.idx]) W.walked += Math.round(path.length);
  for (const s of W.stops.slice(W.idx)) for (const id of s.itemIds) if (!W.checked[id] && !W.missing.includes(id)) W.missing.push(id);
  W.finished = true;
  save();
  go('done');
}

/* ---------- events ---------- */
$app.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'share') shareSheet();
  else if (act === 'settings') settingsSheet();
  else if (act === 'mode') { if (ui.mode === 'paste') ui.pasteText = (document.getElementById('paste') || {}).value || ui.pasteText; ui.mode = t.dataset.mode; render(); }
  else if (act === 'recent') { const h = S.history[t.dataset.norm]; if (h) { addItem(h.display, { deptId: h.deptId }); render(); } }
  else if (act === 'pick') { const s = ui.sugg[+t.dataset.i]; if (s) { addItem(s.display, { deptId: s.deptId, product: s.product }); ui.query = ''; ui.sel = 0; render(); focusQ(); } }
  else if (act === 'add-query') { if (ui.query.trim()) { addItem(ui.query); ui.query = ''; ui.sel = 0; render(); focusQ(); } else focusQ(); }
  else if (act === 'remove') { S.list = S.list.filter((i) => i.id !== t.dataset.id); save(); render(); }
  else if (act === 'clear') { S.list = []; save(); render(); }
  else if (act === 'assign') assignSheet(t.dataset.id);
  else if (act === 'paste-clip') { try { const txt = await navigator.clipboard.readText(); document.getElementById('paste').value = txt; } catch { toast('Zwischenablage nicht lesbar. Lange tippen und „Einsetzen“.'); } }
  else if (act === 'paste-add') {
    const ta = document.getElementById('paste');
    const items = parseList(ta.value);
    items.forEach((p) => addItem(p.name, { qty: p.qty }));
    ui.pasteText = '';
    const unknown = S.list.filter((i) => !resolve(i).zoneId).length;
    ui.mode = 'type';
    render();
    toast(`${items.length} übernommen${unknown ? `, ${unknown} ohne Ort` : ''}`);
  }
  else if (act === 'plan') { ui.plan = buildPlan(store.entrance, S.list); ui.returnToWalk = false; go('route'); }
  else if (act === 'go') { if (ui.returnToWalk && S.walk) { ui.returnToWalk = false; go('walk'); } else go(t.dataset.to); }
  else if (act === 'start') { if (ui.returnToWalk && S.walk) { ui.returnToWalk = false; go('walk'); } else startWalk(); }
  else if (act === 'gotit') advance(false);
  else if (act === 'notfound') advance(true);
  else if (act === 'skip') skipStop();
  else if (act === 'here') hereSheet();
  else if (act === 'walk-menu') walkMenuSheet();
  else if (act === 'finish') finish();
  else if (act === 'newlist') { S.list = []; S.walk = null; save(); go('home'); }
  else if (act === 'keeplist') { S.walk = null; save(); go('home'); }
});
$app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.act === 'frozen') { S.frozenLast = t.checked; save(); }
  if (t.dataset.act === 'tick' && S.walk) { S.walk.checked[t.dataset.id] = t.checked; save(); const { stop } = walkState(); if (stop && stop.itemIds.every((id) => S.walk.checked[id])) setTimeout(() => advance(false), 350); else render(); }
});
$app.addEventListener('input', (e) => {
  if (e.target.id === 'q') { ui.query = e.target.value; ui.sel = 0; renderSuggestions(); }
});
$app.addEventListener('keydown', (e) => {
  if (e.target.id !== 'q') return;
  const n = (ui.sugg || []).length;
  if (e.key === 'ArrowDown') { e.preventDefault(); ui.sel = Math.min(n, ui.sel + 1); renderSuggestions(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); ui.sel = Math.max(0, ui.sel - 1); renderSuggestions(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (!ui.query.trim()) return;
    const s = ui.sugg && ui.sugg[ui.sel];
    if (s && normalize(s.display).startsWith(normalize(ui.query))) addItem(s.display, { deptId: s.deptId, product: s.product });
    else addItem(ui.query);
    ui.query = ''; ui.sel = 0; render(); focusQ();
  } else if (e.key === 'Escape') { ui.query = ''; renderSuggestions(); }
});
function focusQ() { const q = document.getElementById('q'); q && q.focus({ preventScroll: true }); }

/* ---------- wake lock ---------- */
async function requestWake() { try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not allowed */ } }
function releaseWake() { try { wakeLock && wakeLock.release(); } catch { /* ignore */ } wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ui.screen === 'walk') requestWake(); });

/* ---------- boot ---------- */
async function boot() {
  try {
    const [s, d] = await Promise.all([fetch('data/lahr-kohler.json').then((r) => r.json()), fetch('data/departments.json').then((r) => r.json())]);
    store = s; departments = d; index = buildIndex(d); router = createRouter(s);
    if (S.walk && !S.walk.stops) S.walk = null;
    if (ui.screen === 'route') ui.screen = 'home';
    render();
  } catch (err) {
    $app.innerHTML = `<p class="sub">Daten konnten nicht geladen werden. Bitte neu laden.</p>`;
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
boot();
