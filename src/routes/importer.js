'use strict';
/**
 * CSV import of customers and products, with a dry run first.
 *
 * The file a shop brings is never clean: Arabic headers, semicolons, extra columns, duplicates by
 * phone, numbers with spaces. So the preview runs the exact same code as the real import and shows
 * what would be created and what would be skipped and why. Nothing is written until the shop asks,
 * and then it is written in one transaction: either the file lands or it does not.
 */
const express = require('express');
const { fail, num, str, logActivity, round2 } = require('../util');
const { readTable, CUSTOMER_COLUMNS, PRODUCT_COLUMNS, norm } = require('../import');

const digits = (s) => String(s || '').replace(/\D/g, '');
const phoneKey = (s) => {
  const d = digits(s);
  if (!d) return '';
  if (d.startsWith('0020')) return `0${d.slice(4)}`;
  if (d.startsWith('20') && d.length > 10) return `0${d.slice(2)}`;
  return d;
};
const numberOf = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();

  /** Work out what the file would do, without doing it. */
  function plan(businessId, kind, csv) {
    const spec = kind === 'products' ? PRODUCT_COLUMNS : CUSTOMER_COLUMNS;
    const table = readTable(csv, spec);
    const required = kind === 'products' ? ['name'] : ['name'];
    const missingRequired = required.filter((f) => table.missing.includes(f));
    const toCreate = [];
    const skipped = [];
    const seenPhones = new Set();
    const seenSkus = new Set();

    const existingPhones = new Set(db.prepare('SELECT phone FROM customers WHERE business_id = ?').all(businessId).map((x) => phoneKey(x.phone)).filter(Boolean));
    const existingSkus = new Set(db.prepare('SELECT sku FROM products WHERE business_id = ?').all(businessId).map((x) => norm(x.sku)).filter(Boolean));

    table.rows.forEach((row, i) => {
      const line = i + 2; // header is line 1
      if (kind === 'products') {
        const name = str(row.name, 120);
        if (!name) return skipped.push({ line, reason: 'name_required' });
        const sku = str(row.sku, 40) || `IMP-${line}`;
        if (existingSkus.has(norm(sku))) return skipped.push({ line, reason: 'sku_exists', sku });
        if (seenSkus.has(norm(sku))) return skipped.push({ line, reason: 'sku_repeated', sku });
        seenSkus.add(norm(sku));
        toCreate.push({
          sku, name, nameAr: str(row.nameAr, 120), unit: str(row.unit, 20) || 'piece',
          costPrice: round2(numberOf(row.costPrice)), salePrice: round2(numberOf(row.salePrice)),
          stock: round2(numberOf(row.stock)), reorderLevel: round2(numberOf(row.reorderLevel)),
        });
      } else {
        const name = str(row.name, 120);
        if (!name) return skipped.push({ line, reason: 'name_required' });
        const key = phoneKey(row.phone);
        if (key && existingPhones.has(key)) return skipped.push({ line, reason: 'phone_exists', phone: row.phone });
        if (key && seenPhones.has(key)) return skipped.push({ line, reason: 'phone_repeated', phone: row.phone });
        if (key) seenPhones.add(key);
        toCreate.push({ name, phone: str(row.phone, 40), address: str(row.address, 240), creditLimit: round2(numberOf(row.creditLimit)), notes: str(row.notes, 500) });
      }
    });

    return { kind, delimiter: table.delimiter, header: table.header, missingColumns: table.missing, missingRequired, toCreate, skipped };
  }

  r.post('/import/preview', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const kind = req.body?.kind === 'products' ? 'products' : 'customers';
    const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
    if (!csv.trim()) return fail(res, 'csv_required', { field: 'csv' });
    if (csv.length > 400000) return fail(res, 'csv_too_large', { field: 'csv' }, 413);
    const p = plan(req.user.business_id, kind, csv);
    if (p.missingRequired.length) return fail(res, 'csv_missing_column', { field: p.missingRequired[0] }, 422);
    res.json({ ...p, willCreate: p.toCreate.length, willSkip: p.skipped.length });
  });

  r.post('/import/apply', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const kind = req.body?.kind === 'products' ? 'products' : 'customers';
    const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
    if (!csv.trim()) return fail(res, 'csv_required', { field: 'csv' });
    if (csv.length > 400000) return fail(res, 'csv_too_large', { field: 'csv' }, 413);
    const p = plan(b, kind, csv);
    if (p.missingRequired.length) return fail(res, 'csv_missing_column', { field: p.missingRequired[0] }, 422);
    if (!p.toCreate.length) return res.json({ created: 0, skipped: p.skipped.length });

    // One transaction: the file lands whole or not at all.
    const created = db.transaction(() => {
      let n = 0;
      if (kind === 'products') {
        const wh = db.prepare('SELECT id FROM warehouses WHERE business_id = ? AND is_default = 1').get(b)
          || db.prepare('SELECT id FROM warehouses WHERE business_id = ? ORDER BY id LIMIT 1').get(b);
        for (const row of p.toCreate) {
          const ins = db.prepare(`INSERT INTO products (business_id, sku, name, name_ar, unit, cost_price, sale_price, stock, reorder_level)
            VALUES (?,?,?,?,?,?,?,?,?)`).run(b, row.sku, row.name, row.nameAr, row.unit, row.costPrice, row.salePrice, row.stock, row.reorderLevel);
          if (wh && row.stock) {
            db.prepare('INSERT INTO stock_levels (business_id, warehouse_id, product_id, qty) VALUES (?,?,?,?)').run(b, wh.id, ins.lastInsertRowid, row.stock);
            db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, warehouse_id, user_id)
              VALUES (?,?,?,?,?,?,?)`).run(b, ins.lastInsertRowid, row.stock, 'opening', 'import', wh.id, req.user.id);
          }
          n += 1;
        }
      } else {
        for (const row of p.toCreate) {
          db.prepare('INSERT INTO customers (business_id, name, phone, address, credit_limit, notes) VALUES (?,?,?,?,?,?)')
            .run(b, row.name, row.phone, row.address, row.creditLimit, row.notes);
          n += 1;
        }
      }
      logActivity(db, b, req.user.id, 'import.apply', 'business', b, `${kind} ${n}`);
      return n;
    })();
    res.status(201).json({ created, skipped: p.skipped.length, skippedRows: p.skipped });
  });

  return r;
};
