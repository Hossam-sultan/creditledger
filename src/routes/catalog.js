'use strict';
const express = require('express');
const { fail, str, num, bool, logActivity, round2 } = require('../util');
const repo = require('../repo');

module.exports = (ctx) => {
  const { db, auth, license } = ctx;
  const r = express.Router();

  // ---------- products ----------
  r.get('/products', auth.requireAuth, (req, res) => {
    const q = str(req.query.q, 80);
    const rows = db.prepare(`SELECT * FROM products WHERE business_id = ? AND archived = 0
      ${q ? 'AND (name LIKE ? OR name_ar LIKE ? OR sku LIKE ? OR barcode LIKE ?)' : ''}
      ORDER BY name`).all(req.user.business_id, ...(q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : []));
    res.json({ products: rows });
  });

  r.post('/products', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const sku = str(req.body?.sku, 40);
    const name = str(req.body?.name, 120);
    const nameAr = str(req.body?.nameAr, 120);
    const unit = str(req.body?.unit, 20) || 'piece';
    const cost = num(req.body?.costPrice);
    const price = num(req.body?.salePrice);
    const stock = num(req.body?.stock ?? 0);
    const reorder = num(req.body?.reorderLevel ?? 0);
    const barcode = str(req.body?.barcode, 60);
    if (!sku) return fail(res, 'sku_required', { field: 'sku' });
    if (!name) return fail(res, 'name_required', { field: 'name' });
    if (!(cost >= 0)) return fail(res, 'cost_invalid', { field: 'costPrice' });
    if (!(price >= 0)) return fail(res, 'price_invalid', { field: 'salePrice' });
    if (!(stock >= 0)) return fail(res, 'stock_invalid', { field: 'stock' });
    if (!(reorder >= 0)) return fail(res, 'reorder_invalid', { field: 'reorderLevel' });
    if (db.prepare('SELECT 1 FROM products WHERE business_id = ? AND sku = ?').get(b, sku)) return fail(res, 'sku_taken', { field: 'sku' }, 409);
    const out = db.transaction(() => {
      const p = db.prepare(`INSERT INTO products (business_id, sku, barcode, name, name_ar, unit, cost_price, sale_price, stock, reorder_level)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(b, sku, barcode, name, nameAr, unit, round2(cost), round2(price), stock, reorder);
      const wh = require('../stock').defaultWarehouse(db, b);
      if (stock > 0 && wh) {
        require('../stock').addLevel(db, b, wh.id, Number(p.lastInsertRowid), stock);
        db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?)`)
          .run(b, p.lastInsertRowid, stock, 'opening', 'manual', req.user.id, wh.id);
      }
      logActivity(db, b, req.user.id, 'product.create', 'product', p.lastInsertRowid, name);
      return db.prepare('SELECT * FROM products WHERE id = ?').get(p.lastInsertRowid);
    })();
    res.status(201).json({ product: out });
  });

  r.patch('/products/:id', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!p) return fail(res, 'product_not_found', {}, 404);
    const sets = [];
    const args = [];
    const map = { name: 'name', nameAr: 'name_ar', unit: 'unit', sku: 'sku' };
    for (const [k, col] of Object.entries(map)) {
      if (typeof req.body?.[k] === 'string') { const v = str(req.body[k], 120); if (!v && k !== 'nameAr') return fail(res, `${k}_required`, { field: k }); sets.push(`${col} = ?`); args.push(v); }
    }
    for (const [k, col] of Object.entries({ costPrice: 'cost_price', salePrice: 'sale_price', reorderLevel: 'reorder_level' })) {
      if (req.body?.[k] !== undefined) { const v = num(req.body[k]); if (!(v >= 0)) return fail(res, 'value_invalid', { field: k }); sets.push(`${col} = ?`); args.push(round2(v)); }
    }
    if (req.body?.archived !== undefined) { sets.push('archived = ?'); args.push(bool(req.body.archived) ? 1 : 0); }
    if (!sets.length) return fail(res, 'nothing_to_update');
    db.prepare(`UPDATE products SET ${sets.join(', ')} WHERE id = ? AND business_id = ?`).run(...args, p.id, b);
    logActivity(db, b, req.user.id, 'product.update', 'product', p.id, p.name);
    res.json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(p.id) });
  });

  r.post('/products/:id/adjust', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!p) return fail(res, 'product_not_found', {}, 404);
    const qty = num(req.body?.qty);
    const reason = str(req.body?.reason, 40) || 'adjustment';
    if (!qty || Number.isNaN(qty)) return fail(res, 'qty_invalid', { field: 'qty' });
    if (p.stock + qty < 0) return fail(res, 'stock_negative', { field: 'qty', params: { stock: p.stock } });
    const out = db.transaction(() => {
      const stock = require('../stock');
      const wh = req.body?.warehouseId ? { id: Number(req.body.warehouseId) } : stock.defaultWarehouse(db, b);
      if (wh) stock.addLevel(db, b, wh.id, p.id, qty);
      else db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(round2(p.stock + qty), p.id);
      db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?)`)
        .run(b, p.id, qty, reason, 'manual', req.user.id, wh ? wh.id : null);
      logActivity(db, b, req.user.id, 'stock.adjust', 'product', p.id, `${qty} ${reason}`);
      return db.prepare('SELECT * FROM products WHERE id = ?').get(p.id);
    })();
    res.json({ product: out });
  });

  r.get('/products/:id/moves', auth.requireAuth, (req, res) => {
    const rows = db.prepare(`SELECT m.*, u.name AS user_name FROM stock_moves m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.business_id = ? AND m.product_id = ? ORDER BY m.created_at DESC LIMIT 200`).all(req.user.business_id, req.params.id);
    res.json({ moves: rows });
  });

  // ---------- customers ----------
  r.get('/customers', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const q = str(req.query.q, 80);
    const rows = db.prepare(`SELECT * FROM customers WHERE business_id = ? AND archived = 0
      ${q ? 'AND (name LIKE ? OR phone LIKE ?)' : ''} ORDER BY name`).all(b, ...(q ? [`%${q}%`, `%${q}%`] : []));
    const withBalance = rows.map((c) => ({ ...c, balance: repo.customerBalance(db, b, c.id), credit: repo.unallocatedCredit(db, b, c.id) }));
    res.json({ customers: withBalance });
  });

  r.post('/customers', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const count = db.prepare('SELECT COUNT(*) AS n FROM customers WHERE business_id = ? AND archived = 0').get(b).n;
    if (license.limits.customers !== Infinity && count >= license.limits.customers) return fail(res, 'license_customer_limit', { limit: license.limits.customers }, 402);
    const name = str(req.body?.name, 120);
    const phone = str(req.body?.phone, 40);
    const address = str(req.body?.address, 240);
    const notes = str(req.body?.notes, 500);
    const limit = num(req.body?.creditLimit ?? 0);
    if (!name) return fail(res, 'name_required', { field: 'name' });
    if (!(limit >= 0)) return fail(res, 'credit_limit_invalid', { field: 'creditLimit' });
    const c = db.prepare('INSERT INTO customers (business_id, name, phone, address, credit_limit, notes) VALUES (?,?,?,?,?,?)')
      .run(b, name, phone, address, round2(limit), notes);
    logActivity(db, b, req.user.id, 'customer.create', 'customer', c.lastInsertRowid, name);
    res.status(201).json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(c.lastInsertRowid) });
  });

  r.patch('/customers/:id', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!c) return fail(res, 'customer_not_found', {}, 404);
    const sets = [];
    const args = [];
    for (const [k, col] of Object.entries({ name: 'name', phone: 'phone', address: 'address', notes: 'notes' })) {
      if (typeof req.body?.[k] === 'string') { sets.push(`${col} = ?`); args.push(str(req.body[k], 240)); }
    }
    if (req.body?.creditLimit !== undefined) {
      const v = num(req.body.creditLimit);
      if (!(v >= 0)) return fail(res, 'credit_limit_invalid', { field: 'creditLimit' });
      sets.push('credit_limit = ?'); args.push(round2(v));
    }
    if (req.body?.archived !== undefined) { sets.push('archived = ?'); args.push(bool(req.body.archived) ? 1 : 0); }
    if (!sets.length) return fail(res, 'nothing_to_update');
    db.prepare(`UPDATE customers SET ${sets.join(', ')} WHERE id = ? AND business_id = ?`).run(...args, c.id, b);
    logActivity(db, b, req.user.id, 'customer.update', 'customer', c.id, c.name);
    res.json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(c.id) });
  });

  r.get('/customers/:id', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const summary = repo.customerSummary(db, b, req.params.id);
    if (!summary) return fail(res, 'customer_not_found', {}, 404);
    res.json(summary);
  });

  r.get('/customers/:id/statement', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!c) return fail(res, 'customer_not_found', {}, 404);
    const rows = repo.customerStatement(db, b, c.id, { from: req.query.from, to: req.query.to });
    res.json({ customer: c, statement: rows, balance: repo.customerBalance(db, b, c.id) });
  });

  r.get('/customers/:id/timeline', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!c) return fail(res, 'customer_not_found', {}, 404);
    const sales = db.prepare(`SELECT id, code, total, paid_upfront, financed, months, status, biz_date FROM sales
      WHERE business_id = ? AND customer_id = ? ORDER BY biz_date DESC, id DESC`).all(b, c.id);
    const payments = db.prepare(`SELECT id, amount, method, paid_at, note FROM payments WHERE business_id = ? AND customer_id = ? ORDER BY paid_at DESC`).all(b, c.id);
    const returns = db.prepare(`SELECT r.id, r.amount, r.reason, r.created_at, s.code FROM returns r JOIN sales s ON s.id = r.sale_id
      WHERE r.business_id = ? AND r.customer_id = ? ORDER BY r.created_at DESC`).all(b, c.id);
    const installments = repo.installments(db, b, { customerId: c.id });
    res.json({ customer: c, sales, payments, returns, installments, summary: repo.customerSummary(db, b, c.id) });
  });

  return r;
};
