'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seedDemo, DEMO_EMAIL, DEMO_PASSWORD, DEMO_ACCOUNT_CAP } = require('../src/demo');

let server; let base; let cookie = ''; let dir; let db;

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-demo-'));
  db = openDb(path.join(dir, 'demo.db'));
  migrate(db);
  seedDemo(db);
  const app = createApp(db, { demo: true, demoAccountCap: 2 });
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
  assert.equal(res.body.accountCap, 2);
  assert.equal(DEMO_ACCOUNT_CAP, 50);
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

test('one-click entry is locked to the demo owner and customer portal login still works', async () => {
  const demo = await call('POST', '/api/auth/demo-login', { email: 'cashier@creditledger.local', password: 'ignored' });
  assert.equal(demo.status, 200);
  assert.equal(demo.body.user.email, DEMO_EMAIL);
  assert.equal(demo.body.user.role, 'owner');
  assert.equal(demo.body.demo, true);

  const customer = await call('POST', '/api/auth/login', { email: '01012345678', password: DEMO_PASSWORD });
  assert.equal(customer.status, 200);
  assert.equal(customer.body.user.role, 'customer');
  assert.equal((await call('GET', '/api/portal/me')).status, 200);
  await call('POST', '/api/auth/logout', {});
});

test('signup creates an isolated seeded copy, sign-in works, and the oldest is removed at the cap', async () => {
  const firstEmail = 'first-demo@example.com';
  const secondEmail = 'second-demo@example.com';
  const thirdEmail = 'third-demo@example.com';
  const password = 'secret123';
  await call('POST', '/api/auth/logout', {});

  const first = await call('POST', '/api/auth/register', { business: 'First Demo', name: 'First', email: firstEmail, password });
  assert.equal(first.status, 201);
  assert.equal(first.body.demo, true);
  assert.equal(first.body.user.email, firstEmail);
  assert.equal((await call('GET', '/api/customers')).body.customers.length, 5);
  const firstBusinessId = first.body.user.businessId;
  const blocked = await call('POST', '/api/customers', { name: 'Not retained', creditLimit: 100 });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'demo_read_only');
  await call('POST', '/api/auth/logout', {});
  const relogin = await call('POST', '/api/auth/login', { email: firstEmail, password });
  assert.equal(relogin.status, 200);
  assert.equal(relogin.body.user.businessId, firstBusinessId);

  const second = await call('POST', '/api/auth/register', { business: 'Second Demo', name: 'Second', email: secondEmail, password });
  assert.equal(second.status, 201);
  assert.notEqual(second.body.user.businessId, firstBusinessId);
  assert.equal((await call('GET', '/api/customers')).body.customers.length, 5);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_accounts').get().count, 2);

  const third = await call('POST', '/api/auth/register', { business: 'Third Demo', name: 'Third', email: thirdEmail, password });
  assert.equal(third.status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_accounts').get().count, 2);
  assert.equal(db.prepare('SELECT id FROM businesses WHERE id = ?').get(firstBusinessId), undefined, 'the oldest registered copy is deleted at the cap');
  assert.equal((await call('POST', '/api/auth/login', { email: firstEmail, password })).status, 401);
  await call('POST', '/api/auth/logout', {});
  await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
});

test('a visitor cannot write into the shared demo book', async () => {
  await call('POST', '/api/auth/logout', {});
  await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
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
  await call('POST', '/api/auth/logout', {});
  await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
  const registeredBefore = db.prepare('SELECT COUNT(*) AS count FROM demo_accounts').get().count;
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
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_accounts').get().count, registeredBefore, 'reset leaves personal demo accounts intact');
  const surviving = db.prepare('SELECT u.email FROM demo_accounts d JOIN users u ON u.id = d.owner_user_id LIMIT 1').get();
  assert.ok(surviving);
  await call('POST', '/api/auth/login', { email: surviving.email, password: 'secret123' });
  assert.equal((await call('GET', '/api/customers')).body.customers.length, 5, 'a registered copy still works after shared reset');
  await call('POST', '/api/auth/logout', {});
  await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
});

test('reset is throttled so a visitor cannot hammer the database', async () => {
  await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
  const res = await call('POST', '/api/demo/reset', {});
  assert.equal(res.status, 429);
});
