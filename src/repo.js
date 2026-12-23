'use strict';
/** Every read the API needs, in one place, always scoped to a business. */
const { round2, remainingOf, aging, statement } = require('./ledger');

const PAID = `COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.installment_id = i.id), 0)`;

function installments(db, businessId, { customerId, saleId, onlyOpen = false } = {}) {
  const where = ['s.business_id = ?', "s.status = 'active'"];
  const args = [businessId];
  if (customerId) { where.push('s.customer_id = ?'); args.push(customerId); }
  if (saleId) { where.push('s.id = ?'); args.push(saleId); }
  const rows = db.prepare(`
    SELECT i.id, i.sale_id, i.no, i.due_date, i.amount, i.fee, ${PAID} AS paid,
           s.code AS sale_code, s.customer_id, c.name AS customer_name, c.credit_limit
    FROM installments i
    JOIN sales s ON s.id = i.sale_id
    JOIN customers c ON c.id = s.customer_id
    WHERE ${where.join(' AND ')}
    ORDER BY i.due_date, i.no`).all(...args);
  const mapped = rows.map((r) => ({
    id: r.id, saleId: r.sale_id, no: r.no, dueDate: r.due_date, amount: r.amount, fee: round2(r.fee || 0),
    paid: round2(r.paid), remaining: round2(r.amount + (r.fee || 0) - r.paid),
    saleCode: r.sale_code, customerId: r.customer_id, customerName: r.customer_name, creditLimit: r.credit_limit,
  }));
  return onlyOpen ? mapped.filter((r) => r.remaining > 0) : mapped;
}

/** Money received or credited but not yet applied to an instalment. */
function unallocatedCredit(db, businessId, customerId) {
  const p = db.prepare(`
    SELECT COALESCE(SUM(p.amount), 0) - COALESCE((
      SELECT SUM(a.amount) FROM allocations a JOIN payments p2 ON p2.id = a.source_id
      WHERE a.source_type = 'payment' AND p2.customer_id = p.customer_id), 0) AS credit
    FROM payments p WHERE p.business_id = ? AND p.customer_id = ?`).get(businessId, customerId);
  const r = db.prepare(`
    SELECT COALESCE(SUM(r.amount), 0) - COALESCE((
      SELECT SUM(a.amount) FROM allocations a JOIN returns r2 ON r2.id = a.source_id
      WHERE a.source_type = 'return' AND r2.customer_id = r.customer_id), 0) AS credit
    FROM returns r WHERE r.business_id = ? AND r.customer_id = ?`).get(businessId, customerId);
  // A credit note is credit too: what the shop still owes the customer after the notes landed on
  // their instalments and after any cash refund.
  const n = db.prepare(`
    SELECT COALESCE(SUM(cn.total - cn.refunded_amount - COALESCE((
      SELECT SUM(a.amount) FROM allocations a WHERE a.source_type = 'credit_note' AND a.source_id = cn.id), 0)), 0) AS credit
    FROM credit_notes cn WHERE cn.business_id = ? AND cn.customer_id = ?`).get(businessId, customerId);
  return round2((p?.credit || 0) + (r?.credit || 0) + (n?.credit || 0));
}

function customerBalance(db, businessId, customerId) {
  const open = installments(db, businessId, { customerId, onlyOpen: true }).reduce((s, i) => s + i.remaining, 0);
  return round2(Math.max(0, round2(open) - unallocatedCredit(db, businessId, customerId)));
}

function customerSummary(db, businessId, customerId) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(customerId, businessId);
  if (!c) return null;
  const rows = installments(db, businessId, { customerId });
  const a = aging([{ installments: rows.map((r) => ({ dueDate: r.dueDate, remaining: r.remaining })) }], new Date());
  const sales = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total, MAX(created_at) AS last
    FROM sales WHERE business_id = ? AND customer_id = ? AND status = 'active'`).get(businessId, customerId);
  const credit = unallocatedCredit(db, businessId, customerId);
  const balance = customerBalance(db, businessId, customerId);
  return {
    customer: c,
    balance,
    credit,
    aging: a,
    available: round2(c.credit_limit - balance),
    salesCount: sales.n,
    salesTotal: round2(sales.total),
    lastSaleAt: sales.last || null,
  };
}

function customerStatement(db, businessId, customerId, { from, to } = {}) {
  const entries = [];
  const sales = db.prepare(`SELECT id, code, total, paid_upfront, biz_date AS created_at FROM sales
    WHERE business_id = ? AND customer_id = ? AND status = 'active'`).all(businessId, customerId);
  for (const s of sales) {
    entries.push({ id: s.id, date: s.created_at, type: 'sale', ref: s.code, debit: round2(s.total), credit: 0 });
    // The deposit taken at the counter is money received on the same day, so it belongs on the statement.
    if (s.paid_upfront > 0) entries.push({ id: s.id + 100000, date: s.created_at, type: 'payment', ref: 'deposit', debit: 0, credit: round2(s.paid_upfront) });
  }
  const pays = db.prepare(`SELECT id, amount, method, paid_at, note FROM payments
    WHERE business_id = ? AND customer_id = ?`).all(businessId, customerId);
  for (const p of pays) entries.push({ id: p.id, date: p.paid_at, type: 'payment', ref: p.method, debit: 0, credit: round2(p.amount), note: p.note });
  const rets = db.prepare(`SELECT r.id, r.amount, r.created_at, s.code FROM returns r JOIN sales s ON s.id = r.sale_id
    WHERE r.business_id = ? AND r.customer_id = ?`).all(businessId, customerId);
  for (const r of rets) entries.push({ id: r.id, date: r.created_at, type: 'return', ref: r.code, debit: 0, credit: round2(r.amount) });
  const notes = db.prepare(`SELECT id, code, total, refunded_amount, biz_date, created_at FROM credit_notes
    WHERE business_id = ? AND customer_id = ?`).all(businessId, customerId);
  for (const n of notes) entries.push({ id: n.id + 200000, date: n.biz_date || n.created_at, type: 'credit_note', ref: n.code, debit: 0, credit: round2(n.total) });
  for (const n of notes) {
    if (n.refunded_amount > 0) entries.push({ id: n.id + 300000, date: n.biz_date || n.created_at, type: 'refund', ref: n.code, debit: round2(n.refunded_amount), credit: 0 });
  }
  const filtered = entries.filter((e) => (!from || e.date >= from) && (!to || e.date <= `${to} 23:59:59`));
  return statement(filtered);
}

function saleDetail(db, businessId, saleId) {
  const sale = db.prepare(`SELECT s.*, c.name AS customer_name, c.phone AS customer_phone FROM sales s JOIN customers c ON c.id = s.customer_id WHERE s.id = ? AND s.business_id = ?`).get(saleId, businessId);
  if (!sale) return null;
  const items = db.prepare(`SELECT si.*, p.name, p.name_ar, p.sku, p.unit FROM sale_items si
    JOIN products p ON p.id = si.product_id WHERE si.sale_id = ?`).all(saleId);
  const inst = installments(db, businessId, { saleId });
  const payments = db.prepare(`SELECT p.* FROM payments p JOIN allocations a ON a.source_type = 'payment' AND a.source_id = p.id
    JOIN installments i ON i.id = a.installment_id WHERE i.sale_id = ? GROUP BY p.id ORDER BY p.paid_at`).all(saleId);
  const returns = db.prepare('SELECT * FROM returns WHERE sale_id = ? AND business_id = ? ORDER BY created_at').all(saleId, businessId);
  const moves = db.prepare(`SELECT m.*, p.name FROM stock_moves m JOIN products p ON p.id = m.product_id
    WHERE m.ref_type IN ('sale','return') AND m.ref_id IN (?, ?) ORDER BY m.created_at`).all(saleId, saleId);
  const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
  const returned = round2(returns.reduce((s, r) => s + r.amount, 0));
  const owed = round2(inst.reduce((s, i) => s + i.remaining, 0));
  const cost = round2(items.reduce((s, i) => s + i.cost_price * i.qty, 0));
  return {
    sale,
    items,
    installments: inst,
    payments,
    returns,
    stockMoves: moves,
    totals: {
      paidUpfront: round2(sale.paid_upfront),
      subtotal: round2(sale.subtotal || sale.total),
      vat: round2(sale.vat || 0),
      collected: paid,
      returned,
      owed,
      cost,
      // Margin is measured on the pre-tax amount: VAT is the government's money, not profit.
      margin: round2((sale.subtotal || sale.total) - cost),
      marginPct: (sale.subtotal || sale.total) ? round2((((sale.subtotal || sale.total) - cost) / (sale.subtotal || sale.total)) * 100) : 0,
    },
  };
}

module.exports = { installments, unallocatedCredit, customerBalance, customerSummary, customerStatement, saleDetail };
