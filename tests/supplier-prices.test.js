'use strict';
/** Supplier price history: what was paid, when, and which way it moved. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let otherProductId;
let deltaId;
let modernId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Prices Co', name: 'Owner', email: 'sp@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 0 })).body.product.id;
  otherProductId = (await app.call('POST', '/api/products', { sku: 'P2', name: 'Steel', costPrice: 400, salePrice: 560, stock: 0 })).body.product.id;
  deltaId = (await app.call('POST', '/api/suppliers', { name: 'شركة الدلتا', phone: '01055550001' })).body.supplier.id;
  modernId = (await app.call('POST', '/api/suppliers', { name: 'مورد الحديد الحديث', phone: '01055550002' })).body.supplier.id;
  await app.call('POST', '/api/purchases', { supplierId: deltaId, date: '2026-05-01', items: [{ productId, qty: 100, unitPrice: 180 }], paid: 0 });
  await app.call('POST', '/api/purchases', { supplierId: deltaId, date: '2026-06-01', items: [{ productId, qty: 100, unitPrice: 170 }], paid: 0 });
  await app.call('POST', '/api/purchases', { supplierId: modernId, date: '2026-06-15', items: [{ productId, qty: 50, unitPrice: 165 }, { productId: otherProductId, qty: 10, unitPrice: 405 }], paid: 0 });
});
test.after(async () => { await app.close(); });

test('supplier prices: each supplier keeps its own history and its own last price', async () => {
  const d = (await app.call('GET', '/api/reports/supplier-prices')).body;
  const cement = d.products.find((p) => p.id === productId);
  assert.equal(cement.suppliers.length, 2);
  const delta = cement.suppliers.find((s) => s.id === deltaId);
  const modern = cement.suppliers.find((s) => s.id === modernId);
  assert.equal(delta.lastPrice, 170);
  assert.equal(delta.previousPrice, 180);
  assert.equal(delta.changePct, -5.56);
  assert.equal(delta.times, 2);
  assert.equal(modern.lastPrice, 165);
  assert.equal(modern.times, 1);
  assert.equal(modern.changePct, null, 'one purchase is not a trend');
});

test('supplier prices: the cheapest supplier and the gap between them are on the product row', async () => {
  const d = (await app.call('GET', '/api/reports/supplier-prices')).body;
  const cement = d.products.find((p) => p.id === productId);
  assert.equal(cement.cheapest.id, modernId, '165 is cheaper than 170');
  assert.equal(cement.spread, 5);
  assert.equal(cement.lastPaid, 165);
  assert.equal(cement.lastSupplier, 'مورد الحديد الحديث');
  assert.equal(d.totals.withSeveralSuppliers, 1);
});

test('supplier prices: a single purchase product still appears, with no change claimed', async () => {
  const d = (await app.call('GET', '/api/reports/supplier-prices')).body;
  const steel = d.products.find((p) => p.id === otherProductId);
  assert.equal(steel.suppliers.length, 1);
  assert.equal(steel.suppliers[0].lastPrice, 405);
  assert.equal(steel.changePct, null);
  assert.equal(steel.spread, 0);
});
