'use strict';
/** The cash flow projection, tested on its own arithmetic before any database is involved. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeCashflow } = require('../src/cashflow');

const base = { today: '2026-12-23', openingCash: 10000, weeks: 4 };

test('cashflow: counted, unlikely and beyond the window add up to what is owed', () => {
  const out = computeCashflow({
    ...base,
    instalments: [
      { saleCode: 'A', customerName: 'A', dueDate: '2026-12-25', remaining: 1000, daysLate: 0, settledCount: 3, onTimeRate: 1 },
      { saleCode: 'B', customerName: 'B', dueDate: '2026-11-01', remaining: 500, daysLate: 52, settledCount: 3, onTimeRate: 1 },
      { saleCode: 'C', customerName: 'C', dueDate: '2027-06-01', remaining: 300, daysLate: 0, settledCount: 3, onTimeRate: 1 },
    ],
  });
  const sum = out.totals.expectedIn + out.totals.unlikelyIn + out.totals.beyondHorizon;
  assert.equal(sum, 1800, 'every pound owed is accounted for');
});

test('cashflow: instalments land in the week they are due', () => {
  const out = computeCashflow({
    ...base,
    instalments: [
      { saleCode: 'CR-1', customerName: 'A', dueDate: '2026-12-25', remaining: 1000, daysLate: 0, settledCount: 3, onTimeRate: 1 },
      { saleCode: 'CR-2', customerName: 'B', dueDate: '2027-01-05', remaining: 2000, daysLate: 0, settledCount: 3, onTimeRate: 1 },
    ],
  });
  assert.equal(out.weeks[0].inflow, 1000);
  assert.equal(out.weeks[1].inflow, 2000);
  assert.equal(out.weeks[0].closing, 11000);
  assert.equal(out.weeks[1].closing, 13000);
  assert.equal(out.totals.expectedIn, 3000);
  assert.equal(out.totals.closing, 13000);
  assert.equal(out.arithmetic.countedCount, 2);
  assert.equal(out.arithmetic.lastInstalmentDate, '2027-01-05');
});

test('cashflow: an instalment more than 30 days late is left out, with its reason', () => {
  const out = computeCashflow({
    ...base,
    instalments: [{ saleCode: 'CR-3', customerName: 'C', dueDate: '2026-11-01', remaining: 5000, daysLate: 52, settledCount: 4, onTimeRate: 1 }],
  });
  assert.equal(out.totals.expectedIn, 0);
  assert.equal(out.totals.unlikelyIn, 5000);
  assert.equal(out.arithmetic.excluded[0].reason.code, 'long_overdue');
  assert.equal(out.arithmetic.excluded[0].reason.params.days, 52);
  assert.equal(out.weeks[0].excluded.length, 1);
  assert.equal(out.weeks[0].closing, 10000, 'the balance does not grow on money that will not arrive');
});

test('cashflow: a customer with a poor record is left out, and one with too little history is not', () => {
  const out = computeCashflow({
    ...base,
    instalments: [
      { saleCode: 'CR-4', customerName: 'Slow', dueDate: '2026-12-28', remaining: 3000, daysLate: 0, settledCount: 5, onTimeRate: 0.4 },
      { saleCode: 'CR-5', customerName: 'New', dueDate: '2026-12-29', remaining: 700, daysLate: 0, settledCount: 1, onTimeRate: 0 },
    ],
  });
  assert.equal(out.arithmetic.excluded[0].reason.code, 'poor_history');
  assert.equal(out.arithmetic.excluded[0].reason.params.onTime, 40);
  assert.equal(out.totals.expectedIn, 700, 'one settled instalment is not enough to judge a customer');
});

test('cashflow: an overdue instalment inside the grace window is expected this week', () => {
  const out = computeCashflow({
    ...base,
    instalments: [{ saleCode: 'CR-6', customerName: 'D', dueDate: '2026-12-10', remaining: 1500, daysLate: 13, settledCount: 2, onTimeRate: 0.8 }],
  });
  assert.equal(out.weeks[0].inflow, 1500);
  assert.equal(out.weeks[0].counted[0].dueDate, '2026-12-10');
});

test('cashflow: payables come off the week they fall due', () => {
  const out = computeCashflow({
    ...base,
    instalments: [{ saleCode: 'CR-7', customerName: 'A', dueDate: '2026-12-24', remaining: 4000, daysLate: 0, settledCount: 3, onTimeRate: 1 }],
    payables: [{ supplierName: 'Delta', code: 'PO-1', amount: 2500, dueDate: '2026-12-26' }],
  });
  assert.equal(out.weeks[0].payables, 2500);
  assert.equal(out.weeks[0].closing, 11500);
  assert.equal(out.totals.closing, 11500);
  assert.equal(out.weeks[0].payable[0].supplierName, 'Delta');
});

test('cashflow: an instalment past the horizon is not counted', () => {
  const out = computeCashflow({
    ...base,
    instalments: [{ saleCode: 'CR-8', customerName: 'A', dueDate: '2027-06-01', remaining: 900, daysLate: 0, settledCount: 3, onTimeRate: 1 }],
  });
  assert.equal(out.totals.expectedIn, 0);
  assert.equal(out.arithmetic.countedCount, 0);
  assert.equal(out.totals.beyondHorizon, 900, 'money past the window is counted, but outside it');
});
