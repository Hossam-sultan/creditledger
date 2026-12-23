'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seedDemo, DEMO_EMAIL, DEMO_PASSWORD } = require('../src/demo');

let server; let base; let cookie = ''; let dir; let db;

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-demo-'));
  db = openDb(path.join(dir, 'demo.db'));
  migrate(db);
  seedDemo(db);
  const app = createApp(db, { demo: true });
  server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const call = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (set.length) cookie = set[0].split(';')[0];
  return { status: res.status, body: await res.json().catch(() => null) };
};

test('the demo advertises itself and its login', async () => {
  const res = await call('GET', '/api/demo');
  assert.equal(res.status, 200);
  assert.equal(res.body.demo, true);
  assert.equal(res.body.login.email, DEMO_EMAIL);
});

test('the demo owner signs in and sees the sample book', async () => {
  const login = await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'owner');
  assert.equal(login.body.demo, true, 'the sign-in response says it is the demo, so the banner shows without a reload');
  const me = await call('GET', '/api/auth/me');
  assert.equal(me.body.demo, true);
  const dash = await call('GET', '/api/reports/analytics');
  assert.ok(dash.body.kpis.outstanding > 0, 'the sample book has money owed');
  assert.ok(dash.body.customers.total >= 3);
});

test('signup is closed on the demo so the shared book stays clean', async () => {
  const res = await call('POST', '/api/auth/register', { business: 'X', name: 'X', email: 'x@example.com', password: 'secret123' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'demo_read_only_signup');
});

test('a visitor cannot write into the shared demo book', async () => {
  const customers = (await call('GET', '/api/customers')).body.customers;
  const before = customers.length;
  const attempts = [
    ['POST', '/api/customers', { name: 'Throwaway customer', creditLimit: 100 }],
    ['POST', '/api/products', { sku: 'Z1', name: 'Sneaky', costPrice: 1, salePrice: 2, stock: 1 }],
    ['POST', `/api/customers/${customers[0].id}/payments`, { amount: 10, method: 'cash' }],
    ['PATCH', '/api/settings', { name: 'Renamed by a visitor' }],
    ['POST', '/api/users', { name: 'X', email: 'x@x.test', password: 'secret123', role: 'owner' }],
    ['POST', '/api/late-fees/apply', {}],
  ];
  for (const [method, url, body] of attempts) {
    const res = await call(method, url, body);
    assert.equal(res.status, 403, `${method} ${url} must be refused on the demo`);
    assert.equal(res.body.error.code, 'demo_read_only');
  }
  const after = (await call('GET', '/api/customers')).body.customers;
  assert.equal(after.length, before, 'nothing was created');
  const settings = (await call('GET', '/api/settings')).body.business;
  assert.notEqual(settings.name, 'Renamed by a visitor');
});

test('running a staff query works on the demo because it only reads', async () => {
  const res = await call('POST', '/api/library/today-sales/run', { params: {} });
  assert.equal(res.status, 200, 'a read-only query is not a write');
  assert.ok(Array.isArray(res.body.columns));
});

test('reads still work on the demo', async () => {
  const pages = ['/api/customers', '/api/products', '/api/sales', '/api/reports/analytics', '/api/library', '/api/reports/aging'];
  for (const url of pages) {
    const res = await call('GET', url);
    assert.equal(res.status, 200, `${url} must stay readable`);
  }
});

test('reset puts the sample book back and ends the session', async () => {
  // a stale tab or a direct database change is what reset exists for
  db.prepare("INSERT INTO customers (business_id, name, credit_limit) VALUES ((SELECT id FROM businesses LIMIT 1), 'Throwaway customer', 100)").run();
  const before = (await call('GET', '/api/customers')).body.customers.length;
  assert.ok(before >= 4);
  const reset = await call('POST', '/api/demo/reset', {});
  assert.equal(reset.status, 200);
  const after = await call('GET', '/api/auth/me');
  assert.equal(after.status, 401, 'reset signs everyone out');
  const again = await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
  assert.equal(again.status, 200);
  const customers = (await call('GET', '/api/customers')).body.customers;
  assert.equal(customers.length, 5, 'the throwaway customer is gone and the five sample customers are back');
});

test('reset is throttled so a visitor cannot hammer the database', async () => {
  const res = await call('POST', '/api/demo/reset', {});
  assert.equal(res.status, 429);
});
