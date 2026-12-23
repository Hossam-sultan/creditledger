'use strict';
/**
 * The books: chart of accounts, journal, trial balance, P&L and balance sheet.
 *
 * These read the double-entry journal that `src/gl.js` keeps alongside the shop's own records. They
 * are read-only except for the catch-up button, which posts anything a direct database edit left
 * behind.
 */
const express = require('express');
const { fail, isDate, todayIn, round2 } = require('../util');
const gl = require('../gl');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';
  const today = (b) => todayIn(tzOf(b), ctx.now());
  const yearStart = (d) => `${d.slice(0, 4)}-01-01`;

  r.get('/books/accounts', auth.requireAuth, auth.requirePermission('read'), (req, res) => {
    const b = req.user.business_id;
    gl.ensureChart(db, b);
    const accounts = db.prepare('SELECT id, code, name, name_ar, type FROM accounts WHERE business_id = ? AND archived = 0 ORDER BY code').all(b);
    res.json({ accounts });
  });

  r.get('/books/trial-balance', auth.requireAuth, auth.requirePermission('read'), (req, res) => {
    const b = req.user.business_id;
    const asOf = isDate(req.query.asOf) ? req.query.asOf : today(b);
    res.json(gl.trialBalance(db, b, asOf));
  });

  r.get('/books/pnl', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const to = isDate(req.query.to) ? req.query.to : today(b);
    const from = isDate(req.query.from) ? req.query.from : yearStart(to);
    res.json(gl.profitAndLoss(db, b, from, to));
  });

  r.get('/books/balance-sheet', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const asOf = isDate(req.query.asOf) ? req.query.asOf : today(b);
    res.json(gl.balanceSheet(db, b, asOf));
  });

  r.get('/books/journal', auth.requireAuth, auth.requirePermission('read'), (req, res) => {
    const b = req.user.business_id;
    const to = isDate(req.query.to) ? req.query.to : today(b);
    const from = isDate(req.query.from) ? req.query.from : yearStart(to);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    res.json({ from, to, entries: gl.journal(db, b, { from, to, limit }) });
  });

  /**
   * Opening balances: the money and stock the shop already had on day one, against the owner's
   * capital. Posted once - a second attempt is refused rather than doubling the capital.
   */
  r.get('/books/opening', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const entry = db.prepare("SELECT * FROM journal_entries WHERE business_id = ? AND ref_type = 'opening'").get(b);
    if (!entry) return res.json({ posted: false });
    const lines = db.prepare(`SELECT a.code, l.debit, l.credit FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.entry_id = ?`).all(entry.id);
    const sum = (code, side) => lines.filter((l) => l.code === code).reduce((s, l) => s + l[side], 0);
    res.json({ posted: true, date: entry.biz_date, cash: sum('1000', 'debit'), stock: sum('1200', 'debit'), capital: sum('3000', 'credit') });
  });

  r.post('/books/opening', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const cash = round2(Number(req.body?.cash) || 0);
    const stock = round2(Number(req.body?.stock) || 0);
    const date = isDate(req.body?.date) ? req.body.date : today(b);
    if (cash < 0 || stock < 0) return fail(res, 'amount_invalid', { field: 'cash' });
    if (cash + stock <= 0) return fail(res, 'opening_empty', {}, 422);
    if (db.prepare("SELECT 1 FROM journal_entries WHERE business_id = ? AND ref_type = 'opening'").get(b)) {
      return fail(res, 'opening_already_posted', {}, 409);
    }
    const lines = [];
    if (cash > 0) lines.push({ code: '1000', debit: cash, memo: 'Opening cash' });
    if (stock > 0) lines.push({ code: '1200', debit: stock, memo: 'Opening stock' });
    lines.push({ code: '3000', credit: round2(cash + stock), memo: 'Opening capital' });
    const result = gl.post(db, b, { refType: 'opening', refId: 1, date, memo: 'Opening balances', userId: req.user.id, lines });
    res.status(201).json({ posted: result.posted, entryId: result.entryId });
  });

  /** Post anything missing: for books written before the journal existed, or after a direct edit. */
  r.post('/books/catch-up', auth.requireAuth, auth.requirePermission('settings'), (req, res) => {
    const b = req.user.business_id;
    const posted = gl.catchUp(db, b);
    res.json({ posted });
  });

  return r;
};
