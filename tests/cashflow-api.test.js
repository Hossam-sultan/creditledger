'use strict';
/** The cash flow screen through the API: the drawer today, the weeks ahead, and what it leaves out. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Flow Co', name: 'Owner', email: 'cf@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'F1', name: 'Steel', costPrice: 100, salePrice: 200, stock: 500 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مقاولات النيل', phone: '01011110000', creditLimit: 200000 })).body.customer.id;
});
test.after(async () => { await app.close(); });

test('cash flow: opening cash comes from the books, not from a separate figure', async () => {
  const before = (await app.call('GET', '/api/reports/cashflow')).body;
  assert.equal(before.openingCash, 0, 'a fresh book has no cash');
  const sale = await app.call('POST', '/api/sales', { customerId, items: [{ productId, qty: 10, unitPrice: 200 }], paidUpfront: 500, months: 3 });
  assert.equal(sale.status, 201);
  // Three monthly instalments of 500: only the first falls inside eight weeks, and none inside four.
  const after = (await app.call('GET', '/api/reports/cashflow?weeks=8')).body;
  assert.equal(after.openingCash, 500, 'the deposit is in the drawer the same day');
  assert.equal(after.totals.expectedIn, 500, 'one instalment inside the window');
  assert.equal(after.weeks.reduce((s, w) => s + w.inflow, 0), 500);
  assert.equal(after.totals.beyondHorizon, 1000, 'the other two are past it');
  assert.equal(after.totals.closing, 1000);
  const narrow = (await app.call('GET', '/api/reports/cashflow?weeks=4')).body;
  assert.equal(narrow.totals.expectedIn, 0);
  assert.equal(narrow.totals.beyondHorizon, 1500, 'inside four weeks every instalment is past the window');
  assert.equal(after.arithmetic.lastInstalmentDate, after.weeks.flatMap((w) => w.counted).at(-1).dueDate);
});

test('cash flow: an instalment months late is left out and says why', async () => {
  const sale = await app.call('POST', '/api/sales', {
    customerId, date: '2026-06-01', items: [{ productId, qty: 4, unitPrice: 200 }], paidUpfront: 0, months: 2,
  });
  assert.equal(sale.status, 201);
  const d = (await app.call('GET', '/api/reports/cashflow')).body;
  const left = d.arithmetic.excluded.filter((r) => r.reason.code === 'long_overdue');
  assert.ok(left.length >= 1, 'the June instalments are far past their dates');
  assert.ok(left.every((r) => r.reason.params.days > 30));
  assert.ok(d.totals.unlikelyIn > 0);
});

test('cash flow: the window can be widened, and money past it is counted separately', async () => {
  const four = (await app.call('GET', '/api/reports/cashflow?weeks=4')).body;
  const twelve = (await app.call('GET', '/api/reports/cashflow?weeks=12')).body;
  assert.equal(twelve.horizon.weeks, 12);
  assert.equal(twelve.weeks.length, 12);
  assert.ok(twelve.totals.expectedIn >= four.totals.expectedIn, 'a wider window can only count more');
  assert.equal(twelve.totals.expectedIn + twelve.totals.unlikelyIn + twelve.totals.beyondHorizon,
    four.totals.expectedIn + four.totals.unlikelyIn + four.totals.beyondHorizon, 'the same money, split differently');
});
