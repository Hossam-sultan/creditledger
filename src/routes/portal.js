'use strict';
/** The customer's own view: his balance, his instalments, his statement. Read-only. */
const express = require('express');
const { fail, round2 } = require('../util');
const repo = require('../repo');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();

  r.get('/portal/me', auth.requireAuth, auth.requirePermission('portal'), (req, res) => {
    const b = req.user.business_id;
    const customerId = req.user.customer_id;
    if (!customerId) return fail(res, 'not_a_customer', {}, 403);
    const summary = repo.customerSummary(db, b, customerId);
    if (!summary) return fail(res, 'customer_not_found', {}, 404);
    const inst = repo.installments(db, b, { customerId });
    const sales = db.prepare(`SELECT id, code, total, paid_upfront, financed, months, biz_date FROM sales
      WHERE business_id = ? AND customer_id = ? AND status = 'active' ORDER BY biz_date DESC`).all(b, customerId);
    const payments = db.prepare(`SELECT id, amount, method, paid_at FROM payments WHERE business_id = ? AND customer_id = ?
      ORDER BY paid_at DESC LIMIT 50`).all(b, customerId);
    const business = db.prepare('SELECT name, phone, address, currency FROM businesses WHERE id = ?').get(b);
    res.json({ customer: summary.customer, summary, installments: inst, sales, payments, business });
  });

  /** The supplier's own view: what we bought, what we still owe, what we paid. Read-only. */
  r.get('/vendor/me', auth.requireAuth, auth.requirePermission('portal'), (req, res) => {
    const b = req.user.business_id;
    const supplierId = req.user.supplier_id;
    if (!supplierId) return fail(res, 'not_a_supplier', {}, 403);
    const supplier = db.prepare('SELECT id, name, phone FROM suppliers WHERE id = ? AND business_id = ?').get(supplierId, b);
    if (!supplier) return fail(res, 'supplier_not_found', {}, 404);
    const purchases = db.prepare(`SELECT id, code, total, paid_amount, biz_date, status FROM purchases
      WHERE business_id = ? AND supplier_id = ? ORDER BY biz_date DESC LIMIT 100`).all(b, supplierId)
      .map((p) => ({ ...p, due: round2(p.total - p.paid_amount) }));
    const payments = db.prepare(`SELECT id, amount, method, paid_at FROM supplier_payments
      WHERE business_id = ? AND supplier_id = ? ORDER BY paid_at DESC LIMIT 100`).all(b, supplierId);
    const business = db.prepare('SELECT name, phone, address, currency FROM businesses WHERE id = ?').get(b);
    const owed = round2(purchases.reduce((s, p) => s + Math.max(0, p.due), 0));
    const bought = round2(purchases.reduce((s, p) => s + p.total, 0));
    const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
    res.json({ supplier, business, purchases, payments, summary: { owed, bought, paid } });
  });

  return r;
};
