'use strict';
/**
 * Pure ledger arithmetic. No database, no clock of its own: every function takes the
 * dates it needs. These functions are the single definition of how money is split,
 * aged and counted, and the API, the reports and the tests all call them.
 */

const round2 = (n) => Math.round(n * 100) / 100;

/** Add whole months, clamping to the last day of the target month (31 Jan + 1 = 28/29 Feb). */
function addMonths(isoDate, months) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

function lineTotal(item) {
  return round2(item.qty * item.unitPrice);
}

function saleTotal(items) {
  return round2(items.reduce((sum, i) => sum + lineTotal(i), 0));
}

/** Profit is realised per line: (sale price - cost at sale time) x qty. */
function saleProfit(items, products) {
  return round2(items.reduce((sum, i) => {
    const p = products.find((x) => x.id === i.productId);
    return sum + (i.unitPrice - (p?.costPrice ?? 0)) * i.qty;
  }, 0));
}

/** Equal monthly instalments; the last one absorbs the rounding remainder so the sum is exact. */
function buildSchedule(financed, months, startDate) {
  if (months < 1) throw new Error('months must be at least 1');
  const base = Math.floor((financed * 100) / months) / 100;
  const rows = [];
  let allocated = 0;
  for (let i = 0; i < months; i++) {
    const isLast = i === months - 1;
    const amount = isLast ? round2(financed - allocated) : base;
    allocated = round2(allocated + amount);
    rows.push({ no: i + 1, dueDate: addMonths(startDate, i + 1), amount, paidAmount: 0 });
  }
  return rows;
}

const remainingOf = (i) => round2(i.remaining ?? ((i.amount + (i.fee || 0)) - (i.paidAmount ?? i.paid ?? 0)));

function outstanding(sales, customerId) {
  return round2(sales
    .filter((s) => !customerId || s.customerId === customerId)
    .flatMap((s) => s.installments)
    .reduce((sum, i) => sum + Math.max(0, remainingOf(i)), 0));
}

const AGING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90plus'];

function aging(sales, asOf) {
  const out = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
  for (const s of sales) {
    for (const i of s.installments) {
      const due = remainingOf(i);
      if (due <= 0) continue;
      const days = Math.floor((asOf.getTime() - Date.parse(i.dueDate)) / 86400000);
      if (days <= 0) out.current += due;
      else if (days <= 30) out.d1_30 += due;
      else if (days <= 60) out.d31_60 += due;
      else if (days <= 90) out.d61_90 += due;
      else out.d90plus += due;
      out.total += due;
    }
  }
  for (const k of Object.keys(out)) out[k] = round2(out[k]);
  return out;
}

function overdue(sales, asOf) {
  const rows = [];
  for (const s of sales) {
    for (const i of s.installments) {
      const due = remainingOf(i);
      if (due <= 0) continue;
      const daysLate = Math.floor((asOf.getTime() - Date.parse(i.dueDate)) / 86400000);
      if (daysLate > 0) rows.push({ saleCode: s.code, customerId: s.customerId, no: i.no, dueDate: i.dueDate, daysLate, amount: due });
    }
  }
  return rows.sort((a, b) => b.daysLate - a.daysLate);
}

/** Apply an amount to instalments oldest-due first. Pure: returns the plan, the caller writes it. */
function allocate(openInstallments, amount) {
  let left = round2(amount);
  const allocations = [];
  const ordered = [...openInstallments].sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.no - b.no));
  for (const inst of ordered) {
    if (left <= 0) break;
    const due = remainingOf(inst);
    if (due <= 0) continue;
    const take = Math.min(due, left);
    allocations.push({ installmentId: inst.id, amount: round2(take) });
    left = round2(left - take);
  }
  return { allocations, leftover: round2(left) };
}

/** Bucket an instalment by how late it is, in whole days. */
function bucketOf(dueDate, asOf) {
  const days = Math.floor((asOf.getTime() - Date.parse(dueDate)) / 86400000);
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90plus';
}

/**
 * Rank debtors by collection risk: how late, how much, and how much of their limit is used.
 * 0-100, higher is riskier. The weights are a business rule, documented in docs/RISK.md.
 */
function riskScore({ daysLate, owed, creditLimit }) {
  const lateness = Math.min(45, Math.max(0, daysLate) * 0.6);
  const size = Math.min(30, Math.log10(Math.max(1, owed)) * 6);
  const utilisation = creditLimit > 0 ? Math.min(25, (owed / creditLimit) * 25) : 10;
  return Math.round(Math.min(100, lateness + size + utilisation));
}

/** Running balance over a dated list of debits (sales) and credits (payments, returns). */
function statement(entries) {
  let balance = 0;
  return [...entries]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))
    .map((e) => {
      balance = round2(balance + (e.debit || 0) - (e.credit || 0));
      return { ...e, balance };
    });
}


/**
 * The original in-memory sale builder, kept as a pure function: the API uses the same
 * rules inside a database transaction, and the tests exercise them without a server.
 */
function createSale(req) {
  const errors = [];
  if (!req.items.length) errors.push('A credit sale needs at least one line.');
  for (const item of req.items) {
    const p = req.products.find((x) => x.id === item.productId);
    if (!p) { errors.push(`Unknown product ${item.productId}.`); continue; }
    if (item.qty <= 0) errors.push(`Quantity for ${p.name} must be positive.`);
    if (item.qty > p.stock) errors.push(`Only ${p.stock} of ${p.name} in stock.`);
  }
  const total = saleTotal(req.items);
  const financed = round2(total - req.paidUpfront);
  if (req.paidUpfront < 0) errors.push('Upfront payment cannot be negative.');
  if (financed < 0) errors.push('Upfront payment is larger than the sale total.');
  const already = outstanding(req.sales, req.customer.id);
  if (round2(already + Math.max(0, financed)) > req.customer.creditLimit) {
    errors.push(`Credit limit exceeded: ${req.customer.name} has ${(req.customer.creditLimit - already).toFixed(2)} left, the sale needs ${Math.max(0, financed).toFixed(2)}.`);
  }
  if (errors.length) return { ok: false, errors };
  const sale = {
    id: `sale_${String(req.seq).padStart(4, '0')}`,
    code: `CR-${String(1000 + req.seq)}`,
    customerId: req.customer.id,
    items: req.items,
    total,
    paidUpfront: round2(req.paidUpfront),
    financed,
    createdAt: req.now.toISOString(),
    installments: financed > 0 ? buildSchedule(financed, Math.max(1, req.months), req.now.toISOString().slice(0, 10)) : [],
  };
  const products = req.products.map((p) => {
    const line = req.items.find((i) => i.productId === p.id);
    return line ? { ...p, stock: p.stock - line.qty } : p;
  });
  return { ok: true, sale, products };
}

/** Record a payment against one instalment of one sale, never above what is still due. */
function recordPayment(sales, saleId, installmentNo, amount) {
  return sales.map((s) => {
    if (s.id !== saleId) return s;
    return {
      ...s,
      installments: s.installments.map((i) => (i.no === installmentNo
        ? { ...i, paidAmount: round2(Math.min(i.amount, i.paidAmount + amount)) }
        : i)),
    };
  });
}

module.exports = {
  round2, addMonths, lineTotal, saleTotal, saleProfit, buildSchedule, outstanding,
  aging, overdue, allocate, bucketOf, riskScore, statement, remainingOf, AGING_BUCKETS, createSale, recordPayment,
};
