'use strict';
/**
 * Credit notes. Money the shop owes a customer: a discount after the fact, a service that was not
 * delivered, a goodwill gesture. It is not a goods return (that has its own screen and
 * puts stock back), so it carries an amount rather than items.
 *
 * A credit note lands on the customer's open instalments oldest first. Whatever is left over stays
 * as credit on the account until the shop refunds it in cash.
 */
const express = require('express');
const gl = require('../gl');
const { fail, str, num, isDate, todayIn, logActivity, round2 } = require('../util');
const { allocate } = require('../ledger');
const repo = require('../repo');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo');
  const APPLIED = `COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.source_type = 'credit_note' AND a.source_id = cn.id), 0)`;

  const shape = (row) => {
    const applied = round2(row.applied_now || 0);
    const left = round2(row.total - applied - row.refunded_amount);
    return {
      ...row,
      applied,
      left: left > 0 ? left : 0,
      status: row.refunded_amount > 0 && left <= 0 ? 'refunded' : left <= 0 ? 'applied' : applied > 0 ? 'partly_applied' : 'open',
    };
  };

  r.get('/credit-notes', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const where = ['cn.business_id = ?'];
    const args = [b];
    if (req.query.customerId) { where.push('cn.customer_id = ?'); args.push(req.query.customerId); }
    const rows = db.prepare(`SELECT cn.*, c.name AS customer_name, c.phone AS customer_phone, ${APPLIED} AS applied_now,
        s.code AS sale_code
      FROM credit_notes cn JOIN customers c ON c.id = cn.customer_id
      LEFT JOIN sales s ON s.id = cn.sale_id
      WHERE ${where.join(' AND ')} ORDER BY cn.biz_date DESC, cn.id DESC LIMIT 300`).all(...args);
    const notes = rows.map(shape);
    res.json({
      creditNotes: notes,
      summary: {
        total: round2(notes.reduce((s, n) => s + n.total, 0)),
        applied: round2(notes.reduce((s, n) => s + n.applied, 0)),
        left: round2(notes.reduce((s, n) => s + n.left, 0)),
        refunded: round2(notes.reduce((s, n) => s + n.refunded_amount, 0)),
      },
    });
  });

  r.post('/credit-notes', auth.requireAuth, auth.requirePermission('money'), (req, res) => {
    const b = req.user.business_id;
    const customerId = Number(req.body?.customerId);
    if (!customerId) return fail(res, 'customer_required', { field: 'customerId' });
    const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND archived = 0').get(customerId, b);
    if (!customer) return fail(res, 'customer_not_found', { field: 'customerId' }, 404);

    const net = num(req.body?.net ?? req.body?.amount);
    if (!(net > 0)) return fail(res, 'amount_invalid', { field: 'net' });
    const rate = db.prepare('SELECT vat_rate FROM businesses WHERE id = ?').get(b)?.vat_rate || 0;
    const vat = round2(net * (rate / 100));
    const total = round2(net + vat);

    const saleId = req.body?.saleId ? Number(req.body.saleId) : null;
    if (saleId) {
      const sale = db.prepare('SELECT id, customer_id FROM sales WHERE id = ? AND business_id = ?').get(saleId, b);
      if (!sale) return fail(res, 'sale_not_found', { field: 'saleId' }, 404);
      if (sale.customer_id !== customer.id) return fail(res, 'sale_not_for_customer', { field: 'saleId' });
    }
    const date = isDate(req.body?.date) ? req.body.date : todayIn(tzOf(b), ctx.now());

    const id = db.transaction(() => {
      const seq = db.prepare('SELECT COALESCE(MAX(id),0) + 1 AS n FROM credit_notes WHERE business_id = ?').get(b).n;
      const code = `CN-${1000 + seq}`;
      const row = db.prepare(`INSERT INTO credit_notes (business_id, code, customer_id, sale_id, net, vat, total, reason, user_id, biz_date, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(b, code, customer.id, saleId, round2(net), vat, total, str(req.body?.reason, 200), req.user.id, date, new Date(ctx.now()).toISOString());
      const cid = Number(row.lastInsertRowid);
      const open = repo.installments(db, b, { customerId: customer.id, onlyOpen: true });
      const { allocations } = allocate(open, total);
      for (const a of allocations) {
        db.prepare('INSERT INTO allocations (source_type, source_id, installment_id, amount) VALUES (?,?,?,?)').run('credit_note', cid, a.installmentId, a.amount);
      }
      db.prepare('UPDATE credit_notes SET applied = ? WHERE id = ?').run(round2(allocations.reduce((s, a) => s + a.amount, 0)), cid);
      logActivity(db, b, req.user.id, 'credit_note.create', 'credit_note', cid, `${code} ${total}`);
      return cid;
    })();

    gl.postCreditNote(db, b, db.prepare('SELECT * FROM credit_notes WHERE id = ?').get(id));
    const row = db.prepare(`SELECT cn.*, c.name AS customer_name, ${APPLIED} AS applied_now FROM credit_notes cn
      JOIN customers c ON c.id = cn.customer_id WHERE cn.id = ?`).get(id);
    res.status(201).json(shape(row));
  });

  /** Pay the customer the part of the note that no instalment absorbed. */
  r.post('/credit-notes/:id/refund', auth.requireAuth, auth.requirePermission('money'), (req, res) => {
    const b = req.user.business_id;
    const cn = db.prepare(`SELECT cn.*, ${APPLIED} AS applied_now FROM credit_notes cn WHERE cn.id = ? AND cn.business_id = ?`).get(req.params.id, b);
    if (!cn) return fail(res, 'credit_note_not_found', {}, 404);
    const left = round2(cn.total - cn.applied_now - cn.refunded_amount);
    if (left <= 0) return fail(res, 'nothing_left_to_refund');
    const method = ['cash', 'bank', 'wallet', 'cheque'].includes(req.body?.method) ? req.body.method : 'cash';
    const date = isDate(req.body?.date) ? req.body.date : todayIn(tzOf(b), ctx.now());
    db.transaction(() => {
      db.prepare('UPDATE credit_notes SET refunded = 1, refunded_amount = ? WHERE id = ?').run(round2(cn.refunded_amount + left), cn.id);
      logActivity(db, b, req.user.id, 'credit_note.refund', 'credit_note', cn.id, `${left} ${method}`);
    })();
    gl.postCreditRefund(db, b, { id: cn.id, amount: left, method, date, user_id: req.user.id, code: cn.code });
    const row = db.prepare(`SELECT cn.*, c.name AS customer_name, ${APPLIED} AS applied_now FROM credit_notes cn
      JOIN customers c ON c.id = cn.customer_id WHERE cn.id = ?`).get(cn.id);
    res.json({ creditNote: shape(row), refunded: left });
  });

  return r;
};
