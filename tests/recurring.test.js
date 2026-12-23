'use strict';
/** Recurring invoices: a template becomes a real sale on its own date, once per period. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;
let templateId;
let today;

/** The business's own today, from the API, so the test never disagrees with the app about the date. */
const monthsBack = (dateStr, months) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1));
  return target.toISOString().slice(0, 10);
};

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Repeat Co', name: 'Owner', email: 'r@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'R1', name: 'Maintenance visit', costPrice: 100, salePrice: 500, stock: 100 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مصنع الزهراء', phone: '01033334444', creditLimit: 50000 })).body.customer.id;
  today = (await app.call('GET', '/api/recurring')).body.today;
});
test.after(async () => { await app.close(); });

test('recurring: a template is stored with its lines and its next run date', async () => {
  const res = await app.call('POST', '/api/recurring', {
    customerId, name: 'صيانة شهرية', freq: 'monthly', months: 1, nextRun: monthsBack(today, 2),
    items: [{ productId, qty: 1, unitPrice: 500 }],
  });
  assert.equal(res.status, 201);
  templateId = res.body.id;
  assert.equal(res.body.freq, 'monthly');
  assert.equal(res.body.subtotal, 500);
  assert.equal(res.body.next_run, monthsBack(today, 2));
  assert.equal(res.body.items.length, 1);
});

test('recurring: running it creates one sale per missed period and moves the date forward', async () => {
  const run = await app.call('POST', '/api/recurring/run', {});
  assert.equal(run.status, 200);
  assert.equal(run.body.created.length, 3, 'October, November and December are all due');
  assert.equal(run.body.failed.length, 0);
  assert.deepEqual(run.body.created.map((c) => c.date), [monthsBack(today, 2), monthsBack(today, 1), monthsBack(today, 0)]);

  const list = (await app.call('GET', '/api/recurring')).body;
  const template = list.recurring.find((r) => r.id === templateId);
  // The template bills on the first of the month, so the next period is the first of next month.
  const nextMonth = new Date(`${today}T00:00:00Z`);
  nextMonth.setUTCDate(1);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  assert.equal(template.next_run, nextMonth.toISOString().slice(0, 10), 'the next period is the first one not yet billed');
  assert.equal(template.runs, 3);
  assert.equal(template.due, false);

  const sales = (await app.call('GET', '/api/sales')).body.sales;
  assert.equal(sales.length, 3);
  assert.ok(sales.every((s) => s.total === 500));
  const stock = (await app.call('GET', '/api/products')).body.products.find((p) => p.id === productId).stock;
  assert.equal(stock, 97, 'every generated sale moved stock');
  const journal = (await app.call('GET', '/api/books/journal')).body.entries.filter((e) => e.ref_type === 'sale');
  assert.equal(journal.length, 3, 'every generated sale posted');
});

test('recurring: running again on the same day creates nothing', async () => {
  const run = await app.call('POST', '/api/recurring/run', {});
  assert.equal(run.body.created.length, 0);
});

test('recurring: a paused template stays quiet, and resuming brings it back', async () => {
  const paused = await app.call('PATCH', `/api/recurring/${templateId}`, { active: false, nextRun: today });
  assert.equal(paused.body.active, 0);
  const run = await app.call('POST', '/api/recurring/run', {});
  assert.equal(run.body.created.length, 0, 'a paused template never fires');
  await app.call('PATCH', `/api/recurring/${templateId}`, { active: true });
  const again = await app.call('POST', '/api/recurring/run', {});
  assert.equal(again.body.created.length, 1);
});

test('recurring: a template that cannot be billed reports why and keeps its date', async () => {
  const tight = (await app.call('POST', '/api/customers', { name: 'عميل بحد ضيق', phone: '01077776666', creditLimit: 100 })).body.customer.id;
  const res = await app.call('POST', '/api/recurring', {
    customerId: tight, name: 'عقد صغير', freq: 'weekly', months: 1, nextRun: today,
    items: [{ productId, qty: 1, unitPrice: 500 }],
  });
  assert.equal(res.status, 201);
  const run = await app.call('POST', '/api/recurring/run', {});
  const failure = run.body.failed.find((f) => f.recurringId === res.body.id);
  assert.ok(failure, 'the failure is reported, not swallowed');
  assert.equal(failure.error.code, 'credit_limit_exceeded');
  const list = (await app.call('GET', '/api/recurring')).body;
  assert.equal(list.recurring.find((r) => r.id === res.body.id).next_run, today, 'it stays due for after the limit is raised');
});

test('recurring: a template with no lines is refused', async () => {
  const res = await app.call('POST', '/api/recurring', { customerId, name: 'فاضي', items: [] });
  assert.equal(res.body.error.code, 'items_required');
});
