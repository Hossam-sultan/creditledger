'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

let app;
test.before(async () => {
  app = await boot();
  await app.call('POST', '/api/auth/register', { business: 'Import Co', name: 'Owner', email: 'imp@example.com', password: 'secret123' });
});
test.after(async () => { await app.close(); });

test('import: a clean customer file previews and then lands', async () => {
  const csv = 'name,phone,credit limit\nمقاولات النيل,01012345678,25000\nدلتا للبناء,01198765432,12000';
  const preview = await app.call('POST', '/api/import/preview', { kind: 'customers', csv });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.willCreate, 2);
  assert.equal(preview.body.willSkip, 0);
  const before = (await app.call('GET', '/api/customers')).body.customers.length;
  assert.equal(before, 0, 'the preview wrote nothing');
  const applied = await app.call('POST', '/api/import/apply', { kind: 'customers', csv });
  assert.equal(applied.status, 201);
  assert.equal(applied.body.created, 2);
  const customers = (await app.call('GET', '/api/customers')).body.customers;
  assert.equal(customers.length, 2);
  assert.ok(customers.some((c) => c.name === 'مقاولات النيل' && c.credit_limit === 25000));
});

test('import: Arabic headers and semicolons work', async () => {
  const csv = 'الاسم;الموبايل;حد الائتمان\nأبراج المعادي;01234567890;300000\nالزهراء للتشطيبات;01098765432;150000';
  const preview = await app.call('POST', '/api/import/preview', { kind: 'customers', csv });
  assert.equal(preview.body.delimiter, ';');
  assert.equal(preview.body.willCreate, 2);
  const applied = await app.call('POST', '/api/import/apply', { kind: 'customers', csv });
  assert.equal(applied.body.created, 2);
  const customers = (await app.call('GET', '/api/customers')).body.customers;
  assert.ok(customers.some((c) => c.name === 'أبراج المعادي' && c.credit_limit === 300000));
});

test('import: duplicates by phone are skipped, in the file and against the book', async () => {
  const csv = 'name,phone\nمقاولات النيل,01012345678\nعميل جديد,+20 100 111 2233\nعميل جديد تاني,01001112233';
  const preview = await app.call('POST', '/api/import/preview', { kind: 'customers', csv });
  assert.equal(preview.body.willCreate, 1, 'only the genuinely new number');
  const reasons = preview.body.skipped.map((s) => s.reason).sort();
  assert.deepEqual(reasons, ['phone_exists', 'phone_repeated']);
  const applied = await app.call('POST', '/api/import/apply', { kind: 'customers', csv });
  assert.equal(applied.body.created, 1);
  assert.equal(applied.body.skipped, 2);
});

test('import: a file without a name column is refused before anything is written', async () => {
  const csv = 'phone,credit limit\n01000000000,500';
  const res = await app.call('POST', '/api/import/apply', { kind: 'customers', csv });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'csv_missing_column');
});

test('import: products land with their stock in the default warehouse', async () => {
  const csv = 'sku,name,name ar,cost,price,stock,reorder\nCEM-50,Cement 50kg,أسمنت ٥٠ كيلو,180,240,600,100\nSTEEL-12,Steel bar 12mm,حديد ١٢ مم,420,560,120,30';
  const preview = await app.call('POST', '/api/import/preview', { kind: 'products', csv });
  assert.equal(preview.body.willCreate, 2);
  const applied = await app.call('POST', '/api/import/apply', { kind: 'products', csv });
  assert.equal(applied.body.created, 2);
  const products = (await app.call('GET', '/api/products')).body.products;
  const cement = products.find((p) => p.sku === 'CEM-50');
  assert.equal(cement.stock, 600);
  assert.equal(cement.cost_price, 180);
  assert.equal(cement.name_ar, 'أسمنت ٥٠ كيلو');
  const levels = (await app.call('GET', `/api/products/${cement.id}/levels`)).body.levels;
  assert.equal(levels.length, 1, 'the stock sits in one warehouse');
  assert.equal(levels[0].qty, 600);
});

test('import: re-running the same product file creates nothing new', async () => {
  const csv = 'sku,name,cost,price,stock\nCEM-50,Cement 50kg,180,240,600';
  const preview = await app.call('POST', '/api/import/preview', { kind: 'products', csv });
  assert.equal(preview.body.willCreate, 0);
  assert.equal(preview.body.skipped[0].reason, 'sku_exists');
});

test('import: quoted values with commas survive', async () => {
  const csv = 'name,phone,address\n"شركة النور, فرع المعادي",01055555555,"١٢ شارع ٩، المعادي"';
  const applied = await app.call('POST', '/api/import/apply', { kind: 'customers', csv });
  assert.equal(applied.body.created, 1);
  const customers = (await app.call('GET', '/api/customers')).body.customers;
  assert.ok(customers.some((c) => c.name === 'شركة النور, فرع المعادي'));
});
