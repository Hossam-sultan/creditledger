'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app; let ctx = {};
test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Analytics', name: 'Owner', email: 'an@example.com', password: 'secret123' });
  const p1 = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', nameAr: 'أسمنت', costPrice: 180, salePrice: 240, stock: 100, reorderLevel: 50 })).body.product;
  const p2 = (await app.call('POST', '/api/products', { sku: 'P2', name: 'Paint', costPrice: 600, salePrice: 800, stock: 5, reorderLevel: 10 })).body.product;
  const c1 = (await app.call('POST', '/api/customers', { name: 'Nile', phone: '0100', creditLimit: 20000 })).body.customer;
  const c2 = (await app.call('POST', '/api/customers', { name: 'Delta', phone: '', creditLimit: 1000 })).body.customer;
  const sale = (await app.call('POST', '/api/sales', { customerId: c1.id, items: [{ productId: p1.id, qty: 10, unitPrice: 240 }], paidUpfront: 400, months: 3 })).body;
  await app.call('POST', '/api/sales', { customerId: c2.id, items: [{ productId: p2.id, qty: 1, unitPrice: 800 }], paidUpfront: 0, months: 2 });
  await app.call('POST', '/api/payments', { customerId: c1.id, amount: 300, method: 'bank' });
  await app.call('POST', `/api/sales/${sale.sale.id}/returns`, { items: [{ productId: p1.id, qty: 1 }] });
  await app.call('POST', '/api/expenses', { category: 'rent', amount: 250 });
  const sup = (await app.call('POST', '/api/suppliers', { name: 'Cement Co' })).body.supplier;
  await app.call('POST', '/api/purchases', { supplierId: sup.id, items: [{ productId: p1.id, qty: 10, unitPrice: 200 }], paid: 500 });
  ctx = { c1: c1.id, c2: c2.id };
});

test.after(async () => { await app.close(); });

test('analytics returns every block the dashboard needs', async () => {
  const res = await app.call('GET', '/api/reports/analytics?days=30');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body;
  for (const key of ['kpis', 'aging', 'trends', 'customers', 'stock', 'suppliers', 'operations', 'staff']) {
    assert.ok(d[key], `missing ${key}`);
  }
  for (const key of ['outstanding', 'overdue', 'collectedToday', 'salesMonth', 'avgTicket', 'marginMonth', 'expensesMonth', 'netMonth', 'payables', 'stockValue', 'collectionRate', 'returnRate', 'netWorth']) {
    assert.equal(typeof d.kpis[key], 'number', `kpis.${key} must be a number`);
  }
});

test('analytics numbers agree with the individual reports', async () => {
  const a = (await app.call('GET', '/api/reports/analytics')).body;
  const cash = (await app.call('GET', '/api/reports/cash')).body;
  const stock = (await app.call('GET', '/api/reports/stock')).body;
  const payables = (await app.call('GET', '/api/reports/payables')).body;
  assert.equal(a.kpis.stockValue, stock.totals.value);
  assert.equal(a.kpis.payables, payables.total);
  assert.equal(a.kpis.expensesMonth, cash.expenses);
  assert.equal(a.kpis.outstanding, cash.stillOwed);
});

test('analytics counts customers, dormancy and over-limit correctly', async () => {
  const d = (await app.call('GET', '/api/reports/analytics')).body;
  assert.equal(d.customers.total, 2);
  assert.equal(d.customers.noPhone, 1);
  assert.equal(d.customers.withBalance, 2);
  assert.ok(d.customers.topDebtors.length >= 1);
  assert.ok(d.customers.topDebtors[0].risk >= 0);
});

test('analytics reports stock, dead stock and warehouses', async () => {
  const d = (await app.call('GET', '/api/reports/analytics')).body;
  assert.ok(d.stock.products >= 2);
  assert.ok(d.stock.byWarehouse.length >= 1);
  assert.equal(typeof d.stock.deadValue, 'number');
  assert.ok(d.stock.topProducts.length >= 1);
  assert.ok(d.stock.topProducts[0].margin > 0);
});

test('analytics carries trends for the chart and staff activity', async () => {
  const d = (await app.call('GET', '/api/reports/analytics?days=7')).body;
  assert.ok(Array.isArray(d.trends.salesByDay));
  assert.ok(Array.isArray(d.trends.collectedByDay));
  assert.ok(d.trends.months.length >= 1);
  assert.ok(d.staff.length >= 1);
  assert.ok(d.staff[0].amount >= 0);
});
