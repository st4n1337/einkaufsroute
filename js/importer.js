// CSV import for a store export (item name, EAN, shelf). Pure module.

export function parseCSV(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const counts = { ';': (firstLine.match(/;/g) || []).length, ',': (firstLine.match(/,/g) || []).length, '\t': (firstLine.match(/\t/g) || []).length };
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return { delim, rows };
}

const PATTERNS = {
  name: /artikel|bezeichnung|name|produkt|beschreibung|item/i,
  ean: /ean|gtin|barcode|upc/i,
  shelf: /regal|shelf|gang|platz|standort|lagerort|location/i,
  dept: /warenbereich|abteilung|kategorie|warengruppe|department|category/i,
};

export function detectColumns(header) {
  const cols = {};
  header.forEach((h, i) => {
    for (const [k, re] of Object.entries(PATTERNS)) {
      if (cols[k] === undefined && re.test(h)) { cols[k] = i; break; }
    }
  });
  return cols;
}

export function toItems(rows, cols) {
  const out = [];
  for (const r of rows) {
    const name = (r[cols.name] || '').trim();
    if (!name) continue;
    out.push({
      name,
      ean: cols.ean !== undefined ? String(r[cols.ean] || '').replace(/\D/g, '') : '',
      shelf: cols.shelf !== undefined ? String(r[cols.shelf] || '').trim() : '',
      dept: cols.dept !== undefined ? String(r[cols.dept] || '').trim() : '',
    });
  }
  return out;
}
