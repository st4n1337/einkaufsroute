// SVG rendering of the store plan. Returns markup strings.
import { simplifyPath } from './router.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pt = (cell) => `${cell[0] + 0.5},${cell[1] + 0.5}`;
const line = (cells) => simplifyPath(cells).map(pt).join(' ');

export function renderMap(store, o = {}) {
  const w = o.width || 174;
  const h = o.height || Math.round((w * 63) / 37);
  const outline = 'M' + store.outline.map(([x, y]) => `${x} ${y}`).join(' L') + ' Z';
  const hi = new Set(o.highlight || []);
  const parts = [];
  parts.push(`<svg ${o.id ? `id="${o.id}"` : ''} role="img" aria-label="${esc(o.label || 'Marktplan')}" width="${w}" height="${h}" viewBox="-0.5 -0.5 37 63" xmlns="http://www.w3.org/2000/svg">`);
  parts.push(`<path d="${outline}" fill="#111A16" stroke="#3A4C43" stroke-width="0.35" stroke-linejoin="round"/>`);
  for (const z of store.zones) {
    if (!hi.has(z.id)) continue;
    const [x0, y0, x1, y1] = z.rect;
    parts.push(`<rect x="${x0 - 0.3}" y="${y0 - 0.3}" width="${x1 - x0 + 0.6}" height="${y1 - y0 + 0.6}" rx="0.6" fill="#C8F169" opacity="${o.target === z.id ? 0.28 : 0.1}"/>`);
  }
  parts.push('<g fill="#24332C">');
  for (const [x0, y0, x1, y1] of store.obstacles) parts.push(`<rect x="${x0}" y="${y0}" width="${(x1 - x0).toFixed(2)}" height="${(y1 - y0).toFixed(2)}" rx="0.25"/>`);
  parts.push('</g>');
  if (o.zoneLabels) {
    parts.push('<g font-family="Inter, sans-serif" font-size="1.25" font-weight="600" fill="#C9D6CE" text-anchor="middle" paint-order="stroke" stroke="#111A16" stroke-width="0.5">');
    for (const z of store.zones) {
      const cx = (z.rect[0] + z.rect[2]) / 2, cy = (z.rect[1] + z.rect[3]) / 2;
      const words = (z.short || z.label).split(' ');
      const lines = [];
      for (const w of words) { if (lines.length && (lines[lines.length - 1] + ' ' + w).length <= 13) lines[lines.length - 1] += ' ' + w; else lines.push(w); }
      const y0 = cy + 0.4 - ((lines.length - 1) * 1.4) / 2;
      parts.push(`<text x="${cx}" y="${y0}">${lines.map((l, k) => `<tspan x="${cx}" dy="${k ? 1.4 : 0}">${esc(l)}</tspan>`).join('')}</text>`);
    }
    parts.push('</g>');
  }
  if (o.rest && o.rest.length) for (const r of o.rest) if (r && r.length > 1) parts.push(`<polyline points="${line(r)}" fill="none" stroke="#3E5247" stroke-width="0.6" stroke-dasharray="1 1" stroke-linecap="round" stroke-linejoin="round"/>`);
  if (o.walked && o.walked.length) for (const r of o.walked) if (r && r.length > 1) parts.push(`<polyline points="${line(r)}" fill="none" stroke="#56695F" stroke-width="0.7" stroke-linecap="round" stroke-linejoin="round"/>`);
  if (o.route && o.route.length > 1) parts.push(`<polyline points="${line(o.route)}" fill="none" stroke="#C8F169" stroke-width="${o.routeWidth || 0.75}" stroke-linecap="round" stroke-linejoin="round"/>`);
  // Entrance + checkout.
  const [ex, ey] = store.entrance;
  parts.push(`<circle cx="${ex + 0.5}" cy="${ey + 0.5}" r="1.2" fill="#0D1411" stroke="#EEF3EF" stroke-width="0.4"/>`);
  const [kx, ky] = store.checkout;
  parts.push(`<rect x="${kx - 0.9}" y="${ky + 1.2}" width="2.8" height="2.8" rx="0.6" fill="#EEF3EF"/>`);
  parts.push('<g font-family="Inter, sans-serif" font-weight="700" text-anchor="middle" dominant-baseline="central">');
  for (const m of o.markers || []) {
    const [c, r] = m.cell;
    const x = c + 0.5, y = r + 0.5;
    const big = m.kind === 'target';
    const rad = big ? 1.75 : 1.45;
    if (m.kind === 'done') {
      parts.push(`<circle cx="${x}" cy="${y}" r="1.1" fill="#3E5247"/>`);
      continue;
    }
    const fill = m.kind === 'dim' ? '#3E5247' : '#C8F169';
    const ink = m.kind === 'dim' ? '#C9D6CE' : '#0D1411';
    parts.push(`<circle cx="${x}" cy="${y}" r="${rad}" fill="${fill}"/><text x="${x}" y="${y + 0.08}" font-size="${big ? 1.8 : 1.55}" fill="${ink}">${esc(m.label)}</text>`);
  }
  parts.push('</g>');
  if (o.position) {
    const [c, r] = o.position;
    parts.push(`<circle class="pulse" cx="${c + 0.5}" cy="${r + 0.5}" r="2.6" fill="#C8F169" opacity="0.3"/>`);
    parts.push(`<circle cx="${c + 0.5}" cy="${r + 0.5}" r="1.4" fill="#EEF3EF" stroke="#0D1411" stroke-width="0.5"/>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

// Convert a click on the SVG into plan coordinates.
export function svgPoint(svg, evt) {
  const p = svg.createSVGPoint();
  p.x = evt.clientX;
  p.y = evt.clientY;
  const m = svg.getScreenCTM();
  if (!m) return null;
  const q = p.matrixTransform(m.inverse());
  return [q.x, q.y];
}

export function zoneAt(store, x, y) {
  let best = null;
  for (const z of store.zones) {
    const [x0, y0, x1, y1] = z.rect;
    const pad = 0.8;
    if (x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad) {
      const area = (x1 - x0) * (y1 - y0);
      if (!best || area < best.area) best = { z, area };
    }
  }
  return best ? best.z : null;
}

export const TURN_ICONS = {
  straight: '<path d="M12 20V5"/><path d="M6 11l6-6 6 6"/>',
  left: '<path d="M16 21v-7a4 4 0 0 0-4-4H5"/><path d="M9 6l-4 4 4 4"/>',
  right: '<path d="M8 21v-7a4 4 0 0 1 4-4h7"/><path d="M15 6l4 4-4 4"/>',
  back: '<path d="M9 14l-4-4 4-4"/><path d="M5 10h9a5 5 0 0 1 0 10h-3"/>',
  here: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
};
