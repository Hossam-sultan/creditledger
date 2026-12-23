'use strict';
/**
 * Targets. One number per month for sales and one for collections, with the arithmetic that makes a
 * target useful: how much of it is done, how much of the month is gone, what has to happen each
 * remaining day to land it, and where it would land if the current pace holds.
 */
const express = require('express');
const { fail, num, str, isDate, todayIn, addDays, monthStart, logActivity, round2 } = require('../util');

const PERIOD_RE = /^\d{4}-\d{2}$/;

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => (db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo');

  const monthEnd = (period) => {
    const [y, m] = period.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  };

  const actuals = (b, period) => {
    const from = `${period}-01`;
    const to = monthEnd(period);
    const sales = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM sales
      WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`).get(b, from, to);
    const collected = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE business_id = ? AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    const upfront = db.prepare(`SELECT COALESCE(SUM(paid_upfront),0) AS s FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    return { from, to, invoiced: round2(sales.total), invoices: sales.n, collected: round2(collected + upfront) };
  };

  const shape = (b, period, today) => {
    const target = db.prepare('SELECT * FROM targets WHERE business_id = ? AND period = ?').get(b, period) || null;
    const act = actuals(b, period);
    const isCurrent = today >= act.from && today <= act.to;
    const daysInMonth = Number(act.to.slice(8, 10));
    const dayOfMonth = isCurrent ? Number(today.slice(8, 10)) : (today > act.to ? daysInMonth : 0);
    const daysLeft = isCurrent ? daysInMonth - dayOfMonth : 0;
    const salesTarget = target ? target.sales_target : 0;
    const collectionTarget = target ? target.collection_target : 0;
    const pct = (done, goal) => (goal > 0 ? round2((done / goal) * 100) : null);
    // Pace: what the month would land on if the rest of it looked like what has happened so far.
    const pace = (done) => (dayOfMonth > 0 ? round2((done / dayOfMonth) * daysInMonth) : 0);
    const neededPerDay = (done, goal) => (daysLeft > 0 && goal > done ? round2((goal - done) / daysLeft) : 0);
    return {
      period,
      hasTarget: !!target,
      note: target ? target.note : '',
      salesTarget: round2(salesTarget),
      collectionTarget: round2(collectionTarget),
      invoiced: act.invoiced,
      invoices: act.invoices,
      collected: act.collected,
      salesPct: pct(act.invoiced, salesTarget),
      collectionPct: pct(act.collected, collectionTarget),
      salesProjection: pace(act.invoiced),
      collectionProjection: pace(act.collected),
      salesPerDayNeeded: neededPerDay(act.invoiced, salesTarget),
      collectionPerDayNeeded: neededPerDay(act.collected, collectionTarget),
      daysInMonth,
      dayOfMonth,
      daysLeft,
      // Where the month should be by today if the target were being met evenly.
      expectedToDate: salesTarget > 0 && daysInMonth > 0 ? round2((salesTarget / daysInMonth) * dayOfMonth) : 0,
      onTrack: salesTarget > 0 ? act.invoiced >= round2((salesTarget / daysInMonth) * dayOfMonth) : null,
    };
  };

  r.get('/targets', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const period = PERIOD_RE.test(String(req.query.month || '')) ? String(req.query.month) : today.slice(0, 7);
    const months = Math.max(1, Math.min(24, Number(req.query.months) || 6));
    const history = [];
    let cursor = monthStart(today).slice(0, 7);
    for (let i = 0; i < months; i++) {
      history.unshift(shape(b, cursor, today));
      const [y, m] = cursor.split('-').map(Number);
      const prev = new Date(Date.UTC(y, m - 2, 1));
      cursor = prev.toISOString().slice(0, 7);
    }
    res.json({ month: shape(b, period, today), history, today });
  });

  r.post('/targets', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const period = PERIOD_RE.test(String(req.body?.period || '')) ? String(req.body.period) : today.slice(0, 7);
    const salesTarget = req.body?.salesTarget === undefined ? 0 : num(req.body.salesTarget);
    const collectionTarget = req.body?.collectionTarget === undefined ? 0 : num(req.body.collectionTarget);
    if (!(salesTarget >= 0) || !(collectionTarget >= 0)) return fail(res, 'target_invalid', { field: 'salesTarget' });
    db.prepare(`INSERT INTO targets (business_id, period, sales_target, collection_target, note) VALUES (?,?,?,?,?)
      ON CONFLICT (business_id, period) DO UPDATE SET sales_target = excluded.sales_target,
        collection_target = excluded.collection_target, note = excluded.note`)
      .run(b, period, round2(salesTarget), round2(collectionTarget), str(req.body?.note, 200));
    logActivity(db, b, req.user.id, 'target.set', 'target', null, `${period} ${salesTarget}/${collectionTarget}`);
    res.json({ month: shape(b, period, today) });
  });

  return r;
};
