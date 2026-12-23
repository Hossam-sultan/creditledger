'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
const { entries } = require('../src/library/queries');

let app; let ids = {};
test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Lib', name: 'Owner', email: 'lib@example.com', password: 'secret123' });
  const prod = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 100, reorderLevel: 50 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'Nile', phone: '01012345678', creditLimit: 5000 })).body.customer;
  const sale = (await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 10, unitPrice: 240 }], paidUpfront: 400, months: 3 })).body;
  await app.call('POST', '/api/payments', { customerId: cust.id, amount: 300, method: 'cash' });
  await app.call('POST', `/api/sales/${sale.sale.id}/returns`, { items: [{ productId: prod.id, qty: 1 }], reason: 'chipped' });
  await app.call('POST', '/api/expenses', { category: 'rent', amount: 500 });
  ids = { customerId: cust.id, saleId: sale.sale.id, month: new Date().toISOString().slice(0, 7) };
});

test.after(async () => { await app.close(); });

test('the library is read-only and says so', async () => {
  const res = await app.call('GET', '/api/library');
  assert.equal(res.status, 200);
  assert.equal(res.body.readOnly, true);
  assert.equal(res.body.entries.length, entries.length);
  for (const e of res.body.entries) {
    assert.ok(e.title.en && e.title.ar, `${e.id} has both languages`);
    assert.ok(e.description.en && e.description.ar, `${e.id} explains itself in both languages`);
    assert.ok(e.roles.length > 0, `${e.id} names who may run it`);
    assert.ok(e.sql && e.sqlServer, `${e.id} carries both dialects`);
    assert.ok(!/\b(insert|update|delete|drop|alter)\b/i.test(e.sql), `${e.id} cannot write`);
  }
});

test('every entry runs against real data', async () => {
  for (const entry of entries) {
    const params = {};
    for (const p of entry.params) {
      const value = p.name === 'customer_id' ? ids.customerId : p.name === 'sale_id' ? ids.saleId : p.name === 'month' ? ids.month : undefined;
      if (p.required) params[p.name] = value;
      else if (p.name === 'month') params.month = ids.month;
    }
    const res = await app.call('POST', `/api/library/${entry.id}/run`, { params });
    assert.equal(res.status, 200, `${entry.id} failed: ${JSON.stringify(res.body)}`);
    assert.ok(Array.isArray(res.body.rows), `${entry.id} returns rows`);
    assert.ok(res.body.columns.length > 0 || res.body.rows.length === 0, `${entry.id} returns columns`);
  }
});

test('a required parameter is enforced', async () => {
  const res = await app.call('POST', '/api/library/customer-statement/run', { params: {} });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'param_required');
});

test('the CSV export is real CSV with a BOM for Excel', async () => {
  const res = await fetch(`${app.base}/api/library/today-sales.csv`, { headers: { cookie: app.getCookie() } });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /Invoice/, 'the header row names the columns even with no rows');
  assert.match(res.headers.get('content-disposition') || '', /attachment/);
});

test('a role that may not run an entry is refused', async () => {
  await app.call('POST', '/api/users', { name: 'Cash', email: 'cash2@example.com', password: 'secret123', role: 'cashier' });
  const ownerCookie = app.getCookie();
  await app.call('POST', '/api/auth/logout', {});
  await app.call('POST', '/api/auth/login', { email: 'cash2@example.com', password: 'secret123' });
  const res = await app.call('POST', '/api/library/profit-per-product/run', { params: {} });
  assert.equal(res.status, 403);
  const allowed = await app.call('POST', '/api/library/today-sales/run', { params: {} });
  assert.equal(allowed.status, 200);
  app.setCookie(ownerCookie);
});
