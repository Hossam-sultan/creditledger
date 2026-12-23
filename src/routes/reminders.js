'use strict';
/**
 * Payment reminders.
 *
 * There is no email or SMS provider in the product on purpose: nothing paid, nothing that needs an
 * account. What a shop actually uses is WhatsApp. So this screen builds the message, opens WhatsApp
 * on the shop's own phone with the number and the words ready, and records that it was sent - so the
 * shop can see who was reminded and when, instead of remembering it.
 */
const express = require('express');
const { fail, num, str, isDate, todayIn, logActivity, round2 } = require('../util');

const TEMPLATE = {
  ar: {
    before: (c, b, amount, due) => `أهلاً ${c}، تذكير ودّي من ${b}: عليكم ${amount} ج.م مستحقة في ${due}. شكراً لتعاملكم معنا.`,
    due: (c, b, amount, due) => `أهلاً ${c}، من ${b}: القسط المستحق النهاردة ${amount} ج.م (استحقاق ${due}). شكراً.`,
    late: (c, b, amount, due, days) => `أهلاً ${c}، من ${b}: عليكم ${amount} ج.م متأخرة ${days} يوم عن تاريخ ${due}. نرجو السداد في أقرب وقت.`,
  },
  en: {
    before: (c, b, amount, due) => `Hello ${c}, a reminder from ${b}: ${amount} EGP is due on ${due}. Thank you.`,
    due: (c, b, amount, due) => `Hello ${c}, from ${b}: ${amount} EGP is due today (${due}). Thank you.`,
    late: (c, b, amount, due, days) => `Hello ${c}, from ${b}: ${amount} EGP is ${days} days past its due date of ${due}. Please settle when you can.`,
  },
};

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';
  const money = (n) => round2(n).toFixed(2);

  /** Who needs a nudge today: anything overdue, due today, or due inside the warning window. */
  r.get('/reminders/queue', auth.requireAuth, auth.requirePermission('read'), (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const days = Math.min(60, Math.max(0, Number(req.query.days) || 7));
    const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(b);
    const lang = req.query.lang === 'en' ? 'en' : 'ar';
    const rows = db.prepare(`
      SELECT i.id AS installmentId, i.due_date AS dueDate, i.amount, i.fee,
             s.code AS saleCode, c.id AS customerId, c.name AS customerName, c.phone,
             COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.installment_id = i.id), 0) AS paid
      FROM installments i
      JOIN sales s ON s.id = i.sale_id AND s.status = 'active'
      JOIN customers c ON c.id = s.customer_id
      WHERE s.business_id = ?
      ORDER BY i.due_date, i.no`).all(b)
      .map((x) => ({ ...x, remaining: round2(x.amount + x.fee - x.paid), daysLate: Math.floor((Date.parse(today) - Date.parse(x.dueDate)) / 86400000) }))
      .filter((x) => x.remaining > 0.004 && x.daysLate >= -days);
    const queue = rows.map((x) => {
      const kind = x.daysLate > 0 ? 'late' : x.daysLate === 0 ? 'due' : 'before';
      const body = kind === 'late'
        ? TEMPLATE[lang].late(x.customerName, biz.name, money(x.remaining), x.dueDate, x.daysLate)
        : kind === 'due'
          ? TEMPLATE[lang].due(x.customerName, biz.name, money(x.remaining), x.dueDate)
          : TEMPLATE[lang].before(x.customerName, biz.name, money(x.remaining), x.dueDate);
      return { ...x, kind, body };
    });
    const sent = db.prepare(`SELECT r.*, c.name AS customer_name FROM reminders r JOIN customers c ON c.id = r.customer_id
      WHERE r.business_id = ? ORDER BY r.id DESC LIMIT 50`).all(b);
    res.json({ today, days, queue, sent });
  });

  /** Record that a reminder went out, so the shop does not have to remember it. */
  r.post('/reminders/log', auth.requireAuth, auth.requirePermission('write'), (req, res) => {
    const b = req.user.business_id;
    const customerId = Number(req.body?.customerId);
    const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(customerId, b);
    if (!customer) return fail(res, 'customer_not_found', { field: 'customerId' }, 404);
    const body = str(req.body?.body, 600);
    if (!body) return fail(res, 'body_required', { field: 'body' });
    const kind = ['before', 'due', 'late'].includes(req.body?.kind) ? req.body.kind : 'late';
    const ins = db.prepare(`INSERT INTO reminders (business_id, customer_id, channel, kind, body, amount, due_date, user_id)
      VALUES (?,?,?,?,?,?,?,?)`).run(b, customerId, 'whatsapp', kind, body, round2(num(req.body?.amount)), str(req.body?.dueDate, 10), req.user.id);
    logActivity(db, b, req.user.id, 'reminder.sent', 'customer', customerId, customer.name);
    res.status(201).json({ reminder: db.prepare('SELECT * FROM reminders WHERE id = ?').get(ins.lastInsertRowid) });
  });

  return r;
};
