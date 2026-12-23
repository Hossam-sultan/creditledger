'use strict';
/**
 * The alert centre: the handful of things that need a decision today, pulled from the same records
 * the rest of the app already keeps. Every alert carries what it is about, how bad it is, the money
 * involved and where to go to act on it, so the list is a to-do and not a notification feed.
 *
 * Nothing here is stored: an alert exists while the condition behind it exists, so it cannot go
 * stale, and it cannot be dismissed while the customer is still over his limit.
 */
const express = require('express');
const { todayIn, round2 } = require('../util');
const repo = require('../repo');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo');

  r.get('/alerts', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const alerts = [];
    const push = (code, severity, fields) => alerts.push({ code, severity, ...fields });

    // Credit limits: what is over, and what is nearly there.
    for (const c of db.prepare('SELECT id, name, credit_limit FROM customers WHERE business_id = ? AND archived = 0 AND credit_limit > 0').all(b)) {
      const balance = repo.customerBalance(db, b, c.id);
      if (balance > c.credit_limit) {
        push('over_limit', 'high', { subject: c.name, amount: round2(balance - c.credit_limit), balance, limit: c.credit_limit, href: `#/customers/${c.id}` });
      } else if (balance >= c.credit_limit * 0.9 && balance > 0) {
        push('near_limit', 'low', { subject: c.name, amount: round2(c.credit_limit - balance), balance, limit: c.credit_limit, href: `#/customers/${c.id}` });
      }
    }

    // Overdue money, split by how late it is.
    const open = repo.installments(db, b, { onlyOpen: true });
    const byCustomer = new Map();
    for (const i of open) {
      if (i.dueDate >= today) continue;
      const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${i.dueDate}T00:00:00Z`)) / 86400000);
      const row = byCustomer.get(i.customerId) || { id: i.customerId, name: i.customerName, amount: 0, days: 0 };
      row.amount = round2(row.amount + i.remaining);
      row.days = Math.max(row.days, days);
      byCustomer.set(i.customerId, row);
    }
    for (const row of byCustomer.values()) {
      if (row.days > 30) push('overdue_30', 'high', { subject: row.name, amount: row.amount, days: row.days, href: `#/customers/${row.id}` });
      else if (row.days > 7) push('overdue_7', 'medium', { subject: row.name, amount: row.amount, days: row.days, href: `#/customers/${row.id}` });
    }

    // Stock.
    for (const p of db.prepare(`SELECT id, name, name_ar, stock, reorder_level FROM products
        WHERE business_id = ? AND archived = 0 AND (stock <= 0 OR (reorder_level > 0 AND stock <= reorder_level))`).all(b)) {
      const out = p.stock <= 0;
      push(out ? 'out_of_stock' : 'low_stock', out ? 'high' : 'medium', {
        subject: p.name_ar || p.name, amount: round2(p.stock), limit: round2(p.reorder_level), href: '#/products',
      });
    }

    // Recurring invoices that are due but not run.
    const due = db.prepare('SELECT id, name, next_run FROM recurring_invoices WHERE business_id = ? AND active = 1 AND next_run <= ?').all(b, today);
    if (due.length) {
      push('recurring_due', 'medium', { subject: due.map((d) => d.name).join(' · '), count: due.length, href: '#/recurring' });
    }

    // Suppliers the shop has owed money to for more than a month.
    for (const s of db.prepare(`SELECT sup.id, sup.name, MIN(p.biz_date) AS oldest,
        SUM(p.total - p.paid_amount - COALESCE((SELECT SUM(sp.amount) FROM supplier_payments sp WHERE sp.supplier_id = p.supplier_id AND sp.biz_date >= p.biz_date), 0)) AS owed
      FROM purchases p JOIN suppliers sup ON sup.id = p.supplier_id
      WHERE p.business_id = ? AND p.status = 'active' GROUP BY sup.id`).all(b)) {
      if (!(s.owed > 0)) continue;
      const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${s.oldest}T00:00:00Z`)) / 86400000);
      if (days > 30) push('supplier_due', 'medium', { subject: s.name, amount: round2(s.owed), days, href: '#/suppliers' });
    }

    // A month that is behind its target.
    const period = today.slice(0, 7);
    const target = db.prepare('SELECT * FROM targets WHERE business_id = ? AND period = ?').get(b, period);
    if (target && target.sales_target > 0) {
      const invoiced = db.prepare(`SELECT COALESCE(SUM(total),0) AS s FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`)
        .get(b, `${period}-01`, today).s;
      const dayOfMonth = Number(today.slice(8, 10));
      const daysInMonth = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();
      const expected = round2((target.sales_target / daysInMonth) * dayOfMonth);
      if (invoiced < expected) {
        push('target_behind', 'low', { subject: period, amount: round2(expected - invoiced), done: round2(invoiced), expected, href: '#/targets' });
      }
    }

    const order = { high: 0, medium: 1, low: 2 };
    alerts.sort((a, z) => (order[a.severity] - order[z.severity]) || ((z.amount || 0) - (a.amount || 0)));
    res.json({
      today,
      alerts,
      counts: {
        high: alerts.filter((a) => a.severity === 'high').length,
        medium: alerts.filter((a) => a.severity === 'medium').length,
        low: alerts.filter((a) => a.severity === 'low').length,
        total: alerts.length,
      },
    });
  });

  return r;
};
