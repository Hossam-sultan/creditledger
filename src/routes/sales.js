'use strict';
const express = require('express');
const gl = require('../gl');
const { fail, str, num, bool, isDate, todayIn, logActivity, round2 } = require('../util');
const { buildSchedule, saleTotal, allocate, remainingOf } = require('../ledger');
const repo = require('../repo');
const { createSale } = require('../sales-service');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (businessId) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(businessId)?.tz || 'Africa/Cairo');

  r.get('/sales', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const where = ['s.business_id = ?'];
    const args = [b];
    if (req.query.customerId) { where.push('s.customer_id = ?'); args.push(req.query.customerId); }
    if (req.query.status === 'active' || req.query.status === 'void') { where.push('s.status = ?'); args.push(req.query.status); }
    if (isDate(req.query.from)) { where.push('s.biz_date >= ?'); args.push(req.query.from); }
    if (isDate(req.query.to)) { where.push('s.biz_date <= ?'); args.push(req.query.to); }
    const rows = db.prepare(`SELECT s.*, c.name AS customer_name, c.phone AS customer_phone,
        (SELECT COALESCE(SUM(i.amount),0) FROM installments i WHERE i.sale_id = s.id) -
        (SELECT COALESCE(SUM(a.amount),0) FROM allocations a JOIN installments i2 ON i2.id = a.installment_id WHERE i2.sale_id = s.id) AS owed
      FROM sales s JOIN customers c ON c.id = s.customer_id
      WHERE ${where.join(' AND ')} ORDER BY s.biz_date DESC, s.id DESC LIMIT 500`).all(...args);
    res.json({ sales: rows.map((s) => ({ ...s, owed: round2(Math.max(0, s.owed)) })) });
  });

  r.get('/sales/:id', auth.requireAuth, (req, res) => {
    const detail = repo.saleDetail(db, req.user.business_id, req.params.id);
    if (!detail) return fail(res, 'sale_not_found', {}, 404);
    res.json(detail);
  });

  r.post('/sales', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const out = createSale(ctx, {
      businessId: b,
      userId: req.user.id,
      customerId: req.body?.customerId,
      date: isDate(req.body?.date) ? req.body.date : undefined,
      items: req.body?.items,
      upfront: req.body?.paidUpfront,
      months: req.body?.months,
      note: str(req.body?.note, 300),
      warehouseId: req.body?.warehouseId,
    });
    if (!out.ok) return res.status(out.status).json({ error: out.error, ...(out.errors ? { errors: out.errors } : {}) });
    res.status(201).json(repo.saleDetail(db, b, out.saleId));
  });

  r.post('/sales/:id/void', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const sale = db.prepare('SELECT * FROM sales WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!sale) return fail(res, 'sale_not_found', {}, 404);
    if (sale.status === 'void') return fail(res, 'sale_already_void');
    const reason = str(req.body?.reason, 200);
    db.transaction(() => {
      db.prepare("UPDATE sales SET status = 'void', note = ? WHERE id = ?").run(`${sale.note}${sale.note ? ' | ' : ''}void: ${reason}`.slice(0, 300), sale.id);
      const st = require('../stock');
      const wh = st.defaultWarehouse(db, b);
      for (const it of db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sale.id)) {
        if (wh) st.addLevel(db, b, wh.id, it.product_id, it.qty);
        else db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(round2(db.prepare('SELECT stock FROM products WHERE id = ?').get(it.product_id).stock + it.qty), it.product_id);
        db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, ref_id, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?,?)`)
          .run(b, it.product_id, it.qty, 'sale void', 'sale', sale.id, req.user.id, wh ? wh.id : null);
      }
      logActivity(db, b, req.user.id, 'sale.void', 'sale', sale.id, reason);
    })();
    res.json(repo.saleDetail(db, b, sale.id));
  });

  r.post('/sales/:id/returns', auth.requireAuth, auth.requirePermission('money'), (req, res) => {
    const b = req.user.business_id;
    const sale = db.prepare('SELECT * FROM sales WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!sale) return fail(res, 'sale_not_found', {}, 404);
    if (sale.status === 'void') return fail(res, 'sale_void');
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!rawItems.length) return fail(res, 'items_required', { field: 'items' });
    const sold = db.prepare('SELECT product_id, SUM(qty) AS qty, MAX(unit_price) AS unit_price FROM sale_items WHERE sale_id = ? GROUP BY product_id').all(sale.id);
    const already = db.prepare(`SELECT ri.product_id, SUM(ri.qty) AS qty FROM return_items ri JOIN returns r ON r.id = ri.return_id WHERE r.sale_id = ? GROUP BY ri.product_id`).all(sale.id);
    const items = [];
    for (const raw of rawItems) {
      const pid = Number(raw?.productId);
      const qty = num(raw?.qty);
      const line = sold.find((s) => s.product_id === pid);
      if (!line) return fail(res, 'product_not_on_sale', { field: 'items' });
      const used = already.find((a) => a.product_id === pid)?.qty || 0;
      if (!(qty > 0) || qty > line.qty - used) return fail(res, 'return_qty_invalid', { field: 'items', params: { left: line.qty - used } });
      items.push({ productId: pid, qty, unitPrice: round2(line.unit_price) });
    }
    const amount = round2(items.reduce((s, i) => s + i.qty * i.unitPrice, 0));
    const restock = bool(req.body?.restock ?? true);
    const refunded = bool(req.body?.refunded ?? false);
    const reason = str(req.body?.reason, 200);
    const tz = tzOf(b);
    const date = isDate(req.body?.date) ? req.body.date : todayIn(tz, ctx.now());

    const returnId = db.transaction(() => {
      const ret = db.prepare(`INSERT INTO returns (business_id, sale_id, customer_id, amount, refunded, restock, reason, user_id, biz_date, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(b, sale.id, sale.customer_id, amount, refunded ? 1 : 0, restock ? 1 : 0, reason, req.user.id, date, new Date(ctx.now()).toISOString());
      const rid = Number(ret.lastInsertRowid);
      for (const it of items) {
        db.prepare('INSERT INTO return_items (return_id, product_id, qty, unit_price) VALUES (?,?,?,?)').run(rid, it.productId, it.qty, it.unitPrice);
        if (restock) {
          const st = require('../stock');
          const wh = st.defaultWarehouse(db, b);
          if (wh) st.addLevel(db, b, wh.id, it.productId, it.qty);
          else db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(round2(db.prepare('SELECT stock FROM products WHERE id = ?').get(it.productId).stock + it.qty), it.productId);
          db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, ref_id, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?,?)`)
            .run(b, it.productId, it.qty, 'return', 'return', rid, req.user.id, wh ? wh.id : null);
        }
      }
      const open = repo.installments(db, b, { customerId: sale.customer_id, onlyOpen: true });
      const { allocations } = allocate(open, amount);
      for (const a of allocations) {
        db.prepare('INSERT INTO allocations (source_type, source_id, installment_id, amount) VALUES (?,?,?,?)').run('return', rid, a.installmentId, a.amount);
      }
      logActivity(db, b, req.user.id, 'sale.return', 'sale', sale.id, `${amount} ${reason}`);
      return rid;
    })();
    gl.postReturn(db, b, db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId));
    res.status(201).json({ returnId, detail: repo.saleDetail(db, b, sale.id) });
  });

  return r;
};
