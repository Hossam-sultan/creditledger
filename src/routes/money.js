'use strict';
const express = require('express');
const gl = require('../gl');
const { fail, str, num, isDate, todayIn, logActivity, round2 } = require('../util');
const { allocate } = require('../ledger');
const repo = require('../repo');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo');

  r.get('/payments', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const where = ['p.business_id = ?'];
    const args = [b];
    if (req.query.customerId) { where.push('p.customer_id = ?'); args.push(req.query.customerId); }
    if (isDate(req.query.from)) { where.push('p.biz_date >= ?'); args.push(req.query.from); }
    if (isDate(req.query.to)) { where.push('p.biz_date <= ?'); args.push(req.query.to); }
    const rows = db.prepare(`SELECT p.*, c.name AS customer_name, u.name AS user_name FROM payments p
      JOIN customers c ON c.id = p.customer_id LEFT JOIN users u ON u.id = p.user_id
      WHERE ${where.join(' AND ')} ORDER BY p.paid_at DESC, p.id DESC LIMIT 500`).all(...args);
    res.json({ payments: rows });
  });

  r.post('/payments', auth.requireAuth, auth.requirePermission('money'), (req, res) => {
    const b = req.user.business_id;
    const customerId = Number(req.body?.customerId);
    const amount = num(req.body?.amount);
    const method = ['cash', 'bank', 'wallet', 'cheque'].includes(req.body?.method) ? req.body.method : 'cash';
    const note = str(req.body?.note, 300);
    const tz = tzOf(b);
    const paidAt = isDate(req.body?.paidAt) ? req.body.paidAt : todayIn(tz, ctx.now());
    if (!customerId) return fail(res, 'customer_required', { field: 'customerId' });
    if (!(amount > 0)) return fail(res, 'amount_invalid', { field: 'amount' });
    const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(customerId, b);
    if (!customer) return fail(res, 'customer_not_found', {}, 404);
    const balance = repo.customerBalance(db, b, customer.id);
    if (amount > round2(balance)) return fail(res, 'payment_exceeds_balance', { field: 'amount', params: { balance } }, 422);

    const id = db.transaction(() => {
      const p = db.prepare('INSERT INTO payments (business_id, customer_id, amount, method, paid_at, note, user_id, biz_date, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(b, customer.id, round2(amount), method, paidAt, note, req.user.id, paidAt, new Date(ctx.now()).toISOString());
      const pid = Number(p.lastInsertRowid);
      const open = repo.installments(db, b, { customerId: customer.id, onlyOpen: true });
      for (const a of allocate(open, amount).allocations) {
        db.prepare('INSERT INTO allocations (source_type, source_id, installment_id, amount) VALUES (?,?,?,?)').run('payment', pid, a.installmentId, a.amount);
      }
      logActivity(db, b, req.user.id, 'payment.create', 'payment', pid, `${customer.name} ${amount}`);
      return pid;
    })();
    gl.postPayment(db, b, db.prepare('SELECT * FROM payments WHERE id = ?').get(id));
    res.status(201).json({ payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(id), balance: repo.customerBalance(db, b, customer.id) });
  });

  r.get('/expenses', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const where = ['business_id = ?'];
    const args = [b];
    if (isDate(req.query.from)) { where.push('biz_date >= ?'); args.push(req.query.from); }
    if (isDate(req.query.to)) { where.push('biz_date <= ?'); args.push(req.query.to); }
    const rows = db.prepare(`SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id
      WHERE ${where.join(' AND ')} ORDER BY biz_date DESC, id DESC LIMIT 500`).all(...args);
    res.json({ expenses: rows });
  });

  r.post('/expenses', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const amount = num(req.body?.amount);
    const category = str(req.body?.category, 40) || 'other';
    const note = str(req.body?.note, 300);
    const tz = tzOf(b);
    const paidAt = isDate(req.body?.paidAt) ? req.body.paidAt : todayIn(tz, ctx.now());
    if (!(amount > 0)) return fail(res, 'amount_invalid', { field: 'amount' });
    const e = db.prepare('INSERT INTO expenses (business_id, category, amount, paid_at, note, user_id, biz_date) VALUES (?,?,?,?,?,?,?)')
      .run(b, category, round2(amount), paidAt, note, req.user.id, paidAt);
    logActivity(db, b, req.user.id, 'expense.create', 'expense', e.lastInsertRowid, `${category} ${amount}`);
    gl.postExpense(db, b, db.prepare('SELECT * FROM expenses WHERE id = ?').get(e.lastInsertRowid));
    res.status(201).json({ expense: db.prepare('SELECT * FROM expenses WHERE id = ?').get(e.lastInsertRowid) });
  });

  return r;
};
