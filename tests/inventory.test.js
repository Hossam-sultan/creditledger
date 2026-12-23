'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Store', name: 'Owner', email: 'inv@example.com', password: 'secret123' });
});
test.after(async () => { await app.close(); });

test('every business starts with a default warehouse', async () => {
  const res = await app.call('GET', '/api/warehouses');
  assert.equal(res.status, 200);
  assert.equal(res.body.warehouses.length, 1);
  assert.equal(res.body.warehouses[0].is_default, 1);
});

test('stock lives per warehouse and moves between them', async () => {
  const prod = (await app.call('POST', '/api/products', { sku: 'A1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 30 })).body.product;
  const second = (await app.call('POST', '/api/warehouses', { name: 'Second store', nameAr: 'مخزن تاني' })).body.warehouse;
  const levels = (await app.call('GET', `/api/products/${prod.id}/levels`)).body.levels;
  assert.equal(levels.length, 1);
  assert.equal(levels[0].qty, 30);

  const moved = await app.call('POST', '/api/warehouses/transfer', { fromId: levels[0].warehouse_id, toId: second.id, productId: prod.id, qty: 10 });
  assert.equal(moved.status, 200);
  const after = (await app.call('GET', `/api/products/${prod.id}/levels`)).body.levels;
  assert.deepEqual(after.map((l) => l.qty).sort((a, b) => a - b), [10, 20]);
  const product = (await app.call('GET', '/api/products')).body.products.find((p) => p.id === prod.id);
  assert.equal(product.stock, 30, 'the total across warehouses stays right');
});

test('a purchase adds stock, updates cost and creates a payable', async () => {
  const prod = (await app.call('POST', '/api/products', { sku: 'B1', name: 'Paint', costPrice: 600, salePrice: 800, stock: 0 })).body.product;
  const supplier = (await app.call('POST', '/api/suppliers', { name: 'Delta Paints', phone: '0100' })).body.supplier;
  const purchase = await app.call('POST', '/api/purchases', { supplierId: supplier.id, items: [{ productId: prod.id, qty: 10, unitPrice: 610 }], paid: 1000 });
  assert.equal(purchase.status, 201);
  assert.equal(purchase.body.owed, 5100);

  const refreshed = (await app.call('GET', '/api/products')).body.products.find((p) => p.id === prod.id);
  assert.equal(refreshed.stock, 10);
  assert.equal(refreshed.cost_price, 610);

  const payables = (await app.call('GET', '/api/reports/payables')).body;
  assert.equal(payables.total, 5100);
  assert.equal(payables.rows[0].name, 'Delta Paints');
});

test('a supplier payment pays the oldest purchase and cannot exceed what is owed', async () => {
  const supplier = (await app.call('POST', '/api/suppliers', { name: 'Cement Co' })).body.supplier;
  const prod = (await app.call('POST', '/api/products', { sku: 'C1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 0 })).body.product;
  await app.call('POST', '/api/purchases', { supplierId: supplier.id, items: [{ productId: prod.id, qty: 10, unitPrice: 200 }], paid: 0, date: '2026-11-01' });
  await app.call('POST', '/api/purchases', { supplierId: supplier.id, items: [{ productId: prod.id, qty: 5, unitPrice: 200 }], paid: 0, date: '2026-12-01' });

  const pay = await app.call('POST', `/api/suppliers/${supplier.id}/payments`, { amount: 2500 });
  assert.equal(pay.status, 201);
  assert.equal(pay.body.owed, 500);

  const purchases = (await app.call('GET', '/api/purchases')).body.purchases.filter((p) => p.supplier_id === supplier.id);
  const nov = purchases.find((p) => p.biz_date === '2026-11-01');
  const dec = purchases.find((p) => p.biz_date === '2026-12-01');
  assert.equal(nov.paid_amount, 2000);
  assert.equal(dec.paid_amount, 500);

  const tooMuch = await app.call('POST', `/api/suppliers/${supplier.id}/payments`, { amount: 9999 });
  assert.equal(tooMuch.status, 422);
});
