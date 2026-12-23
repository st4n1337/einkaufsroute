// Matching free-text shopping list entries to departments, plus type-ahead suggestions.
// Pure module: no DOM, no storage. Works in the browser and in node tests.

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[éèê]/g, 'e').replace(/[àâ]/g, 'a').replace(/[ç]/g, 'c').replace(/[ô]/g, 'o')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stem(word) {
  let w = word;
  if (w.length > 5 && w.endsWith('en')) return w.slice(0, -2);
  if (w.length > 4 && (w.endsWith('n') || w.endsWith('e') || w.endsWith('s'))) return w.slice(0, -1);
  return w;
}

export function stemPhrase(s) {
  return normalize(s).split(' ').filter(Boolean).map(stem).join(' ');
}

export function levenshtein(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    let rowMin = prev[0];
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
      if (prev[j] < rowMin) rowMin = prev[j];
    }
    if (rowMin > max) return max + 1;
  }
  return prev[b.length];
}

const UNIT = '(?:x|×|stk|stueck|stück|g|gr|kg|l|ltr|ml|pack|packung|packungen|pkg|dose|dosen|flasche|flaschen|becher|glas|glaeser|gläser|bund|netz|beutel|kiste|kasten)';
const LEAD_QTY = new RegExp('^\\s*(\\d+(?:[.,]\\d+)?)\\s*' + UNIT + '?\\.?\\s+', 'i');
const LEAD_X = /^\s*(\d+)\s*[x×]\s*/i;
const TAIL_QTY = new RegExp('\\s+(?:[x×]\\s*(\\d+)|(\\d+(?:[.,]\\d+)?)\\s*' + UNIT + '?\\.?)\\s*$', 'i');

export function parseLine(raw) {
  let name = String(raw).replace(/^[\s\-–•*·✓✔☐☑\[\]]+/u, '').trim();
  let qty = 1;
  let m = name.match(LEAD_X);
  if (m) { qty = parseInt(m[1], 10) || 1; name = name.slice(m[0].length); }
  else if ((m = name.match(LEAD_QTY))) {
    const n = parseFloat(m[1].replace(',', '.'));
    const hasUnit = /[a-z×]/i.test(m[0].replace(m[1], ''));
    qty = !hasUnit || /x|×|stk|stück|stueck/i.test(m[0]) ? Math.max(1, Math.round(n)) : 1;
    name = name.slice(m[0].length);
  } else if ((m = name.match(TAIL_QTY))) {
    qty = m[1] ? parseInt(m[1], 10) : 1;
    name = name.slice(0, m.index);
  }
  name = name.replace(/\s+/g, ' ').trim();
  return { raw: String(raw).trim(), name, qty };
}

export function parseList(text) {
  return String(text || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map(parseLine)
    .filter((p) => p.name.length > 0);
}

export function buildIndex(departments) {
  const entries = [];
  const byId = {};
  for (const d of departments) {
    byId[d.id] = d;
    for (const w of d.words.split(',')) {
      const display = w.trim();
      if (!display) continue;
      const norm = normalize(display);
      entries.push({ display, norm, stem: stemPhrase(display), dept: d.id });
    }
  }
  return { entries, byId };
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// ctx: { index, overrides: {norm: deptId}, exportItems: [{name, norm, ean, shelf}] }
export function matchItem(name, ctx) {
  const norm = normalize(name);
  const st = stemPhrase(name);
  const none = { name, norm, deptId: null, display: capitalize(name), confidence: 0, source: 'none' };
  if (!norm) return none;
  const { index, overrides = {} } = ctx;

  if (overrides[norm]) return { name, norm, deptId: overrides[norm], display: capitalize(name), confidence: 1, source: 'user' };

  const exportHit = matchExport(norm, ctx.exportItems);
  if (exportHit) return { name, norm, deptId: null, product: exportHit, display: capitalize(name), confidence: 0.95, source: 'export' };

  let hit = index.entries.find((e) => e.norm === norm) || index.entries.find((e) => e.stem === st);
  if (hit) return { name, norm, deptId: hit.dept, display: capitalize(name), confidence: 1, source: 'dictionary' };

  // Single words inside a phrase ("Bio Tomaten", "Tomaten passiert"): exact word match.
  const tokens = st.split(' ').filter((t) => t.length >= 3);
  const single = index.entries.filter((e) => !e.stem.includes(' ') && tokens.includes(e.stem)).sort((a, b) => b.stem.length - a.stem.length)[0];
  if (single && tokens.length > 1) return { name, norm, deptId: single.dept, display: capitalize(name), confidence: 0.9, source: 'dictionary' };

  // Compound words: "vollkornnudeln" ends with "nudel". German compounds put the head noun last,
  // so a keyword only counts at the end of a word ("spezial" must not match "Spezi").
  let best = null;
  for (const e of index.entries) {
    const k = e.stem.replace(/ /g, '');
    if (k.length < 4) continue;
    if (tokens.some((t) => t.endsWith(k)) || st.replace(/ /g, '').endsWith(k)) {
      if (!best || k.length > best.score) best = { e, score: k.length };
    }
  }
  if (best) return { name, norm, deptId: best.e.dept, display: capitalize(name), confidence: 0.85, source: 'dictionary' };

  // Typos.
  const maxDist = norm.length >= 7 ? 2 : 1;
  let fuzzy = null;
  for (const e of index.entries) {
    if (Math.abs(e.norm.length - norm.length) > maxDist) continue;
    const d = Math.min(levenshtein(norm, e.norm, maxDist), levenshtein(st, e.stem, maxDist));
    if (d <= maxDist && (!fuzzy || d < fuzzy.d)) fuzzy = { e, d };
  }
  if (fuzzy && norm.length >= 4) return { name, norm, deptId: fuzzy.e.dept, display: capitalize(name), confidence: 0.7, source: 'dictionary' };

  return none;
}

function matchExport(norm, items) {
  if (!items || !items.length) return null;
  const tokens = norm.split(' ').filter((t) => t.length >= 3);
  if (!tokens.length) return null;
  let best = null;
  for (const it of items) {
    const n = it.norm || (it.norm = normalize(it.name));
    if (n === norm) return it;
    if (tokens.every((t) => n.includes(t))) {
      const score = -n.length;
      if (!best || score > best.score) best = { it, score };
    }
  }
  return best ? best.it : null;
}

// history: { norm: { display, count, deptId } }
export function suggest(prefix, ctx, limit = 6) {
  const p = normalize(prefix);
  if (!p) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    if (seen.has(s.norm) || out.length >= limit) return;
    seen.add(s.norm);
    out.push(s);
  };
  const hist = Object.entries(ctx.history || {})
    .filter(([n]) => n.startsWith(p) || n.split(' ').some((w) => w.startsWith(p)))
    .sort((a, b) => b[1].count - a[1].count);
  for (const [n, h] of hist) push({ display: h.display, norm: n, deptId: h.deptId || null, frequent: h.count >= 2, source: 'history' });

  if (ctx.exportItems && ctx.exportItems.length) {
    let k = 0;
    for (const it of ctx.exportItems) {
      const n = it.norm || (it.norm = normalize(it.name));
      if (n.startsWith(p) || n.includes(' ' + p)) {
        push({ display: it.name, norm: n, product: it, deptId: null, frequent: false, source: 'export' });
        if (++k >= 3) break;
      }
    }
  }

  const starts = ctx.index.entries.filter((e) => e.norm.startsWith(p)).sort((a, b) => a.norm.length - b.norm.length);
  for (const e of starts) push({ display: e.display, norm: e.norm, deptId: e.dept, frequent: false, source: 'dictionary' });
  const contains = ctx.index.entries.filter((e) => !e.norm.startsWith(p) && e.norm.includes(p)).sort((a, b) => a.norm.length - b.norm.length);
  for (const e of contains) push({ display: e.display, norm: e.norm, deptId: e.dept, frequent: false, source: 'dictionary' });

  if (out.length === 0 && p.length >= 4) {
    const m = matchItem(prefix, ctx);
    if (m.deptId) push({ display: capitalize(prefix.trim()), norm: p, deptId: m.deptId, frequent: false, source: 'fuzzy' });
  }
  return out;
}
