'use strict';
/** The page renders and wires itself up without a browser: jsdom + the real app.js. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const i18nJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');

function renderWith(me) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/#/' });
  const { window } = dom;
  window.fetch = async (url) => {
    if (String(url).includes('/api/auth/me')) {
      if (!me) return { ok: false, status: 401, text: async () => JSON.stringify({ error: { code: 'not_signed_in' } }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ user: me, license: { plan: 'free' } }) };
    }
    if (String(url).includes('/api/reports/analytics')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        asOf: '2026-12-22', range: { from: '2026-11-23', to: '2026-12-22', days: 30 },
        kpis: { outstanding: 8280, overdue: 3093.33, overdueCount: 3, dueWeek: 0, invoicedAll: 12000, salesToday: 0, salesTodayCount: 0,
          salesMonth: 2400, salesMonthCount: 1, avgTicket: 2400, salesRange: 4800, salesRangeCount: 2, collectedToday: 0, collectedMonth: 950,
          collectedRange: 2300, marginMonth: 690, marginRange: 1200, expensesMonth: 3000, expensesRange: 3000, refundsRange: 0, returnsRange: 0,
          netMonth: -2050, payables: 4100, stockValue: 20340, stockRetail: 26000, collectionRate: 48, returnRate: 0, onTimeRate: 80, netWorth: 24520 },
        aging: { current: 5186.67, d1_30: 2093.33, d31_60: 1000, d61_90: 0, d90plus: 0, total: 8280 },
        trends: { salesByDay: [{ day: '2026-12-01', count: 1, total: 2400 }], collectedByDay: [{ day: '2026-12-10', total: 950 }],
          months: [{ ym: '2026-12', invoiced: 2400, collected: 950, expenses: 3000 }], expensesByCategory: [] },
        customers: { total: 3, withBalance: 2, newThisMonth: 1, active30: 2, dormant60: 1, overLimit: 0, overLimitRows: [], noPhone: 0,
          topDebtors: [{ customerId: 1, name: 'Nile', owed: 4000, worst: 20, limit: 25000, risk: 55 }],
          topByRevenue: [{ id: 1, name: 'Nile', total: 4800, sales: 1 }] },
        stock: { products: 4, units: 60, value: 20340, retail: 26000, low: 1, deadCount: 0, deadValue: 0,
          byWarehouse: [{ id: 1, name: 'Main warehouse', name_ar: 'المخزن الرئيسي', units: 60, value: 20340 }],
          topProducts: [{ id: 1, name: 'Cement', name_ar: 'أسمنت', qty: 20, revenue: 4800, margin: 1200 }],
          lowRows: [{ id: 2, sku: 'T', name: 'Tile', name_ar: '', stock: 8, reorder_level: 12 }], deadRows: [] },
        suppliers: { count: 1, owed: 4100, top: [{ id: 1, name: 'Delta Paints', owed: 4100 }], purchasesMonth: 6100, purchasesMonthCount: 1 },
        operations: { salesTodayCount: 0, salesMonthCount: 1, installmentsOpen: 5, installmentsDueWeek: 1, paidLate: 2, voids: 0, returnsCount: 0, paymentsCount: 1 },
        staff: [{ id: 1, name: 'Hossam', role: 'owner', sales: 2, amount: 4800, collected: 950 }],
      }) };
    }
    return { ok: true, status: 200, text: async () => '{}' };
  };
  window.eval(i18nJs);
  window.eval(appJs);
  return window;
}

/** A page rendered at a given hash, with a fetch that answers the lists that page asks for. */
function pageAt(hash, me, extra = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: `http://localhost/${hash}` });
  const { window } = dom;
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/auth/me')) return { ok: true, status: 200, text: async () => JSON.stringify({ user: me, demo: !!extra.demo, license: { plan: 'free', limits: { customers: 25, users: 5 } } }) };
    if (u.includes('/api/settings')) return { ok: true, status: 200, text: async () => JSON.stringify({ business: { id: 1, name: 'النور', currency: 'EGP', tz: 'Africa/Cairo', vat_rate: 0, late_fee_type: 'flat', late_fee_value: 50, late_fee_grace_days: 7 } }) };
    if (u.includes('/api/license')) return { ok: true, status: 200, text: async () => JSON.stringify({ license: { plan: 'free', limits: { customers: 25, users: 5 } } }) };
    if (u.includes('/api/users')) return { ok: true, status: 200, text: async () => JSON.stringify({ users: [] }) };
    if (u.includes('/api/customers')) return { ok: true, status: 200, text: async () => JSON.stringify({ customers: [] }) };
    if (u.includes('/api/products')) return { ok: true, status: 200, text: async () => JSON.stringify({ products: [] }) };
    if (u.includes('/api/suppliers')) return { ok: true, status: 200, text: async () => JSON.stringify({ suppliers: [] }) };
    if (u.includes('/api/purchases')) return { ok: true, status: 200, text: async () => JSON.stringify({ purchases: [] }) };
    if (u.includes('/api/late-fees/preview')) return { ok: true, status: 200, text: async () => JSON.stringify({ policy: { late_fee_type: 'flat', late_fee_value: 50, late_fee_grace_days: 7 }, today: '2026-12-23', total: 50,
      rows: [{ id: 1, customerName: 'النيل', saleCode: 'CR-1001', dueDate: '2026-12-05', daysLate: 18, amount: 1000, remaining: 500, fee: 50 }] }) };
    if (u.includes('/api/warehouses')) return { ok: true, status: 200, text: async () => JSON.stringify({ warehouses: [{ id: 1, name: 'Main', name_ar: 'الرئيسي', units: 0, is_default: 1 }] }) };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  window.eval(i18nJs);
  window.eval(appJs);
  return window;
}

const owner = { id: 1, name: 'Hossam', role: 'owner', lang: 'ar', currency: 'EGP', permissions: ['read', 'write', 'money', 'costs', 'settings', 'users', 'admin', 'backup'] };

test('a signed-out visitor gets the login form', async () => {
  const window = renderWith(null);
  await new Promise((r) => setTimeout(r, 150));
  const app = window.document.getElementById('app');
  assert.match(app.innerHTML, /auth-form/);
  assert.match(app.innerHTML, /password/);
});

test('a signed-in owner gets the shell, the nav and the dashboard numbers', async () => {
  const window = renderWith(owner);
  await new Promise((r) => setTimeout(r, 200));
  const app = window.document.getElementById('app');
  assert.match(app.innerHTML, /Credit<span>Ledger<\/span>/);
  assert.match(app.innerHTML, /#\/sales/);
  assert.match(app.innerHTML, /8,280/);
  assert.match(app.innerHTML, /Nile/, 'debtors table renders');
  assert.equal(window.document.documentElement.dir, 'rtl', 'Arabic is the default direction');
});

test('the owner navigation keeps every route behind five shortcuts and two grouped menus', async () => {
  const window = renderWith(owner);
  await new Promise((r) => setTimeout(r, 200));
  const doc = window.document;
  const expected = [
    ['#/', 'dashboard'], ['#/sales', 'sales'], ['#/customers', 'customers'], ['#/products', 'products'],
    ['#/quotes', 'quotes'], ['#/recurring', 'recurring'], ['#/credits', 'creditNotes'], ['#/suppliers', 'suppliers'],
    ['#/payments', 'payments'], ['#/cashflow', 'cashflow'], ['#/weekly', 'weekly'], ['#/margin', 'margin'],
    ['#/customers-value', 'customersValue'], ['#/supplier-prices', 'supplierPrices'], ['#/targets', 'targets'],
    ['#/alerts', 'alerts'], ['#/reports', 'reports'], ['#/reminders', 'reminders'], ['#/books', 'books'],
    ['#/latefees', 'lateFees'], ['#/library', 'library'], ['#/diagram', 'diagram'], ['#/settings', 'settings'],
  ];
  const desktopLinks = [...doc.querySelectorAll('.desktop-nav .nav-link')];
  assert.equal(doc.querySelectorAll('.desktop-nav .shortcut').length, 5);
  assert.equal(doc.querySelectorAll('.desktop-nav .nav-group').length, 2);
  assert.equal(desktopLinks.length, 23);
  for (const [href, key] of expected) {
    assert.equal(desktopLinks.filter((link) => link.getAttribute('href') === href).length, 1, `${href} remains in desktop navigation`);
    assert.equal(desktopLinks.find((link) => link.getAttribute('href') === href).textContent, window.I18N.ar[key], `${key} keeps its Arabic label`);
  }
  const mobileLinks = [...doc.querySelectorAll('#mobile-nav .nav-link')];
  assert.equal(mobileLinks.length, 23);
  assert.equal(doc.querySelectorAll('#mobile-nav .drawer-group').length, 2);
  const open = doc.getElementById('nav-open');
  const drawer = doc.getElementById('mobile-nav');
  open.click();
  assert.equal(drawer.hidden, false);
  assert.equal(open.getAttribute('aria-expanded'), 'true');
  doc.getElementById('nav-close').click();
  assert.equal(drawer.hidden, true);
  assert.equal(open.getAttribute('aria-expanded'), 'false');
  open.click();
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(drawer.hidden, true);
});

test('the customer portal renders for a customer login, with no shop navigation', async () => {
  const customer = { id: 9, name: 'Cust', role: 'customer', lang: 'ar', currency: 'EGP', customerId: 1, permissions: ['portal'] };
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/#/' });
  const { window } = dom;
  window.fetch = async (url) => {
    if (String(url).includes('/api/auth/me')) return { ok: true, status: 200, text: async () => JSON.stringify({ user: customer, demo: false }) };
    if (String(url).includes('/api/portal/me')) return { ok: true, status: 200, text: async () => JSON.stringify({
      customer: { id: 1, name: 'مقاولات النيل', phone: '01012345678', credit_limit: 5000 },
      business: { name: 'النور', phone: '0100', currency: 'EGP' },
      summary: { balance: 300, aging: { current: 0, d1_30: 100, d31_60: 0, d61_90: 0, d90plus: 0, total: 100 } },
      installments: [{ saleCode: 'CR-1001', dueDate: '2026-12-05', amount: 100, remaining: 100 }],
      payments: [{ paid_at: '2026-12-10', amount: 50 }],
      sales: [],
    }) };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  window.eval(i18nJs);
  window.eval(appJs);
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        const out = window.document.getElementById('app').innerHTML;
        assert.match(out, /مقاولات النيل/);
        assert.match(out, /CR-1001/);
        assert.ok(!/#\/sales/.test(out), 'a customer never sees shop navigation');
        assert.ok(!/is not defined/.test(out), 'no render error');
        resolve();
      } catch (e) { reject(e); }
    }, 200);
  });
});

test('the add-customer form actually submits, instead of reloading the page', async () => {
  // Regression: the button used a comma operator, so the form was never wired and the browser did
  // a native GET submit - the customer was never saved and the page came back empty.
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/#/customers' });
  const { window } = dom;
  const calls = [];
  window.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body });
    if (String(url).includes('/api/auth/me')) return { ok: true, status: 200, text: async () => JSON.stringify({ user: owner, license: { plan: 'free' } }) };
    if (String(url).includes('/api/customers') && (opts.method || 'GET') === 'GET') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ customers: [{ id: 1, name: 'Nile', phone: '0100', credit_limit: 5000, balance: 1000 }] }) };
    }
    if (String(url).includes('/api/customers') && opts.method === 'POST') {
      return { ok: true, status: 201, text: async () => JSON.stringify({ customer: { id: 2, name: 'New' } }) };
    }
    return { ok: true, status: 200, text: async () => '{}' };
  };
  window.eval(i18nJs);
  window.eval(appJs);
  await new Promise((r) => setTimeout(r, 200));

  const doc = window.document;
  doc.getElementById('new-customer').click();
  await new Promise((r) => setTimeout(r, 50));
  const form = doc.getElementById('customer-form');
  assert.ok(form, 'the form opens');
  form.querySelector('input[name="name"]').value = 'عميل جديد';
  form.querySelector('input[name="creditLimit"]').value = '5000';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 120));

  const post = calls.find((c) => c.method === 'POST' && c.url.includes('/api/customers'));
  assert.ok(post, 'submitting posts the new customer');
  assert.match(String(post.body), /عميل جديد/);
});

test('the language switch flips direction and labels', async () => {
  const window = renderWith(owner);
  await new Promise((r) => setTimeout(r, 200));
  const btn = window.document.getElementById('lang');
  assert.ok(btn, 'language button exists');
  btn.click();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(window.document.documentElement.dir, 'ltr');
  assert.match(window.document.getElementById('app').innerHTML, /Dashboard/);
});

test('the demo reset lives in settings, not in the public banner, and every form there is wired', async () => {
  const window = pageAt('#/settings', owner, { demo: true });
  await new Promise((r) => setTimeout(r, 250));
  const doc = window.document;
  const banner = doc.querySelector('.demo-banner');
  assert.ok(banner, 'the banner still tells the visitor it is a demo');
  assert.equal(banner.querySelector('#demo-reset'), null, 'the reset is not advertised in the banner');
  assert.ok(doc.getElementById('demo-reset'), 'the reset is available in settings');
  assert.equal(typeof doc.getElementById('settings-form').onsubmit, 'function', 'settings form is wired');
  assert.equal(typeof doc.getElementById('user-form').onsubmit, 'function', 'user form is wired');
});

test('the add-product and add-supplier forms are wired, not left to a native submit', async () => {
  for (const [hash, button, form, field] of [['#/products', 'new-product', 'product-form', 'sku'], ['#/suppliers', 'new-supplier', 'supplier-form', 'name']]) {
    const window = pageAt(hash, owner);
    await new Promise((r) => setTimeout(r, 200));
    const doc = window.document;
    const btn = doc.getElementById(button);
    assert.ok(btn, `${button} exists on ${hash}`);
    btn.click();
    await new Promise((r) => setTimeout(r, 60));
    const el = doc.getElementById(form);
    assert.ok(el, `${form} opens`);
    assert.equal(typeof el.onsubmit, 'function', `${form} has a submit handler`);
    assert.ok(el.querySelector(`input[name="${field}"]`), `${form} has its fields`);
  }
});

test('a signed-out demo offers an English one-click entry and lands in the owner account', async () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/#/' });
  const { window } = dom;
  window.localStorage.setItem('cl-lang', 'en');
  const demoOwner = { ...owner, email: 'demo@creditledger.local', role: 'owner', lang: 'en' };
  const calls = [];
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, body: opts.body });
    if (u.includes('/api/demo')) return { ok: true, status: 200, text: async () => JSON.stringify({ demo: true }) };
    if (u.includes('/api/auth/me')) return { ok: false, status: 401, text: async () => JSON.stringify({ error: { code: 'not_signed_in' } }) };
    if (u.includes('/api/auth/demo-login')) return { ok: true, status: 200, text: async () => JSON.stringify({ user: demoOwner, demo: true }) };
    if (u.includes('/api/reports/analytics')) return { ok: true, status: 200, text: async () => JSON.stringify({ kpis: {}, aging: {}, trends: { salesByDay: [], collectedByDay: [], months: [], expensesByCategory: [] }, customers: { topDebtors: [], topByRevenue: [], overLimitRows: [] }, stock: { byWarehouse: [], topProducts: [], lowRows: [], deadRows: [] }, suppliers: { top: [] }, operations: {}, staff: [] }) };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  window.eval(i18nJs);
  window.eval(appJs);
  await new Promise((r) => setTimeout(r, 150));
  const doc = window.document;
  const button = doc.getElementById('demo-login');
  assert.ok(button, 'the button is shown before sign-in');
  assert.equal(button.textContent, 'Enter Demo');
  assert.match(doc.querySelector('.demo-entry').textContent, /sample data/i);
  assert.match(doc.querySelector('.demo-entry').textContent, /not saved/i);
  button.click();
  await new Promise((r) => setTimeout(r, 250));
  const request = calls.find((c) => c.url.includes('/api/auth/demo-login'));
  assert.ok(request, 'the button calls the dedicated demo-only route');
  assert.equal(request.body, '{}', 'it does not send user-selected account details');
  assert.ok(doc.querySelector('.demo-banner'), 'the dashboard shows the read-only demo banner');
  assert.equal(doc.documentElement.lang, 'en');
});

test('the demo banner appears straight after signing in, without a reload', async () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/#/' });
  const { window } = dom;
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/auth/me')) return { ok: false, status: 401, text: async () => JSON.stringify({ error: { code: 'not_signed_in' } }) };
    if (u.includes('/api/auth/login')) return { ok: true, status: 200, text: async () => JSON.stringify({ user: owner, demo: true }) };
    if (u.includes('/api/reports/analytics')) return { ok: true, status: 200, text: async () => JSON.stringify({ kpis: {}, aging: {}, trends: { salesByDay: [], collectedByDay: [], months: [], expensesByCategory: [] }, customers: { topDebtors: [], topByRevenue: [], overLimitRows: [] }, stock: { byWarehouse: [], topProducts: [], lowRows: [], deadRows: [] }, suppliers: { top: [] }, operations: {}, staff: [] }) };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  window.eval(i18nJs);
  window.eval(appJs);
  await new Promise((r) => setTimeout(r, 150));
  const doc = window.document;
  doc.querySelector('#auth-form input[name="email"]').value = 'demo@creditledger.local';
  doc.querySelector('#auth-form input[name="password"]').value = 'demo12345';
  doc.getElementById('auth-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(doc.querySelector('.demo-banner'), 'the banner is there right after sign-in');
});

test('the late-fee apply button is wired to its handler', async () => {
  const window = pageAt('#/latefees', owner);
  await new Promise((r) => setTimeout(r, 200));
  const btn = window.document.getElementById('apply-fees');
  assert.ok(btn, 'the apply button renders for a manager or owner');
  assert.equal(typeof btn.onclick, 'function', 'and it is wired');
});
