'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
test.before(async () => { app = await boot(); });
test.after(async () => { await app.close(); });

const reg = (email, extra = {}) => app.call('POST', '/api/auth/register', { business: 'Nile Trading', name: 'Owner', email, password: 'secret123', ...extra });

test('auth: registers a business and signs the owner in', async () => {
  const res = await reg('a@example.com');
  assert.equal(res.status, 201);
  assert.equal(res.body.user.role, 'owner');
  assert.ok(res.body.user.permissions.includes('settings'));
  const me = await app.call('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, 'a@example.com');
});

test('auth: rejects a short password and a duplicate email', async () => {
  const short = await app.call('POST', '/api/auth/register', { business: 'X', name: 'X', email: 'b@example.com', password: 'short' });
  assert.equal(short.status, 400);
  assert.equal(short.body.error.code, 'password_too_short');
  const dup = await reg('a@example.com');
  assert.equal(dup.status, 409);
});

test('auth: wrong password is refused, right one works, logout ends the session', async () => {
  await reg('c@example.com');
  const bad = await app.call('POST', '/api/auth/login', { email: 'c@example.com', password: 'nope' });
  assert.equal(bad.status, 401);
  const good = await app.call('POST', '/api/auth/login', { email: 'c@example.com', password: 'secret123' });
  assert.equal(good.status, 200);
  await app.call('POST', '/api/auth/logout', {});
  const me = await app.call('GET', '/api/auth/me');
  assert.equal(me.status, 401);
});

test('auth: the demo quick-login route is unavailable outside demo mode', async () => {
  const res = await app.call('POST', '/api/auth/demo-login', {});
  assert.equal(res.status, 404);
});

test('auth: mutations without the fetch header are refused (CSRF guard)', async () => {
  const res = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com', password: 'secret123' }) });
  assert.equal(res.status, 403);
});

test('products and customers: create, list, validate', async () => {
  await reg('shop@example.com');
  const p = await app.call('POST', '/api/products', { sku: 'CEM-50', name: 'Cement 50kg', costPrice: 180, salePrice: 240, stock: 40, reorderLevel: 10 });
  assert.equal(p.status, 201);
  const dup = await app.call('POST', '/api/products', { sku: 'CEM-50', name: 'Other', costPrice: 1, salePrice: 2 });
  assert.equal(dup.status, 409);
  const c = await app.call('POST', '/api/customers', { name: 'Nile Contracting', phone: '01012345678', creditLimit: 25000 });
  assert.equal(c.status, 201);
  const list = await app.call('GET', '/api/products');
  assert.equal(list.body.products.length, 1);
});

test('sales: credit limit is enforced, stock is drawn, instalments are created', async () => {
  await reg('sales@example.com');
  const prod = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 40 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'Delta', phone: '011', creditLimit: 5000 })).body.customer;

  const tooBig = await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 30, unitPrice: 240 }], paidUpfront: 0, months: 3 });
  assert.equal(tooBig.status, 422);
  assert.equal(tooBig.body.error.code, 'credit_limit_exceeded');

  const ok = await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 10, unitPrice: 240 }], paidUpfront: 400, months: 4 });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.sale.total, 2400);
  assert.equal(ok.body.installments.length, 4);
  assert.equal(ok.body.totals.owed, 2000);

  const after = (await app.call('GET', '/api/products')).body.products[0];
  assert.equal(after.stock, 30);

  const over = await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 40, unitPrice: 240 }], paidUpfront: 0, months: 2 });
  assert.equal(over.status, 422);
  assert.ok(['insufficient_stock', 'credit_limit_exceeded'].includes(over.body.error.code));
});

test('payments: allocated oldest first, balance falls, overpayment refused', async () => {
  await reg('pay@example.com');
  const prod = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 100 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'Zahra', phone: '012', creditLimit: 50000 })).body.customer;
  const sale = (await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 10, unitPrice: 240 }], paidUpfront: 0, months: 3 })).body;
  const firstDue = sale.installments[0].dueDate;

  const pay = await app.call('POST', '/api/payments', { customerId: cust.id, amount: 800, method: 'cash' });
  assert.equal(pay.status, 201);
  assert.equal(pay.body.balance, 1600);

  const detail = (await app.call('GET', `/api/sales/${sale.sale.id}`)).body;
  assert.equal(detail.installments[0].remaining, 0, 'oldest instalment is cleared first');
  assert.equal(detail.installments[1].remaining, 800);
  assert.equal(detail.installments[2].remaining, 800);
  assert.equal(detail.installments[0].dueDate, firstDue);

  const tooMuch = await app.call('POST', '/api/payments', { customerId: cust.id, amount: 99999 });
  assert.equal(tooMuch.status, 422);
  assert.equal(tooMuch.body.error.code, 'payment_exceeds_balance');
});

test('returns: restock, credit the customer, and refuse more than was sold', async () => {
  await reg('ret@example.com');
  const prod = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 50 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'Retail', phone: '015', creditLimit: 50000 })).body.customer;
  const sale = (await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 10, unitPrice: 240 }], paidUpfront: 0, months: 2 })).body;

  const ret = await app.call('POST', `/api/sales/${sale.sale.id}/returns`, { items: [{ productId: prod.id, qty: 2 }], restock: true, reason: 'damaged' });
  assert.equal(ret.status, 201);
  assert.equal(ret.body.detail.totals.owed, 1920);
  assert.equal((await app.call('GET', '/api/products')).body.products[0].stock, 42);

  const tooMany = await app.call('POST', `/api/sales/${sale.sale.id}/returns`, { items: [{ productId: prod.id, qty: 9 }] });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error.code, 'return_qty_invalid');
});

test('roles: a cashier cannot see costs or settings, a manager can', async () => {
  await reg('roles@example.com');
  const made = await app.call('POST', '/api/users', { name: 'Cash', email: 'cash@example.com', password: 'secret123', role: 'cashier' });
  assert.equal(made.status, 201);
  const manager = await app.call('POST', '/api/users', { name: 'Mgr', email: 'mgr@example.com', password: 'secret123', role: 'manager' });
  assert.equal(manager.status, 201);

  const ownerCookie = app.getCookie();
  await app.call('POST', '/api/auth/logout', {});
  await app.call('POST', '/api/auth/login', { email: 'cash@example.com', password: 'secret123' });
  assert.equal((await app.call('GET', '/api/reports/profit')).status, 403);
  assert.equal((await app.call('GET', '/api/users')).status, 403);
  assert.equal((await app.call('GET', '/api/reports/dashboard')).status, 200);

  await app.call('POST', '/api/auth/logout', {});
  await app.call('POST', '/api/auth/login', { email: 'mgr@example.com', password: 'secret123' });
  assert.equal((await app.call('GET', '/api/reports/profit')).status, 200);
  assert.equal((await app.call('GET', '/api/users')).status, 200);
  app.setCookie(ownerCookie);
});

test('customer portal: a customer sees his own account and nothing else', async () => {
  await reg('portal@example.com');
  const prod = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 50 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'Portal Customer', phone: '01099998888', creditLimit: 10000 })).body.customer;
  await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 5, unitPrice: 240 }], paidUpfront: 0, months: 2 });
  const portal = await app.call('POST', `/api/customers/${cust.id}/portal`, { phone: '01099998888', password: 'portalpass1' });
  assert.equal(portal.status, 201);

  const ownerCookie = app.getCookie();
  await app.call('POST', '/api/auth/logout', {});
  const login = await app.call('POST', '/api/auth/login', { email: '01099998888', password: 'portalpass1' });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'customer');
  const mine = await app.call('GET', '/api/portal/me');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.customer.name, 'Portal Customer');
  assert.equal(mine.body.summary.balance, 1200);
  assert.equal((await app.call('GET', '/api/sales')).status, 403);
  assert.equal((await app.call('GET', '/api/customers')).status, 403);
  app.setCookie(ownerCookie);
});

test('dashboard and cash report add up to the same money', async () => {
  await reg('rep@example.com');
  const prod = (await app.call('POST', '/api/products', { sku: 'P1', name: 'Cement', costPrice: 180, salePrice: 240, stock: 100 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'Rep', phone: '016', creditLimit: 50000 })).body.customer;
  await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 10, unitPrice: 240 }], paidUpfront: 400, months: 4 });
  await app.call('POST', '/api/payments', { customerId: cust.id, amount: 500, method: 'cash' });
  await app.call('POST', '/api/expenses', { category: 'rent', amount: 100, note: 'shop' });

  const dash = (await app.call('GET', '/api/reports/dashboard')).body;
  const cash = (await app.call('GET', '/api/reports/cash')).body;
  assert.equal(dash.kpis.outstanding, 1500);
  assert.equal(cash.invoiced, 2400);
  assert.equal(cash.collected, 900);
  assert.equal(cash.expenses, 100);
  assert.equal(cash.net, 800);
  assert.equal(cash.stillOwed, 1500);
});

test('backup: the owner downloads a real database snapshot', async () => {
  await reg('backup@example.com');
  const res = await fetch(`${app.base}/api/admin/backup`, { headers: { cookie: app.getCookie() } });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf.length > 1000);
  assert.equal(buf.subarray(0, 15).toString(), 'SQLite format 3');
});

test('VAT: a business with a rate adds tax on top and keeps the margin pre-tax', async () => {
  await reg('vat@example.com');
  await app.call('PATCH', '/api/settings', { vatRate: 14 });
  const settings = (await app.call('GET', '/api/settings')).body.business;
  assert.equal(settings.vat_rate, 14);
  const prod = (await app.call('POST', '/api/products', { sku: 'V1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 10 })).body.product;
  const cust = (await app.call('POST', '/api/customers', { name: 'VAT Co', phone: '019', creditLimit: 10000 })).body.customer;
  const sale = await app.call('POST', '/api/sales', { customerId: cust.id, items: [{ productId: prod.id, qty: 2, unitPrice: 200 }], paidUpfront: 0, months: 2 });
  assert.equal(sale.status, 201);
  assert.equal(sale.body.sale.subtotal, 400);
  assert.equal(sale.body.sale.vat, 56);
  assert.equal(sale.body.sale.total, 456);
  assert.equal(sale.body.totals.margin, 200, 'margin is measured before tax');
  assert.equal(sale.body.installments[0].amount + sale.body.installments[1].amount, 456);
});
