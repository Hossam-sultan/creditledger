'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;
let saleId;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

/** The customer record carries the live balance; read it whichever way the route exposes it. */
async function balanceOf(id) {
  const res = await app.call('GET', `/api/customers/${id}`);
  const b = res.body || {};
  return b.balance ?? b.summary?.balance ?? b.customer?.balance ?? b.outstanding;
}

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Late Fees Co', name: 'Owner', email: 'lf@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'X1', name: 'Steel bar', costPrice: 100, salePrice: 200, stock: 100 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'Cairo Build', phone: '0100', creditLimit: 100000 })).body.customer.id;
  const sale = await app.call('POST', '/api/sales', {
    customerId, items: [{ productId, qty: 10, unitPrice: 200 }], paidUpfront: 0, months: 3, date: daysAgo(120),
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  saleId = sale.body.sale?.id ?? sale.body.id;
  assert.ok(saleId);
});
test.after(async () => { await app.close(); });

test('late fees: a business with no policy is never charged and never previewed', async () => {
  const res = await app.call('GET', '/api/late-fees/preview');
  assert.equal(res.status, 200);
  assert.equal(res.body.rows.length, 0);
  assert.equal(res.body.total, 0);
  assert.equal(res.body.policy.late_fee_type, 'none');
});

test('late fees: a flat policy previews each instalment that is past its grace period', async () => {
  const set = await app.call('PATCH', '/api/settings', { lateFeeType: 'flat', lateFeeValue: 50, lateFeeGraceDays: 0 });
  assert.equal(set.status, 200);
  const res = await app.call('GET', '/api/late-fees/preview');
  assert.equal(res.status, 200);
  assert.equal(res.body.rows.length, 3, 'three instalments, all overdue');
  assert.equal(res.body.total, 150);
  assert.deepEqual(res.body.rows.map((r) => r.fee), [50, 50, 50]);
  assert.ok(res.body.rows.every((r) => r.daysLate > 0));
});

test('late fees: the grace period holds a recently late instalment back', async () => {
  await app.call('PATCH', '/api/settings', { lateFeeGraceDays: 400 });
  const res = await app.call('GET', '/api/late-fees/preview');
  assert.equal(res.body.rows.length, 0, 'everything is still inside a 400-day grace period');
  assert.equal(res.body.total, 0);
});

test('late fees: applying writes the fee onto the instalment and raises the balance', async () => {
  await app.call('PATCH', '/api/settings', { lateFeeGraceDays: 0 });
  const before = await balanceOf(customerId);
  const applied = await app.call('POST', '/api/late-fees/apply', {});
  assert.equal(applied.status, 200);
  assert.equal(applied.body.applied, 3);
  assert.equal(applied.body.total, 150);

  const after = await balanceOf(customerId);
  assert.equal(Math.round((after - before) * 100) / 100, 150, 'the customer owes the fee');

  const detail = await app.call('GET', `/api/sales/${saleId}`);
  const insts = detail.body.installments || [];
  assert.equal(insts.length, 3);
  assert.ok(insts.every((i) => i.fee === 50), JSON.stringify(insts));
  assert.ok(insts.every((i) => i.remaining === Math.round((i.amount + 50 - i.paid) * 100) / 100));

  const preview = await app.call('GET', '/api/late-fees/preview');
  assert.equal(preview.body.rows.length, 0, 'a charged instalment is never previewed again');
});

test('late fees: pressing apply twice never charges twice', async () => {
  const again = await app.call('POST', '/api/late-fees/apply', {});
  assert.equal(again.status, 200);
  assert.equal(again.body.applied, 0);
  assert.equal(again.body.total, 0);
});

test('late fees: a percentage policy charges a share of each instalment', async () => {
  const prod = (await app.call('POST', '/api/products', { sku: 'X2', name: 'Brick', costPrice: 10, salePrice: 100, stock: 50 })).body.product;
  const sale = await app.call('POST', '/api/sales', {
    customerId, items: [{ productId: prod.id, qty: 9, unitPrice: 100 }], paidUpfront: 0, months: 3, date: daysAgo(120),
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  await app.call('PATCH', '/api/settings', { lateFeeType: 'percent', lateFeeValue: 5, lateFeeGraceDays: 0 });

  const preview = await app.call('GET', '/api/late-fees/preview');
  assert.equal(preview.body.rows.length, 3);
  assert.deepEqual(preview.body.rows.map((r) => r.fee), [15, 15, 15], '5% of 300');

  const applied = await app.call('POST', '/api/late-fees/apply', {});
  assert.equal(applied.body.applied, 3);
  assert.equal(applied.body.total, 45);
});

test('late fees: a cashier cannot see the preview or apply fees', async () => {
  await app.call('POST', '/api/users', { name: 'Cashier', email: 'cash@example.com', password: 'secret123', role: 'cashier' });
  const ownerCookie = app.getCookie();
  const login = await app.call('POST', '/api/auth/login', { email: 'cash@example.com', password: 'secret123' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const preview = await app.call('GET', '/api/late-fees/preview');
  const apply = await app.call('POST', '/api/late-fees/apply', {});
  assert.equal(preview.status, 403);
  assert.equal(apply.status, 403);
  app.setCookie(ownerCookie);
});
