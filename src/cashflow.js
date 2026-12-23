'use strict';
/**
 * Cash flow projection. An owner does not trust a closing balance he cannot take apart, so every
 * figure this module returns carries the instalments that produced it and the reason each one was
 * counted or left out. No database here: the caller passes the instalments and the payables, which
 * keeps the arithmetic testable on its own.
 *
 * Rules:
 *   opening cash      cash and bank balances from the books, today
 *   counted           an instalment that is due inside the horizon and not flagged unlikely
 *   unlikely          more than 30 days late already, or a customer who has missed more than 40% of
 *                     the dates he has had (and has at least two settled instalments to judge on)
 *   payables          what is still owed to suppliers, taken in the week its purchase fell due
 *   closing           opening + counted inflows - payables, week by week
 */
const { round2 } = require('./ledger');
const { addDays } = require('./util');

const LATE_LIMIT_DAYS = 30;
const ON_TIME_FLOOR = 0.6;
const MIN_HISTORY = 2;

function dayDiff(from, to) {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** Why an instalment is or is not counted. Returns null when it counts. */
function exclusionReason(row) {
  if (!(row.remaining > 0)) return { code: 'settled' };
  if ((row.daysLate || 0) > LATE_LIMIT_DAYS) return { code: 'long_overdue', params: { days: row.daysLate } };
  if (row.settledCount >= MIN_HISTORY && (row.onTimeRate ?? 1) < ON_TIME_FLOOR) {
    return { code: 'poor_history', params: { onTime: Math.round((row.onTimeRate || 0) * 100), settled: row.settledCount } };
  }
  return null;
}

function computeCashflow({ openingCash = 0, instalments = [], payables = [], today, weeks = 4 }) {
  const start = today;
  const horizonDays = Math.max(1, weeks) * 7;
  const lastDate = addDays(start, horizonDays - 1);
  const buckets = [];
  for (let w = 0; w < weeks; w++) {
    const from = addDays(start, w * 7);
    buckets.push({ index: w, from, to: addDays(start, w * 7 + 6), inflow: 0, payables: 0, closing: 0, counted: [], excluded: [], payable: [] });
  }

  const late = [];
  let expectedIn = 0;
  let unlikelyIn = 0;
  let beyondHorizon = 0;
  for (const row of instalments) {
    if (!(row.remaining > 0)) continue;
    const daysLate = row.daysLate ?? (row.dueDate < start ? dayDiff(row.dueDate, start) : 0);
    const line = {
      saleCode: row.saleCode, customerName: row.customerName, dueDate: row.dueDate,
      amount: round2(row.remaining), daysLate,
    };
    const reason = exclusionReason({ ...row, daysLate });
    if (reason) {
      unlikelyIn = round2(unlikelyIn + line.amount);
      late.push({ ...line, reason });
      const overdueBucket = buckets[0];
      overdueBucket.excluded.push({ ...line, reason });
      continue;
    }
    // An instalment already overdue but inside the grace window is expected in the first week.
    const when = row.dueDate < start ? start : row.dueDate;
    const bucket = buckets.find((b) => when >= b.from && when <= b.to);
    if (!bucket) { beyondHorizon = round2(beyondHorizon + line.amount); continue; }
    bucket.counted.push(line);
    bucket.inflow = round2(bucket.inflow + line.amount);
    expectedIn = round2(expectedIn + line.amount);
  }

  let payableTotal = 0;
  for (const p of payables) {
    if (!(p.amount > 0)) continue;
    const when = p.dueDate && p.dueDate > start ? p.dueDate : start;
    const bucket = buckets.find((b) => when >= b.from && when <= b.to) || buckets[0];
    bucket.payable.push({ supplierName: p.supplierName, code: p.code, amount: round2(p.amount), dueDate: p.dueDate || start });
    bucket.payables = round2(bucket.payables + p.amount);
    payableTotal = round2(payableTotal + p.amount);
  }

  let running = round2(openingCash);
  for (const b of buckets) {
    b.closing = round2(running + b.inflow - b.payables);
    running = b.closing;
  }

  return {
    today: start,
    horizon: { weeks, from: start, to: lastDate },
    openingCash: round2(openingCash),
    weeks: buckets,
    totals: {
      expectedIn,
      unlikelyIn,
      beyondHorizon,
      payables: payableTotal,
      closing: round2(openingCash + expectedIn - payableTotal),
    },
    // Everything the owner needs to check the arithmetic himself.
    arithmetic: {
      lastInstalmentDate: buckets.flatMap((b) => b.counted).reduce((max, r) => (r.dueDate > max ? r.dueDate : max), ''),
      countedCount: buckets.reduce((n, b) => n + b.counted.length, 0),
      excluded: late,
      // Counted + unlikely + beyond the window = everything the customers still owe. If those three
      // do not add up to the receivables figure, something is missing from the picture.
      beyondHorizon,
      lateLimitDays: LATE_LIMIT_DAYS,
      onTimeFloorPct: Math.round(ON_TIME_FLOOR * 100),
    },
  };
}

module.exports = { computeCashflow, exclusionReason, LATE_LIMIT_DAYS, ON_TIME_FLOOR };
