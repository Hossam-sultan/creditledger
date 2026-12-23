'use strict';
/**
 * The dashboard's data: one call that answers every question the owner asks about the business.
 * Every number here is computed from the same rows the rest of the app writes, and every block
 * carries enough detail for the UI to link a number to the rows behind it.
 */
const express = require('express');
const { todayIn, addDays, monthStart, isDate, round2 } = require('../util');
const { aging, riskScore } = require('../ledger');
const repo = require('../repo');

module.exports = (ctx) => {
  const { db, auth } = ctx;
  const r = express.Router();
  const tzOf = (b) => db.prepare('SELECT tz FROM businesses WHERE id = ?').get(b)?.tz || 'Africa/Cairo';

  r.get('/reports/analytics', auth.requireAuth, (req, res) => {
    const b = req.user.business_id;
    const today = isDate(req.query.asOf) ? req.query.asOf : todayIn(tzOf(b), ctx.now());
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 30));
    const from = addDays(today, -(days - 1));
    const weekAgo = addDays(today, -6);
    const month = monthStart(today);
    const year = `${today.slice(0, 4)}-01-01`;

    const open = repo.installments(db, b, { onlyOpen: true });
    const age = aging([{ installments: open.map((i) => ({ dueDate: i.dueDate, remaining: i.remaining })) }], new Date(`${today}T00:00:00Z`));
    const late = open.filter((i) => i.dueDate < today);

    const q = (sql, ...args) => db.prepare(sql).get(...args);
    const all = (sql, ...args) => db.prepare(sql).all(...args);

    const salesToday = q(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM sales WHERE business_id=? AND status='active' AND biz_date=?`, b, today);
    const salesMonth = q(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s, COALESCE(AVG(total),0) avg FROM sales WHERE business_id=? AND status='active' AND biz_date>=?`, b, month);
    const salesRange = q(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM sales WHERE business_id=? AND status='active' AND biz_date BETWEEN ? AND ?`, b, from, today);
    const invoicedAll = q(`SELECT COALESCE(SUM(total),0) s FROM sales WHERE business_id=? AND status='active'`, b);
    const collectedRange = q(`SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM payments WHERE business_id=? AND biz_date BETWEEN ? AND ?`, b, from, today);
    const collectedMonth = q(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE business_id=? AND biz_date>=?`, b, month);
    const collectedToday = q(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE business_id=? AND biz_date=?`, b, today);
    const upfrontMonth = q(`SELECT COALESCE(SUM(paid_upfront),0) s FROM sales WHERE business_id=? AND status='active' AND biz_date>=?`, b, month);
    const upfrontToday = q(`SELECT COALESCE(SUM(paid_upfront),0) s FROM sales WHERE business_id=? AND status='active' AND biz_date=?`, b, today);
    const upfrontRange = q(`SELECT COALESCE(SUM(paid_upfront),0) s FROM sales WHERE business_id=? AND status='active' AND biz_date BETWEEN ? AND ?`, b, from, today);
    const returnsRange = q(`SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM returns WHERE business_id=? AND biz_date BETWEEN ? AND ?`, b, from, today);
    const refundsRange = q(`SELECT COALESCE(SUM(amount),0) s FROM returns WHERE business_id=? AND refunded=1 AND biz_date BETWEEN ? AND ?`, b, from, today);
    const expensesMonth = q(`SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE business_id=? AND biz_date>=?`, b, month);
    const expensesRange = q(`SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE business_id=? AND biz_date BETWEEN ? AND ?`, b, from, today);
    const expensesByCategory = all(`SELECT category, COALESCE(SUM(amount),0) total FROM expenses WHERE business_id=? AND biz_date>=? GROUP BY category ORDER BY total DESC`, b, month);
    const marginMonth = q(`SELECT COALESCE(SUM((si.unit_price-si.cost_price)*si.qty),0) s FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=? AND s.status='active' AND s.biz_date>=?`, b, month);
    const marginRange = q(`SELECT COALESCE(SUM((si.unit_price-si.cost_price)*si.qty),0) s FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=? AND s.status='active' AND s.biz_date BETWEEN ? AND ?`, b, from, today);

    const stock = q(`SELECT COUNT(*) products, COALESCE(SUM(stock),0) units, COALESCE(SUM(stock*cost_price),0) value, COALESCE(SUM(stock*sale_price),0) retail,
      SUM(CASE WHEN stock <= reorder_level THEN 1 ELSE 0 END) low FROM products WHERE business_id=? AND archived=0`, b);
    const warehouses = all(`SELECT w.id, w.name, w.name_ar, COALESCE(SUM(sl.qty),0) units,
      COALESCE(SUM(sl.qty*p.cost_price),0) value FROM warehouses w
      LEFT JOIN stock_levels sl ON sl.warehouse_id=w.id LEFT JOIN products p ON p.id=sl.product_id
      WHERE w.business_id=? AND w.archived=0 GROUP BY w.id ORDER BY value DESC`, b);
    const lastMove = all(`SELECT product_id, MAX(created_at) last FROM stock_moves WHERE business_id=? GROUP BY product_id`, b);
    const cutoff = new Date(Date.now() - 90 * 86400000).toISOString();
    const deadRows = all(`SELECT p.id, p.name, p.stock, p.cost_price FROM products p WHERE p.business_id=? AND p.archived=0 AND p.stock>0`, b)
      .map((p) => ({ ...p, last: lastMove.find((m) => m.product_id === p.id)?.last || null }))
      .filter((p) => !p.last || p.last < cutoff);
    const deadValue = round2(deadRows.reduce((s, p) => s + p.stock * p.cost_price, 0));

    const customers = q(`SELECT COUNT(*) n FROM customers WHERE business_id=? AND archived=0`, b);
    const customersNew = q(`SELECT COUNT(*) n FROM customers WHERE business_id=? AND archived=0 AND created_at >= ?`, b, `${month} 00:00:00`);
    const customersNoPhone = q(`SELECT COUNT(*) n FROM customers WHERE business_id=? AND archived=0 AND phone=''`, b);
    const boughtRecently = all(`SELECT DISTINCT customer_id FROM sales WHERE business_id=? AND status='active' AND biz_date >= ?`, b, addDays(today, -30));
    const everBought = all(`SELECT customer_id, MAX(biz_date) last FROM sales WHERE business_id=? AND status='active' GROUP BY customer_id`, b);
    const dormant = everBought.filter((c) => c.last < addDays(today, -60));

    const balances = all(`SELECT id, name, phone, credit_limit FROM customers WHERE business_id=? AND archived=0`, b)
      .map((c) => ({ ...c, balance: repo.customerBalance(db, b, c.id) }));
    const withBalance = balances.filter((c) => c.balance > 0);
    const overLimit = withBalance.filter((c) => c.balance > c.credit_limit);

    const byCustomer = new Map();
    for (const i of open) {
      if (!byCustomer.has(i.customerId)) byCustomer.set(i.customerId, { customerId: i.customerId, name: i.customerName, owed: 0, worst: 0, limit: i.creditLimit });
      const row = byCustomer.get(i.customerId);
      row.owed = round2(row.owed + i.remaining);
      row.worst = Math.max(row.worst, Math.floor((Date.parse(today) - Date.parse(i.dueDate)) / 86400000));
    }
    const topDebtors = [...byCustomer.values()]
      .map((c) => ({ ...c, risk: riskScore({ daysLate: c.worst, owed: c.owed, creditLimit: c.limit }) }))
      .sort((x, y) => y.risk - x.risk || y.owed - x.owed)
      .slice(0, 8);

    let topByRevenue = all(`SELECT c.id, c.name, COALESCE(SUM(s.total),0) total, COUNT(s.id) sales FROM customers c
      JOIN sales s ON s.customer_id=c.id AND s.status='active' AND s.biz_date BETWEEN ? AND ?
      WHERE c.business_id=? GROUP BY c.id ORDER BY total DESC LIMIT 8`, from, today, b);
    // A quiet month should not leave the panel blank: fall back to all time and say so.
    let topByRevenueAllTime = false;
    if (!topByRevenue.length) {
      topByRevenueAllTime = true;
      topByRevenue = all(`SELECT c.id, c.name, COALESCE(SUM(s.total),0) total, COUNT(s.id) sales FROM customers c
        JOIN sales s ON s.customer_id=c.id AND s.status='active'
        WHERE c.business_id=? GROUP BY c.id ORDER BY total DESC LIMIT 8`, b);
    }

    let topProducts = all(`SELECT p.id, p.name, p.name_ar, SUM(si.qty) qty, SUM(si.qty*si.unit_price) revenue,
      SUM(si.qty*(si.unit_price-si.cost_price)) margin FROM sale_items si
      JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id
      WHERE s.business_id=? AND s.status='active' AND s.biz_date BETWEEN ? AND ?
      GROUP BY p.id ORDER BY margin DESC LIMIT 8`, b, from, today);
    let topProductsAllTime = false;
    if (!topProducts.length) {
      topProductsAllTime = true;
      topProducts = all(`SELECT p.id, p.name, p.name_ar, SUM(si.qty) qty, SUM(si.qty*si.unit_price) revenue,
        SUM(si.qty*(si.unit_price-si.cost_price)) margin FROM sale_items si
        JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id
        WHERE s.business_id=? AND s.status='active'
        GROUP BY p.id ORDER BY margin DESC LIMIT 8`, b);
    }

    const suppliers = q(`SELECT COUNT(*) n FROM suppliers WHERE business_id=? AND archived=0`, b);
    const supplierRows = all(`SELECT id, name FROM suppliers WHERE business_id=? AND archived=0`, b)
      .map((s) => ({ ...s, owed: supplierBalance(db, b, s.id) }))
      .filter((s) => s.owed > 0)
      .sort((x, y) => y.owed - x.owed);
    const purchasesMonth = q(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM purchases WHERE business_id=? AND status='active' AND biz_date>=?`, b, month);

    const dueInWeek = open.filter((i) => i.dueDate >= today && i.dueDate <= addDays(today, 7));
    // Instalments that were settled, and of those how many were settled after the due date.
    const settled = q(`SELECT COUNT(*) n FROM installments i JOIN sales s ON s.id=i.sale_id
      WHERE s.business_id=? AND s.status='active'
        AND (SELECT COALESCE(SUM(a.amount),0) FROM allocations a WHERE a.installment_id=i.id) >= i.amount - 0.004`, b);
    const settledLate = q(`SELECT COUNT(*) n FROM installments i JOIN sales s ON s.id=i.sale_id
      WHERE s.business_id=? AND s.status='active'
        AND (SELECT COALESCE(SUM(a.amount),0) FROM allocations a WHERE a.installment_id=i.id) >= i.amount - 0.004
        AND (SELECT MAX(COALESCE(p.paid_at, r.biz_date)) FROM allocations a
             LEFT JOIN payments p ON a.source_type='payment' AND p.id=a.source_id
             LEFT JOIN returns r ON a.source_type='return' AND r.id=a.source_id
             WHERE a.installment_id=i.id) > i.due_date`, b);
    const voids = q(`SELECT COUNT(*) n FROM sales WHERE business_id=? AND status='void'`, b);

    const staff = all(`SELECT u.id, u.name, u.role,
      (SELECT COUNT(*) FROM sales s WHERE s.user_id=u.id AND s.business_id=u.business_id AND s.status='active' AND s.biz_date BETWEEN ? AND ?) sales,
      (SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.user_id=u.id AND s.business_id=u.business_id AND s.status='active' AND s.biz_date BETWEEN ? AND ?) amount,
      (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.user_id=u.id AND p.business_id=u.business_id AND p.biz_date BETWEEN ? AND ?) collected
      FROM users u WHERE u.business_id=? AND u.active=1 AND u.role<>'customer' ORDER BY amount DESC`, from, today, from, today, from, today, b);

    const salesByDay = all(`SELECT biz_date day, COUNT(*) count, COALESCE(SUM(total),0) total FROM sales
      WHERE business_id=? AND status='active' AND biz_date BETWEEN ? AND ? GROUP BY biz_date ORDER BY biz_date`, b, from, today);
    const collectedByDay = all(`SELECT biz_date day, COALESCE(SUM(amount),0) total FROM payments
      WHERE business_id=? AND biz_date BETWEEN ? AND ? GROUP BY biz_date ORDER BY biz_date`, b, from, today);
    const months = all(`WITH m AS (
        SELECT DISTINCT substr(biz_date,1,7) ym FROM sales WHERE business_id=? AND biz_date>=?
        UNION SELECT DISTINCT substr(biz_date,1,7) FROM payments WHERE business_id=? AND biz_date>=?
        UNION SELECT DISTINCT substr(biz_date,1,7) FROM expenses WHERE business_id=? AND biz_date>=?)
      SELECT ym,
        (SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.business_id=? AND s.status='active' AND substr(s.biz_date,1,7)=m.ym) invoiced,
        (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.business_id=? AND substr(p.biz_date,1,7)=m.ym) collected,
        (SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.business_id=? AND substr(e.biz_date,1,7)=m.ym) expenses
      FROM m ORDER BY ym`, b, year, b, year, b, year, b, b, b);

    const inventoryValue = round2(stock.value);
    const payables = round2(supplierRows.reduce((s, x) => s + x.owed, 0));

    res.json({
      asOf: today,
      range: { from, to: today, days },
      kpis: {
        outstanding: age.total,
        overdue: round2(late.reduce((s, i) => s + i.remaining, 0)),
        overdueCount: late.length,
        dueWeek: round2(dueInWeek.reduce((s, i) => s + i.remaining, 0)),
        invoicedAll: round2(invoicedAll.s),
        salesToday: round2(salesToday.s), salesTodayCount: salesToday.n,
        salesMonth: round2(salesMonth.s), salesMonthCount: salesMonth.n, avgTicket: round2(salesMonth.avg),
        salesRange: round2(salesRange.s), salesRangeCount: salesRange.n,
        collectedToday: round2(collectedToday.s + upfrontToday.s),
        collectedMonth: round2(collectedMonth.s + upfrontMonth.s),
        collectedRange: round2(collectedRange.s + upfrontRange.s),
        marginMonth: round2(marginMonth.s), marginRange: round2(marginRange.s),
        expensesMonth: round2(expensesMonth.s), expensesRange: round2(expensesRange.s),
        refundsRange: round2(refundsRange.s), returnsRange: round2(returnsRange.s),
        netMonth: round2(collectedMonth.s + upfrontMonth.s - refundsRange.s - expensesMonth.s),
        payables, stockValue: inventoryValue,
        stockRetail: round2(stock.retail),
        // What was collected in the period, against what was collectable: the opening receivable
        // plus what the period invoiced. A period that collects old debt can never read over 100%.
        collectionRate: (() => {
          const collected = collectedRange.s + upfrontRange.s;
          const opening = Math.max(0, age.total - (salesRange.s - collected));
          const collectable = opening + salesRange.s;
          return collectable > 0 ? Math.min(100, round2((collected / collectable) * 100)) : 0;
        })(),
        returnRate: salesRange.s > 0 ? round2((returnsRange.s / salesRange.s) * 100) : 0,
        onTimeRate: settled.n > 0 ? round2(((settled.n - settledLate.n) / settled.n) * 100) : 100,
        netWorth: round2(inventoryValue + age.total - payables),
      },
      aging: age,
      trends: { salesByDay, collectedByDay, months, expensesByCategory },
      customers: {
        total: customers.n, withBalance: withBalance.length, newThisMonth: customersNew.n,
        active30: boughtRecently.length, dormant60: dormant.length,
        overLimit: overLimit.length, overLimitRows: overLimit.slice(0, 5),
        topDebtors, topByRevenue, topByRevenueAllTime, noPhone: customersNoPhone.n,
      },
      stock: {
        products: stock.products, units: round2(stock.units), value: inventoryValue, retail: round2(stock.retail),
        low: stock.low || 0, deadCount: deadRows.length, deadValue,
        byWarehouse: warehouses.map((w) => ({ ...w, units: round2(w.units), value: round2(w.value) })),
        topProducts, topProductsAllTime, lowRows: all(`SELECT id, sku, name, name_ar, stock, reorder_level FROM products WHERE business_id=? AND archived=0 AND stock<=reorder_level ORDER BY (stock-reorder_level) LIMIT 8`, b),
        deadRows: deadRows.slice(0, 8).map((p) => ({ ...p, value: round2(p.stock * p.cost_price) })),
      },
      suppliers: { count: suppliers.n, owed: payables, top: supplierRows.slice(0, 8), purchasesMonth: round2(purchasesMonth.s), purchasesMonthCount: purchasesMonth.n },
      operations: {
        salesTodayCount: salesToday.n, salesMonthCount: salesMonth.n,
        installmentsOpen: open.length, installmentsDueWeek: dueInWeek.length,
        paidLate: settledLate.n, settled: settled.n, voids: voids.n,
        returnsCount: returnsRange.n, paymentsCount: collectedRange.n,
      },
      staff,
    });
  });

  function supplierBalance(db, b, supplierId) {
    const owed = db.prepare(`SELECT COALESCE(SUM(total - paid_amount),0) s FROM purchases WHERE business_id=? AND supplier_id=? AND status='active'`).get(b, supplierId).s;
    const paid = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM supplier_payments WHERE business_id=? AND supplier_id=?').get(b, supplierId).s;
    const applied = db.prepare('SELECT COALESCE(SUM(paid_amount),0) s FROM purchases WHERE business_id=? AND supplier_id=?').get(b, supplierId).s;
    return round2(Math.max(0, owed - Math.max(0, paid - applied)));
  }

  return r;
};
