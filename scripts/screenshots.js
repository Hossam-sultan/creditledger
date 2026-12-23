'use strict';
/**
 * Dev tool: boots the app on a spare port with a throwaway copy of the demo data, walks the real
 * pages in headless Chromium, and writes screenshots + a print PDF to /downloads.
 *   node scripts/screenshots.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');

const OUT = process.env.SHOTS_DIR || '/downloads';
const PORT = Number(process.env.SHOT_PORT || 3111);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-shots-'));
  const dbFile = path.join(dir, 'shots.db');
  const db = openDb(dbFile);
  migrate(db);
  const app = createApp(db, {});
  const server = await new Promise((r) => { const s = app.listen(PORT, () => r(s)); });
  const base = `http://127.0.0.1:${PORT}`;

  // Use the real demo seed, so the screenshots and the public demo show the same book and the same
  // figures. Nothing here invents its own numbers.
  const { seedDemo, DEMO_EMAIL, DEMO_PASSWORD } = require('../src/demo');
  seedDemo(db);
  const call = async (method, url, body, cookie) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    return { status: res.status, body: await res.json().catch(() => null), cookie: set.length ? set[0].split(';')[0] : cookie };
  };
  let c = (await call('POST', '/api/auth/login', { email: DEMO_EMAIL, password: DEMO_PASSWORD })).cookie;
  // A late-fee policy so that screen has something to preview; nothing is applied, so no figures move.
  await call('PATCH', '/api/settings', { lateFeeType: 'flat', lateFeeValue: 50, lateFeeGraceDays: 7 }, c);
  // The demo book's first sale and first customer, so the detail screens show real rows.
  const salesList = (await call('GET', '/api/sales', null, c)).body.sales;
  const s1 = { sale: salesList[salesList.length - 1] };
  const c1 = (await call('GET', '/api/customers', null, c)).body.customers.find((x) => x.phone === '01012345678');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'ar-EG' });
  const page = await ctx.newPage();
  const shot = async (name) => { await page.waitForTimeout(3600); await page.evaluate(() => document.getElementById('toast')?.classList.remove('show')); await page.waitForTimeout(350); await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }); console.log('shot', name); };

  await page.goto(base, { waitUntil: 'networkidle' });
  await shot('01-login');
  await page.fill('input[name="email"]', DEMO_EMAIL);
  await page.fill('input[name="password"]', DEMO_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.kpis', { timeout: 10000 });
  await shot('02-dashboard');

  await page.goto(`${base}/#/sales`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('03-sales');
  await page.goto(`${base}/#/sales/${s1.sale.id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.kpis');
  await shot('04-sale-detail');

  await page.goto(`${base}/#/sales/${s1.sale.id}/invoice`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('04b-invoice');
  await page.pdf({ path: path.join(OUT, 'invoice-print.pdf'), format: 'A4', printBackground: true });
  console.log('pdf invoice');

  await page.goto(`${base}/#/customers/${c1.id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.kpis');
  await shot('05-customer');
  await page.pdf({ path: path.join(OUT, 'statement-print.pdf'), format: 'A4', printBackground: true });
  console.log('pdf statement');

  await page.goto(`${base}/#/library`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.entry');
  await page.click('.entry .run');
  await page.waitForTimeout(800);
  await shot('06-library');

  await page.goto(`${base}/#/diagram`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot('07-diagram');

  await page.goto(`${base}/#/reports?tab=cash`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('08-reports');

  await page.goto(`${base}/#/latefees`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('10-latefees');

  await page.goto(`${base}/#/reminders`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('16-reminders');

  await page.goto(`${base}/#/alerts`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.card');
  await shot('27-alerts');

  await page.goto(`${base}/#/targets`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('26-targets');

  await page.goto(`${base}/#/supplier-prices`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('25-supplier-prices');

  await page.goto(`${base}/#/customers-value?days=3650`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('24-customers-value');

  await page.goto(`${base}/#/margin?days=365`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('23-margin');

  await page.goto(`${base}/#/weekly`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.kpis');
  await shot('22-weekly');

  await page.goto(`${base}/#/cashflow`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('21-cashflow');

  await page.goto(`${base}/#/quotes`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('18-quotes');

  await page.goto(`${base}/#/credits`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('19-credit-notes');

  await page.goto(`${base}/#/recurring`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('20-recurring');

  await page.goto(`${base}/#/books`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('14-books-trial-balance');

  await page.goto(`${base}/#/books?tab=pnl`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table');
  await shot('15-books-pnl');

  await page.goto(`${base}/#/settings`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#settings-form');
  await shot('11-settings');

  // vendor portal in its own context
  const vctx = await browser.newContext({ viewport: { width: 430, height: 900 }, locale: 'ar-EG' });
  const vpage = await vctx.newPage();
  await vpage.goto(base, { waitUntil: 'networkidle' });
  await vpage.fill('input[name="email"]', '01055555555');
  await vpage.fill('input[name="password"]', DEMO_PASSWORD);
  await vpage.click('button[type="submit"]');
  await vpage.waitForSelector('.kpis', { timeout: 10000 });
  await vpage.waitForTimeout(500);
  await vpage.screenshot({ path: path.join(OUT, '17-vendor-portal.png'), fullPage: true });
  console.log('shot 17-vendor-portal');

  // customer portal in its own context
  const pctx = await browser.newContext({ viewport: { width: 430, height: 900 }, locale: 'ar-EG' });
  const ppage = await pctx.newPage();
  await ppage.goto(base, { waitUntil: 'networkidle' });
  await ppage.fill('input[name="email"]', '01012345678');
  await ppage.fill('input[name="password"]', DEMO_PASSWORD);
  await ppage.click('button[type="submit"]');
  await ppage.waitForSelector('.kpis', { timeout: 10000 });
  await ppage.waitForTimeout(500);
  await ppage.screenshot({ path: path.join(OUT, '09-portal.png'), fullPage: true });
  console.log('shot 09-portal');

  await browser.close();
  await new Promise((r) => server.close(r));
  db.close();
  console.log('done');
})().catch((e) => { console.error(e); process.exit(1); });
