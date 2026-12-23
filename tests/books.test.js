'use strict';
/** The double-entry books under the ledger: chart, journal, trial balance, P&L, balance sheet. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
let productId;
let customerId;
let supplierId;

const acc = async (code) => {
  const tb = await app.call('GET', '/api/books/trial-balance');
  return tb.body.lines.find((l) => l.code === code);
};

test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Books Co', name: 'Owner', email: 'books@example.com', password: 'secret123' });
  await app.call('PATCH', '/api/settings', { vatRate: 14 });
  productId = (await app.call('POST', '/api/products', { sku: 'B1', name: 'Cement', costPrice: 100, salePrice: 200, stock: 100 })).body.product.id;
  customerId = (await app.call('POST', '/api/customers', { name: 'Nile', phone: '0100', creditLimit: 100000 })).body.customer.id;
  supplierId = (await app.call('POST', '/api/suppliers', { name: 'Delta', phone: '0111' })).body.supplier.id;
});
test.after(async () => { await app.close(); });

test('books: every business starts with a chart of accounts', async () => {
  const res = await app.call('GET', '/api/books/accounts');
  assert.equal(res.status, 200);
  const codes = res.body.accounts.map((a) => a.code);
  for (const code of ['1000', '1100', '1200', '2000', '2100', '4000', '5000', '5100']) assert.ok(codes.includes(code), `account ${code} exists`);
  assert.ok(res.body.accounts.every((a) => a.name_ar), 'every account has an Arabic name');
});

test('books: a credit sale posts one balanced entry, with VAT and cost of goods', async () => {
  const sale = await app.call('POST', '/api/sales', {
    customerId, items: [{ productId, qty: 10, unitPrice: 200 }], paidUpfront: 0, months: 2, date: '2026-12-01',
  });
  assert.equal(sale.status, 201);
  const ar = await acc('1100');
  const sales = await acc('4000');
  const vat = await acc('2100');
  const cogs = await acc('5000');
  const stock = await acc('1200');
  assert.equal(ar.net, 2280, 'debtor owes the gross total');
  assert.equal(sales.net, -2000, 'sales are credited net of VAT');
  assert.equal(vat.net, -280, 'VAT is a liability of 14%');
  assert.equal(cogs.net, 1000, 'cost of the goods sold is an expense');
  assert.equal(stock.net, -1000, 'and the stock leaves the shelf');
  const tb = await app.call('GET', '/api/books/trial-balance');
  assert.equal(tb.body.totalDebit, tb.body.totalCredit, 'the trial balance balances');
});

test('books: the upfront payment moves cash against the debtor', async () => {
  const sale = await app.call('POST', '/api/sales', {
    customerId, items: [{ productId, qty: 2, unitPrice: 200 }], paidUpfront: 100, months: 2, date: '2026-12-02',
  });
  assert.equal(sale.status, 201);
  const cash = await acc('1000');
  assert.equal(cash.net, 100, 'the counter deposit is in the cash account');
  const detail = await app.call('GET', '/api/customers/' + customerId);
  const ar = await acc('1100');
  assert.equal(ar.net, detail.body.balance ?? detail.body.summary.balance, 'the AR account equals what customers owe');
});

test('books: a payment posts to cash and reduces the debtor', async () => {
  const before = (await acc('1100')).net;
  const pay = await app.call('POST', '/api/payments', { customerId, amount: 500, method: 'bank', paidAt: '2026-12-10' });
  assert.equal(pay.status, 201);
  const after = (await acc('1100')).net;
  assert.equal(Math.round((before - after) * 100) / 100, 500);
  const bank = await acc('1010');
  assert.equal(bank.net, 500, 'a bank payment lands in the bank account, not the cash box');
});

test('books: a purchase adds stock against the supplier, and paying it clears the payable', async () => {
  const purchase = await app.call('POST', '/api/purchases', { supplierId, items: [{ productId, qty: 10, unitPrice: 120 }], paid: 200, date: '2026-12-03' });
  assert.equal(purchase.status, 201);
  const ap = await acc('2000');
  const inv = await acc('1200');
  assert.equal(ap.net, -1000, 'the supplier is owed 1200 minus the 200 paid');
  assert.equal(inv.net, 0, 'stock in equals stock sold so far (1200 bought, 1200 cost of sales)');
  const pay = await app.call('POST', `/api/suppliers/${supplierId}/payments`, { amount: 400, method: 'cash', paidAt: '2026-12-11' });
  assert.equal(pay.status, 201);
  assert.equal((await acc('2000')).net, -600);
});

test('books: an expense lands in its own category account and in the P&L', async () => {
  const e = await app.call('POST', '/api/expenses', { category: 'rent', amount: 300, note: 'إيجار', paidAt: '2026-12-04' });
  assert.equal(e.status, 201);
  const tb = await app.call('GET', '/api/books/trial-balance');
  const rent = tb.body.lines.find((l) => l.type === 'expense' && l.name === 'rent');
  assert.ok(rent, 'a rent account was created for the category');
  assert.equal(rent.net, 300);
  assert.equal(rent.nameAr, 'إيجار', 'with an Arabic name');
  const pnl = await app.call('GET', '/api/books/pnl?from=2026-01-01&to=2026-12-31');
  assert.equal(pnl.status, 200);
  assert.equal(pnl.body.expenseTotal, 1500, 'cost of goods sold (1200) plus the rent (300)');
  assert.ok(pnl.body.expenseByCategory.some((c) => c.category === 'rent' && c.amount === 300), 'the breakdown comes from the books');
  assert.equal(pnl.body.net, Math.round((pnl.body.incomeTotal - pnl.body.expenseTotal) * 100) / 100);
});

test('books: a late fee posts to late-fee income, once', async () => {
  await app.call('PATCH', '/api/settings', { lateFeeType: 'flat', lateFeeValue: 50, lateFeeGraceDays: 0 });
  const sale = await app.call('POST', '/api/sales', { customerId, items: [{ productId, qty: 1, unitPrice: 200 }], paidUpfront: 0, months: 1, date: '2026-06-01' });
  assert.equal(sale.status, 201);
  const applied = await app.call('POST', '/api/late-fees/apply', { asOf: '2026-12-20' });
  assert.ok(applied.body.applied >= 1);
  const feeIncome = await acc('4020');
  assert.ok(feeIncome.net < 0, 'late fees are income, so the account carries a credit');
  const again = await app.call('POST', '/api/late-fees/apply', { asOf: '2026-12-20' });
  assert.equal(again.body.applied, 0);
  assert.equal((await acc('4020')).net, feeIncome.net, 'a second apply posts nothing');
});

test('books: posting the same documents again writes nothing new', async () => {
  const before = (await app.call('GET', '/api/books/journal')).body.entries.length;
  const catchUp = await app.call('POST', '/api/books/catch-up', {});
  assert.equal(catchUp.status, 200);
  assert.equal(catchUp.body.posted, 0, 'everything is already in the books');
  const after = (await app.call('GET', '/api/books/journal')).body.entries.length;
  assert.equal(after, before);
});

test('books: the trial balance balances and the balance sheet agrees with it', async () => {
  const tb = await app.call('GET', '/api/books/trial-balance');
  assert.equal(tb.body.totalDebit, tb.body.totalCredit);
  const bs = await app.call('GET', '/api/books/balance-sheet');
  assert.equal(bs.status, 200);
  assert.equal(bs.body.difference, 0, 'assets equal liabilities plus equity plus profit');
  assert.ok(bs.body.assetTotal > 0);
});

test('books: the journal lists the entry with its lines for every document', async () => {
  const j = await app.call('GET', '/api/books/journal');
  assert.equal(j.status, 200);
  assert.ok(j.body.entries.length >= 5);
  const sale = j.body.entries.find((e) => e.ref_type === 'sale');
  assert.ok(sale, 'the sale is in the journal');
  assert.ok(sale.lines.length >= 4, 'with AR, sales, VAT and cost lines');
  const debit = sale.lines.reduce((s, l) => s + l.debit, 0);
  const credit = sale.lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(Math.round(debit * 100) / 100, Math.round(credit * 100) / 100, 'every entry balances');
});

test('books: catch-up posts documents that were never in the journal, exactly once', async () => {
  // A document written straight to the database, the way an old book or a manual fix would look.
  const id = Number(app.db.prepare(`INSERT INTO expenses (business_id, category, amount, paid_at, note, user_id, biz_date)
    VALUES (1, 'other', 75, '2026-12-05', 'قيد يدوي', 1, '2026-12-05')`).run().lastInsertRowid);
  const first = await app.call('POST', '/api/books/catch-up', {});
  assert.equal(first.body.posted, 1);
  const second = await app.call('POST', '/api/books/catch-up', {});
  assert.equal(second.body.posted, 0);
  const posted = app.db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE ref_type = 'expense' AND ref_id = ?").get(id).n;
  assert.equal(posted, 1);
});

test('books: opening balances post once, against the owner capital', async () => {
  const fresh = await boot();
  try {
    await fresh.call('POST', '/api/auth/register', { business: 'Opening Co', name: 'Owner', email: 'open@example.com', password: 'secret123' });
    const before = await fresh.call('GET', '/api/books/opening');
    assert.equal(before.body.posted, false);
    const posted = await fresh.call('POST', '/api/books/opening', { cash: 20000, stock: 15000, date: '2026-01-01' });
    assert.equal(posted.status, 201);
    assert.equal(posted.body.posted, true);
    const tb = await fresh.call('GET', '/api/books/trial-balance');
    const cash = tb.body.lines.find((l) => l.code === '1000');
    const stock = tb.body.lines.find((l) => l.code === '1200');
    const capital = tb.body.lines.find((l) => l.code === '3000');
    assert.equal(cash.net, 20000);
    assert.equal(stock.net, 15000);
    assert.equal(capital.net, -35000, 'capital is a credit of everything the shop started with');
    assert.equal(tb.body.totalDebit, tb.body.totalCredit);
    const twice = await fresh.call('POST', '/api/books/opening', { cash: 1000, stock: 0 });
    assert.equal(twice.status, 409, 'opening balances cannot be posted twice');
    const state = await fresh.call('GET', '/api/books/opening');
    assert.equal(state.body.cash, 20000, 'the first figures stand');
  } finally { await fresh.close(); }
});

test('books: the demo seed is a coherent business, not a shop with an empty till', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { openDb, migrate } = require('../src/db');
  const { createApp } = require('../src/app');
  const { seedDemo, DEMO_EMAIL, DEMO_PASSWORD } = require('../src/demo');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-seed-books-'));
  const db = openDb(path.join(dir, 'seed.db'));
  migrate(db);
  seedDemo(db);
  const server = await new Promise((r) => { const s = createApp(db, { demo: true }).listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (set.length) cookie = set[0].split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try {
    await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD });
    const tb = await call('GET', '/api/books/trial-balance');
    const at = (code) => tb.body.lines.find((l) => l.code === code).net;
    assert.ok(at('1000') > 0, 'the demo till holds money');
    assert.ok(at('1200') > 0, 'the demo has stock on the shelf');
    assert.equal(tb.body.totalDebit, tb.body.totalCredit, 'and the trial balance still balances');
    const pnl = await call('GET', '/api/books/pnl');
    assert.ok(pnl.body.net > 0, 'the sample business makes a modest profit, not a loss');
    const bs = await call('GET', '/api/books/balance-sheet');
    assert.equal(bs.body.difference, 0, 'assets equal liabilities plus equity plus profit');
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
