'use strict';
/**
 * CSV import: how a shop actually moves off another system.
 *
 * Deliberately forgiving and honest: it accepts the column names people really have (English or
 * Arabic), skips rows it cannot use instead of failing the whole file, never overwrites an existing
 * record, and reports exactly what it created and what it skipped and why - so a shop can check the
 * result instead of trusting it.
 */

/** Real files come from Excel in other places: semicolons are common outside the US. */
function sniffDelimiter(text) {
  const firstLine = String(text || '').split(/\r?\n/)[0] || '';
  const semis = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  if (tabs > commas && tabs > semis) return '\t';
  return semis > commas ? ';' : ',';
}

/** Split CSV text into rows. Handles quotes, embedded separators, embedded newlines and CRLF. */
function parseCsv(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 1; } else { quoted = false; }
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === (delimiter || ',')) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* ignored, the \n ends the row */ }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

const CUSTOMER_COLUMNS = {
  name: ['name', 'customer', 'customer name', 'الاسم', 'اسم العميل', 'العميل'],
  phone: ['phone', 'mobile', 'telephone', 'الموبايل', 'الهاتف', 'التليفون', 'رقم الموبايل'],
  address: ['address', 'العنوان'],
  creditLimit: ['credit limit', 'limit', 'حد الائتمان', 'الحد'],
  notes: ['notes', 'note', 'ملاحظات', 'ملاحظة'],
};

const PRODUCT_COLUMNS = {
  sku: ['sku', 'code', 'item code', 'الكود', 'كود الصنف'],
  name: ['name', 'product', 'item', 'الصنف', 'الاسم', 'اسم الصنف'],
  nameAr: ['name ar', 'arabic name', 'الاسم بالعربي'],
  costPrice: ['cost', 'cost price', 'التكلفة', 'سعر التكلفة'],
  salePrice: ['price', 'sale price', 'السعر', 'سعر البيع'],
  stock: ['stock', 'qty', 'quantity', 'الكمية', 'المخزون'],
  reorderLevel: ['reorder', 'reorder level', 'min', 'حد الطلب'],
  unit: ['unit', 'الوحدة'],
};

/** Map a header row onto our field names, in either language. */
function mapHeaders(header, spec) {
  const map = {};
  header.forEach((h, idx) => {
    const key = norm(h);
    for (const [field, aliases] of Object.entries(spec)) {
      if (aliases.includes(key) && map[field] === undefined) map[field] = idx;
    }
  });
  return map;
}

/** Read a CSV into { rows, header, map, missing } where rows are objects keyed by our fields. */
function readTable(text, spec) {
  const delimiter = sniffDelimiter(text);
  const rows = parseCsv(text, delimiter);
  if (!rows.length) return { header: [], map: {}, rows: [], missing: Object.keys(spec) };
  const header = rows[0].map((h) => String(h).trim());
  const map = mapHeaders(header, spec);
  const body = rows.slice(1).map((r) => {
    const out = {};
    for (const [field, idx] of Object.entries(map)) out[field] = String(r[idx] ?? '').trim();
    return out;
  });
  const missing = Object.keys(spec).filter((f) => map[f] === undefined);
  return { header, map, rows: body, missing, delimiter };
}

module.exports = { parseCsv, sniffDelimiter, readTable, CUSTOMER_COLUMNS, PRODUCT_COLUMNS, norm };
