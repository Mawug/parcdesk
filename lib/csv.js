'use strict';
// Lecture CSV (séparateur ; ou , détecté, guillemets, BOM) -> tableau d'objets
function parseCsv(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'));
  const sep = (firstLine.split(';').length >= firstLine.split(',').length) ? ';' : ',';
  const rows = [];
  let row = [], field = '', i = 0, inQ = false;
  while (i < text.length) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === sep) { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map(h => h.trim());
  const records = [];
  for (const r of rows.slice(1)) {
    if (r.every(v => v.trim() === '')) continue;
    const o = {};
    headers.forEach((h, k) => { if (h) o[h] = (r[k] ?? '').trim(); });
    records.push(o);
  }
  return { headers: headers.filter(Boolean), records };
}
module.exports = { parseCsv };
