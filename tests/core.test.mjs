import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildIndex, matchItem, parseList, parseLine, suggest, normalize } from '../js/matcher.js';
import { createRouter } from '../js/router.js';
import { hint, relativeTurn } from '../js/guide.js';

const store = JSON.parse(readFileSync(new URL('../data/lahr-kohler.json', import.meta.url)));
const departments = JSON.parse(readFileSync(new URL('../data/departments.json', import.meta.url)));
const index = buildIndex(departments);
const ctx = { index, overrides: {} };
const router = createRouter(store);

test('matcher maps realistic items to departments', () => {
  const cases = {
    '2x Milch': 'milch', 'Vollkornnudeln': 'teigwaren', 'Klopapier': 'papierwaren', 'Nutella': 'aufstrich',
    'Bananen': 'obst', 'Jogurt': 'joghurt_quark', 'Tomaten': 'gemuese', 'Brot': 'brot', 'Butter': 'butter_sahne',
    'Bergkäse': 'kaese_theke', 'Schokolade': 'suesswaren', 'Shampoo': 'koerperpflege', 'Mineralwasser': 'wasser',
    'TK-Pizza': 'tiefkuehl', 'Hackfleisch': 'fleisch_theke', 'Spülmaschinentabs': 'haushalt_reinigung', 'Eier': 'eier',
    'Kaffee': 'kaffee_tee', 'Haferflocken': 'fruehstueck', 'Olivenöl': 'oel_essig', 'Mehl': 'backzutaten',
    'Chips': 'snacks_chips', 'Katzenfutter': 'tiernahrung', 'Gurke': 'gemuese', 'Apfelsaft': 'saft_limo',
    'Rotwein': 'wein_sekt', 'Zahnpasta': 'koerperpflege', 'Mozzarella': 'sb_kaese', 'Lachs': 'fisch', 'Spagetti': 'teigwaren',
    'Erdbeeren': 'obst', 'Kidneybohnen': 'konserven', 'Basilikum': 'kraeuter', 'Brezeln': 'brot',
  };
  for (const [raw, dept] of Object.entries(cases)) {
    const p = parseLine(raw);
    const m = matchItem(p.name, ctx);
    assert.equal(m.deptId, dept, `${raw} -> ${m.deptId}`);
  }
});

test('parseList splits and strips quantities', () => {
  const items = parseList('Tomaten, Gurke\n2x Milch; 500 g Hackfleisch\n- Brot\nBananen x3\n\n');
  assert.deepEqual(items.map((i) => i.name), ['Tomaten', 'Gurke', 'Milch', 'Hackfleisch', 'Brot', 'Bananen']);
  assert.equal(items[2].qty, 2);
  assert.equal(items[5].qty, 3);
});

test('unknown items stay unknown', () => {
  assert.equal(matchItem('Xylophonreparatur', ctx).deptId, null);
});

test('user overrides win', () => {
  const m = matchItem('Geschenkband', { index, overrides: { [normalize('Geschenkband')]: 'haushalt_reinigung' } });
  assert.equal(m.deptId, 'haushalt_reinigung');
  assert.equal(m.source, 'user');
});

test('suggest: "Nu" proposes Nudeln, history first', () => {
  const s = suggest('Nu', ctx);
  assert.ok(s.some((x) => x.display === 'Nudeln'));
  const h = suggest('Nu', { index, history: { nussmischung: { display: 'Nussmischung', count: 5, deptId: 'snacks_chips' } } });
  assert.equal(h[0].display, 'Nussmischung');
  assert.equal(h[0].frequent, true);
});

test('all anchors, entrance and checkout are walkable and reachable', () => {
  const pts = [store.entrance, store.checkout, store.exit, ...store.zones.map((z) => z.anchor)];
  for (const p of pts) {
    assert.ok(router.walkable(p[0], p[1]), `not walkable ${p}`);
    assert.ok(isFinite(router.distance(store.entrance, p)), `unreachable ${p}`);
  }
});

test('every department zone exists', () => {
  const ids = new Set(store.zones.map((z) => z.id));
  for (const [d, z] of Object.entries(store.departmentZones)) {
    assert.ok(ids.has(z), `${d} -> ${z}`);
    assert.ok(index.byId[d], `unknown department ${d}`);
  }
});

function brute(start, cells, end, dist) {
  let best = Infinity;
  const perm = (arr, l) => {
    if (l === arr.length) {
      let c = dist(start, cells[arr[0]]);
      for (let k = 1; k < arr.length; k++) c += dist(cells[arr[k - 1]], cells[arr[k]]);
      c += dist(cells[arr[arr.length - 1]], end);
      best = Math.min(best, c);
      return;
    }
    for (let i = l; i < arr.length; i++) { [arr[l], arr[i]] = [arr[i], arr[l]]; perm(arr, l + 1); [arr[l], arr[i]] = [arr[i], arr[l]]; }
  };
  perm(cells.map((_, i) => i), 0);
  return best;
}

test('Held-Karp equals brute force on random zone sets', () => {
  const anchors = store.zones.map((z) => z.anchor);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 12; t++) {
    const k = 2 + Math.floor(rnd() * 6);
    const pick = [...anchors].sort(() => rnd() - 0.5).slice(0, k);
    const order = router.solveOrder(store.entrance, pick, store.checkout);
    let c = router.distance(store.entrance, pick[order[0]]);
    for (let i = 1; i < order.length; i++) c += router.distance(pick[order[i - 1]], pick[order[i]]);
    c += router.distance(pick[order[order.length - 1]], store.checkout);
    assert.ok(Math.abs(c - brute(store.entrance, pick, store.checkout, router.distance)) < 1e-6);
  }
});

test('plan visits each zone once, frozen last, ends at checkout', () => {
  const zones = store.zones.filter((z) => ['obst_gemuese', 'tiefkuehl', 'getraenke', 'kuehl_mopro', 'baeckerei', 'drogerie'].includes(z.id));
  const plan = router.plan(store.entrance, zones, { lastZoneId: 'tiefkuehl' });
  assert.equal(plan.stops.length, zones.length);
  assert.equal(new Set(plan.stops.map((s) => s.zoneId)).size, zones.length);
  assert.equal(plan.stops[plan.stops.length - 1].zoneId, 'tiefkuehl');
  const lastCell = plan.toCheckout.path[plan.toCheckout.path.length - 1];
  assert.deepEqual(lastCell, store.checkout);
  for (const s of plan.stops) for (const [c, r] of s.path) assert.ok(router.walkable(c, r));
  assert.ok(plan.total > 50 && plan.total < 400, `total ${plan.total}`);
});

test('replan from mid-store works', () => {
  const start = router.nearestWalkable(30, 30);
  const zones = store.zones.filter((z) => ['baeckerei', 'obst_gemuese'].includes(z.id));
  const plan = router.plan(start, zones, {});
  assert.equal(plan.stops.length, 2);
});

test('turn buckets', () => {
  assert.equal(relativeTurn([0, -1], [0, -5]), 'straight');
  assert.equal(relativeTurn([0, -1], [-5, 0]), 'left');
  assert.equal(relativeTurn([0, -1], [5, 0]), 'right');
  assert.equal(relativeTurn([0, -1], [0, 5]), 'back');
});

test('hint produces a title and distance', () => {
  const kuehl = store.zones.find((z) => z.id === 'kuehl_mopro');
  const p = router.path(store.entrance, kuehl.anchor);
  const h = hint([0, -1], p, kuehl);
  assert.ok(h.title.length > 0);
  assert.ok(h.meters > 20);
  assert.match(h.detail, /Kühlregal/);
});

test('no false compound matches, phrases work', () => {
  assert.equal(matchItem('Xylofix Spezial', ctx).deptId, null);
  assert.equal(matchItem('Bio Tomaten', ctx).deptId, 'gemuese');
  assert.equal(matchItem('Dinkelvollkornbrot', ctx).deptId, 'brot');
});

import { parseCSV, detectColumns, toItems } from '../js/importer.js';
test('CSV import with semicolons, quotes and umlauts', () => {
  const csv = '\uFEFFArtikelbezeichnung;EAN;Regal\n"Müller Milch, 1L";4000000000017;12\nBarilla Fusilli 500g;8076802085738;7\n';
  const { rows, delim } = parseCSV(csv);
  assert.equal(delim, ';');
  const cols = detectColumns(rows[0]);
  assert.deepEqual(cols, { name: 0, ean: 1, shelf: 2 });
  const items = toItems(rows.slice(1), cols);
  assert.equal(items.length, 2);
  assert.equal(items[0].name, 'Müller Milch, 1L');
  assert.equal(items[1].shelf, '7');
});
