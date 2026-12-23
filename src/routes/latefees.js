'use strict';
/**
 * Late fees, applied on purpose rather than automatically.
 *
 * The business sets a policy (nothing, a flat amount, or a percentage of the instalment, with a
 * grace period). Nothing is charged until a manager presses Apply: the fee is written onto the
 * instalment with the date it was applied, so the customer's balance changes once, visibly, and
 * can be explained. An instalment is never charged twice.
 */
const express = require('express');
const { fail, num, isDate, todayIn, logActivity, round2 } = require('../util');
const repo = require('../repo');
const gl = require('../gl');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';

  r.get('/late-fees/preview', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const policy = db.prepare('SELECT late_fee_type, late_fee_value, late_fee_grace_days FROM businesses WHERE id = ?').get(b);
    if (policy.late_fee_type === 'none' || !(policy.late_fee_value > 0)) return res.json({ policy, today, rows: [], total: 0 });
    const rows = repo.installments(db, b, { onlyOpen: true })
      .map((i) => ({ ...i, daysLate: Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000) }))
      .filter((i) => i.daysLate > policy.late_fee_grace_days && i.fee === 0)
      .map((i) => ({
        ...i,
        fee: policy.late_fee_type === 'flat' ? round2(policy.late_fee_value) : round2((i.amount * policy.late_fee_value) / 100),
      }));
    res.json({ policy, today, rows, total: round2(rows.reduce((s, x) => s + x.fee, 0)) });
  });

  r.post('/late-fees/apply', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.body?.asOf) ? req.body.asOf : todayIn(tzOf(b), ctx.now());
    const policy = db.prepare('SELECT late_fee_type, late_fee_value, late_fee_grace_days FROM businesses WHERE id = ?').get(b);
    if (policy.late_fee_type === 'none' || !(policy.late_fee_value > 0)) return fail(res, 'late_fee_policy_missing', {}, 422);

    const candidates = repo.installments(db, b, { onlyOpen: true })
      .map((i) => ({ ...i, daysLate: Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000) }))
      .filter((i) => i.daysLate > policy.late_fee_grace_days && i.fee === 0);
    if (!candidates.length) return res.json({ applied: 0, total: 0 });

    const total = db.transaction(() => {
      let sum = 0;
      for (const i of candidates) {
        const fee = policy.late_fee_type === 'flat' ? round2(policy.late_fee_value) : round2((i.amount * policy.late_fee_value) / 100);
        if (!(fee > 0)) continue;
        db.prepare('UPDATE installments SET fee = ?, fee_applied_at = ? WHERE id = ?').run(fee, new Date(ctx.now()).toISOString(), i.id);
        sum = round2(sum + fee);
      }
      for (const i of candidates) gl.postFee(db, b, db.prepare('SELECT * FROM installments WHERE id = ?').get(i.id));
      logActivity(db, b, req.user.id, 'late_fees.apply', 'business', b, `${candidates.length} instalments, ${sum}`);
      return sum;
    })();
    res.json({ applied: candidates.length, total });
  });

  return r;
};
