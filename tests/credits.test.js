'use strict';
/** Credit notes: money owed back to a customer, landing on their instalments before it becomes cash. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;
let saleId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Credit Co', name: 'Owner', email: 'cn@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'C1', name: 'Paint', costPrice: 50, salePrice: 100, stock: 100 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'دلتا للبناء', phone: '01099998888', creditLimit: 100000 })).body.customer.id;
  const sale = await app.call('POST', '/api/sales', { customerId, items: [{ productId, qty: 10, unitPrice: 100 }], paidUpfront: 0, months: 2 });
  saleId = sale.body.sale.id;
});
test.after(async () => { await app.close(); });

test('credit notes: a note lands on the oldest instalment first and lowers what is owed', async () => {
  const before = (await app.call('GET', `/api/customers/${customerId}`)).body;
  assert.equal(before.balance, 1000);
  const res = await app.call('POST', '/api/credit-notes', { customerId, net: 300, reason: 'خصم بعد البيع' });
  assert.equal(res.status, 201);
  assert.equal(res.body.code, 'CN-1001');
  assert.equal(res.body.total, 300);
  assert.equal(res.body.applied, 300);
  assert.equal(res.body.left, 0);
  assert.equal(res.body.status, 'applied');

  const after = (await app.call('GET', `/api/customers/${customerId}`)).body;
  assert.equal(after.balance, 700, 'the note reduced the debt');
  const detail = (await app.call('GET', `/api/sales/${saleId}`)).body;
  assert.equal(detail.installments[0].paid, 300, 'the first instalment absorbed it');
  assert.equal(detail.installments[0].remaining, 200);
  assert.equal(detail.installments[1].remaining, 500);
});

test('credit notes: a note bigger than the debt leaves usable credit on the account', async () => {
  const res = await app.call('POST', '/api/credit-notes', { customerId, net: 1000 });
  assert.equal(res.status, 201);
  assert.equal(res.body.applied, 700, 'only what was still owed could be absorbed');
  assert.equal(res.body.left, 300);
  assert.equal(res.body.status, 'partly_applied');
  const customer = (await app.call('GET', `/api/customers/${customerId}`)).body;
  assert.equal(customer.balance, 0);
  assert.equal(customer.credit, 300, 'the shop still owes 300');
});

test('credit notes: the leftover is refunded in cash exactly once', async () => {
  const res = await app.call('POST', '/api/credit-notes/2/refund', { method: 'cash' });
  assert.equal(res.status, 200);
  assert.equal(res.body.refunded, 300);
  assert.equal(res.body.creditNote.left, 0);
  assert.equal(res.body.creditNote.status, 'refunded');
  const again = await app.call('POST', '/api/credit-notes/2/refund', {});
  assert.equal(again.status, 400);
  assert.equal(again.body.error.code, 'nothing_left_to_refund');
  const customer = (await app.call('GET', `/api/customers/${customerId}`)).body;
  assert.equal(customer.credit, 0, 'refunded credit is no longer credit');
});

test('credit notes: both the note and its refund are in the books', async () => {
  const journal = (await app.call('GET', '/api/books/journal')).body.entries;
  const note = journal.find((e) => e.ref_type === 'credit_note' && e.ref_id === 1);
  assert.ok(note, 'the note posted');
  const debit = note.lines.reduce((s, l) => s + l.debit, 0);
  const credit = note.lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(debit, credit, 'the entry balances');
  assert.ok(note.lines.some((l) => l.code === '4010' && l.debit === 300), 'sales returns was debited');
  assert.ok(note.lines.some((l) => l.code === '1100' && l.credit === 300), 'the customer account was credited');
  const refund = journal.find((e) => e.ref_type === 'credit_refund' && e.ref_id === 2);
  assert.ok(refund, 'the refund posted');
  assert.ok(refund.lines.some((l) => l.code === '1000' && l.credit === 300), 'cash left the drawer');
});

test('credit notes: an amount of zero, a missing customer and a foreign sale are refused', async () => {
  const zero = await app.call('POST', '/api/credit-notes', { customerId, net: 0 });
  assert.equal(zero.body.error.code, 'amount_invalid');
  const ghost = await app.call('POST', '/api/credit-notes', { customerId: 9999, net: 100 });
  assert.equal(ghost.status, 404);
  const other = (await app.call('POST', '/api/customers', { name: 'عميل تاني', phone: '01112223333', creditLimit: 1000 })).body.customer.id;
  const foreign = await app.call('POST', '/api/credit-notes', { customerId: other, net: 100, saleId });
  assert.equal(foreign.body.error.code, 'sale_not_for_customer');
});
