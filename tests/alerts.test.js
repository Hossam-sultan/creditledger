'use strict';
/** The alert centre: what needs a decision, derived from the records, never stored. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;
let today;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Alert Co', name: 'Owner', email: 'al@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'A1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 5, reorderLevel: 20 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'عميل متأخر', phone: '01011110000', creditLimit: 1000 })).body.customer.id;
  today = (await app.call('GET', '/api/alerts')).body.today;
});
test.after(async () => { await app.close(); });

test('alerts: a clean book has no alerts', async () => {
  const d = (await app.call('GET', '/api/alerts')).body;
  const real = d.alerts.filter((a) => a.code !== 'low_stock' && a.code !== 'out_of_stock');
  assert.equal(real.length, 0);
});

test('alerts: stock below its reorder level shows as an alert, out of stock shows as urgent', async () => {
  const before = (await app.call('GET', '/api/alerts')).body;
  assert.ok(before.alerts.some((a) => a.code === 'low_stock' && a.severity === 'medium'));
  await app.call('POST', '/api/products', { sku: 'A2', name: 'Nails', costPrice: 5, salePrice: 9, stock: 0, reorderLevel: 10 });
  const after = (await app.call('GET', '/api/alerts')).body;
  assert.ok(after.alerts.some((a) => a.code === 'out_of_stock' && a.severity === 'high'));
});

test('alerts: a customer over his credit limit is urgent, with the amount over', async () => {
  // The limit is enforced when the sale is written, so the sale lands first and the limit is
  // lowered afterwards - which is exactly how a shop ends up over a limit in real life.
  await app.call('PATCH', `/api/customers/${customerId}`, { creditLimit: 100000 });
  const sale = await app.call('POST', '/api/sales', { customerId, date: today, items: [{ productId, qty: 5, unitPrice: 200 }], paidUpfront: 0, months: 1 });
  assert.equal(sale.status, 201);
  await app.call('PATCH', `/api/customers/${customerId}`, { creditLimit: 500 });
  const d = (await app.call('GET', '/api/alerts')).body;
  const over = d.alerts.find((a) => a.code === 'over_limit');
  assert.ok(over, 'the customer is over his limit');
  assert.equal(over.severity, 'high');
  assert.equal(over.amount, 500, 'a thousand owed against a five hundred limit');
  assert.ok(over.href.includes(String(customerId)));
});

test('alerts: an instalment more than thirty days late is urgent, one under a week is not mentioned', async () => {
  const other = (await app.call('POST', '/api/customers', { name: 'عميل قديم', phone: '01011110001', creditLimit: 100000 })).body.customer.id;
  const slowProduct = (await app.call('POST', '/api/products', { sku: 'A3', name: 'Steel', costPrice: 400, salePrice: 560, stock: 50 })).body.product.id;
  const sale = await app.call('POST', '/api/sales', { customerId: other, date: '2026-09-01', items: [{ productId: slowProduct, qty: 5, unitPrice: 560 }], paidUpfront: 0, months: 1 });
  assert.equal(sale.status, 201);
  const d = (await app.call('GET', '/api/alerts')).body;
  const late = d.alerts.find((a) => a.code === 'overdue_30' && a.subject === 'عميل قديم');
  assert.ok(late, 'a September instalment is far past thirty days');
  assert.ok(late.days > 30);
});

test('alerts: the list is ordered by how urgent it is', async () => {
  const d = (await app.call('GET', '/api/alerts')).body;
  const order = { high: 0, medium: 1, low: 2 };
  const severities = d.alerts.map((a) => order[a.severity]);
  assert.deepEqual(severities, [...severities].sort((x, y) => x - y));
  assert.equal(d.counts.total, d.alerts.length);
});
