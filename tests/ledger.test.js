'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { aging, buildSchedule, createSale, outstanding, overdue, recordPayment, saleProfit, saleTotal, allocate, addMonths, riskScore, statement } = require('../src/ledger');

const products = [
  { id: 'p1', sku: 'CEM-50', name: 'Cement 50kg', costPrice: 180, salePrice: 240, stock: 40, reorderLevel: 10 },
  { id: 'p2', sku: 'TILE-60', name: 'Tile 60x60', costPrice: 95, salePrice: 140, stock: 8, reorderLevel: 12 },
];
const customer = { id: 'c1', name: 'Nile Contracting', phone: '01012345678', creditLimit: 5000 };
const now = new Date('2026-12-22T10:00:00Z');

function sale(over = {}) {
  return {
    id: 'sale_0001', code: 'CR-1001', customerId: 'c1', items: [{ productId: 'p1', qty: 10, unitPrice: 240 }],
    total: 2400, paidUpfront: 400, financed: 2000, createdAt: now.toISOString(),
    installments: buildSchedule(2000, 4, '2026-12-22'), ...over,
  };
}

test('money: totals lines and computes profit against cost at sale time', () => {
  const items = [{ productId: 'p1', qty: 10, unitPrice: 240 }, { productId: 'p2', qty: 2, unitPrice: 140 }];
  assert.equal(saleTotal(items), 2680);
  assert.equal(saleProfit(items, products), 690);
});

test('money: splits instalments so they sum exactly to the financed amount', () => {
  const rows = buildSchedule(1000, 3, '2026-12-22');
  assert.deepEqual(rows.map((r) => r.amount), [333.33, 333.33, 333.34]);
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.amount, 0) - 1000) < 0.005);
});

test('credit control: refuses a sale that pushes the customer past the limit', () => {
  const result = createSale({ customer, products, sales: [sale()], items: [{ productId: 'p1', qty: 20, unitPrice: 240 }], paidUpfront: 0, months: 3, now, seq: 2 });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /Credit limit exceeded/);
});

test('credit control: allows a sale that lands exactly on the limit', () => {
  const result = createSale({ customer, products, sales: [sale()], items: [{ productId: 'p1', qty: 12, unitPrice: 250 }], paidUpfront: 0, months: 3, now, seq: 3 });
  assert.equal(result.ok, true);
});

test('credit control: refuses to sell more than the stock on hand', () => {
  const result = createSale({ customer, products, sales: [], items: [{ productId: 'p2', qty: 9, unitPrice: 140 }], paidUpfront: 0, months: 2, now, seq: 4 });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /Only 8 of Tile/);
});

test('credit control: draws the stock down when the sale goes through', () => {
  const result = createSale({ customer, products, sales: [], items: [{ productId: 'p1', qty: 5, unitPrice: 240 }], paidUpfront: 1200, months: 1, now, seq: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.products.find((p) => p.id === 'p1').stock, 35);
});

test('receivables: counts only unpaid instalments as outstanding', () => {
  const s = recordPayment([sale()], 'sale_0001', 1, 500);
  assert.equal(outstanding(s), 1500);
});

test('receivables: buckets overdue money by age', () => {
  const old = sale({ id: 'sale_0002', code: 'CR-1002', installments: [
    { no: 1, dueDate: '2026-10-01', amount: 1000, paidAmount: 0 },
    { no: 2, dueDate: '2026-12-10', amount: 1000, paidAmount: 0 },
    { no: 3, dueDate: '2027-01-15', amount: 500, paidAmount: 0 },
  ] });
  const a = aging([old], now);
  assert.equal(a.d90plus, 0);
  assert.equal(a.d61_90, 1000);
  assert.equal(a.d1_30, 1000);
  assert.equal(a.current, 500);
  assert.equal(a.total, 2500);
});

test('receivables: lists overdue instalments oldest first and skips paid ones', () => {
  const s = sale({ installments: [
    { no: 1, dueDate: '2026-11-01', amount: 500, paidAmount: 500 },
    { no: 2, dueDate: '2026-12-01', amount: 500, paidAmount: 0 },
  ] });
  const rows = overdue([s], now);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].no, 2);
  assert.equal(rows[0].daysLate, 21);
});

test('receivables: never lets a payment exceed the instalment', () => {
  const s = recordPayment([sale()], 'sale_0001', 1, 99999);
  assert.equal(s[0].installments[0].paidAmount, 500);
  assert.equal(outstanding(s), 1500);
});

test('schedule: clamps to the end of a short month', () => {
  const rows = buildSchedule(300, 3, '2026-01-31');
  assert.deepEqual(rows.map((r) => r.dueDate), ['2026-02-28', '2026-03-31', '2026-04-30']);
});

test('allocation: pays the oldest instalment first and leaves the rest as credit', () => {
  const open = [
    { id: 1, no: 1, dueDate: '2026-11-01', amount: 100, paid: 0 },
    { id: 2, no: 2, dueDate: '2026-12-01', amount: 100, paid: 0 },
  ];
  const { allocations, leftover } = allocate(open, 150);
  assert.deepEqual(allocations, [{ installmentId: 1, amount: 100 }, { installmentId: 2, amount: 50 }]);
  assert.equal(leftover, 0);
});

test('statement: running balance adds debits and subtracts credits in date order', () => {
  const rows = statement([
    { id: 2, date: '2026-12-02', debit: 0, credit: 400 },
    { id: 1, date: '2026-12-01', debit: 1000, credit: 0 },
  ]);
  assert.deepEqual(rows.map((r) => r.balance), [1000, 600]);
});

test('risk: a late, large, near-limit debtor scores above a current small one', () => {
  assert.ok(riskScore({ daysLate: 90, owed: 20000, creditLimit: 25000 }) > riskScore({ daysLate: 0, owed: 200, creditLimit: 25000 }));
  assert.ok(riskScore({ daysLate: 30, owed: 1000, creditLimit: 0 }) <= 100);
});
