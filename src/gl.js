'use strict';
/**
 * Double-entry books under the credit ledger.
 *
 * The shop's daily work already records who owes what. This module keeps the accounting view of the
 * same documents: a small chart of accounts, one journal entry per source document, and lines that
 * must balance. Nothing here changes a customer's balance - it explains it in the language an
 * accountant, a bank or a tax officer expects.
 *
 * Rules (see docs/GL-DESIGN.md):
 *   credit sale   Dr AR total, Dr COGS cost  |  Cr Sales subtotal, Cr VAT, Cr Inventory cost
 *   upfront       Dr Cash                    |  Cr AR
 *   payment       Dr Cash/Bank               |  Cr AR
 *   return        Dr Sales returns + VAT + Inventory  |  Cr AR + COGS
 *   purchase      Dr Inventory               |  Cr AP total, Cr VAT
 *   purchase paid Dr AP                      |  Cr Cash/Bank
 *   expense       Dr Operating expenses      |  Cr Cash/Bank
 *   late fee      Dr AR                      |  Cr Late fee income
 *
 * Posting is idempotent: (business_id, ref_type, ref_id) is unique, so the same document can never
 * hit the books twice, and `catchUp()` can run on every boot.
 */
const { round2 } = require('./util');

const CHART = [
  { code: '1000', en: 'Cash', ar: 'الخزنة', type: 'asset' },
  { code: '1010', en: 'Bank', ar: 'البنك', type: 'asset' },
  { code: '1100', en: 'Accounts receivable', ar: 'عملاء (مدينون)', type: 'asset' },
  { code: '1200', en: 'Inventory', ar: 'المخزون', type: 'asset' },
  { code: '2000', en: 'Accounts payable', ar: 'موردون (دائنون)', type: 'liability' },
  { code: '2100', en: 'VAT payable', ar: 'ضريبة القيمة المضافة', type: 'liability' },
  { code: '3000', en: "Owner's equity", ar: 'رأس المال', type: 'equity' },
  { code: '3100', en: 'Retained earnings', ar: 'أرباح محتجزة', type: 'equity' },
  { code: '4000', en: 'Sales', ar: 'المبيعات', type: 'income' },
  { code: '4010', en: 'Sales returns', ar: 'مردودات المبيعات', type: 'income' },
  { code: '4020', en: 'Late fee income', ar: 'إيراد غرامات التأخير', type: 'income' },
  { code: '5000', en: 'Cost of goods sold', ar: 'تكلفة البضاعة المباعة', type: 'expense' },
  { code: '5100', en: 'Operating expenses', ar: 'مصاريف تشغيل', type: 'expense' },
];

/** Arabic names for the expense categories the app uses, so the P&L reads properly in Arabic. */
const EXPENSE_LABELS = {
  rent: 'إيجار', transport: 'نقل وشحن', salaries: 'مرتبات', utilities: 'كهربا ومياه', supplies: 'مستلزمات',
  maintenance: 'صيانة', marketing: 'تسويق', other: 'مصاريف أخرى',
};

/**
 * One expense account per category, created the first time that category is used, so the P&L shows a
 * real breakdown from the books rather than from a separate list of expense records.
 */
function expenseAccount(db, businessId, category) {
  const slug = String(category || 'other').slice(0, 40);
  const found = db.prepare("SELECT code FROM accounts WHERE business_id = ? AND type = 'expense' AND code LIKE '52%' AND name = ?").get(businessId, slug);
  if (found) return found.code;
  const last = db.prepare("SELECT COALESCE(MAX(CAST(code AS INTEGER)), 5200) AS n FROM accounts WHERE business_id = ? AND code LIKE '52%'").get(businessId).n;
  const code = String(Math.max(5200, last + 10));
  db.prepare(`INSERT OR IGNORE INTO accounts (business_id, code, name, name_ar, type, is_system) VALUES (?,?,?,?, 'expense', 0)`)
    .run(businessId, code, slug, EXPENSE_LABELS[slug] || slug);
  return code;
}

/** Cash for cash and wallet, bank for transfer and cheque. */
const cashAccount = (method) => (['bank', 'cheque'].includes(String(method || 'cash')) ? '1010' : '1000');

function ensureChart(db, businessId) {
  const insert = db.prepare(`INSERT OR IGNORE INTO accounts (business_id, code, name, name_ar, type, is_system)
    VALUES (?,?,?,?,?,1)`);
  for (const a of CHART) insert.run(businessId, a.code, a.en, a.ar, a.type);
}

function accountsOf(db, businessId) {
  const rows = db.prepare('SELECT id, code, name, name_ar, type FROM accounts WHERE business_id = ? AND archived = 0 ORDER BY code').all(businessId);
  const byCode = {};
  for (const r of rows) byCode[r.code] = r;
  return byCode;
}

/**
 * Write one balanced entry. Returns { posted, entryId }. A duplicate document is a no-op, not an
 * error: callers can be careless and the books stay right.
 */
function post(db, businessId, { refType, refId, date, memo = '', userId = null, lines }) {
  const rows = (lines || [])
    .map((l) => ({ code: l.code, debit: round2(Number(l.debit) || 0), credit: round2(Number(l.credit) || 0), memo: l.memo || '' }))
    .filter((l) => l.debit > 0 || l.credit > 0);
  if (!rows.length) return { posted: false, entryId: null, reason: 'empty' };

  const debit = round2(rows.reduce((s, l) => s + l.debit, 0));
  const credit = round2(rows.reduce((s, l) => s + l.credit, 0));
  if (debit !== credit) throw new Error(`unbalanced entry ${refType}#${refId}: ${debit} vs ${credit}`);

  ensureChart(db, businessId);
  const map = accountsOf(db, businessId);

  return db.transaction(() => {
    const exists = db.prepare('SELECT id FROM journal_entries WHERE business_id = ? AND ref_type = ? AND ref_id = ?').get(businessId, refType, refId);
    if (exists) return { posted: false, entryId: exists.id, reason: 'duplicate' };
    const entry = db.prepare('INSERT INTO journal_entries (business_id, biz_date, memo, ref_type, ref_id, user_id) VALUES (?,?,?,?,?,?)')
      .run(businessId, date, memo, refType, refId, userId);
    const id = Number(entry.lastInsertRowid);
    const line = db.prepare('INSERT INTO journal_lines (entry_id, account_id, debit, credit, memo) VALUES (?,?,?,?,?)');
    for (const l of rows) {
      const account = map[l.code];
      if (!account) throw new Error(`unknown account ${l.code}`);
      line.run(id, account.id, l.debit, l.credit, l.memo);
    }
    return { posted: true, entryId: id };
  })();
}

/** The journal entry for a credit sale, including the cost side and the upfront payment. */
function saleLines(db, sale) {
  const cost = round2(db.prepare('SELECT COALESCE(SUM(qty * cost_price), 0) AS c FROM sale_items WHERE sale_id = ?').get(sale.id).c);
  const lines = [
    { code: '1100', debit: sale.total, memo: sale.code },
    { code: '4000', credit: sale.subtotal, memo: sale.code },
  ];
  if (sale.vat > 0) lines.push({ code: '2100', credit: sale.vat, memo: sale.code });
  if (cost > 0) {
    lines.push({ code: '5000', debit: cost, memo: sale.code });
    lines.push({ code: '1200', credit: cost, memo: sale.code });
  }
  if (sale.paid_upfront > 0) {
    lines.push({ code: '1000', debit: sale.paid_upfront, memo: sale.code });
    lines.push({ code: '1100', credit: sale.paid_upfront, memo: sale.code });
  }
  return lines;
}

function postSale(db, businessId, sale) {
  if (!sale || sale.status === 'void') return { posted: false };
  return post(db, businessId, {
    refType: 'sale', refId: sale.id, date: sale.biz_date, memo: `Sale ${sale.code}`, userId: sale.user_id, lines: saleLines(db, sale),
  });
}

function postPayment(db, businessId, payment) {
  return post(db, businessId, {
    refType: 'payment', refId: payment.id, date: payment.biz_date || payment.paid_at,
    memo: `Payment #${payment.id}`, userId: payment.user_id,
    lines: [
      { code: cashAccount(payment.method), debit: payment.amount },
      { code: '1100', credit: payment.amount },
    ],
  });
}

function postReturn(db, businessId, ret) {
  const cost = round2(db.prepare(`SELECT COALESCE(SUM(ri.qty * p.cost_price), 0) AS c
    FROM return_items ri JOIN products p ON p.id = ri.product_id WHERE ri.return_id = ?`).get(ret.id).c);
  const sale = db.prepare('SELECT vat, total, subtotal FROM sales WHERE id = ?').get(ret.sale_id);
  const rate = sale && sale.total > 0 ? sale.vat / sale.total : 0;
  const vatPart = round2(ret.amount * rate);
  const net = round2(ret.amount - vatPart);
  const lines = [
    { code: '4010', debit: net, memo: ret.reason },
    { code: '1100', credit: ret.amount, memo: ret.reason },
  ];
  if (vatPart > 0) lines.push({ code: '2100', debit: vatPart, memo: ret.reason });
  if (cost > 0) {
    lines.push({ code: '1200', debit: cost, memo: ret.reason });
    lines.push({ code: '5000', credit: cost, memo: ret.reason });
  }
  return post(db, businessId, {
    refType: 'return', refId: ret.id, date: ret.biz_date, memo: `Return #${ret.id}`, userId: ret.user_id, lines,
  });
}

function postPurchase(db, businessId, purchase) {
  const lines = [
    { code: '1200', debit: purchase.total, memo: purchase.code },
    { code: '2000', credit: purchase.total, memo: purchase.code },
  ];
  if (purchase.paid_amount > 0) {
    lines.push({ code: '2000', debit: purchase.paid_amount, memo: purchase.code });
    lines.push({ code: cashAccount(purchase.method), credit: purchase.paid_amount, memo: purchase.code });
  }
  return post(db, businessId, {
    refType: 'purchase', refId: purchase.id, date: purchase.biz_date, memo: `Purchase ${purchase.code}`, userId: purchase.user_id, lines,
  });
}

function postSupplierPayment(db, businessId, sp) {
  return post(db, businessId, {
    refType: 'supplier_payment', refId: sp.id, date: sp.biz_date || sp.paid_at, memo: `Supplier payment #${sp.id}`, userId: sp.user_id,
    lines: [
      { code: '2000', debit: sp.amount },
      { code: cashAccount(sp.method), credit: sp.amount },
    ],
  });
}

function postExpense(db, businessId, expense) {
  ensureChart(db, businessId);
  const account = expenseAccount(db, businessId, expense.category);
  return post(db, businessId, {
    refType: 'expense', refId: expense.id, date: expense.biz_date || expense.paid_at,
    memo: `Expense ${expense.category}`, userId: expense.user_id,
    lines: [
      { code: account, debit: expense.amount, memo: expense.category },
      { code: cashAccount(expense.method), credit: expense.amount, memo: expense.category },
    ],
  });
}

/** A late fee charged on one instalment, posted once per instalment. */
function postFee(db, businessId, installment) {
  if (!(installment.fee > 0)) return { posted: false };
  return post(db, businessId, {
    refType: 'late_fee', refId: installment.id, date: (installment.fee_applied_at || '').slice(0, 10),
    memo: `Late fee, instalment ${installment.no}`,
    lines: [
      { code: '1100', debit: installment.fee },
      { code: '4020', credit: installment.fee },
    ],
  });
}


/**
 * A credit note is the shop giving money back without goods coming in: sales returns and VAT are
 * debited, the customer's account is credited. The refund, when it happens, moves cash out against
 * the same account.
 */
function postCreditNote(db, businessId, note) {
  const lines = [
    { code: '4010', debit: note.net, memo: note.code },
    { code: '1100', credit: note.total, memo: note.code },
  ];
  if (note.vat > 0) lines.push({ code: '2100', debit: note.vat, memo: note.code });
  return post(db, businessId, {
    refType: 'credit_note', refId: note.id, date: note.biz_date, memo: `Credit note ${note.code}`,
    userId: note.user_id, lines,
  });
}

function postCreditRefund(db, businessId, refund) {
  return post(db, businessId, {
    refType: 'credit_refund', refId: refund.id, date: refund.date, memo: `Credit note refund ${refund.code}`,
    userId: refund.user_id,
    lines: [
      { code: '1100', debit: refund.amount },
      { code: cashAccount(refund.method), credit: refund.amount },
    ],
  });
}

/** Post every document that is not in the books yet. Safe to run on every boot. */
function catchUp(db, businessId) {
  let posted = 0;
  const bump = (r) => { if (r && r.posted) posted += 1; };
  for (const s of db.prepare("SELECT * FROM sales WHERE business_id = ? AND status = 'active'").all(businessId)) bump(postSale(db, businessId, s));
  for (const p of db.prepare('SELECT * FROM payments WHERE business_id = ?').all(businessId)) bump(postPayment(db, businessId, p));
  for (const r of db.prepare('SELECT * FROM returns WHERE business_id = ?').all(businessId)) bump(postReturn(db, businessId, r));
  for (const p of db.prepare('SELECT * FROM purchases WHERE business_id = ?').all(businessId)) bump(postPurchase(db, businessId, p));
  for (const p of db.prepare('SELECT * FROM supplier_payments WHERE business_id = ?').all(businessId)) bump(postSupplierPayment(db, businessId, p));
  for (const e of db.prepare('SELECT * FROM expenses WHERE business_id = ?').all(businessId)) bump(postExpense(db, businessId, e));
  for (const i of db.prepare(`SELECT i.* FROM installments i JOIN sales s ON s.id = i.sale_id
      WHERE s.business_id = ? AND i.fee > 0`).all(businessId)) bump(postFee(db, businessId, i));
  for (const n of db.prepare('SELECT * FROM credit_notes WHERE business_id = ?').all(businessId)) bump(postCreditNote(db, businessId, n));
  for (const n of db.prepare('SELECT * FROM credit_notes WHERE business_id = ? AND refunded_amount > 0').all(businessId)) {
    bump(postCreditRefund(db, businessId, { id: n.id, amount: n.refunded_amount, method: 'cash', date: n.biz_date, code: n.code }));
  }
  return posted;
}

/** Signed balance per account: debit minus credit for assets and expenses, the reverse for the rest. */
function trialBalance(db, businessId, asOf) {
  ensureChart(db, businessId);
  const rows = db.prepare(`
    SELECT a.code, a.name, a.name_ar, a.type,
           COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit
    FROM accounts a
    LEFT JOIN journal_lines l ON l.account_id = a.id
    LEFT JOIN journal_entries e ON e.id = l.entry_id AND e.biz_date <= ?
    WHERE a.business_id = ? AND a.archived = 0
    GROUP BY a.id ORDER BY a.code`).all(asOf || '9999-12-31', businessId);
  const lines = rows.map((r) => ({
    code: r.code, name: r.name, nameAr: r.name_ar, type: r.type,
    debit: round2(r.debit), credit: round2(r.credit), net: round2(r.debit - r.credit),
  }));
  return {
    asOf,
    lines,
    totalDebit: round2(lines.reduce((s, l) => s + l.debit, 0)),
    totalCredit: round2(lines.reduce((s, l) => s + l.credit, 0)),
  };
}

/** Income minus expenses for a range, with the expense split by category from the records. */
function profitAndLoss(db, businessId, from, to) {
  ensureChart(db, businessId);
  const rows = db.prepare(`
    SELECT a.code, a.name, a.name_ar, a.type,
           COALESCE(SUM(l.credit), 0) AS credit, COALESCE(SUM(l.debit), 0) AS debit
    FROM accounts a
    JOIN journal_lines l ON l.account_id = a.id
    JOIN journal_entries e ON e.id = l.entry_id
    WHERE a.business_id = ? AND a.type IN ('income', 'expense') AND e.biz_date BETWEEN ? AND ?
    GROUP BY a.id ORDER BY a.code`).all(businessId, from, to);
  const income = rows.filter((r) => r.type === 'income').map((r) => ({ code: r.code, name: r.name, nameAr: r.name_ar, amount: round2(r.credit - r.debit) }));
  const expense = rows.filter((r) => r.type === 'expense').map((r) => ({ code: r.code, name: r.name, nameAr: r.name_ar, amount: round2(r.debit - r.credit) }));
  const incomeTotal = round2(income.reduce((s, r) => s + r.amount, 0));
  const expenseTotal = round2(expense.reduce((s, r) => s + r.amount, 0));
  // The breakdown comes from the books: one account per expense category.
  const expenseByCategory = db.prepare(`
    SELECT a.name_ar AS nameAr, a.name AS category, ROUND(SUM(l.debit - l.credit), 2) AS amount
    FROM journal_lines l
    JOIN accounts a ON a.id = l.account_id
    JOIN journal_entries e ON e.id = l.entry_id
    WHERE a.business_id = ? AND a.type = 'expense' AND a.code LIKE '52%' AND e.biz_date BETWEEN ? AND ?
    GROUP BY a.id ORDER BY amount DESC`).all(businessId, from, to);
  return { from, to, income, expense, incomeTotal, expenseTotal, net: round2(incomeTotal - expenseTotal), expenseByCategory };
}

/** Assets, liabilities and equity as of a date, with profit to date carried into equity. */
function balanceSheet(db, businessId, asOf) {
  const tb = trialBalance(db, businessId, asOf);
  const assets = tb.lines.filter((l) => l.type === 'asset').map((l) => ({ ...l, amount: l.net }));
  const liabilities = tb.lines.filter((l) => l.type === 'liability').map((l) => ({ ...l, amount: round2(-l.net) }));
  const equity = tb.lines.filter((l) => l.type === 'equity').map((l) => ({ ...l, amount: round2(-l.net) }));
  const income = round2(tb.lines.filter((l) => l.type === 'income').reduce((s, l) => s + round2(-l.net), 0));
  const expense = round2(tb.lines.filter((l) => l.type === 'expense').reduce((s, l) => s + l.net, 0));
  const profit = round2(income - expense);
  const assetTotal = round2(assets.reduce((s, l) => s + l.amount, 0));
  const liabilityTotal = round2(liabilities.reduce((s, l) => s + l.amount, 0));
  const equityTotal = round2(equity.reduce((s, l) => s + l.amount, 0) + profit);
  return {
    asOf, assets, liabilities, equity, profit,
    assetTotal, liabilityTotal, equityTotal,
    difference: round2(assetTotal - (liabilityTotal + equityTotal)),
  };
}

/** The journal, newest first, with its lines. */
function journal(db, businessId, { from, to, limit = 200 } = {}) {
  const entries = db.prepare(`SELECT * FROM journal_entries WHERE business_id = ? AND biz_date BETWEEN ? AND ?
    ORDER BY biz_date DESC, id DESC LIMIT ?`).all(businessId, from || '0000-01-01', to || '9999-12-31', limit);
  const linesFor = db.prepare(`SELECT l.debit, l.credit, l.memo, a.code, a.name, a.name_ar
    FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = ? ORDER BY l.id`);
  return entries.map((e) => ({ ...e, lines: linesFor.all(e.id) }));
}

module.exports = {
  CHART, ensureChart, post, expenseAccount, postSale, postPayment, postReturn, postPurchase, postSupplierPayment,
  postExpense, postFee, postCreditNote, postCreditRefund, catchUp, trialBalance, profitAndLoss, balanceSheet, journal, cashAccount,
};
