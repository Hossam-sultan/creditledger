'use strict';
/** Margin by product and by customer, with the discount that was actually given. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let cementId;
let tileId;
let customerId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Margin Co', name: 'Owner', email: 'mg@example.com', password: 'secret123' });
  cementId = (await app.call('POST', '/api/products', { sku: 'M1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 100 })).body.product.id;
  tileId = (await app.call('POST', '/api/products', { sku: 'M2', name: 'Tile', costPrice: 60, salePrice: 100, stock: 100 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مقاولات النيل', phone: '01011112222', creditLimit: 100000 })).body.customer.id;
  await app.call('POST', '/api/sales', { customerId, date: '2026-06-10', items: [{ productId: cementId, qty: 10, unitPrice: 200 }], paidUpfront: 0, months: 1 });
  // Sold below list price: a real discount of 25 a unit.
  await app.call('POST', '/api/sales', { customerId, date: '2026-06-11', items: [{ productId: tileId, qty: 4, unitPrice: 75 }], paidUpfront: 0, months: 1 });
});
test.after(async () => { await app.close(); });

test('margin: revenue, cost and margin per product come from the sale lines', async () => {
  const d = (await app.call('GET', '/api/reports/margin?from=2026-06-01&to=2026-06-30')).body;
  assert.equal(d.totals.revenue, 2300);
  assert.equal(d.totals.cost, 1240);
  assert.equal(d.totals.margin, 1060);
  const cement = d.products.find((p) => p.name === 'Cement');
  assert.equal(cement.revenue, 2000);
  assert.equal(cement.cost, 1000);
  assert.equal(cement.margin, 1000);
  assert.equal(cement.marginPct, 50);
});

test('margin: a price below the list price is recorded as a discount', async () => {
  const d = (await app.call('GET', '/api/reports/margin?from=2026-06-01&to=2026-06-30')).body;
  const tile = d.products.find((p) => p.name === 'Tile');
  assert.equal(tile.discount, 100, '4 units at 25 below list');
  assert.equal(tile.margin, 60);
  assert.equal(d.totals.discount, 100);
});

test('margin: the customer row carries the same money plus what they still owe', async () => {
  const d = (await app.call('GET', '/api/reports/margin?from=2026-06-01&to=2026-06-30')).body;
  const c = d.customers.find((r) => r.id === customerId);
  assert.equal(c.revenue, 2300);
  assert.equal(c.margin, 1060);
  assert.equal(c.invoices, 2);
  assert.equal(c.balance, 2300);
  assert.equal(c.discount, 100);
});

test('margin: a returned line reduces the revenue it earned', async () => {
  const sale = (await app.call('GET', `/api/sales?customerId=${customerId}`)).body.sales.find((s) => s.total === 2000);
  const ret = await app.call('POST', `/api/sales/${sale.id}/returns`, { items: [{ productId: cementId, qty: 2 }], date: '2026-06-12' });
  assert.equal(ret.status, 201);
  const d = (await app.call('GET', '/api/reports/margin?from=2026-06-01&to=2026-06-30')).body;
  const cement = d.products.find((p) => p.name === 'Cement');
  assert.equal(cement.revenue, 1600, 'two units came back');
  assert.equal(cement.returnedQty, 2);
  assert.equal(cement.qty, 8);
});

test('margin: the window can be narrowed and widened', async () => {
  const narrow = (await app.call('GET', '/api/reports/margin?days=1')).body;
  assert.equal(narrow.products.length, 0, 'nothing sold today');
  const wide = (await app.call('GET', '/api/reports/margin?days=3650')).body;
  assert.ok(wide.products.length >= 2);
});
