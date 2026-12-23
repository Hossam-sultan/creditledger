'use strict';
/** A quote promises prices; it never moves stock, a balance or the books until it is converted. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Quote Co', name: 'Owner', email: 'q@example.com', password: 'secret123' });
  productId = (await app.call('POST', '/api/products', { sku: 'Q1', name: 'Tile', costPrice: 60, salePrice: 100, stock: 50 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'مقاولات النيل', phone: '01011112222', creditLimit: 50000 })).body.customer.id;
});
test.after(async () => { await app.close(); });

const newQuote = (over = {}) => app.call('POST', '/api/quotes', {
  customerId, items: [{ productId, qty: 10, unitPrice: 100 }], validUntil: '2030-01-31', ...over,
});

test('quotes: creating one writes no stock, no balance and no journal entry', async () => {
  const before = {
    stock: (await app.call('GET', '/api/products')).body.products.find((p) => p.id === productId).stock,
    journal: (await app.call('GET', '/api/books/journal')).body.entries.length,
  };
  const res = await newQuote();
  assert.equal(res.status, 201);
  assert.equal(res.body.code, 'QT-1001');
  assert.equal(res.body.status, 'draft');
  assert.equal(res.body.subtotal, 1000);
  assert.equal(res.body.total, 1000);
  assert.equal(res.body.items.length, 1);

  const after = {
    stock: (await app.call('GET', '/api/products')).body.products.find((p) => p.id === productId).stock,
    journal: (await app.call('GET', '/api/books/journal')).body.entries.length,
  };
  assert.equal(after.stock, before.stock, 'a quote does not move stock');
  assert.equal(after.journal, before.journal, 'a quote does not post to the books');
  const customer = (await app.call('GET', `/api/customers/${customerId}`)).body;
  assert.equal(customer.balance, 0, 'a quote is not a debt');
});

test('quotes: a bad line is refused with the reason', async () => {
  const res = await newQuote({ items: [{ productId, qty: 0, unitPrice: 100 }] });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'qty_invalid');
  const noCustomer = await app.call('POST', '/api/quotes', { items: [{ productId, qty: 1, unitPrice: 10 }] });
  assert.equal(noCustomer.body.error.code, 'customer_required');
});

test('quotes: status moves forward and a rejected quote cannot be invoiced', async () => {
  const sent = await app.call('POST', '/api/quotes/1/status', { status: 'sent' });
  assert.equal(sent.body.status, 'sent');
  const rejected = await app.call('POST', '/api/quotes/1/status', { status: 'rejected' });
  assert.equal(rejected.body.status, 'rejected');
  const convert = await app.call('POST', '/api/quotes/1/convert', {});
  assert.equal(convert.status, 400);
  assert.equal(convert.body.error.code, 'quote_rejected');
});

test('quotes: an expired quote reports itself as expired', async () => {
  const old = await newQuote({ date: '2019-12-01', validUntil: '2020-01-01' });
  assert.equal(old.body.status, 'expired');
  const list = (await app.call('GET', '/api/quotes')).body;
  assert.equal(list.quotes.find((q) => q.id === old.body.id).status, 'expired');
});

test('quotes: converting makes a real credit sale and posts the books', async () => {
  const fresh = await newQuote();
  const res = await app.call('POST', `/api/quotes/${fresh.body.id}/convert`, { paidUpfront: 400, months: 3 });
  assert.equal(res.status, 201);
  assert.equal(res.body.quote.status, 'invoiced');
  assert.equal(res.body.quote.sale_id, res.body.sale.sale.id);
  assert.equal(res.body.sale.sale.total, 1000);
  assert.equal(res.body.sale.sale.financed, 600);
  assert.equal(res.body.sale.installments.length, 3);
  assert.equal(res.body.sale.installments.reduce((s, i) => s + i.amount, 0), 600);

  const stock = (await app.call('GET', '/api/products')).body.products.find((p) => p.id === productId).stock;
  assert.equal(stock, 40, 'stock left the shop');
  const journal = (await app.call('GET', '/api/books/journal')).body.entries;
  assert.ok(journal.some((e) => e.ref_type === 'sale' && e.ref_id === res.body.sale.sale.id), 'the sale is in the books');
  const again = await app.call('POST', `/api/quotes/${fresh.body.id}/convert`, {});
  assert.equal(again.status, 400);
  assert.equal(again.body.error.code, 'quote_already_invoiced');
});
