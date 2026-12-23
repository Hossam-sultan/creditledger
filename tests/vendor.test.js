'use strict';
/** The supplier's own portal: their purchases, what they are owed, their payments - and nothing else. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let ownerCookie;
let supplierId;
let otherSupplierId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Vendor Co', name: 'Owner', email: 'own@example.com', password: 'secret123' });
  ownerCookie = app.getCookie();
  const product = (await app.call('POST', '/api/products', { sku: 'V1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 100 })).body.product;
  supplierId = (await app.call('POST', '/api/suppliers', { name: 'شركة الدلتا', phone: '01055555555' })).body.supplier.id;
  otherSupplierId = (await app.call('POST', '/api/suppliers', { name: 'مورد تاني', phone: '01199999999' })).body.supplier.id;
  await app.call('POST', '/api/purchases', { supplierId, items: [{ productId: product.id, qty: 10, unitPrice: 120 }], paid: 200, date: '2026-12-01' });
  await app.call('POST', '/api/purchases', { supplierId: otherSupplierId, items: [{ productId: product.id, qty: 5, unitPrice: 120 }], paid: 0, date: '2026-12-02' });
});
test.after(async () => { await app.close(); });

test('vendor: the shop can give a supplier a login', async () => {
  const res = await app.call('POST', `/api/suppliers/${supplierId}/portal`, { phone: '01055555555', password: 'vendorpass1' });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.role, 'vendor');
  const users = (await app.call('GET', '/api/users')).body.users;
  assert.ok(users.some((u) => u.role === 'vendor' && u.phone === '01055555555'));
});

test('vendor: a short password and a taken phone are refused', async () => {
  const short = await app.call('POST', `/api/suppliers/${supplierId}/portal`, { phone: '01055555555', password: 'short' });
  assert.equal(short.status, 422);
  const taken = await app.call('POST', `/api/suppliers/${otherSupplierId}/portal`, { phone: '01055555555', password: 'vendorpass1' });
  assert.equal(taken.status, 409);
});

test('vendor: signing in shows only that supplier own account', async () => {
  app.setCookie('');
  const login = await app.call('POST', '/api/auth/login', { email: '01055555555', password: 'vendorpass1' });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'vendor');
  assert.equal(login.body.user.supplierId, supplierId);
  const me = await app.call('GET', '/api/vendor/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.supplier.name, 'شركة الدلتا');
  assert.equal(me.body.purchases.length, 1, 'only their own purchases');
  assert.equal(me.body.purchases[0].total, 1200);
  assert.equal(me.body.purchases[0].due, 1000);
  assert.equal(me.body.summary.owed, 1000);
  assert.equal(me.body.summary.bought, 1200);
  assert.equal(me.body.payments.length, 0, 'the 200 was paid at purchase, not as a supplier payment');
});

test('vendor: a supplier login cannot reach the shop books', async () => {
  for (const url of ['/api/customers', '/api/sales', '/api/reports/analytics', '/api/suppliers', '/api/books/trial-balance']) {
    const res = await app.call('GET', url);
    assert.equal(res.status, 403, `${url} must be closed to a supplier login`);
  }
});

test('vendor: the customer portal stays closed to a supplier login', async () => {
  const res = await app.call('GET', '/api/portal/me');
  assert.equal(res.status, 403);
});

test('vendor: a supplier payment shows up on their side', async () => {
  app.setCookie(ownerCookie);
  const pay = await app.call('POST', `/api/suppliers/${supplierId}/payments`, { amount: 400, method: 'cash', paidAt: '2026-12-10' });
  assert.equal(pay.status, 201);
  app.setCookie('');
  await app.call('POST', '/api/auth/login', { email: '01055555555', password: 'vendorpass1' });
  const me = await app.call('GET', '/api/vendor/me');
  assert.equal(me.body.payments.length, 1);
  assert.equal(me.body.payments[0].amount, 400);
  assert.equal(me.body.summary.owed, 600, 'what is still owed after the payment');
});
