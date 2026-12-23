'use strict';
const express = require('express');
const gl = require('../gl');
const { fail, str, num, isDate, todayIn, logActivity, round2 } = require('../util');
const { defaultWarehouse, addLevel, levelOf, levelsFor, ensureLevel } = require('../stock');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';

  // ---------- warehouses ----------
  r.get('/warehouses', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const rows = db.prepare('SELECT * FROM warehouses WHERE business_id = ? AND archived = 0 ORDER BY is_default DESC, name').all(b);
    const withValue = rows.map((w) => ({
      ...w,
      products: db.prepare('SELECT COUNT(*) AS n FROM stock_levels WHERE warehouse_id = ? AND qty > 0').get(w.id).n,
      units: round2(db.prepare('SELECT COALESCE(SUM(qty),0) AS s FROM stock_levels WHERE warehouse_id = ?').get(w.id).s),
      value: round2(db.prepare(`SELECT COALESCE(SUM(sl.qty * p.cost_price),0) AS s FROM stock_levels sl JOIN products p ON p.id = sl.product_id WHERE sl.warehouse_id = ?`).get(w.id).s),
    }));
    res.json({ warehouses: withValue });
  });

  r.post('/warehouses', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const name = str(req.body?.name, 80);
    const nameAr = str(req.body?.nameAr, 80);
    const location = str(req.body?.location, 160);
    if (!name) return fail(res, 'name_required', { field: 'name' });
    const w = db.prepare('INSERT INTO warehouses (business_id, name, name_ar, location, is_default) VALUES (?,?,?,?,0)').run(b, name, nameAr, location);
    logActivity(db, b, req.user.id, 'warehouse.create', 'warehouse', w.lastInsertRowid, name);
    res.status(201).json({ warehouse: db.prepare('SELECT * FROM warehouses WHERE id = ?').get(w.lastInsertRowid) });
  });

  r.patch('/warehouses/:id', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const w = db.prepare('SELECT * FROM warehouses WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!w) return fail(res, 'warehouse_not_found', {}, 404);
    const sets = [];
    const args = [];
    for (const [k, col] of Object.entries({ name: 'name', nameAr: 'name_ar', location: 'location' })) {
      if (typeof req.body?.[k] === 'string') { sets.push(`${col} = ?`); args.push(str(req.body[k], 160)); }
    }
    if (req.body?.isDefault) { db.prepare('UPDATE warehouses SET is_default = 0 WHERE business_id = ?').run(b); sets.push('is_default = 1'); }
    if (req.body?.archived) {
      const open = db.prepare('SELECT COALESCE(SUM(qty),0) AS s FROM stock_levels WHERE warehouse_id = ?').get(w.id).s;
      if (open > 0) return fail(res, 'warehouse_not_empty', { units: round2(open) }, 422);
      sets.push('archived = 1');
    }
    if (!sets.length) return fail(res, 'nothing_to_update');
    db.prepare(`UPDATE warehouses SET ${sets.join(', ')} WHERE id = ?`).run(...args, w.id);
    res.json({ warehouse: db.prepare('SELECT * FROM warehouses WHERE id = ?').get(w.id) });
  });

  /** Move stock between warehouses in one transaction; both sides are recorded. */
  r.post('/warehouses/transfer', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const from = Number(req.body?.fromId);
    const to = Number(req.body?.toId);
    const productId = Number(req.body?.productId);
    const qty = num(req.body?.qty);
    if (!from || !to || from === to) return fail(res, 'warehouses_invalid', { field: 'toId' });
    if (!(qty > 0)) return fail(res, 'qty_invalid', { field: 'qty' });
    const w1 = db.prepare('SELECT * FROM warehouses WHERE id = ? AND business_id = ?').get(from, b);
    const w2 = db.prepare('SELECT * FROM warehouses WHERE id = ? AND business_id = ?').get(to, b);
    if (!w1 || !w2) return fail(res, 'warehouse_not_found', {}, 404);
    if (levelOf(db, from, productId) < qty) return fail(res, 'insufficient_stock', { field: 'qty', params: { available: levelOf(db, from, productId) } }, 422);
    db.transaction(() => {
      addLevel(db, b, from, productId, -qty);
      addLevel(db, b, to, productId, qty);
      db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?)`)
        .run(b, productId, -qty, 'transfer out', 'transfer', req.user.id, from);
      db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?)`)
        .run(b, productId, qty, 'transfer in', 'transfer', req.user.id, to);
      logActivity(db, b, req.user.id, 'stock.transfer', 'product', productId, `${qty} ${w1.name}->${w2.name}`);
    })();
    res.json({ levels: levelsFor(db, b, productId) });
  });

  r.get('/products/:id/levels', auth.requireAuth, (req, res) => {
    res.json({ levels: levelsFor(db, req.user.business_id, req.params.id) });
  });

  // ---------- suppliers ----------
  r.get('/suppliers', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const rows = db.prepare('SELECT * FROM suppliers WHERE business_id = ? AND archived = 0 ORDER BY name').all(b);
    res.json({ suppliers: rows.map((s) => ({ ...s, owed: supplierBalance(db, b, s.id) })) });
  });

  function supplierBalance(db, b, supplierId) {
    const owed = db.prepare(`SELECT COALESCE(SUM(total - paid_amount),0) AS s FROM purchases WHERE business_id = ? AND supplier_id = ? AND status = 'active'`).get(b, supplierId).s;
    const paid = db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM supplier_payments WHERE business_id = ? AND supplier_id = ?').get(b, supplierId).s;
    const applied = db.prepare(`SELECT COALESCE(SUM(paid_amount),0) AS s FROM purchases WHERE business_id = ? AND supplier_id = ?`).get(b, supplierId).s;
    return round2(Math.max(0, owed - Math.max(0, paid - applied)));
  }

  /** Give a supplier a login to their own account: their purchases, what we owe them, their payments. */
  r.post('/suppliers/:id/portal', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!supplier) return fail(res, 'supplier_not_found', {}, 404);
    const phone = str(req.body?.phone, 40) || supplier.phone;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!phone) return fail(res, 'phone_required', { field: 'phone' }, 422);
    if (password.length < 8) return fail(res, 'password_too_short', { field: 'password' }, 422);
    if (db.prepare('SELECT 1 FROM users WHERE business_id = ? AND phone = ?').get(b, phone)) return fail(res, 'phone_taken', { field: 'phone' }, 409);
    // The stored role stays 'customer' because the table's CHECK constraint predates suppliers; the
    // supplier link is what makes this a vendor login, and the API reports it as 'vendor'.
    const u = db.prepare("INSERT INTO users (business_id, supplier_id, name, phone, password_hash, role) VALUES (?,?,?,?,?,'customer')")
      .run(b, supplier.id, supplier.name, phone, require('../auth').hashPassword(password));
    logActivity(db, b, req.user.id, 'supplier.portal', 'supplier', supplier.id, supplier.name);
    const row = db.prepare('SELECT id, name, phone, role, supplier_id FROM users WHERE id = ?').get(u.lastInsertRowid);
    res.status(201).json({ user: { ...row, role: 'vendor' } });
  });

  r.post('/suppliers', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const name = str(req.body?.name, 120);
    if (!name) return fail(res, 'name_required', { field: 'name' });
    const s = db.prepare('INSERT INTO suppliers (business_id, name, phone, address, notes) VALUES (?,?,?,?,?)')
      .run(b, name, str(req.body?.phone, 40), str(req.body?.address, 240), str(req.body?.notes, 500));
    logActivity(db, b, req.user.id, 'supplier.create', 'supplier', s.lastInsertRowid, name);
    res.status(201).json({ supplier: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(s.lastInsertRowid) });
  });

  r.patch('/suppliers/:id', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const s = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!s) return fail(res, 'supplier_not_found', {}, 404);
    const sets = [];
    const args = [];
    for (const [k, col] of Object.entries({ name: 'name', phone: 'phone', address: 'address', notes: 'notes' })) {
      if (typeof req.body?.[k] === 'string') { sets.push(`${col} = ?`); args.push(str(req.body[k], 240)); }
    }
    if (!sets.length) return fail(res, 'nothing_to_update');
    db.prepare(`UPDATE suppliers SET ${sets.join(', ')} WHERE id = ?`).run(...args, s.id);
    res.json({ supplier: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(s.id) });
  });

  // ---------- purchases (stock in, money owed out) ----------
  r.get('/purchases', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const rows = db.prepare(`SELECT p.*, s.name AS supplier_name, (p.total - p.paid_amount) AS owed FROM purchases p
      JOIN suppliers s ON s.id = p.supplier_id WHERE p.business_id = ? ORDER BY p.biz_date DESC, p.id DESC LIMIT 300`).all(b);
    res.json({ purchases: rows.map((p) => ({ ...p, owed: round2(p.owed) })) });
  });

  r.post('/purchases', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const tz = tzOf(b);
    const supplierId = Number(req.body?.supplierId);
    const date = isDate(req.body?.date) ? req.body.date : todayIn(tz, ctx.now());
    const paid = req.body?.paid === undefined ? 0 : num(req.body.paid);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(supplierId, b);
    if (!supplier) return fail(res, 'supplier_not_found', { field: 'supplierId' }, 404);
    if (!items.length) return fail(res, 'items_required', { field: 'items' });
    const wh = defaultWarehouse(db, b);
    const lines = [];
    for (const raw of items) {
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(Number(raw?.productId), b);
      const qty = num(raw?.qty);
      const price = num(raw?.unitPrice);
      if (!product) return fail(res, 'product_not_found', { field: 'items' }, 422);
      if (!(qty > 0) || !(price >= 0)) return fail(res, 'purchase_line_invalid', { field: 'items', params: { product: product.name } }, 422);
      lines.push({ product, qty, price: round2(price), warehouseId: Number(raw?.warehouseId) || wh.id });
    }
    const total = round2(lines.reduce((s, l) => s + l.qty * l.price, 0));
    if (!(paid >= 0) || paid > total) return fail(res, 'paid_invalid', { field: 'paid' }, 422);
    const id = db.transaction(() => {
      const seq = db.prepare('SELECT COALESCE(MAX(id),0)+1 AS n FROM purchases WHERE business_id = ?').get(b).n;
      const code = `PO-${1000 + seq}`;
      const p = db.prepare(`INSERT INTO purchases (business_id, supplier_id, code, total, paid_amount, note, user_id, biz_date, created_at)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(b, supplier.id, code, total, round2(paid), str(req.body?.note, 300), req.user.id, date, new Date(ctx.now()).toISOString());
      const pid = Number(p.lastInsertRowid);
      for (const l of lines) {
        db.prepare('INSERT INTO purchase_items (purchase_id, product_id, warehouse_id, qty, unit_price) VALUES (?,?,?,?,?)')
          .run(pid, l.product.id, l.warehouseId, l.qty, l.price);
        addLevel(db, b, l.warehouseId, l.product.id, l.qty);
        db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, ref_id, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?,?)`)
          .run(b, l.product.id, l.qty, 'purchase', 'purchase', pid, req.user.id, l.warehouseId);
        // A purchase at a new price re-averages the product cost. Last price would let the stock
        // screen and the inventory account in the books drift apart, and then neither can be trusted.
        if (l.price > 0) {
          const onHand = Math.max(0, l.product.stock);
          // Four decimals: rounding the average to the pound would leave the stock screen and the
          // inventory account a few piastres apart for ever.
          const next = onHand + l.qty > 0
            ? Math.round((((onHand * l.product.cost_price) + (l.qty * l.price)) / (onHand + l.qty)) * 10000) / 10000
            : l.price;
          db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(next, l.product.id);
        }
      }
      logActivity(db, b, req.user.id, 'purchase.create', 'purchase', pid, `${code} ${total}`);
      return pid;
    })();
    gl.postPurchase(db, b, db.prepare('SELECT * FROM purchases WHERE id = ?').get(id));
    res.status(201).json({ purchase: db.prepare('SELECT * FROM purchases WHERE id = ?').get(id), owed: supplierBalance(db, b, supplier.id) });
  });

  r.post('/suppliers/:id/payments', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!supplier) return fail(res, 'supplier_not_found', {}, 404);
    const amount = num(req.body?.amount);
    const method = ['cash', 'bank', 'wallet', 'cheque'].includes(req.body?.method) ? req.body.method : 'cash';
    const date = isDate(req.body?.paidAt) ? req.body.paidAt : todayIn(tzOf(b), ctx.now());
    if (!(amount > 0)) return fail(res, 'amount_invalid', { field: 'amount' });
    const owed = supplierBalance(db, b, supplier.id);
    if (amount > owed + 0.004) return fail(res, 'payment_exceeds_balance', { field: 'amount', params: { owed } }, 422);
    const paidId = db.transaction(() => {
      const p = db.prepare('INSERT INTO supplier_payments (business_id, supplier_id, amount, method, paid_at, note, user_id, biz_date) VALUES (?,?,?,?,?,?,?,?)')
        .run(b, supplier.id, round2(amount), method, date, str(req.body?.note, 300), req.user.id, date);
      // Pay the oldest purchase first.
      let left = round2(amount);
      const open = db.prepare(`SELECT id, total - paid_amount AS due FROM purchases WHERE business_id = ? AND supplier_id = ? AND status = 'active' AND total - paid_amount > 0.004 ORDER BY biz_date, id`).all(b, supplier.id);
      for (const pur of open) {
        if (left <= 0) break;
        const take = Math.min(left, pur.due);
        db.prepare('UPDATE purchases SET paid_amount = paid_amount + ? WHERE id = ?').run(round2(take), pur.id);
        left = round2(left - take);
      }
      logActivity(db, b, req.user.id, 'supplier.payment', 'supplier', supplier.id, `${amount}`);
      return p.lastInsertRowid;
    })();
    gl.postSupplierPayment(db, b, db.prepare('SELECT * FROM supplier_payments WHERE id = ?').get(paidId));
    res.status(201).json({ owed: supplierBalance(db, b, supplier.id) });
  });

  r.get('/reports/payables', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const rows = db.prepare('SELECT id, name, phone FROM suppliers WHERE business_id = ? AND archived = 0').all(b)
      .map((s) => ({ ...s, owed: supplierBalance(db, b, s.id) }))
      .filter((s) => s.owed > 0)
      .sort((x, y) => y.owed - x.owed);
    res.json({ rows, total: round2(rows.reduce((s, r2) => s + r2.owed, 0)) });
  });

  return r;
};
