'use strict';
/** What each customer leaves behind: margin less discount, returns and the cost of the credit. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let goodId;
let badId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Value Co', name: 'Owner', email: 'cv@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'V1', name: 'Paint', costPrice: 600, salePrice: 800, stock: 100 })).body.product.id;
  goodId = (await app.call('POST', '/api/customers', { name: 'عميل كويس', phone: '01011110001', creditLimit: 100000 })).body.customer.id;
  badId = (await app.call('POST', '/api/customers', { name: 'عميل بياكل الربح', phone: '01011110002', creditLimit: 100000 })).body.customer.id;
  await app.call('POST', '/api/sales', { customerId: goodId, date: '2026-06-10', items: [{ productId, qty: 10, unitPrice: 800 }], paidUpfront: 8000, months: 1 });
  await app.call('POST', '/api/sales', { customerId: badId, date: '2026-06-10', items: [{ productId, qty: 4, unitPrice: 500 }], paidUpfront: 0, months: 1 });
});
test.after(async () => { await app.close(); });

test('customers value: a paying customer keeps most of his margin', async () => {
  const d = (await app.call('GET', '/api/reports/customers-value?from=2026-06-01&to=2026-06-30')).body;
  const good = d.customers.find((c) => c.id === goodId);
  assert.equal(good.revenue, 8000);
  assert.equal(good.cogs, 6000);
  assert.equal(good.gross, 2000);
  assert.equal(good.discount, 0);
  assert.equal(good.creditCost, 0, 'he paid at the counter, so the credit cost nothing');
  assert.equal(good.contribution, 2000);
  assert.equal(good.verdict, 'good');
});

test('customers value: a sale below cost makes the customer a loss, with the reason on the row', async () => {
  const d = (await app.call('GET', '/api/reports/customers-value?from=2026-06-01&to=2026-06-30')).body;
  const bad = d.customers.find((c) => c.id === badId);
  assert.equal(bad.revenue, 2000);
  assert.equal(bad.cogs, 2400);
  assert.equal(bad.gross, -400, 'sold at 500 against a cost of 600');
  assert.equal(bad.discount, 1200, '4 units at 300 below list');
  assert.ok(bad.creditCost > 0, 'the money is still with him, so the credit costs something');
  assert.ok(bad.contribution < 0);
  assert.equal(bad.verdict, 'loss');
  assert.equal(d.totals.loss, 1);
});

test('customers value: raising the cost of money raises what the credit costs', async () => {
  const before = (await app.call('GET', '/api/reports/customers-value?from=2026-06-01&to=2026-06-30')).body;
  const patched = await app.call('PATCH', '/api/settings', { costOfMoneyRate: 36 });
  assert.equal(patched.status, 200);
  const after = (await app.call('GET', '/api/reports/customers-value?from=2026-06-01&to=2026-06-30')).body;
  assert.equal(after.costOfMoneyRate, 36);
  const bad = (list) => list.customers.find((c) => c.id === badId).creditCost;
  assert.ok(bad(after) > bad(before), 'double the rate, more cost');
  assert.ok(Math.abs(bad(after) - bad(before) * 2) < 0.05, 'exactly double, allowing for rounding');
});
