'use strict';
/**
 * Recurring invoices. A template the shop sets up once for a customer it bills on a rhythm - a
 * monthly maintenance contract, a weekly delivery. Each run turns the template into a
 * real credit sale, so stock, instalments, the customer's balance and the books all move exactly as
 * they do for a sale typed at the counter.
 *
 * Nothing fires on its own: the shop presses run, or the screen runs the ones that are due when it
 * opens. A template that fails (no stock, over the credit limit) stays due, with the reason shown,
 * instead of silently skipping a month.
 */
const express = require('express');
const { fail, str, num, isDate, todayIn, addDays, logActivity, round2 } = require('../util');
const { addMonths } = require('../ledger');
const { createSale } = require('../sales-service');

const MAX_RUNS_PER_CALL = 24;

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo');

  const itemsOf = (id) => db.prepare(`SELECT ri.*, p.name, p.name_ar FROM recurring_items ri
    JOIN products p ON p.id = ri.product_id WHERE ri.recurring_id = ?`).all(id);

  const list = (businessId) => db.prepare(`SELECT r.*, c.name AS customer_name, c.phone AS customer_phone
    FROM recurring_invoices r JOIN customers c ON c.id = r.customer_id
    WHERE r.business_id = ? ORDER BY r.active DESC, r.next_run, r.id`).all(businessId);

  const shape = (row, today) => {
    const items = itemsOf(row.id);
    const subtotal = round2(items.reduce((s, i) => s + i.qty * i.unit_price, 0));
    return { ...row, items, subtotal, due: row.active === 1 && row.next_run <= today };
  };

  r.get('/recurring', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const rows = list(b).map((row) => shape(row, today));
    res.json({
      recurring: rows,
      today,
      dueCount: rows.filter((row) => row.due).length,
      activeCount: rows.filter((row) => row.active === 1).length,
    });
  });

  r.post('/recurring', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const customerId = Number(req.body?.customerId);
    if (!customerId) return fail(res, 'customer_required', { field: 'customerId' });
    const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND archived = 0').get(customerId, b);
    if (!customer) return fail(res, 'customer_not_found', { field: 'customerId' }, 404);
    const freq = req.body?.freq === 'weekly' ? 'weekly' : 'monthly';
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!rawItems.length) return fail(res, 'items_required', { field: 'items' });
    if (rawItems.length > 40) return fail(res, 'too_many_lines', { field: 'items' });
    const items = [];
    for (const raw of rawItems) {
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND archived = 0').get(Number(raw?.productId), b);
      if (!product) return fail(res, 'product_not_found', { field: 'items', params: { id: raw?.productId } }, 404);
      const qty = num(raw?.qty);
      const price = raw?.unitPrice === undefined || raw?.unitPrice === '' ? product.sale_price : num(raw?.unitPrice);
      if (!(qty > 0)) return fail(res, 'qty_invalid', { field: 'items', params: { product: product.name } }, 422);
      if (!(price >= 0)) return fail(res, 'price_invalid', { field: 'items', params: { product: product.name } }, 422);
      items.push({ productId: product.id, qty, unitPrice: round2(price) });
    }
    const today = todayIn(tzOf(b), ctx.now());
    const nextRun = isDate(req.body?.nextRun) ? req.body.nextRun : today;
    const months = Math.max(1, Math.min(60, Number(req.body?.months) || 1));
    const name = str(req.body?.name, 120) || customer.name;

    const id = db.transaction(() => {
      const row = db.prepare(`INSERT INTO recurring_invoices (business_id, customer_id, name, freq, months, next_run, note, user_id, created_at)
        VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(b, customer.id, name, freq, months, nextRun, str(req.body?.note, 300), req.user.id, new Date(ctx.now()).toISOString());
      const rid = Number(row.lastInsertRowid);
      for (const it of items) db.prepare('INSERT INTO recurring_items (recurring_id, product_id, qty, unit_price) VALUES (?,?,?,?)').run(rid, it.productId, it.qty, it.unitPrice);
      logActivity(db, b, req.user.id, 'recurring.create', 'recurring', rid, name);
      return rid;
    })();
    res.status(201).json(shape(db.prepare('SELECT * FROM recurring_invoices WHERE id = ?').get(id), today));
  });

  /** Pause or resume a template, or move its next run date. */
  r.patch('/recurring/:id', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const row = db.prepare('SELECT * FROM recurring_invoices WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!row) return fail(res, 'recurring_not_found', {}, 404);
    const active = req.body?.active === undefined ? row.active : (req.body.active ? 1 : 0);
    const nextRun = isDate(req.body?.nextRun) ? req.body.nextRun : row.next_run;
    db.prepare('UPDATE recurring_invoices SET active = ?, next_run = ? WHERE id = ?').run(active, nextRun, row.id);
    logActivity(db, b, req.user.id, 'recurring.update', 'recurring', row.id, active ? 'active' : 'paused');
    res.json(shape(db.prepare('SELECT * FROM recurring_invoices WHERE id = ?').get(row.id), todayIn(tzOf(b), ctx.now())));
  });

  /** Turn every template that is due into a sale. One failure never blocks the other templates. */
  r.post('/recurring/run', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const created = [];
    const failed = [];
    for (const row of list(b)) {
      if (row.active !== 1) continue;
      let next = row.next_run;
      let runs = 0;
      let lastDate = row.last_run;
      while (next <= today && runs < MAX_RUNS_PER_CALL) {
        const items = itemsOf(row.id).map((i) => ({ productId: i.product_id, qty: i.qty, unitPrice: i.unit_price }));
        const out = createSale(ctx, {
          businessId: b, userId: req.user.id, customerId: row.customer_id, date: next,
          items, upfront: 0, months: row.months, note: `recurring: ${row.name}`, source: 'recurring',
        });
        if (!out.ok) {
          failed.push({ recurringId: row.id, name: row.name, error: out.error });
          break;
        }
        const sale = db.prepare('SELECT code, total FROM sales WHERE id = ?').get(out.saleId);
        created.push({ recurringId: row.id, name: row.name, saleId: out.saleId, code: sale.code, total: sale.total, date: next });
        lastDate = next;
        next = row.freq === 'weekly' ? addDays(next, 7) : addMonths(next, 1);
        runs += 1;
      }
      if (runs > 0) {
        db.prepare('UPDATE recurring_invoices SET next_run = ?, last_run = ?, runs = runs + ? WHERE id = ?').run(next, lastDate, runs, row.id);
      }
    }
    res.json({ created, failed, today });
  });

  return r;
};
