// Grid pathfinding + open-path TSP (start -> all zones -> checkout). Pure module.

const SQRT2 = Math.SQRT2;

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function createRouter(store) {
  const W = store.grid.cols;
  const H = store.grid.rows;
  const free = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const x = c + 0.5, y = r + 0.5;
      if (!pointInPolygon(x, y, store.outline)) continue;
      let blocked = false;
      for (const [x0, y0, x1, y1] of store.obstacles) {
        if (x >= x0 && x < x1 && y >= y0 && y < y1) { blocked = true; break; }
      }
      if (!blocked) free[r * W + c] = 1;
    }
  }
  const idx = (c, r) => r * W + c;
  const walkable = (c, r) => c >= 0 && r >= 0 && c < W && r < H && free[idx(c, r)] === 1;

  const NB = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,SQRT2],[1,-1,SQRT2],[-1,1,SQRT2],[-1,-1,SQRT2]];
  const cache = new Map();

  function dijkstra(src) {
    const key = src[0] + ',' + src[1];
    if (cache.has(key)) return cache.get(key);
    const dist = new Float64Array(W * H).fill(Infinity);
    const prev = new Int32Array(W * H).fill(-1);
    const done = new Uint8Array(W * H);
    const s = idx(src[0], src[1]);
    dist[s] = 0;
    // Binary heap of [dist, index].
    const heap = [[0, s]];
    const pushH = (item) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const popH = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, u] = popH();
      if (done[u]) continue;
      done[u] = 1;
      const uc = u % W, ur = (u / W) | 0;
      for (const [dc, dr, cost] of NB) {
        const vc = uc + dc, vr = ur + dr;
        if (!walkable(vc, vr)) continue;
        if (dc !== 0 && dr !== 0 && (!walkable(uc + dc, ur) || !walkable(uc, ur + dr))) continue;
        const v = idx(vc, vr);
        const nd = d + cost;
        if (nd < dist[v]) { dist[v] = nd; prev[v] = u; pushH([nd, v]); }
      }
    }
    const res = { dist, prev };
    cache.set(key, res);
    return res;
  }

  function distance(a, b) {
    return dijkstra(a).dist[idx(b[0], b[1])];
  }

  function path(a, b) {
    const { prev, dist } = dijkstra(a);
    let v = idx(b[0], b[1]);
    if (!isFinite(dist[v])) return null;
    const out = [];
    while (v !== -1) { out.push([v % W, (v / W) | 0]); v = prev[v]; }
    return out.reverse();
  }

  function nearestWalkable(x, y) {
    let best = null;
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      if (!free[idx(c, r)]) continue;
      const d = (c + 0.5 - x) ** 2 + (r + 0.5 - y) ** 2;
      if (!best || d < best.d) best = { c, r, d };
    }
    return best ? [best.c, best.r] : null;
  }

  // Order the given node cells to minimise walking from start to end. Returns order of indices into `cells`.
  function solveOrder(start, cells, end) {
    const n = cells.length;
    if (n === 0) return [];
    const D = (a, b) => distance(a, b);
    const dS = cells.map((c) => D(start, c));
    const dE = cells.map((c) => D(c, end));
    const M = cells.map((a) => cells.map((b) => D(a, b)));
    if (n <= 13) {
      const FULL = 1 << n;
      const dp = new Float64Array(FULL * n).fill(Infinity);
      const par = new Int16Array(FULL * n).fill(-1);
      for (let i = 0; i < n; i++) dp[(1 << i) * n + i] = dS[i];
      for (let mask = 1; mask < FULL; mask++) {
        for (let i = 0; i < n; i++) {
          const cur = dp[mask * n + i];
          if (!(mask & (1 << i)) || cur === Infinity) continue;
          for (let j = 0; j < n; j++) {
            if (mask & (1 << j)) continue;
            const nm = mask | (1 << j);
            const val = cur + M[i][j];
            if (val < dp[nm * n + j]) { dp[nm * n + j] = val; par[nm * n + j] = i; }
          }
        }
      }
      let bestI = -1, bestV = Infinity;
      for (let i = 0; i < n; i++) {
        const v = dp[(FULL - 1) * n + i] + dE[i];
        if (v < bestV) { bestV = v; bestI = i; }
      }
      const order = [];
      let mask = FULL - 1, i = bestI;
      while (i !== -1) { order.push(i); const p = par[mask * n + i]; mask &= ~(1 << i); i = p; }
      return order.reverse();
    }
    // Nearest neighbour + 2-opt.
    const left = new Set(cells.map((_, i) => i));
    const order = [];
    let curD = dS;
    while (left.size) {
      let bi = -1;
      for (const i of left) if (bi === -1 || curD[i] < curD[bi]) bi = i;
      order.push(bi); left.delete(bi); curD = M[bi];
    }
    const cost = (o) => dS[o[0]] + o.slice(1).reduce((s, v, k) => s + M[o[k]][v], 0) + dE[o[o.length - 1]];
    let improved = true;
    let best = cost(order);
    while (improved) {
      improved = false;
      for (let a = 0; a < n - 1; a++) for (let b = a + 1; b < n; b++) {
        const o = order.slice(0, a).concat(order.slice(a, b + 1).reverse(), order.slice(b + 1));
        const c = cost(o);
        if (c + 1e-9 < best) { best = c; order.splice(0, n, ...o); improved = true; }
      }
    }
    return order;
  }

  // zones: [{id, anchor:[c,r]}]. Returns { stops:[{zoneId, cell, path, meters}], toCheckout:{path, meters}, total }.
  function plan(start, zones, opts = {}) {
    const checkout = opts.checkout || store.checkout;
    let last = null;
    let rest = zones;
    if (opts.lastZoneId) {
      last = zones.find((z) => z.id === opts.lastZoneId) || null;
      if (last) rest = zones.filter((z) => z !== last);
    }
    const endForOrder = last ? last.anchor : checkout;
    const order = solveOrder(start, rest.map((z) => z.anchor), endForOrder).map((i) => rest[i]);
    if (last) order.push(last);
    const stops = [];
    let cur = start;
    let total = 0;
    for (const z of order) {
      const p = path(cur, z.anchor) || [cur, z.anchor];
      const m = distance(cur, z.anchor);
      total += isFinite(m) ? m : 0;
      stops.push({ zoneId: z.id, cell: z.anchor, path: p, meters: Math.round(isFinite(m) ? m : 0) });
      cur = z.anchor;
    }
    const pc = path(cur, checkout) || [cur, checkout];
    const mc = distance(cur, checkout);
    total += isFinite(mc) ? mc : 0;
    return { stops, toCheckout: { path: pc, meters: Math.round(mc) }, total: Math.round(total) };
  }

  return { W, H, walkable, distance, path, nearestWalkable, solveOrder, plan, freeCells: free };
}

// Remove collinear points so a path draws as clean straight segments.
export function simplifyPath(p) {
  if (!p || p.length < 3) return p || [];
  const out = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const [ax, ay] = out[out.length - 1];
    const [bx, by] = p[i];
    const [cx, cy] = p[i + 1];
    if ((bx - ax) * (cy - by) !== (by - ay) * (cx - bx)) out.push(p[i]);
  }
  out.push(p[p.length - 1]);
  return out;
}
