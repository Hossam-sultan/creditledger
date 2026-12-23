'use strict';
/** The weekly owner report: one page, every figure compared with the week before. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Week Co', name: 'Owner', email: 'wk@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'W1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 100, reorderLevel: 60 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مقاولات النيل', phone: '01011112222', creditLimit: 100000 })).body.customer.id;
});
test.after(async () => { await app.close(); });

test('weekly: an empty week reports zeros, not blanks', async () => {
  const d = (await app.call('GET', '/api/reports/weekly?from=2026-05-01&to=2026-05-07')).body;
  assert.equal(d.period.days, 7);
  assert.deepEqual(d.period.previous, { from: '2026-04-24', to: '2026-04-30' });
  assert.equal(d.money.invoiced, 0);
  assert.equal(d.money.collected, 0);
  assert.equal(d.receivables.outstanding, 0);
  assert.equal(d.comparison.invoiced, 0);
});

test('weekly: a sale, a deposit and a collection land in the right week and compare with the one before', async () => {
  await app.call('POST', '/api/sales', { customerId, date: '2026-06-10', items: [{ productId, qty: 10, unitPrice: 200 }], paidUpfront: 500, months: 1 });
  await app.call('POST', '/api/payments', { customerId, amount: 300, method: 'cash', paidAt: '2026-06-11' });
  await app.call('POST', '/api/expenses', { category: 'transport', amount: 150, paidAt: '2026-06-12' });

  const d = (await app.call('GET', '/api/reports/weekly?from=2026-06-08&to=2026-06-14')).body;
  assert.equal(d.money.invoiced, 2000);
  assert.equal(d.money.invoicedCount, 1);
  assert.equal(d.money.upfront, 500);
  assert.equal(d.money.collected, 300);
  assert.equal(d.money.expenses, 150);
  assert.equal(d.money.cashIn, 800);
  assert.equal(d.money.netCash, 650);
  assert.equal(d.customers.active, 1);
  assert.equal(d.customers.averageInvoice, 2000);
  assert.equal(d.customers.top[0].name, 'مقاولات النيل');
  assert.equal(d.comparison.previous.invoiced, 0);
  assert.equal(d.comparison.invoiced, null, 'no previous week to compare with');
});

test('weekly: money going backwards shows as a fall', async () => {
  const d = (await app.call('GET', '/api/reports/weekly?from=2026-06-15&to=2026-06-21')).body;
  assert.equal(d.money.invoiced, 0);
  assert.equal(d.comparison.invoiced, -100, 'a week with nothing invoiced after 2000 is a 100% fall');
});

test('weekly: a product under its reorder level is listed under what needs attention', async () => {
  await app.call('POST', '/api/products', { sku: 'W2', name: 'Nails', costPrice: 5, salePrice: 9, stock: 4, reorderLevel: 20 });
  const d = (await app.call('GET', '/api/reports/weekly?from=2026-06-08&to=2026-06-14')).body;
  assert.equal(d.stock.lowStock.length, 1, 'only the product below its reorder level');
  assert.equal(d.stock.lowStock[0].name, 'Nails');
  assert.equal(d.attention.lowStockCount, 1);
  assert.equal(d.attention.overLimitCount, 0);
});
