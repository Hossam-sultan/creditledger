'use strict';
/** Targets: one number a month, with the pace that makes it mean something. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;
let today;
let period;

const r2 = (n) => Math.round(n * 100) / 100;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Target Co', name: 'Owner', email: 'tg@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'T1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 1000 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مقاولات النيل', phone: '01011110000', creditLimit: 500000 })).body.customer.id;
  today = (await app.call('GET', '/api/targets')).body.today;
  period = today.slice(0, 7);
});
test.after(async () => { await app.close(); });

test('targets: a month with no target says so instead of pretending zero is the goal', async () => {
  const d = (await app.call('GET', '/api/targets?month=2020-01')).body;
  assert.equal(d.month.hasTarget, false);
  assert.equal(d.month.salesTarget, 0);
  assert.equal(d.month.salesPct, null);
  assert.equal(d.month.onTrack, null);
});

test('targets: the current month reports what is done and the pace needed to land it', async () => {
  await app.call('POST', '/api/targets', { period, salesTarget: 30000, collectionTarget: 20000 });
  await app.call('POST', '/api/sales', { customerId, date: today, items: [{ productId, qty: 50, unitPrice: 200 }], paidUpfront: 4000, months: 1 });
  const d = (await app.call('GET', `/api/targets?month=${period}`)).body;
  const m = d.month;
  assert.equal(m.salesTarget, 30000);
  assert.equal(m.invoiced, 10000);
  assert.equal(m.salesPct, 33.33);
  assert.equal(m.collected, 4000);
  assert.equal(m.collectionPct, 20);
  assert.equal(m.dayOfMonth, Number(today.slice(8, 10)));
  assert.equal(m.daysLeft, m.daysInMonth - m.dayOfMonth);
  assert.equal(m.salesProjection, r2((10000 / m.dayOfMonth) * m.daysInMonth), 'the pace carried to the end of the month');
  assert.equal(m.salesPerDayNeeded, r2(20000 / m.daysLeft), 'what is left over the days that are left');
  assert.equal(m.onTrack, false, 'ten thousand by day 23 against a target of thirty thousand');
});

test('targets: setting the same month again replaces the numbers, it does not add a row', async () => {
  await app.call('POST', '/api/targets', { period, salesTarget: 40000, collectionTarget: 20000 });
  const after = (await app.call('GET', `/api/targets?month=${period}`)).body.month;
  assert.equal(after.salesTarget, 40000);
  assert.equal(after.salesPct, 25);
  const rows = app.db.prepare('SELECT COUNT(*) AS n FROM targets WHERE period = ?').get(period).n;
  assert.equal(rows, 1, 'one row per month');
});

test('targets: a finished month reports its own figures without a pace', async () => {
  await app.call('POST', '/api/targets', { period: '2020-01', salesTarget: 1000, collectionTarget: 500 });
  const d = (await app.call('GET', '/api/targets?month=2020-01')).body.month;
  assert.equal(d.daysLeft, 0);
  assert.equal(d.salesPerDayNeeded, 0);
  assert.equal(d.invoiced, 0);
  assert.equal(d.salesPct, 0);
});

test('targets: the history walks back month by month, oldest first, and carries this month', async () => {
  const d = (await app.call('GET', '/api/targets?months=3')).body;
  assert.equal(d.history.length, 3);
  const periods = d.history.map((h) => h.period);
  assert.deepEqual(periods, [...periods].sort(), 'oldest first');
  assert.equal(periods[periods.length - 1], period);
  assert.ok(d.history.some((h) => h.period === period && h.invoiced === 10000));
});

test('targets: a negative target is refused', async () => {
  const res = await app.call('POST', '/api/targets', { period, salesTarget: -5 });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'target_invalid');
});
