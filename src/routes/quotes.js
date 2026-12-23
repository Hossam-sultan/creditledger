'use strict';
/**
 * Quotes. A quote is a promise about prices, so it moves no stock, no balance and no journal
 * entry. Converting it is the moment it becomes a credit sale, with the same stock and
 * credit-limit checks as any other sale.
 */
const express = require('express');
const { fail, str, num, isDate, todayIn, addDays, logActivity, round2 } = require('../util');
const { saleTotal } = require('../ledger');
const { createSale } = require('../sales-service');
const repo = require('../repo');

const OPEN_STATUSES = ['draft', 'sent', 'accepted'];

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo');

  const itemsOf = (quoteId) => db.prepare(`SELECT qi.*, p.name, p.name_ar, p.sku FROM quote_items qi
    JOIN products p ON p.id = qi.product_id WHERE qi.quote_id = ?`).all(quoteId);

  const shape = (q, today) => {
    const expired = !!q.valid_until && q.valid_until < today && OPEN_STATUSES.includes(q.status);
    return { ...q, items: itemsOf(q.id), expired, status: expired ? 'expired' : q.status };
  };

  r.get('/quotes', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const where = ['q.business_id = ?'];
    const args = [b];
    if (req.query.customerId) { where.push('q.customer_id = ?'); args.push(req.query.customerId); }
    if (req.query.status && ['draft', 'sent', 'accepted', 'rejected', 'invoiced'].includes(req.query.status)) {
      where.push('q.status = ?'); args.push(req.query.status);
    }
    const today = todayIn(tzOf(b), ctx.now());
    const rows = db.prepare(`SELECT q.*, c.name AS customer_name, c.phone AS customer_phone
      FROM quotes q JOIN customers c ON c.id = q.customer_id
      WHERE ${where.join(' AND ')} ORDER BY q.biz_date DESC, q.id DESC LIMIT 300`).all(...args);
    const quotes = rows.map((q) => ({ ...shape(q, today), items: undefined }));
    res.json({
      quotes,
      summary: {
        open: round2(quotes.filter((q) => ['draft', 'sent'].includes(q.status)).reduce((s, q) => s + q.total, 0)),
        accepted: round2(quotes.filter((q) => q.status === 'accepted').reduce((s, q) => s + q.total, 0)),
        invoiced: round2(quotes.filter((q) => q.status === 'invoiced').reduce((s, q) => s + q.total, 0)),
        expired: round2(quotes.filter((q) => q.status === 'expired').reduce((s, q) => s + q.total, 0)),
        count: quotes.length,
      },
    });
  });

  r.get('/quotes/:id', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const q = db.prepare(`SELECT q.*, c.name AS customer_name, c.phone AS customer_phone FROM quotes q
      JOIN customers c ON c.id = q.customer_id WHERE q.id = ? AND q.business_id = ?`).get(req.params.id, b);
    if (!q) return fail(res, 'quote_not_found', {}, 404);
    res.json(shape(q, todayIn(tzOf(b), ctx.now())));
  });

  r.post('/quotes', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const customerId = Number(req.body?.customerId);
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!customerId) return fail(res, 'customer_required', { field: 'customerId' });
    if (!rawItems.length) return fail(res, 'items_required', { field: 'items' });
    if (rawItems.length > 40) return fail(res, 'too_many_lines', { field: 'items' });
    const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND archived = 0').get(customerId, b);
    if (!customer) return fail(res, 'customer_not_found', { field: 'customerId' }, 404);

    const items = [];
    const errors = [];
    for (const raw of rawItems) {
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND archived = 0').get(Number(raw?.productId), b);
      if (!product) { errors.push({ code: 'product_not_found', field: 'items', params: { id: raw?.productId } }); continue; }
      const qty = num(raw?.qty);
      const price = raw?.unitPrice === undefined || raw?.unitPrice === '' ? product.sale_price : num(raw?.unitPrice);
      if (!(qty > 0)) { errors.push({ code: 'qty_invalid', field: 'items', params: { product: product.name } }); continue; }
      if (!(price >= 0)) { errors.push({ code: 'price_invalid', field: 'items', params: { product: product.name } }); continue; }
      items.push({ productId: product.id, qty, unitPrice: round2(price) });
    }
    if (errors.length) return res.status(422).json({ error: errors[0], errors });

    const today = todayIn(tzOf(b), ctx.now());
    const date = isDate(req.body?.date) ? req.body.date : today;
    const validUntil = isDate(req.body?.validUntil) ? req.body.validUntil : addDays(date, 14);
    if (validUntil < date) return fail(res, 'valid_until_before_date', { field: 'validUntil' });
    const subtotal = saleTotal(items);
    const rate = db.prepare('SELECT vat_rate FROM businesses WHERE id = ?').get(b)?.vat_rate || 0;
    const vat = round2(subtotal * (rate / 100));
    const total = round2(subtotal + vat);

    const id = db.transaction(() => {
      const seq = db.prepare('SELECT COALESCE(MAX(id),0) + 1 AS n FROM quotes WHERE business_id = ?').get(b).n;
      const code = `QT-${1000 + seq}`;
      const q = db.prepare(`INSERT INTO quotes (business_id, code, customer_id, status, valid_until, subtotal, vat, total, note, user_id, biz_date, created_at)
        VALUES (?,?,?,'draft',?,?,?,?,?,?,?,?)`)
        .run(b, code, customer.id, validUntil, subtotal, vat, total, str(req.body?.note, 300), req.user.id, date, new Date(ctx.now()).toISOString());
      const qid = Number(q.lastInsertRowid);
      for (const it of items) db.prepare('INSERT INTO quote_items (quote_id, product_id, qty, unit_price) VALUES (?,?,?,?)').run(qid, it.productId, it.qty, it.unitPrice);
      logActivity(db, b, req.user.id, 'quote.create', 'quote', qid, `${code} ${total}`);
      return qid;
    })();

    const q = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);
    res.status(201).json(shape(q, today));
  });

  r.post('/quotes/:id/status', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const q = db.prepare('SELECT * FROM quotes WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!q) return fail(res, 'quote_not_found', {}, 404);
    if (q.status === 'invoiced') return fail(res, 'quote_already_invoiced');
    const next = String(req.body?.status || '');
    if (!['draft', 'sent', 'accepted', 'rejected'].includes(next)) return fail(res, 'status_invalid', { field: 'status' });
    db.prepare('UPDATE quotes SET status = ? WHERE id = ?').run(next, q.id);
    logActivity(db, b, req.user.id, 'quote.status', 'quote', q.id, next);
    res.json(shape(db.prepare('SELECT * FROM quotes WHERE id = ?').get(q.id), todayIn(tzOf(b), ctx.now())));
  });

  /** Turn an accepted quote into a real credit sale: stock leaves, instalments start, the books post. */
  r.post('/quotes/:id/convert', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const q = db.prepare('SELECT * FROM quotes WHERE id = ? AND business_id = ?').get(req.params.id, b);
    if (!q) return fail(res, 'quote_not_found', {}, 404);
    if (q.status === 'invoiced') return fail(res, 'quote_already_invoiced');
    if (q.status === 'rejected') return fail(res, 'quote_rejected');
    const items = db.prepare('SELECT product_id, qty, unit_price FROM quote_items WHERE quote_id = ?').all(q.id)
      .map((i) => ({ productId: i.product_id, qty: i.qty, unitPrice: i.unit_price }));
    const out = createSale(ctx, {
      businessId: b, userId: req.user.id, customerId: q.customer_id,
      date: isDate(req.body?.date) ? req.body.date : todayIn(tzOf(b), ctx.now()),
      items, upfront: req.body?.paidUpfront, months: req.body?.months,
      note: `quote ${q.code}`, warehouseId: req.body?.warehouseId, source: 'quote',
    });
    if (!out.ok) return res.status(out.status).json({ error: out.error, ...(out.errors ? { errors: out.errors } : {}) });
    db.transaction(() => {
      db.prepare("UPDATE quotes SET status = 'invoiced', sale_id = ? WHERE id = ?").run(out.saleId, q.id);
      logActivity(db, b, req.user.id, 'quote.convert', 'quote', q.id, `sale ${out.saleId}`);
    })();
    res.status(201).json({ quote: shape(db.prepare('SELECT * FROM quotes WHERE id = ?').get(q.id), todayIn(tzOf(b), ctx.now())), sale: repo.saleDetail(db, b, out.saleId) });
  });

  return r;
};
