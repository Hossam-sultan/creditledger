'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Reminder Co', name: 'Owner', email: 'rem@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'R1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 50 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مقاولات النيل', phone: '01012345678', creditLimit: 100000 })).body.customer.id;
  await app.call('POST', '/api/sales', { customerId, items: [{ productId, qty: 10, unitPrice: 200 }], paidUpfront: 0, months: 2, date: '2026-09-01' });
});
test.after(async () => { await app.close(); });

test('reminders: the queue lists overdue and due-soon instalments with a ready message', async () => {
  const res = await app.call('GET', '/api/reminders/queue?asOf=2026-12-20&days=7');
  assert.equal(res.status, 200);
  assert.ok(res.body.queue.length >= 1, 'the overdue instalments are queued');
  const row = res.body.queue[0];
  assert.equal(row.customerName, 'مقاولات النيل');
  assert.equal(row.phone, '01012345678');
  assert.ok(row.remaining > 0);
  assert.ok(row.daysLate > 0);
  assert.equal(row.kind, 'late');
  assert.match(row.body, /مقاولات النيل/);
  assert.match(row.body, /ج\.م/, 'the message carries the amount in pounds');
});

test('reminders: the same queue reads in English when asked', async () => {
  const res = await app.call('GET', '/api/reminders/queue?asOf=2026-12-20&days=7&lang=en');
  assert.match(res.body.queue[0].body, /past its due date/);
});

test('reminders: a reminder that is not yet due stays out of the window', async () => {
  const res = await app.call('GET', '/api/reminders/queue?asOf=2026-09-05&days=0');
  assert.equal(res.body.queue.filter((r) => r.daysLate < 0).length, 0, 'nothing before the due date when the window is zero');
});

test('reminders: recording a reminder keeps a log the shop can read back', async () => {
  const queue = await app.call('GET', '/api/reminders/queue?asOf=2026-12-20');
  const row = queue.body.queue[0];
  const log = await app.call('POST', '/api/reminders/log', { customerId: row.customerId, body: row.body, amount: row.remaining, dueDate: row.dueDate, kind: row.kind });
  assert.equal(log.status, 201);
  assert.equal(log.body.reminder.customer_id, row.customerId);
  const again = await app.call('GET', '/api/reminders/queue?asOf=2026-12-20');
  assert.equal(again.body.sent.length, 1);
  assert.equal(again.body.sent[0].customer_name, 'مقاولات النيل');
});

test('reminders: a reminder needs a real customer and a message', async () => {
  const noCustomer = await app.call('POST', '/api/reminders/log', { customerId: 9999, body: 'x' });
  assert.equal(noCustomer.status, 404);
  const noBody = await app.call('POST', '/api/reminders/log', { customerId });
  assert.ok([400, 422].includes(noBody.status), 'a reminder without words is refused');
});
