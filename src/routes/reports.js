'use strict';
const express = require('express');
const { todayIn, addDays, monthStart, isDate, round2 } = require('../util');
const { aging, overdue, riskScore } = require('../ledger');
const repo = require('../repo');
const gl = require('../gl');
const { computeCashflow } = require('../cashflow');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';

  const agingRows = (b) => repo.installments(db, b, { onlyOpen: true });

  r.get('/reports/dashboard', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const weekAhead = addDays(today, 7);
    const month = monthStart(today);

    const open = agingRows(b);
    const a = aging([{ installments: open.map((i) => ({ dueDate: i.dueDate, remaining: i.remaining })) }], new Date(`${today}T00:00:00Z`));
    const late = overdue([{ code: 'x', customerId: null, installments: open.map((i) => ({ dueDate: i.dueDate, remaining: i.remaining, no: i.no })) }], new Date(`${today}T00:00:00Z`));
    const dueWeek = round2(open.filter((i) => i.dueDate >= today && i.dueDate <= weekAhead).reduce((s, i) => s + i.remaining, 0));

    const collectedToday = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE business_id = ? AND biz_date = ?`).get(b, today).s;
    const upfrontToday = db.prepare(`SELECT COALESCE(SUM(paid_upfront),0) AS s FROM sales WHERE business_id = ? AND biz_date = ? AND status = 'active'`).get(b, today).s;
    const salesToday = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS s FROM sales WHERE business_id = ? AND biz_date = ? AND status = 'active'`).get(b, today);

    const stockValue = db.prepare(`SELECT COALESCE(SUM(stock * cost_price),0) AS s FROM products WHERE business_id = ? AND archived = 0`).get(b).s;
    const margin = db.prepare(`SELECT COALESCE(SUM((si.unit_price - si.cost_price) * si.qty),0) AS s
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date >= ?`).get(b, month).s;
    const expenses = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE business_id = ? AND biz_date >= ?`).get(b, month).s;
    const collectedMonth = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE business_id = ? AND biz_date >= ?`).get(b, month).s;
    const upfrontMonth = db.prepare(`SELECT COALESCE(SUM(paid_upfront),0) AS s FROM sales WHERE business_id = ? AND status = 'active' AND biz_date >= ?`).get(b, month).s;
    const refundsMonth = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM returns WHERE business_id = ? AND refunded = 1 AND biz_date >= ?`).get(b, month).s;

    const topLate = open
      .filter((i) => i.dueDate < today)
      .sort((x, y) => (x.dueDate < y.dueDate ? -1 : 1))
      .slice(0, 10)
      .map((i) => ({ ...i, daysLate: Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000) }));

    const reorder = db.prepare(`SELECT id, sku, name, name_ar, stock, reorder_level, unit FROM products
      WHERE business_id = ? AND archived = 0 AND stock <= reorder_level ORDER BY (stock - reorder_level) LIMIT 20`).all(b);

    const exposure = db.prepare(`SELECT c.id, c.name, c.phone, c.credit_limit FROM customers c WHERE c.business_id = ? AND c.archived = 0`).all(b)
      .map((c) => ({ ...c, balance: repo.customerBalance(db, b, c.id) }))
      .filter((c) => c.balance > 0)
      .sort((x, y) => y.balance - x.balance)
      .slice(0, 10);

    const recent = db.prepare(`SELECT s.id, s.code, s.total, s.biz_date, c.name AS customer_name FROM sales s JOIN customers c ON c.id = s.customer_id
      WHERE s.business_id = ? AND s.status = 'active' ORDER BY s.id DESC LIMIT 8`).all(b);

    res.json({
      asOf: today,
      kpis: {
        outstanding: a.total, overdue: round2(late.reduce((s, l) => s + l.amount, 0)), overdueCount: late.length,
        dueWeek, collectedToday: round2(collectedToday + upfrontToday),
        salesTodayCount: salesToday.n, salesTodayTotal: round2(salesToday.s),
        stockValue: round2(stockValue), marginMonth: round2(margin), expensesMonth: round2(expenses),
        collectedMonth: round2(collectedMonth + upfrontMonth), refundsMonth: round2(refundsMonth),
        netMonth: round2(collectedMonth + upfrontMonth - refundsMonth - expenses),
      },
      aging: a, topLate, reorder, exposure, recent,
    });
  });

  r.get('/reports/aging', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const open = agingRows(b);
    const byCustomer = new Map();
    for (const i of open) {
      const key = i.customerId;
      if (!byCustomer.has(key)) byCustomer.set(key, { customerId: key, customerName: i.customerName, creditLimit: i.creditLimit, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 });
      const row = byCustomer.get(key);
      const days = Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000);
      const bucket = days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90plus';
      row[bucket] = round2(row[bucket] + i.remaining);
      row.total = round2(row.total + i.remaining);
    }
    const rows = [...byCustomer.values()].sort((x, y) => y.total - x.total);
    const totals = rows.reduce((acc, r2) => { for (const k of ['current', 'd1_30', 'd31_60', 'd61_90', 'd90plus', 'total']) acc[k] = round2(acc[k] + r2[k]); return acc; }, { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 });
    res.json({ asOf: today, rows, totals });
  });

  r.get('/reports/overdue', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const rows = agingRows(b).filter((i) => i.dueDate < today).map((i) => ({
      ...i, daysLate: Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000),
    })).sort((x, y) => y.daysLate - x.daysLate);
    res.json({ asOf: today, rows, total: round2(rows.reduce((s, r2) => s + r2.remaining, 0)) });
  });

  r.get('/reports/collections', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const from = isDate(req.query.from) ? req.query.from : monthStart(today);
    const to = isDate(req.query.to) ? req.query.to : today;
    const byDay = db.prepare(`SELECT biz_date AS day, COALESCE(SUM(amount),0) AS total, COUNT(*) AS count FROM payments
      WHERE business_id = ? AND biz_date BETWEEN ? AND ? GROUP BY biz_date ORDER BY biz_date`).all(b, from, to);
    const byMethod = db.prepare(`SELECT method, COALESCE(SUM(amount),0) AS total, COUNT(*) AS count FROM payments
      WHERE business_id = ? AND biz_date BETWEEN ? AND ? GROUP BY method`).all(b, from, to);
    const refunds = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM returns WHERE business_id = ? AND refunded = 1 AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    res.json({ from, to, byDay, byMethod, refunds: round2(refunds), total: round2(byDay.reduce((s, d) => s + d.total, 0)) });
  });

  r.get('/reports/profit', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const from = isDate(req.query.from) ? req.query.from : monthStart(today);
    const to = isDate(req.query.to) ? req.query.to : today;
    const rows = db.prepare(`SELECT p.id, p.name, p.name_ar,
        COALESCE(SUM(si.qty),0) AS qty,
        COALESCE(SUM(si.qty * si.unit_price),0) AS revenue,
        COALESCE(SUM(si.qty * si.cost_price),0) AS cost
      FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY p.id ORDER BY revenue DESC`).all(b, from, to);
    const returned = db.prepare(`SELECT ri.product_id, COALESCE(SUM(ri.qty),0) AS qty, COALESCE(SUM(ri.qty * ri.unit_price),0) AS revenue
      FROM return_items ri JOIN returns r ON r.id = ri.return_id
      WHERE r.business_id = ? AND r.biz_date BETWEEN ? AND ? GROUP BY ri.product_id`).all(b, from, to);
    const out = rows.map((row) => {
      const ret = returned.find((x) => x.product_id === row.id) || { qty: 0, revenue: 0 };
      const revenue = round2(row.revenue - ret.revenue);
      const cost = round2(row.cost * (row.qty ? (row.qty - ret.qty) / row.qty : 0));
      return { ...row, qty: round2(row.qty - ret.qty), returnedQty: round2(ret.qty), revenue, cost, margin: round2(revenue - cost), marginPct: revenue ? round2(((revenue - cost) / revenue) * 100) : 0 };
    });
    res.json({ from, to, rows: out, totals: out.reduce((a, x) => ({ revenue: round2(a.revenue + x.revenue), cost: round2(a.cost + x.cost), margin: round2(a.margin + x.margin) }), { revenue: 0, cost: 0, margin: 0 }) });
  });


  /**
   * Cash flow: what is in the drawer today, what is expected week by week, and the instalments that
   * produced every figure. The arithmetic is returned with the numbers, because an owner will not
   * trust a closing balance he cannot take apart.
   */
  r.get('/reports/cashflow', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const weeks = Math.max(1, Math.min(12, Number(req.query.weeks) || 4));

    const tb = gl.trialBalance(db, b, today);
    const openingCash = round2(tb.lines.filter((l) => ['1000', '1010'].includes(l.code)).reduce((s, l) => s + l.net, 0));

    const rows = db.prepare(`
      SELECT i.id, i.no, i.due_date, (i.amount + i.fee) - COALESCE((
          SELECT SUM(a.amount) FROM allocations a WHERE a.installment_id = i.id), 0) AS remaining,
        s.code AS sale_code, c.id AS customer_id, c.name AS customer_name
      FROM installments i JOIN sales s ON s.id = i.sale_id JOIN customers c ON c.id = s.customer_id
      WHERE s.business_id = ? AND s.status = 'active'
      ORDER BY i.due_date, i.no`).all(b);

    // A customer's record: of the instalments already settled, how many were settled on or before the
    // date they were due. The date a settlement happened is the payment date behind its allocation.
    const history = db.prepare(`
      SELECT s.customer_id,
             COUNT(*) AS settled,
             SUM(CASE WHEN paid_at IS NOT NULL AND paid_at <= i.due_date THEN 1 ELSE 0 END) AS on_time
      FROM installments i
      JOIN sales s ON s.id = i.sale_id
      LEFT JOIN (
        SELECT a.installment_id, MIN(p.paid_at) AS paid_at
        FROM allocations a JOIN payments p ON p.id = a.source_id AND a.source_type = 'payment'
        GROUP BY a.installment_id
      ) pay ON pay.installment_id = i.id
      WHERE s.business_id = ? AND s.status = 'active'
        AND (i.amount + i.fee) - COALESCE((SELECT SUM(a2.amount) FROM allocations a2 WHERE a2.installment_id = i.id), 0) <= 0
      GROUP BY s.customer_id`).all(b);
    const byCustomer = new Map(history.map((h) => [h.customer_id, h]));

    const instalments = rows.map((row) => {
      const h = byCustomer.get(row.customer_id);
      return {
        saleCode: row.sale_code, customerName: row.customer_name, dueDate: row.due_date,
        remaining: round2(row.remaining), settledCount: h ? h.settled : 0,
        onTimeRate: h && h.settled ? round2(h.on_time / h.settled) : null,
      };
    }).filter((row) => row.remaining > 0);

    const payables = db.prepare(`
      SELECT p.code, p.biz_date AS dueDate, s.name AS supplierName,
        p.total - p.paid_amount - COALESCE((SELECT SUM(sp.amount) FROM supplier_payments sp WHERE sp.supplier_id = p.supplier_id AND sp.biz_date >= p.biz_date), 0) AS amount
      FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.business_id = ? AND p.status = 'active'`).all(b)
      .map((p) => ({ ...p, amount: round2(Math.max(0, p.amount)) }))
      .filter((p) => p.amount > 0);

    const out = computeCashflow({ openingCash, instalments, payables, today, weeks });
    res.json(out);
  });


  /**
   * The weekly report an owner reads instead of the invoice list: what came in, what went out, who
   * paid, who did not, what is on the shelf, and what needs a decision next week. Every figure is
   * compared with the week before, because a number without a direction is not a report.
   */
  r.get('/reports/weekly', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const tz = tzOf(b);
    const today = isDate(req.query.to) ? req.query.to : todayIn(tz, ctx.now());
    const from = isDate(req.query.from) ? req.query.from : addDays(today, -6);
    const span = Math.max(1, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1);
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(span - 1));

    const money = (a, z) => {
      const sales = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total, COALESCE(SUM(subtotal),0) AS net,
          COALESCE(SUM(paid_upfront),0) AS upfront FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`).get(b, a, z);
      const paid = db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE business_id = ? AND biz_date BETWEEN ? AND ?').get(b, a, z).s;
      const spent = db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE business_id = ? AND biz_date BETWEEN ? AND ?').get(b, a, z).s;
      const refunded = db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM returns WHERE business_id = ? AND refunded = 1 AND biz_date BETWEEN ? AND ?').get(b, a, z).s;
      const credited = db.prepare('SELECT COALESCE(SUM(total),0) AS s FROM credit_notes WHERE business_id = ? AND biz_date BETWEEN ? AND ?').get(b, a, z).s;
      return {
        invoiced: round2(sales.total), invoicedCount: sales.n, invoicedNet: round2(sales.net), upfront: round2(sales.upfront),
        collected: round2(paid), expenses: round2(spent), refunded: round2(refunded), credited: round2(credited),
        cashIn: round2(paid + sales.upfront), cashOut: round2(spent + refunded),
        netCash: round2(paid + sales.upfront - spent - refunded),
      };
    };
    const now = money(from, today);
    const before = money(prevFrom, prevTo);
    const change = (a, z) => (z === 0 ? (a === 0 ? 0 : null) : round2(((a - z) / z) * 100));

    const open = repo.installments(db, b, { onlyOpen: true });
    const outstanding = round2(open.reduce((s, i) => s + i.remaining, 0));
    const overdueRows = open.filter((i) => i.dueDate < today);
    const newlyOverdue = overdueRows.filter((i) => i.dueDate >= from);
    const nextWeek = addDays(today, 7);
    const dueNext = open.filter((i) => i.dueDate > today && i.dueDate <= nextWeek);

    const topCustomers = db.prepare(`SELECT c.id, c.name, COUNT(s.id) AS invoices, COALESCE(SUM(s.total),0) AS total
      FROM sales s JOIN customers c ON c.id = s.customer_id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY c.id ORDER BY total DESC LIMIT 5`).all(b, from, today)
      .map((r) => ({ ...r, total: round2(r.total) }));
    const lateCustomers = [...overdueRows.reduce((map, i) => {
      const row = map.get(i.customerId) || { id: i.customerId, name: i.customerName, overdue: 0, daysLate: 0 };
      row.overdue = round2(row.overdue + i.remaining);
      row.daysLate = Math.max(row.daysLate, Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${i.dueDate}T00:00:00Z`)) / 86400000));
      map.set(i.customerId, row);
      return map;
    }, new Map()).values()].sort((a, z) => z.overdue - a.overdue).slice(0, 5);

    const newCustomers = db.prepare('SELECT COUNT(*) AS n FROM customers WHERE business_id = ? AND substr(created_at,1,10) BETWEEN ? AND ?').get(b, from, today).n;
    const activeCustomers = db.prepare(`SELECT COUNT(DISTINCT customer_id) AS n FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`).get(b, from, today).n;
    const stockValue = round2(db.prepare('SELECT COALESCE(SUM(stock * cost_price),0) AS s FROM products WHERE business_id = ? AND archived = 0').get(b).s);
    const lowStock = db.prepare(`SELECT id, name, name_ar, stock, reorder_level FROM products
      WHERE business_id = ? AND archived = 0 AND reorder_level > 0 AND stock <= reorder_level ORDER BY stock LIMIT 10`).all(b);
    const moved = db.prepare(`SELECT COALESCE(SUM(CASE WHEN qty < 0 THEN -qty ELSE 0 END),0) AS outQty,
        COALESCE(SUM(CASE WHEN qty > 0 AND reason = 'purchase' THEN qty ELSE 0 END),0) AS inQty
      FROM stock_moves WHERE business_id = ? AND substr(created_at,1,10) BETWEEN ? AND ?`).get(b, from, today);

    const overLimit = db.prepare('SELECT c.id, c.name, c.credit_limit FROM customers c WHERE c.business_id = ? AND c.archived = 0').all(b)
      .map((c) => ({ ...c, balance: repo.customerBalance(db, b, c.id) }))
      .filter((c) => c.credit_limit > 0 && c.balance > c.credit_limit)
      .map((c) => ({ ...c, over: round2(c.balance - c.credit_limit) }));

    const recurringDue = db.prepare('SELECT COUNT(*) AS n FROM recurring_invoices WHERE business_id = ? AND active = 1 AND next_run <= ?').get(b, today).n;

    res.json({
      period: { from, to: today, days: span, previous: { from: prevFrom, to: prevTo } },
      money: now,
      comparison: {
        invoiced: change(now.invoiced, before.invoiced),
        collected: change(now.collected, before.collected),
        expenses: change(now.expenses, before.expenses),
        netCash: change(now.netCash, before.netCash),
        previous: before,
      },
      customers: {
        new: newCustomers, active: activeCustomers,
        averageInvoice: now.invoicedCount ? round2(now.invoiced / now.invoicedCount) : 0,
        top: topCustomers, late: lateCustomers, overLimit,
      },
      receivables: {
        outstanding,
        overdue: round2(overdueRows.reduce((s, i) => s + i.remaining, 0)),
        newlyOverdue: round2(newlyOverdue.reduce((s, i) => s + i.remaining, 0)),
        newlyOverdueCount: newlyOverdue.length,
        dueNextWeek: round2(dueNext.reduce((s, i) => s + i.remaining, 0)),
        dueNextWeekCount: dueNext.length,
      },
      stock: { value: stockValue, lowStock, soldQty: round2(moved.outQty), boughtQty: round2(moved.inQty) },
      attention: { recurringDue, lowStockCount: lowStock.length, overLimitCount: overLimit.length, lateCustomers: lateCustomers.length },
    });
  });


  /**
   * Margin, split the two ways a shop owner argues about it: by product and by customer. Cost is the
   * cost captured on the sale line, so an old sale is measured against what the goods cost that day,
   * and a discount is the gap between the product's list price and what was actually charged.
   */
  r.get('/reports/margin', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const tz = tzOf(b);
    const to = isDate(req.query.to) ? req.query.to : todayIn(tz, ctx.now());
    const days = Math.max(1, Math.min(3650, Number(req.query.days) || 90));
    const from = isDate(req.query.from) ? req.query.from : addDays(to, -(days - 1));

    const products = db.prepare(`
      SELECT p.id, p.name, p.name_ar, p.sku,
        COALESCE(SUM(si.qty), 0) AS qty,
        COALESCE(SUM(si.qty * si.unit_price), 0) AS revenue,
        COALESCE(SUM(si.qty * si.cost_price), 0) AS cost,
        COALESCE(SUM(CASE WHEN p.sale_price > si.unit_price THEN (p.sale_price - si.unit_price) * si.qty ELSE 0 END), 0) AS discount
      FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY p.id ORDER BY revenue DESC`).all(b, from, to);
    const returned = db.prepare(`
      SELECT ri.product_id, COALESCE(SUM(ri.qty), 0) AS qty, COALESCE(SUM(ri.qty * ri.unit_price), 0) AS amount
      FROM return_items ri JOIN returns r ON r.id = ri.return_id
      WHERE r.business_id = ? AND r.biz_date BETWEEN ? AND ? GROUP BY ri.product_id`).all(b, from, to);
    const backByProduct = new Map(returned.map((r) => [r.product_id, r]));

    const productRows = products.map((p) => {
      const back = backByProduct.get(p.id) || { qty: 0, amount: 0 };
      const netQty = round2(p.qty - back.qty);
      const revenue = round2(p.revenue - back.amount);
      const cost = round2(p.cost * (p.qty > 0 ? netQty / p.qty : 0));
      return {
        id: p.id, name: p.name, nameAr: p.name_ar, sku: p.sku,
        qty: netQty, returnedQty: round2(back.qty), revenue, cost,
        margin: round2(revenue - cost),
        marginPct: revenue ? round2(((revenue - cost) / revenue) * 100) : 0,
        discount: round2(p.discount),
      };
    });

    const customers = db.prepare(`
      SELECT c.id, c.name, c.credit_limit,
        COUNT(DISTINCT s.id) AS invoices,
        COALESCE(SUM(s.subtotal), 0) AS revenue,
        COALESCE(SUM(si_cost.cost), 0) AS cost,
        COALESCE(SUM(si_cost.discount), 0) AS discount
      FROM sales s
      JOIN customers c ON c.id = s.customer_id
      LEFT JOIN (
        SELECT si.sale_id, SUM(si.qty * si.cost_price) AS cost,
          SUM(CASE WHEN p.sale_price > si.unit_price THEN (p.sale_price - si.unit_price) * si.qty ELSE 0 END) AS discount
        FROM sale_items si JOIN products p ON p.id = si.product_id GROUP BY si.sale_id
      ) si_cost ON si_cost.sale_id = s.id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY c.id ORDER BY revenue DESC`).all(b, from, to)
      .map((c) => {
        const revenue = round2(c.revenue);
        const cost = round2(c.cost);
        return {
          id: c.id, name: c.name, invoices: c.invoices, revenue, cost,
          margin: round2(revenue - cost),
          marginPct: revenue ? round2(((revenue - cost) / revenue) * 100) : 0,
          discount: round2(c.discount),
          balance: repo.customerBalance(db, b, c.id),
        };
      });

    const totals = {
      revenue: round2(productRows.reduce((s, r) => s + r.revenue, 0)),
      cost: round2(productRows.reduce((s, r) => s + r.cost, 0)),
      discount: round2(productRows.reduce((s, r) => s + r.discount, 0)),
    };
    totals.margin = round2(totals.revenue - totals.cost);
    totals.marginPct = totals.revenue ? round2((totals.margin / totals.revenue) * 100) : 0;
    // Which slice of the margin each product carries: the answer to "what should I push harder".
    for (const row of productRows) row.marginSharePct = totals.margin ? round2((row.margin / totals.margin) * 100) : 0;

    res.json({
      from, to,
      totals,
      products: productRows,
      customers,
      best: {
        product: productRows.slice().sort((a, z) => z.margin - a.margin)[0] || null,
        customer: customers.slice().sort((a, z) => z.margin - a.margin)[0] || null,
        worstProduct: productRows.filter((r) => r.qty > 0).sort((a, z) => a.margin - z.margin)[0] || null,
      },
    });
  });


  /**
   * Which customers quietly cost money. A customer is not judged by what he owes but by what he
   * leaves behind: margin on what he bought, less the discount he negotiated, less what came back,
   * less what the credit itself costs while the money sits with him. The cost of money is a business
   * setting, so the shop can price its own credit honestly instead of guessing.
   */
  r.get('/reports/customers-value', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const tz = tzOf(b);
    const to = isDate(req.query.to) ? req.query.to : todayIn(tz, ctx.now());
    const days = Math.max(1, Math.min(3650, Number(req.query.days) || 365));
    const from = isDate(req.query.from) ? req.query.from : addDays(to, -(days - 1));
    const rate = Number(db.prepare('SELECT cost_of_money_rate FROM businesses WHERE id = ?').get(b)?.cost_of_money_rate || 0);
    // Unpaid money is still out there: it is measured to today, not to the end of the window.
    const todayStr = todayIn(tz, ctx.now());

    const rows = db.prepare(`
      SELECT c.id, c.name, c.phone,
        COUNT(DISTINCT s.id) AS invoices,
        COALESCE(SUM(s.subtotal), 0) AS revenue,
        COALESCE(SUM(s.financed), 0) AS financed,
        COALESCE(SUM(lines.cost), 0) AS cogs,
        COALESCE(SUM(lines.discount), 0) AS discount
      FROM sales s
      JOIN customers c ON c.id = s.customer_id
      LEFT JOIN (
        SELECT si.sale_id, SUM(si.qty * si.cost_price) AS cost,
          SUM(CASE WHEN p.sale_price > si.unit_price THEN (p.sale_price - si.unit_price) * si.qty ELSE 0 END) AS discount
        FROM sale_items si JOIN products p ON p.id = si.product_id GROUP BY si.sale_id
      ) lines ON lines.sale_id = s.id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY c.id`).all(b, from, to);

    const returns = db.prepare(`
      SELECT r.customer_id, COALESCE(SUM(ri.qty * ri.unit_price), 0) AS amount
      FROM return_items ri JOIN returns r ON r.id = ri.return_id
      WHERE r.business_id = ? AND r.biz_date BETWEEN ? AND ? GROUP BY r.customer_id`).all(b, from, to);
    const backByCustomer = new Map(returns.map((r) => [r.customer_id, r.amount]));

    const waiting = db.prepare(`
      SELECT s.customer_id,
        COALESCE(SUM(CASE WHEN julianday(COALESCE(pay.paid_at, ?)) > julianday(i.due_date)
          THEN (julianday(COALESCE(pay.paid_at, ?)) - julianday(i.due_date)) * (i.amount + i.fee) ELSE 0 END), 0) AS day_amount,
        COALESCE(SUM(i.amount + i.fee), 0) AS amount
      FROM installments i
      JOIN sales s ON s.id = i.sale_id
      LEFT JOIN (
        SELECT a.installment_id, MIN(p.paid_at) AS paid_at FROM allocations a
        JOIN payments p ON p.id = a.source_id AND a.source_type = 'payment' GROUP BY a.installment_id
      ) pay ON pay.installment_id = i.id
      WHERE s.business_id = ? AND s.status = 'active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY s.customer_id`).all(todayStr, todayStr, b, from, to);
    const waitByCustomer = new Map(waiting.map((w) => [w.customer_id, w]));

    const customers = rows.map((c) => {
      const revenue = round2(c.revenue);
      const cogs = round2(c.cogs);
      const discount = round2(c.discount);
      const returned = round2(backByCustomer.get(c.id) || 0);
      const w = waitByCustomer.get(c.id);
      const avgDaysLate = w && w.amount > 0 ? round2(w.day_amount / w.amount) : 0;
      const creditCost = rate > 0 && avgDaysLate > 0 ? round2((c.financed * (rate / 100) * avgDaysLate) / 365) : 0;
      const gross = round2(revenue - cogs);
      const contribution = round2(gross - discount - returned - creditCost);
      return {
        id: c.id, name: c.name, phone: c.phone, invoices: c.invoices,
        revenue, cogs, gross, grossPct: revenue ? round2((gross / revenue) * 100) : 0,
        discount, returned, avgDaysLate, creditCost, contribution,
        contributionPct: revenue ? round2((contribution / revenue) * 100) : 0,
        balance: repo.customerBalance(db, b, c.id),
        verdict: contribution < 0 ? 'loss' : (revenue > 0 && contribution / revenue < 0.1 ? 'thin' : 'good'),
      };
    }).sort((a, z) => a.contribution - z.contribution);

    res.json({
      from, to, costOfMoneyRate: rate,
      customers,
      totals: {
        revenue: round2(customers.reduce((s, c) => s + c.revenue, 0)),
        contribution: round2(customers.reduce((s, c) => s + c.contribution, 0)),
        discount: round2(customers.reduce((s, c) => s + c.discount, 0)),
        returned: round2(customers.reduce((s, c) => s + c.returned, 0)),
        creditCost: round2(customers.reduce((s, c) => s + c.creditCost, 0)),
        loss: customers.filter((c) => c.verdict === 'loss').length,
        thin: customers.filter((c) => c.verdict === 'thin').length,
      },
    });
  });


  /**
   * Supplier price history: what each supplier charged for each product, when, and which way the
   * price moved. This is the argument a trader has with a supplier, so the row carries the dates and
   * the quantities behind every price rather than a single average.
   */
  r.get('/reports/supplier-prices', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const lines = db.prepare(`
      SELECT pi.product_id, p.name, p.name_ar, p.sku, pi.unit_price, pi.qty, pur.biz_date, pur.code,
        sup.id AS supplier_id, sup.name AS supplier_name
      FROM purchase_items pi
      JOIN purchases pur ON pur.id = pi.purchase_id
      JOIN products p ON p.id = pi.product_id
      JOIN suppliers sup ON sup.id = pur.supplier_id
      WHERE pur.business_id = ? AND pur.status = 'active'
      ORDER BY pur.biz_date ASC, pur.id ASC`).all(b);

    const byProduct = new Map();
    for (const line of lines) {
      if (!byProduct.has(line.product_id)) {
        byProduct.set(line.product_id, { id: line.product_id, name: line.name, nameAr: line.name_ar, sku: line.sku, suppliers: new Map(), purchases: [] });
      }
      const product = byProduct.get(line.product_id);
      product.purchases.push(line);
      if (!product.suppliers.has(line.supplier_id)) {
        product.suppliers.set(line.supplier_id, { id: line.supplier_id, name: line.supplier_name, history: [] });
      }
      product.suppliers.get(line.supplier_id).history.push({ date: line.biz_date, price: line.unit_price, qty: line.qty, code: line.code });
    }

    const products = [...byProduct.values()].map((product) => {
      const suppliers = [...product.suppliers.values()].map((sup) => {
        const history = sup.history.slice().sort((a, z) => (a.date < z.date ? -1 : 1));
        const last = history[history.length - 1];
        const previous = history.length > 1 ? history[history.length - 2] : null;
        return {
          id: sup.id, name: sup.name,
          lastPrice: last.price, lastDate: last.date, lastQty: last.qty, lastCode: last.code,
          previousPrice: previous ? previous.price : null,
          previousDate: previous ? previous.date : null,
          changePct: previous && previous.price > 0 ? round2(((last.price - previous.price) / previous.price) * 100) : null,
          minPrice: Math.min(...history.map((h) => h.price)),
          maxPrice: Math.max(...history.map((h) => h.price)),
          times: history.length,
          history,
        };
      }).sort((a, z) => (a.lastPrice - z.lastPrice) || (a.lastDate < z.lastDate ? 1 : -1));

      const chronological = product.purchases.slice().sort((a, z) => (a.date < z.date ? -1 : 1));
      const lastAny = chronological[chronological.length - 1];
      const before = chronological.length > 1 ? chronological[chronological.length - 2] : null;
      return {
        id: product.id, name: product.name, nameAr: product.nameAr, sku: product.sku,
        suppliers,
        cheapest: suppliers[0] || null,
        lastPaid: lastAny ? lastAny.unit_price : null,
        lastPaidDate: lastAny ? lastAny.biz_date : null,
        lastSupplier: lastAny ? lastAny.supplier_name : null,
        changePct: before && before.unit_price > 0 ? round2(((lastAny.unit_price - before.unit_price) / before.unit_price) * 100) : null,
        spread: suppliers.length > 1 ? round2(Math.max(...suppliers.map((s2) => s2.lastPrice)) - Math.min(...suppliers.map((s2) => s2.lastPrice))) : 0,
      };
    }).sort((a, z) => (z.spread - a.spread) || a.name.localeCompare(z.name));

    res.json({
      products,
      totals: {
        products: products.length,
        withSeveralSuppliers: products.filter((p) => p.suppliers.length > 1).length,
        rising: products.filter((p) => (p.changePct || 0) > 0).length,
        falling: products.filter((p) => (p.changePct || 0) < 0).length,
      },
    });
  });

  r.get('/reports/stock', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const products = db.prepare(`SELECT id, sku, name, name_ar, unit, stock, reorder_level, cost_price, sale_price FROM products
      WHERE business_id = ? AND archived = 0 ORDER BY name`).all(b);
    const lastMove = db.prepare(`SELECT product_id, MAX(created_at) AS last FROM stock_moves WHERE business_id = ? GROUP BY product_id`).all(b);
    const cutoff = new Date(Date.now() - 90 * 86400000).toISOString();
    const rows = products.map((p) => {
      const last = lastMove.find((m) => m.product_id === p.id)?.last || null;
      return { ...p, value: round2(p.stock * p.cost_price), lastMoveAt: last, dead: !last || last < cutoff };
    });
    res.json({
      rows,
      totals: {
        value: round2(rows.reduce((s, r2) => s + r2.value, 0)),
        low: rows.filter((r2) => r2.stock <= r2.reorder_level).length,
        dead: rows.filter((r2) => r2.dead).length,
      },
    });
  });

  r.get('/reports/cash', auth.requireAuth, auth.requirePermission('costs'), (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const from = isDate(req.query.from) ? req.query.from : monthStart(today);
    const to = isDate(req.query.to) ? req.query.to : today;
    const invoiced = db.prepare(`SELECT COALESCE(SUM(total),0) AS s, COUNT(*) AS n FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`).get(b, from, to);
    const upfront = db.prepare(`SELECT COALESCE(SUM(paid_upfront),0) AS s FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    const collected = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE business_id = ? AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    const refunded = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM returns WHERE business_id = ? AND refunded = 1 AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    const returned = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM returns WHERE business_id = ? AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    const expenses = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE business_id = ? AND biz_date BETWEEN ? AND ?`).get(b, from, to).s;
    const expensesByCat = db.prepare(`SELECT category, COALESCE(SUM(amount),0) AS total FROM expenses WHERE business_id = ? AND biz_date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`).all(b, from, to);
    const stillOwed = round2(agingRows(b).reduce((s, i) => s + i.remaining, 0));
    res.json({
      from, to,
      invoiced: round2(invoiced.s), invoices: invoiced.n,
      collected: round2(collected + upfront), upfront: round2(upfront), payments: round2(collected),
      returned: round2(returned), refunded: round2(refunded), expenses: round2(expenses), expensesByCat,
      net: round2(collected + upfront - refunded - expenses),
      stillOwed,
      equation: { invoiced: round2(invoiced.s), minusReturns: round2(returned), equalsNetSales: round2(invoiced.s - returned) },
    });
  });

  r.get('/reports/debtors', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const open = agingRows(b);
    const byCustomer = new Map();
    for (const i of open) {
      if (!byCustomer.has(i.customerId)) byCustomer.set(i.customerId, { customerId: i.customerId, name: i.customerName, owed: 0, maxDaysLate: 0, creditLimit: i.creditLimit, phone: null });
      const row = byCustomer.get(i.customerId);
      row.owed = round2(row.owed + i.remaining);
      row.maxDaysLate = Math.max(row.maxDaysLate, Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000));
    }
    const phones = db.prepare('SELECT id, phone FROM customers WHERE business_id = ?').all(b);
    const rows = [...byCustomer.values()].map((r2) => ({
      ...r2, phone: phones.find((p) => p.id === r2.customerId)?.phone || '',
      risk: riskScore({ daysLate: r2.maxDaysLate, owed: r2.owed, creditLimit: r2.creditLimit }),
    })).sort((x, y) => y.risk - x.risk);
    res.json({ asOf: today, rows });
  });

  r.get('/reports/sales-by-day', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = todayIn(tzOf(b), ctx.now());
    const from = isDate(req.query.from) ? req.query.from : addDays(today, -29);
    const to = isDate(req.query.to) ? req.query.to : today;
    const rows = db.prepare(`SELECT biz_date AS day, COUNT(*) AS count, COALESCE(SUM(total),0) AS total
      FROM sales WHERE business_id = ? AND status = 'active' AND biz_date BETWEEN ? AND ? GROUP BY biz_date ORDER BY biz_date`).all(b, from, to);
    res.json({ from, to, rows });
  });

  return r;
};
