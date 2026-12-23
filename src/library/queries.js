'use strict';
/**
 * The staff data library: ready-made, read-only questions with the SQL behind them.
 *
 * Every entry carries:
 *   id, title{en,ar}, description{en,ar}  what it shows, in plain language
 *   roles                                  who may run it
 *   params                                 named parameters, with defaults
 *   sql                                    SQLite SQL, runnable inside the app
 *   sqlServer                              the same question in T-SQL for a SQL Server reader
 *
 * `:business_id` is always injected by the server; a person copying the SQL for
 * SQL Server replaces it with @business_id. Nothing here may write: the router
 * rejects anything that is not a single SELECT/WITH and runs it on a read-only
 * connection.
 */

const OPEN = `(SELECT COALESCE(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)`;

const entries = [
  {
    id: 'today-sales',
    title: { en: "Today's sales", ar: 'مبيعات النهاردة' },
    description: {
      en: 'Every credit sale written today, with the customer, the total, what was paid upfront and what is left to collect.',
      ar: 'كل بيعة آجلة اتكتبت النهاردة، بالعميل والإجمالي والمقدم والمتبقي للتحصيل.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [{ name: 'day', type: 'date', required: false, default: 'today', label: { en: 'Day', ar: 'اليوم' } }],
    sql: `SELECT s.code AS "Invoice", s.biz_date AS "Date", c.name AS "Customer", c.phone AS "Phone",
       s.total AS "Total", s.paid_upfront AS "Paid upfront", s.financed AS "On credit",
       (SELECT COALESCE(SUM(i.amount),0) FROM installments i WHERE i.sale_id = s.id) -
       (SELECT COALESCE(SUM(a.amount),0) FROM allocations a JOIN installments i2 ON i2.id = a.installment_id WHERE i2.sale_id = s.id) AS "Still owed",
       u.name AS "Written by"
FROM sales s
JOIN customers c ON c.id = s.customer_id
LEFT JOIN users u ON u.id = s.user_id
WHERE s.business_id = :business_id AND s.status = 'active' AND s.biz_date = :day
ORDER BY s.id DESC`,
    sqlServer: `SELECT s.code AS [Invoice], s.biz_date AS [Date], c.name AS [Customer], c.phone AS [Phone],
       s.total AS [Total], s.paid_upfront AS [Paid upfront], s.financed AS [On credit],
       (SELECT ISNULL(SUM(i.amount),0) FROM installments i WHERE i.sale_id = s.id) -
       (SELECT ISNULL(SUM(a.amount),0) FROM allocations a JOIN installments i2 ON i2.id = a.installment_id WHERE i2.sale_id = s.id) AS [Still owed],
       u.name AS [Written by]
FROM sales s
JOIN customers c ON c.id = s.customer_id
LEFT JOIN users u ON u.id = s.user_id
WHERE s.business_id = @business_id AND s.status = 'active' AND s.biz_date = @day
ORDER BY s.id DESC`,
  },
  {
    id: 'overdue-instalments',
    title: { en: 'Overdue instalments', ar: 'الأقساط المتأخرة' },
    description: {
      en: 'Every unpaid instalment whose due date has passed, oldest first, with how many days late it is and the customer phone to call.',
      ar: 'كل قسط مستحق فات ميعاده ولسه متدفعش، الأقدم الأول، مع عدد أيام التأخير وتليفون العميل.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [{ name: 'as_of', type: 'date', required: false, default: 'today', label: { en: 'As of', ar: 'بتاريخ' } }],
    sql: `SELECT s.code AS "Invoice", c.name AS "Customer", c.phone AS "Phone", i.no AS "Instalment",
       i.due_date AS "Due", i.amount - ${OPEN} AS "Remaining",
       CAST(julianday(:as_of) - julianday(i.due_date) AS INTEGER) AS "Days late"
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = :business_id AND s.status = 'active'
  AND i.due_date < :as_of AND (i.amount - ${OPEN}) > 0.004
ORDER BY i.due_date, s.code`,
    sqlServer: `SELECT s.code AS [Invoice], c.name AS [Customer], c.phone AS [Phone], i.no AS [Instalment],
       i.due_date AS [Due], i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id) AS [Remaining],
       DATEDIFF(day, i.due_date, @as_of) AS [Days late]
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = @business_id AND s.status = 'active'
  AND i.due_date < @as_of AND (i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) > 0.004
ORDER BY i.due_date, s.code`,
  },
  {
    id: 'customer-balance',
    title: { en: 'One customer: balance and limit', ar: 'عميل واحد: الرصيد والحد' },
    description: {
      en: 'For one customer: total invoiced, total collected, what is still owed, his credit limit, how much of it is used, and how late his oldest unpaid instalment is.',
      ar: 'لعميل واحد: إجمالي المفوتر، المحصّل، المتبقي، حد الائتمان، المستخدم منه، وتأخير أقدم قسط غير مدفوع.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [{ name: 'customer_id', type: 'number', required: true, label: { en: 'Customer id', ar: 'رقم العميل' } }],
    sql: `SELECT c.id AS "Customer id", c.name AS "Customer", c.phone AS "Phone", c.credit_limit AS "Credit limit",
       (SELECT COALESCE(SUM(s.total),0) FROM sales s WHERE s.customer_id = c.id AND s.status = 'active') AS "Invoiced",
       (SELECT COALESCE(SUM(s.paid_upfront),0) FROM sales s WHERE s.customer_id = c.id AND s.status = 'active')
         + (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.customer_id = c.id) AS "Collected",
       (SELECT COALESCE(SUM(i.amount),0) FROM installments i JOIN sales s ON s.id = i.sale_id WHERE s.customer_id = c.id AND s.status = 'active')
         - (SELECT COALESCE(SUM(a.amount),0) FROM allocations a JOIN installments i ON i.id = a.installment_id JOIN sales s ON s.id = i.sale_id WHERE s.customer_id = c.id AND s.status = 'active') AS "Still owed",
       (SELECT COALESCE(SUM(i.amount),0) FROM installments i JOIN sales s ON s.id = i.sale_id WHERE s.customer_id = c.id AND s.status = 'active')
         - (SELECT COALESCE(SUM(a.amount),0) FROM allocations a JOIN installments i ON i.id = a.installment_id JOIN sales s ON s.id = i.sale_id WHERE s.customer_id = c.id AND s.status = 'active')
         - (SELECT COALESCE(SUM(r.amount),0) FROM returns r WHERE r.customer_id = c.id)
         - (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.customer_id = c.id)
         + (SELECT COALESCE(SUM(a.amount),0) FROM allocations a JOIN payments p ON p.id = a.source_id WHERE a.source_type = 'payment' AND p.customer_id = c.id) AS "Unapplied credit",
       (SELECT MAX(s.biz_date) FROM sales s WHERE s.customer_id = c.id AND s.status = 'active') AS "Last sale",
       (SELECT MIN(i.due_date) FROM installments i JOIN sales s ON s.id = i.sale_id
         WHERE s.customer_id = c.id AND s.status = 'active' AND i.due_date < date('now')
           AND (i.amount - (SELECT COALESCE(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) > 0.004) AS "Oldest unpaid due"
FROM customers c
WHERE c.business_id = :business_id AND c.id = :customer_id`,
    sqlServer: `SELECT c.id AS [Customer id], c.name AS [Customer], c.phone AS [Phone], c.credit_limit AS [Credit limit],
       (SELECT ISNULL(SUM(s.total),0) FROM sales s WHERE s.customer_id = c.id AND s.status = 'active') AS [Invoiced],
       (SELECT ISNULL(SUM(s.paid_upfront),0) FROM sales s WHERE s.customer_id = c.id AND s.status = 'active')
         + (SELECT ISNULL(SUM(p.amount),0) FROM payments p WHERE p.customer_id = c.id) AS [Collected],
       (SELECT ISNULL(SUM(i.amount),0) FROM installments i JOIN sales s ON s.id = i.sale_id WHERE s.customer_id = c.id AND s.status = 'active')
         - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a JOIN installments i ON i.id = a.installment_id JOIN sales s ON s.id = i.sale_id WHERE s.customer_id = c.id AND s.status = 'active') AS [Still owed],
       (SELECT MAX(s.biz_date) FROM sales s WHERE s.customer_id = c.id AND s.status = 'active') AS [Last sale]
FROM customers c
WHERE c.business_id = @business_id AND c.id = @customer_id`,
  },
  {
    id: 'customer-statement',
    title: { en: 'Customer statement (running balance)', ar: 'كشف حساب عميل برصيد متحرك' },
    description: {
      en: 'Every sale, payment and return for one customer in date order, with a running balance column, exactly like the printed statement.',
      ar: 'كل بيعة ودفعة ومرتجع لعميل واحد بالترتيب الزمني، مع عمود رصيد متحرك، زي الكشف المطبوع.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [{ name: 'customer_id', type: 'number', required: true, label: { en: 'Customer id', ar: 'رقم العميل' } }],
    sql: `WITH moves AS (
  SELECT s.biz_date AS d, s.id AS ref_id, 'Sale ' || s.code AS "Entry", s.total AS debit, 0 AS credit
  FROM sales s WHERE s.business_id = :business_id AND s.customer_id = :customer_id AND s.status = 'active'
  UNION ALL
  SELECT s.biz_date, s.id, 'Paid upfront ' || s.code, 0, s.paid_upfront
  FROM sales s WHERE s.business_id = :business_id AND s.customer_id = :customer_id AND s.status = 'active' AND s.paid_upfront > 0
  UNION ALL
  SELECT p.paid_at, p.id, 'Payment ' || p.method, 0, p.amount
  FROM payments p WHERE p.business_id = :business_id AND p.customer_id = :customer_id
  UNION ALL
  SELECT r.biz_date, r.id, 'Return ' || s.code, 0, r.amount
  FROM returns r JOIN sales s ON s.id = r.sale_id WHERE r.business_id = :business_id AND r.customer_id = :customer_id
)
SELECT d AS "Date", "Entry", debit AS "Debit", credit AS "Credit",
       SUM(debit - credit) OVER (ORDER BY d, ref_id ROWS UNBOUNDED PRECEDING) AS "Balance"
FROM moves ORDER BY d, ref_id`,
    sqlServer: `WITH moves AS (
  SELECT s.biz_date AS d, s.id AS ref_id, 'Sale ' + s.code AS [Entry], s.total AS debit, 0 AS credit
  FROM sales s WHERE s.business_id = @business_id AND s.customer_id = @customer_id AND s.status = 'active'
  UNION ALL
  SELECT s.biz_date, s.id, 'Paid upfront ' + s.code, 0, s.paid_upfront
  FROM sales s WHERE s.business_id = @business_id AND s.customer_id = @customer_id AND s.status = 'active' AND s.paid_upfront > 0
  UNION ALL
  SELECT p.paid_at, p.id, 'Payment ' + p.method, 0, p.amount
  FROM payments p WHERE p.business_id = @business_id AND p.customer_id = @customer_id
  UNION ALL
  SELECT r.biz_date, r.id, 'Return ' + s.code, 0, r.amount
  FROM returns r JOIN sales s ON s.id = r.sale_id WHERE r.business_id = @business_id AND r.customer_id = @customer_id
)
SELECT d AS [Date], [Entry], debit AS [Debit], credit AS [Credit],
       SUM(debit - credit) OVER (ORDER BY d, ref_id ROWS UNBOUNDED PRECEDING) AS [Balance]
FROM moves ORDER BY d, ref_id`,
  },
  {
    id: 'low-stock',
    title: { en: 'Stock below its minimum', ar: 'بضاعة تحت الحد الأدنى' },
    description: {
      en: 'Products whose stock is at or below the re-order level, worst first, with how many units are missing and what it costs to refill at cost price.',
      ar: 'المنتجات اللي مخزونها عند الحد الأدنى أو أقل، الأسوأ الأول، مع الناقص وتكلفة تعويضه بسعر التكلفة.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [],
    sql: `SELECT p.sku AS "SKU", p.name AS "Product", p.name_ar AS "Arabic name", p.unit AS "Unit",
       p.stock AS "In stock", p.reorder_level AS "Re-order at",
       MAX(p.reorder_level - p.stock, 0) AS "Short by",
       MAX(p.reorder_level - p.stock, 0) * p.cost_price AS "Refill cost"
FROM products p
WHERE p.business_id = :business_id AND p.archived = 0 AND p.stock <= p.reorder_level
ORDER BY (p.stock - p.reorder_level), p.name`,
    sqlServer: `SELECT p.sku AS [SKU], p.name AS [Product], p.name_ar AS [Arabic name], p.unit AS [Unit],
       p.stock AS [In stock], p.reorder_level AS [Re-order at],
       IIF(p.reorder_level - p.stock > 0, p.reorder_level - p.stock, 0) AS [Short by],
       IIF(p.reorder_level - p.stock > 0, p.reorder_level - p.stock, 0) * p.cost_price AS [Refill cost]
FROM products p
WHERE p.business_id = @business_id AND p.archived = 0 AND p.stock <= p.reorder_level
ORDER BY (p.stock - p.reorder_level), p.name`,
  },
  {
    id: 'customer-purchases-month',
    title: { en: 'What a customer bought in a month', ar: 'عميل اشترى إيه في شهر' },
    description: {
      en: 'Line by line: what one customer bought in a given month, quantity, price, margin, and any returns on those lines.',
      ar: 'سطر بسطر: عميل واحد اشترى إيه في شهر معين، الكمية والسعر والهامش، وأي مرتجعات على السطور دي.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [
      { name: 'customer_id', type: 'number', required: true, label: { en: 'Customer id', ar: 'رقم العميل' } },
      { name: 'month', type: 'text', required: false, default: 'current', label: { en: 'Month (YYYY-MM)', ar: 'الشهر' } },
    ],
    sql: `SELECT s.code AS "Invoice", s.biz_date AS "Date", p.name AS "Product", si.qty AS "Qty",
       si.unit_price AS "Unit price", si.qty * si.unit_price AS "Line total",
       si.qty * (si.unit_price - si.cost_price) AS "Margin",
       COALESCE((SELECT SUM(ri.qty) FROM return_items ri JOIN returns r ON r.id = ri.return_id
                 WHERE r.sale_id = s.id AND ri.product_id = p.id), 0) AS "Returned qty"
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
JOIN products p ON p.id = si.product_id
WHERE s.business_id = :business_id AND s.customer_id = :customer_id AND s.status = 'active'
  AND strftime('%Y-%m', s.biz_date) = :month
ORDER BY s.biz_date, s.code`,
    sqlServer: `SELECT s.code AS [Invoice], s.biz_date AS [Date], p.name AS [Product], si.qty AS [Qty],
       si.unit_price AS [Unit price], si.qty * si.unit_price AS [Line total],
       si.qty * (si.unit_price - si.cost_price) AS [Margin],
       ISNULL((SELECT SUM(ri.qty) FROM return_items ri JOIN returns r ON r.id = ri.return_id
                 WHERE r.sale_id = s.id AND ri.product_id = p.id), 0) AS [Returned qty]
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
JOIN products p ON p.id = si.product_id
WHERE s.business_id = @business_id AND s.customer_id = @customer_id AND s.status = 'active'
  AND FORMAT(s.biz_date, 'yyyy-MM') = @month
ORDER BY s.biz_date, s.code`,
  },
  {
    id: 'collections-week',
    title: { en: 'Collections this week, by day and method', ar: 'التحصيل الأسبوع ده يوم بيوم وطريقة الدفع' },
    description: {
      en: 'What came in over a date range, split by day and by payment method, with the number of receipts.',
      ar: 'اللي دخل في فترة معينة، مقسوم يوم بيوم وبطريقة الدفع، مع عدد الإيصالات.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [
      { name: 'from_date', type: 'date', required: false, default: 'week_start', label: { en: 'From', ar: 'من' } },
      { name: 'to_date', type: 'date', required: false, default: 'today', label: { en: 'To', ar: 'إلى' } },
    ],
    sql: `SELECT p.biz_date AS "Day", p.method AS "Method", COUNT(*) AS "Receipts", SUM(p.amount) AS "Collected"
FROM payments p
WHERE p.business_id = :business_id AND p.biz_date BETWEEN :from_date AND :to_date
GROUP BY p.biz_date, p.method
ORDER BY p.biz_date DESC, p.method`,
    sqlServer: `SELECT p.biz_date AS [Day], p.method AS [Method], COUNT(*) AS [Receipts], SUM(p.amount) AS [Collected]
FROM payments p
WHERE p.business_id = @business_id AND p.biz_date BETWEEN @from_date AND @to_date
GROUP BY p.biz_date, p.method
ORDER BY p.biz_date DESC, p.method`,
  },
  {
    id: 'profit-per-product',
    title: { en: 'Profit per product', ar: 'الربح لكل منتج' },
    description: {
      en: 'For each product: units sold, revenue, cost of what was sold, gross margin and margin percent, for a date range.',
      ar: 'لكل منتج: الكمية المبيعة، الإيراد، تكلفة المبيع، هامش الربح ونسبته، في فترة محددة.',
    },
    roles: ['owner', 'manager'],
    params: [
      { name: 'from_date', type: 'date', required: false, default: 'month_start', label: { en: 'From', ar: 'من' } },
      { name: 'to_date', type: 'date', required: false, default: 'today', label: { en: 'To', ar: 'إلى' } },
    ],
    sql: `SELECT p.sku AS "SKU", p.name AS "Product", SUM(si.qty) AS "Qty sold",
       SUM(si.qty * si.unit_price) AS "Revenue", SUM(si.qty * si.cost_price) AS "Cost",
       SUM(si.qty * (si.unit_price - si.cost_price)) AS "Margin",
       ROUND(100.0 * SUM(si.qty * (si.unit_price - si.cost_price)) / NULLIF(SUM(si.qty * si.unit_price),0), 1) AS "Margin %"
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
JOIN products p ON p.id = si.product_id
WHERE s.business_id = :business_id AND s.status = 'active' AND s.biz_date BETWEEN :from_date AND :to_date
GROUP BY p.id
ORDER BY "Margin" DESC`,
    sqlServer: `SELECT p.sku AS [SKU], p.name AS [Product], SUM(si.qty) AS [Qty sold],
       SUM(si.qty * si.unit_price) AS [Revenue], SUM(si.qty * si.cost_price) AS [Cost],
       SUM(si.qty * (si.unit_price - si.cost_price)) AS [Margin],
       ROUND(100.0 * SUM(si.qty * (si.unit_price - si.cost_price)) / NULLIF(SUM(si.qty * si.unit_price),0), 1) AS [Margin %]
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
JOIN products p ON p.id = si.product_id
WHERE s.business_id = @business_id AND s.status = 'active' AND s.biz_date BETWEEN @from_date AND @to_date
GROUP BY p.id
ORDER BY [Margin] DESC`,
  },
  {
    id: 'aging-by-customer',
    title: { en: 'Aging buckets by customer', ar: 'أعمار الديون لكل عميل' },
    description: {
      en: 'For every customer with money owed: how much is not due yet, then 1-30, 31-60, 61-90 and over 90 days late, with a total column.',
      ar: 'لكل عميل عليه فلوس: المستحق لسه، وبعدين 1-30 و31-60 و61-90 وأكتر من 90 يوم تأخير، مع عمود الإجمالي.',
    },
    roles: ['owner', 'manager'],
    params: [{ name: 'as_of', type: 'date', required: false, default: 'today', label: { en: 'As of', ar: 'بتاريخ' } }],
    sql: `SELECT c.name AS "Customer", c.phone AS "Phone",
  ROUND(SUM(CASE WHEN julianday(i.due_date) >= julianday(:as_of) THEN i.amount - ${OPEN} ELSE 0 END), 2) AS "Not due yet",
  ROUND(SUM(CASE WHEN julianday(:as_of) - julianday(i.due_date) BETWEEN 0.5 AND 30 THEN i.amount - ${OPEN} ELSE 0 END), 2) AS "1-30 days",
  ROUND(SUM(CASE WHEN julianday(:as_of) - julianday(i.due_date) BETWEEN 30.5 AND 60 THEN i.amount - ${OPEN} ELSE 0 END), 2) AS "31-60 days",
  ROUND(SUM(CASE WHEN julianday(:as_of) - julianday(i.due_date) BETWEEN 60.5 AND 90 THEN i.amount - ${OPEN} ELSE 0 END), 2) AS "61-90 days",
  ROUND(SUM(CASE WHEN julianday(:as_of) - julianday(i.due_date) > 90.5 THEN i.amount - ${OPEN} ELSE 0 END), 2) AS "Over 90 days",
  ROUND(SUM(i.amount - ${OPEN}), 2) AS "Total"
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = :business_id AND s.status = 'active' AND (i.amount - ${OPEN}) > 0.004
GROUP BY c.id
HAVING "Total" > 0
ORDER BY "Total" DESC`,
    sqlServer: `SELECT c.name AS [Customer], c.phone AS [Phone],
  ROUND(SUM(CASE WHEN i.due_date >= @as_of THEN i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id) ELSE 0 END), 2) AS [Not due yet],
  ROUND(SUM(CASE WHEN DATEDIFF(day, i.due_date, @as_of) BETWEEN 1 AND 30 THEN i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id) ELSE 0 END), 2) AS [1-30 days],
  ROUND(SUM(CASE WHEN DATEDIFF(day, i.due_date, @as_of) BETWEEN 31 AND 60 THEN i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id) ELSE 0 END), 2) AS [31-60 days],
  ROUND(SUM(CASE WHEN DATEDIFF(day, i.due_date, @as_of) BETWEEN 61 AND 90 THEN i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id) ELSE 0 END), 2) AS [61-90 days],
  ROUND(SUM(CASE WHEN DATEDIFF(day, i.due_date, @as_of) > 90 THEN i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id) ELSE 0 END), 2) AS [Over 90 days],
  ROUND(SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)), 2) AS [Total]
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = @business_id AND s.status = 'active'
GROUP BY c.id, c.name, c.phone
HAVING SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) > 0.004
ORDER BY [Total] DESC`,
  },
  {
    id: 'over-limit-this-month',
    title: { en: 'Customers who went over their credit limit', ar: 'عملاء عدّوا حد الائتمان' },
    description: {
      en: 'Customers whose balance is above their credit limit right now, and the sale that pushed them over during the chosen month.',
      ar: 'العملاء اللي رصيدهم عدّى حد الائتمان دلوقتي، والبيعة اللي عدّتهم الشهر المختار.',
    },
    roles: ['owner', 'manager'],
    params: [{ name: 'month', type: 'text', required: false, default: 'current', label: { en: 'Month (YYYY-MM)', ar: 'الشهر' } }],
    sql: `WITH owed AS (
  SELECT s.customer_id, SUM(i.amount - ${OPEN}) AS balance
  FROM installments i JOIN sales s ON s.id = i.sale_id
  WHERE s.business_id = :business_id AND s.status = 'active'
  GROUP BY s.customer_id
), crossing AS (
  SELECT s.customer_id, MIN(s.code) AS first_code, MIN(s.biz_date) AS first_date
  FROM sales s
  WHERE s.business_id = :business_id AND s.status = 'active' AND strftime('%Y-%m', s.biz_date) = :month
    AND s.customer_id IN (SELECT customer_id FROM owed WHERE balance > 0)
  GROUP BY s.customer_id
)
SELECT c.id AS "Customer id", c.name AS "Customer", c.phone AS "Phone",
       ROUND(o.balance, 2) AS "Balance", c.credit_limit AS "Limit",
       ROUND(o.balance - c.credit_limit, 2) AS "Over by",
       x.first_code AS "Sale in month", x.first_date AS "Sale date"
FROM owed o
JOIN customers c ON c.id = o.customer_id
LEFT JOIN crossing x ON x.customer_id = c.id
WHERE o.balance > c.credit_limit AND c.archived = 0
ORDER BY "Over by" DESC`,
    sqlServer: `WITH owed AS (
  SELECT s.customer_id, SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) AS balance
  FROM installments i JOIN sales s ON s.id = i.sale_id
  WHERE s.business_id = @business_id AND s.status = 'active'
  GROUP BY s.customer_id
)
SELECT c.id AS [Customer id], c.name AS [Customer], c.phone AS [Phone],
       ROUND(o.balance, 2) AS [Balance], c.credit_limit AS [Limit],
       ROUND(o.balance - c.credit_limit, 2) AS [Over by]
FROM owed o JOIN customers c ON c.id = o.customer_id
WHERE o.balance > c.credit_limit AND c.archived = 0
ORDER BY [Over by] DESC`,
  },
  {
    id: 'due-next-7-days',
    title: { en: 'Due in the next 7 days, with what is already late', ar: 'مستحق في 7 أيام، ومعاه المتأخر' },
    description: {
      en: 'Instalments falling due within a week, plus each customer\'s already-late amount, so a collector knows the real total to ask for.',
      ar: 'الأقساط اللي ميعادها خلال أسبوع، ومعاها المتأخر على نفس العميل، عشان المحصّل يعرف الإجمالي الحقيقي.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [{ name: 'as_of', type: 'date', required: false, default: 'today', label: { en: 'As of', ar: 'بتاريخ' } }],
    sql: `SELECT c.name AS "Customer", c.phone AS "Phone", s.code AS "Invoice", i.no AS "Instalment",
       i.due_date AS "Due", ROUND(i.amount - ${OPEN}, 2) AS "Due amount",
       (SELECT ROUND(COALESCE(SUM(i2.amount - (SELECT COALESCE(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i2.id)),0), 2)
        FROM installments i2 JOIN sales s2 ON s2.id = i2.sale_id
        WHERE s2.customer_id = c.id AND s2.status = 'active' AND i2.due_date < :as_of) AS "Already late",
       (SELECT MAX(CAST(julianday(:as_of) - julianday(i3.due_date) AS INTEGER))
        FROM installments i3 JOIN sales s3 ON s3.id = i3.sale_id
        WHERE s3.customer_id = c.id AND s3.status = 'active' AND i3.due_date < :as_of) AS "Days late"
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = :business_id AND s.status = 'active'
  AND i.due_date BETWEEN :as_of AND date(:as_of, '+7 day')
  AND (i.amount - ${OPEN}) > 0.004
ORDER BY i.due_date, c.name`,
    sqlServer: `SELECT c.name AS [Customer], c.phone AS [Phone], s.code AS [Invoice], i.no AS [Instalment],
       i.due_date AS [Due], ROUND(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id), 2) AS [Due amount],
       (SELECT ROUND(ISNULL(SUM(i2.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i2.id)),0), 2)
        FROM installments i2 JOIN sales s2 ON s2.id = i2.sale_id
        WHERE s2.customer_id = c.id AND s2.status = 'active' AND i2.due_date < @as_of) AS [Already late]
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = @business_id AND s.status = 'active'
  AND i.due_date BETWEEN @as_of AND DATEADD(day, 7, @as_of)
  AND (i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) > 0.004
ORDER BY i.due_date, c.name`,
  },
  {
    id: 'margin-after-returns',
    title: { en: 'Product margin after returns', ar: 'هامش المنتج بعد المرتجعات' },
    description: {
      en: 'Revenue, cost and margin per product with returned quantities taken out of both, so the margin reflects what the customer actually kept.',
      ar: 'الإيراد والتكلفة والهامش لكل منتج بعد خصم المرتجعات من الاتنين، عشان الهامش يعكس اللي العميل خدّه فعلاً.',
    },
    roles: ['owner', 'manager'],
    params: [
      { name: 'from_date', type: 'date', required: false, default: 'year_start', label: { en: 'From', ar: 'من' } },
      { name: 'to_date', type: 'date', required: false, default: 'today', label: { en: 'To', ar: 'إلى' } },
    ],
    sql: `WITH sold AS (
  SELECT p.id, p.name, SUM(si.qty) AS qty, SUM(si.qty * si.unit_price) AS revenue, SUM(si.qty * si.cost_price) AS cost
  FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
  WHERE s.business_id = :business_id AND s.status = 'active' AND s.biz_date BETWEEN :from_date AND :to_date
  GROUP BY p.id
), back AS (
  SELECT ri.product_id AS id, SUM(ri.qty) AS qty, SUM(ri.qty * ri.unit_price) AS revenue
  FROM return_items ri JOIN returns r ON r.id = ri.return_id
  WHERE r.business_id = :business_id AND r.biz_date BETWEEN :from_date AND :to_date
  GROUP BY ri.product_id
)
SELECT sold.name AS "Product", sold.qty AS "Sold", COALESCE(back.qty,0) AS "Returned",
       ROUND(sold.revenue - COALESCE(back.revenue,0), 2) AS "Net revenue",
       ROUND(sold.cost * (sold.qty - COALESCE(back.qty,0)) / sold.qty, 2) AS "Net cost",
       ROUND((sold.revenue - COALESCE(back.revenue,0)) - (sold.cost * (sold.qty - COALESCE(back.qty,0)) / sold.qty), 2) AS "Net margin",
       ROUND(100.0 * ((sold.revenue - COALESCE(back.revenue,0)) - (sold.cost * (sold.qty - COALESCE(back.qty,0)) / sold.qty))
             / NULLIF(sold.revenue - COALESCE(back.revenue,0),0), 1) AS "Margin %"
FROM sold LEFT JOIN back ON back.id = sold.id
ORDER BY "Net margin" DESC`,
    sqlServer: `WITH sold AS (
  SELECT p.id, p.name, SUM(si.qty) AS qty, SUM(si.qty * si.unit_price) AS revenue, SUM(si.qty * si.cost_price) AS cost
  FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
  WHERE s.business_id = @business_id AND s.status = 'active' AND s.biz_date BETWEEN @from_date AND @to_date
  GROUP BY p.id, p.name
), back AS (
  SELECT ri.product_id AS id, SUM(ri.qty) AS qty, SUM(ri.qty * ri.unit_price) AS revenue
  FROM return_items ri JOIN returns r ON r.id = ri.return_id
  WHERE r.business_id = @business_id AND r.biz_date BETWEEN @from_date AND @to_date
  GROUP BY ri.product_id
)
SELECT sold.name AS [Product], sold.qty AS [Sold], ISNULL(back.qty,0) AS [Returned],
       ROUND(sold.revenue - ISNULL(back.revenue,0), 2) AS [Net revenue],
       ROUND(sold.cost * (sold.qty - ISNULL(back.qty,0)) / sold.qty, 2) AS [Net cost],
       ROUND((sold.revenue - ISNULL(back.revenue,0)) - (sold.cost * (sold.qty - ISNULL(back.qty,0)) / sold.qty), 2) AS [Net margin]
FROM sold LEFT JOIN back ON back.id = sold.id
ORDER BY [Net margin] DESC`,
  },
  {
    id: 'collection-rate-monthly',
    title: { en: 'Collection rate, month over month', ar: 'نسبة التحصيل شهر بشهر' },
    description: {
      en: 'Per month: what was invoiced, what was collected in that month, the collection rate, and how the rate moved against the month before.',
      ar: 'لكل شهر: المفوتر، المحصّل في نفس الشهر، نسبة التحصيل، وتغيّر النسبة عن الشهر اللي قبله.',
    },
    roles: ['owner', 'manager'],
    params: [],
    sql: `WITH months AS (
  SELECT DISTINCT strftime('%Y-%m', biz_date) AS ym FROM sales WHERE business_id = :business_id
  UNION SELECT DISTINCT strftime('%Y-%m', biz_date) FROM payments WHERE business_id = :business_id
), agg AS (
  SELECT m.ym,
    (SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.business_id = :business_id AND s.status = 'active' AND strftime('%Y-%m', s.biz_date) = m.ym) AS invoiced,
    (SELECT COALESCE(SUM(paid_upfront),0) FROM sales s WHERE s.business_id = :business_id AND s.status = 'active' AND strftime('%Y-%m', s.biz_date) = m.ym) AS upfront,
    (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.business_id = :business_id AND strftime('%Y-%m', p.biz_date) = m.ym) AS collected
  FROM months m
)
SELECT ym AS "Month", ROUND(invoiced,2) AS "Invoiced", ROUND(upfront + collected,2) AS "Collected",
       ROUND(100.0 * (upfront + collected) / NULLIF(invoiced,0), 1) AS "Collection %",
       ROUND(100.0 * (upfront + collected) / NULLIF(invoiced,0), 1)
         - ROUND(100.0 * (LAG(upfront + collected) OVER (ORDER BY ym)) / NULLIF(LAG(invoiced) OVER (ORDER BY ym),0), 1) AS "Change vs prior month"
FROM agg ORDER BY ym DESC`,
    sqlServer: `WITH months AS (
  SELECT DISTINCT FORMAT(biz_date, 'yyyy-MM') AS ym FROM sales WHERE business_id = @business_id
  UNION SELECT DISTINCT FORMAT(biz_date, 'yyyy-MM') FROM payments WHERE business_id = @business_id
), agg AS (
  SELECT m.ym,
    (SELECT ISNULL(SUM(total),0) FROM sales s WHERE s.business_id = @business_id AND s.status = 'active' AND FORMAT(s.biz_date, 'yyyy-MM') = m.ym) AS invoiced,
    (SELECT ISNULL(SUM(paid_upfront),0) FROM sales s WHERE s.business_id = @business_id AND s.status = 'active' AND FORMAT(s.biz_date, 'yyyy-MM') = m.ym) AS upfront,
    (SELECT ISNULL(SUM(amount),0) FROM payments p WHERE p.business_id = @business_id AND FORMAT(p.biz_date, 'yyyy-MM') = m.ym) AS collected
  FROM months m
)
SELECT ym AS [Month], ROUND(invoiced,2) AS [Invoiced], ROUND(upfront + collected,2) AS [Collected],
       ROUND(100.0 * (upfront + collected) / NULLIF(invoiced,0), 1) AS [Collection %]
FROM agg ORDER BY ym DESC`,
  },
  {
    id: 'customers-stopped-buying',
    title: { en: 'Customers who stopped buying', ar: 'عملاء وقفوا يشتروا' },
    description: {
      en: 'Customers whose last sale is older than a number of days but who still owe money, or who used to buy regularly. Sorted by what they owe.',
      ar: 'عملاء آخر بيعة ليهم بقالها أكتر من عدد أيام ولسه عليهم فلوس، أو كانوا بيشتروا بانتظام. مرتب باللي عليهم.',
    },
    roles: ['owner', 'manager'],
    params: [
      { name: 'days', type: 'number', required: false, default: 60, label: { en: 'Quiet for (days)', ar: 'غايب من (يوم)' } },
      { name: 'as_of', type: 'date', required: false, default: 'today', label: { en: 'As of', ar: 'بتاريخ' } },
    ],
    sql: `SELECT c.name AS "Customer", c.phone AS "Phone", MAX(s.biz_date) AS "Last sale",
       CAST(julianday(:as_of) - julianday(MAX(s.biz_date)) AS INTEGER) AS "Days quiet",
       COUNT(s.id) AS "Sales ever",
       ROUND(COALESCE((SELECT SUM(i.amount - ${OPEN}) FROM installments i JOIN sales s2 ON s2.id = i.sale_id
         WHERE s2.customer_id = c.id AND s2.status = 'active'), 0), 2) AS "Still owed"
FROM customers c
JOIN sales s ON s.customer_id = c.id AND s.status = 'active'
WHERE c.business_id = :business_id AND c.archived = 0
GROUP BY c.id
HAVING julianday(:as_of) - julianday(MAX(s.biz_date)) >= :days
ORDER BY "Still owed" DESC, "Days quiet" DESC`,
    sqlServer: `SELECT c.name AS [Customer], c.phone AS [Phone], MAX(s.biz_date) AS [Last sale],
       DATEDIFF(day, MAX(s.biz_date), @as_of) AS [Days quiet], COUNT(s.id) AS [Sales ever],
       ROUND(ISNULL((SELECT SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id))
         FROM installments i JOIN sales s2 ON s2.id = i.sale_id WHERE s2.customer_id = c.id AND s2.status = 'active'), 0), 2) AS [Still owed]
FROM customers c
JOIN sales s ON s.customer_id = c.id AND s.status = 'active'
WHERE c.business_id = @business_id AND c.archived = 0
GROUP BY c.id, c.name, c.phone
HAVING DATEDIFF(day, MAX(s.biz_date), @as_of) >= @days
ORDER BY [Still owed] DESC`,
  },
  {
    id: 'dead-stock',
    title: { en: 'Stock that has not moved in 90 days', ar: 'بضاعة واقفة 90 يوم' },
    description: {
      en: 'Products with stock on hand and no sale or movement for 90 days, with the cash tied up in them.',
      ar: 'منتجات عندها مخزون ومحصلش عليها أي حركة أو بيع في 90 يوم، مع الفلوس المحبوسة فيها.',
    },
    roles: ['owner', 'manager'],
    params: [
      { name: 'days', type: 'number', required: false, default: 90, label: { en: 'No movement for (days)', ar: 'بدون حركة (يوم)' } },
      { name: 'as_of', type: 'date', required: false, default: 'today', label: { en: 'As of', ar: 'بتاريخ' } },
    ],
    sql: `SELECT p.sku AS "SKU", p.name AS "Product", p.stock AS "In stock", p.cost_price AS "Unit cost",
       ROUND(p.stock * p.cost_price, 2) AS "Cash tied up",
       COALESCE((SELECT MAX(m.created_at) FROM stock_moves m WHERE m.product_id = p.id), 'never') AS "Last movement"
FROM products p
WHERE p.business_id = :business_id AND p.archived = 0 AND p.stock > 0
  AND COALESCE((SELECT MAX(m.created_at) FROM stock_moves m WHERE m.product_id = p.id), '1970-01-01') < date(:as_of, '-' || :days || ' day')
ORDER BY "Cash tied up" DESC`,
    sqlServer: `SELECT p.sku AS [SKU], p.name AS [Product], p.stock AS [In stock], p.cost_price AS [Unit cost],
       ROUND(p.stock * p.cost_price, 2) AS [Cash tied up],
       ISNULL((SELECT MAX(m.created_at) FROM stock_moves m WHERE m.product_id = p.id), 'never') AS [Last movement]
FROM products p
WHERE p.business_id = @business_id AND p.archived = 0 AND p.stock > 0
  AND ISNULL((SELECT MAX(m.created_at) FROM stock_moves m WHERE m.product_id = p.id), '1970-01-01') < DATEADD(day, -@days, @as_of)
ORDER BY [Cash tied up] DESC`,
  },
  {
    id: 'invoiced-vs-collected',
    title: { en: 'Invoiced against collected, by month', ar: 'مطابقة المفوتر بالمحصّل شهر بشهر' },
    description: {
      en: 'The reconciliation: invoiced, returned, collected (including upfront), expenses, the gap between them, and what is still owed at the end.',
      ar: 'المطابقة: المفوتر، المرتجع، المحصّل (بالمقدم)، المصروف، الفرق بينهم، والمتبقي في الآخر.',
    },
    roles: ['owner', 'manager'],
    params: [],
    sql: `WITH months AS (
  SELECT DISTINCT strftime('%Y-%m', biz_date) AS ym FROM sales WHERE business_id = :business_id
  UNION SELECT DISTINCT strftime('%Y-%m', biz_date) FROM payments WHERE business_id = :business_id
  UNION SELECT DISTINCT strftime('%Y-%m', biz_date) FROM expenses WHERE business_id = :business_id
)
SELECT m.ym AS "Month",
  ROUND((SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.business_id = :business_id AND s.status='active' AND strftime('%Y-%m', s.biz_date)=m.ym),2) AS "Invoiced",
  ROUND((SELECT COALESCE(SUM(amount),0) FROM returns r WHERE r.business_id = :business_id AND strftime('%Y-%m', r.biz_date)=m.ym),2) AS "Returned",
  ROUND((SELECT COALESCE(SUM(paid_upfront),0) FROM sales s WHERE s.business_id = :business_id AND s.status='active' AND strftime('%Y-%m', s.biz_date)=m.ym)
      + (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.business_id = :business_id AND strftime('%Y-%m', p.biz_date)=m.ym),2) AS "Collected",
  ROUND((SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.business_id = :business_id AND strftime('%Y-%m', e.biz_date)=m.ym),2) AS "Expenses",
  ROUND((SELECT COALESCE(SUM(paid_upfront),0) FROM sales s WHERE s.business_id = :business_id AND s.status='active' AND strftime('%Y-%m', s.biz_date)=m.ym)
      + (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.business_id = :business_id AND strftime('%Y-%m', p.biz_date)=m.ym)
      - (SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.business_id = :business_id AND strftime('%Y-%m', e.biz_date)=m.ym),2) AS "Cash after expenses"
FROM months m ORDER BY m.ym DESC`,
    sqlServer: `WITH months AS (
  SELECT DISTINCT FORMAT(biz_date, 'yyyy-MM') AS ym FROM sales WHERE business_id = @business_id
  UNION SELECT DISTINCT FORMAT(biz_date, 'yyyy-MM') FROM payments WHERE business_id = @business_id
  UNION SELECT DISTINCT FORMAT(biz_date, 'yyyy-MM') FROM expenses WHERE business_id = @business_id
)
SELECT m.ym AS [Month],
  ROUND((SELECT ISNULL(SUM(total),0) FROM sales s WHERE s.business_id=@business_id AND s.status='active' AND FORMAT(s.biz_date,'yyyy-MM')=m.ym),2) AS [Invoiced],
  ROUND((SELECT ISNULL(SUM(amount),0) FROM returns r WHERE r.business_id=@business_id AND FORMAT(r.biz_date,'yyyy-MM')=m.ym),2) AS [Returned],
  ROUND((SELECT ISNULL(SUM(paid_upfront),0) FROM sales s WHERE s.business_id=@business_id AND s.status='active' AND FORMAT(s.biz_date,'yyyy-MM')=m.ym)
      + (SELECT ISNULL(SUM(amount),0) FROM payments p WHERE p.business_id=@business_id AND FORMAT(p.biz_date,'yyyy-MM')=m.ym),2) AS [Collected],
  ROUND((SELECT ISNULL(SUM(amount),0) FROM expenses e WHERE e.business_id=@business_id AND FORMAT(e.biz_date,'yyyy-MM')=m.ym),2) AS [Expenses]
FROM months m ORDER BY m.ym DESC`,
  },
  {
    id: 'top-debtors-risk',
    title: { en: 'Top debtors ranked by risk', ar: 'أكبر المدينين مرتبين بالمخاطرة' },
    description: {
      en: 'A risk score out of 100 for every customer who owes money: how late, how much, and how much of his limit he has used. Highest risk first.',
      ar: 'درجة مخاطرة من 100 لكل عميل عليه فلوس: التأخير، والمبلغ، ونسبة استخدام حد الائتمان. الأعلى مخاطرة الأول.',
    },
    roles: ['owner', 'manager'],
    params: [{ name: 'as_of', type: 'date', required: false, default: 'today', label: { en: 'As of', ar: 'بتاريخ' } }],
    sql: `SELECT c.name AS "Customer", c.phone AS "Phone", c.credit_limit AS "Limit",
  ROUND(SUM(i.amount - ${OPEN}), 2) AS "Owed",
  ROUND(100.0 * SUM(i.amount - ${OPEN}) / NULLIF(c.credit_limit,0), 0) AS "Limit used %",
  MAX(CAST(julianday(:as_of) - julianday(i.due_date) AS INTEGER)) AS "Worst days late",
  MIN(100, ROUND(
      MIN(45, MAX(0, CAST(julianday(:as_of) - julianday(i.due_date) AS INTEGER)) * 0.6)
    + MIN(30, 6 * LOG10(MAX(1, SUM(i.amount - ${OPEN}))))
    + CASE WHEN c.credit_limit > 0 THEN MIN(25, 25.0 * SUM(i.amount - ${OPEN}) / c.credit_limit) ELSE 10 END
  )) AS "Risk score"
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = :business_id AND s.status = 'active' AND (i.amount - ${OPEN}) > 0.004
GROUP BY c.id
ORDER BY "Risk score" DESC, "Owed" DESC`,
    sqlServer: `SELECT c.name AS [Customer], c.phone AS [Phone], c.credit_limit AS [Limit],
  ROUND(SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)), 2) AS [Owed],
  ROUND(100.0 * SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) / NULLIF(c.credit_limit,0), 0) AS [Limit used %],
  MAX(DATEDIFF(day, i.due_date, @as_of)) AS [Worst days late]
FROM installments i
JOIN sales s ON s.id = i.sale_id
JOIN customers c ON c.id = s.customer_id
WHERE s.business_id = @business_id AND s.status = 'active'
GROUP BY c.id, c.name, c.phone, c.credit_limit
HAVING SUM(i.amount - (SELECT ISNULL(SUM(a.amount),0) FROM allocations a WHERE a.installment_id = i.id)) > 0.004
ORDER BY [Owed] DESC`,
  },
  {
    id: 'sale-full-detail',
    title: { en: 'One sale: items, stock, payments, returns, margin', ar: 'بيعة واحدة: الأصناف والمخزون والدفعات والمرتجعات والهامش' },
    description: {
      en: 'Everything about one invoice in one place: its lines, its instalments, what was collected, its returns and its margin.',
      ar: 'كل حاجة عن فاتورة واحدة في مكان واحد: السطور، الأقساط، المحصّل، المرتجعات، والهامش.',
    },
    roles: ['owner', 'manager', 'cashier'],
    params: [{ name: 'sale_id', type: 'number', required: true, label: { en: 'Sale id', ar: 'رقم البيعة' } }],
    sql: `SELECT s.code AS "Invoice", c.name AS "Customer", s.biz_date AS "Date", p.name AS "Product",
       si.qty AS "Qty", si.unit_price AS "Unit price", si.cost_price AS "Cost at sale",
       ROUND(si.qty * si.unit_price, 2) AS "Line total",
       ROUND(si.qty * (si.unit_price - si.cost_price), 2) AS "Line margin",
       COALESCE((SELECT SUM(ri.qty) FROM return_items ri JOIN returns r ON r.id = ri.return_id WHERE r.sale_id = s.id AND ri.product_id = p.id), 0) AS "Returned",
       (SELECT COUNT(*) FROM stock_moves m WHERE m.ref_type = 'sale' AND m.ref_id = s.id AND m.product_id = p.id) AS "Stock moves"
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
JOIN customers c ON c.id = s.customer_id
JOIN products p ON p.id = si.product_id
WHERE s.business_id = :business_id AND s.id = :sale_id`,
    sqlServer: `SELECT s.code AS [Invoice], c.name AS [Customer], s.biz_date AS [Date], p.name AS [Product],
       si.qty AS [Qty], si.unit_price AS [Unit price], si.cost_price AS [Cost at sale],
       ROUND(si.qty * si.unit_price, 2) AS [Line total],
       ROUND(si.qty * (si.unit_price - si.cost_price), 2) AS [Line margin],
       ISNULL((SELECT SUM(ri.qty) FROM return_items ri JOIN returns r ON r.id = ri.return_id WHERE r.sale_id = s.id AND ri.product_id = p.id), 0) AS [Returned]
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
JOIN customers c ON c.id = s.customer_id
JOIN products p ON p.id = si.product_id
WHERE s.business_id = @business_id AND s.id = @sale_id`,
  },
  {
    id: 'cash-position',
    title: { en: 'Cash position: invoiced, collected, spent, owed', ar: 'الخزنة: المفوتر والمحصّل والمصروف والمتبقي' },
    description: {
      en: 'One row for the whole business: invoiced, returned, collected including upfront, refunded, expenses, net cash and what is still owed.',
      ar: 'سطر واحد للشركة كلها: المفوتر، المرتجع، المحصّل بالمقدم، المردود للعملاء، المصروف، صافي الخزنة، والمتبقي.',
    },
    roles: ['owner', 'manager'],
    params: [
      { name: 'from_date', type: 'date', required: false, default: 'month_start', label: { en: 'From', ar: 'من' } },
      { name: 'to_date', type: 'date', required: false, default: 'today', label: { en: 'To', ar: 'إلى' } },
    ],
    sql: `SELECT
  ROUND((SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.business_id = :business_id AND s.status='active' AND s.biz_date BETWEEN :from_date AND :to_date),2) AS "Invoiced",
  ROUND((SELECT COALESCE(SUM(amount),0) FROM returns r WHERE r.business_id = :business_id AND r.biz_date BETWEEN :from_date AND :to_date),2) AS "Returned",
  ROUND((SELECT COALESCE(SUM(paid_upfront),0) FROM sales s WHERE s.business_id = :business_id AND s.status='active' AND s.biz_date BETWEEN :from_date AND :to_date)
      + (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.business_id = :business_id AND p.biz_date BETWEEN :from_date AND :to_date),2) AS "Collected",
  ROUND((SELECT COALESCE(SUM(amount),0) FROM returns r WHERE r.business_id = :business_id AND r.refunded = 1 AND r.biz_date BETWEEN :from_date AND :to_date),2) AS "Refunded",
  ROUND((SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.business_id = :business_id AND e.biz_date BETWEEN :from_date AND :to_date),2) AS "Expenses",
  ROUND((SELECT COALESCE(SUM(paid_upfront),0) FROM sales s WHERE s.business_id = :business_id AND s.status='active' AND s.biz_date BETWEEN :from_date AND :to_date)
      + (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.business_id = :business_id AND p.biz_date BETWEEN :from_date AND :to_date)
      - (SELECT COALESCE(SUM(amount),0) FROM returns r WHERE r.business_id = :business_id AND r.refunded = 1 AND r.biz_date BETWEEN :from_date AND :to_date)
      - (SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.business_id = :business_id AND e.biz_date BETWEEN :from_date AND :to_date),2) AS "Net cash",
  ROUND((SELECT COALESCE(SUM(i.amount),0) FROM installments i JOIN sales s ON s.id = i.sale_id WHERE s.business_id = :business_id AND s.status='active')
      - (SELECT COALESCE(SUM(a.amount),0) FROM allocations a JOIN installments i ON i.id = a.installment_id JOIN sales s ON s.id = i.sale_id WHERE s.business_id = :business_id AND s.status='active'),2) AS "Still owed"`,
    sqlServer: `SELECT
  ROUND((SELECT ISNULL(SUM(total),0) FROM sales s WHERE s.business_id=@business_id AND s.status='active' AND s.biz_date BETWEEN @from_date AND @to_date),2) AS [Invoiced],
  ROUND((SELECT ISNULL(SUM(amount),0) FROM returns r WHERE r.business_id=@business_id AND r.biz_date BETWEEN @from_date AND @to_date),2) AS [Returned],
  ROUND((SELECT ISNULL(SUM(paid_upfront),0) FROM sales s WHERE s.business_id=@business_id AND s.status='active' AND s.biz_date BETWEEN @from_date AND @to_date)
      + (SELECT ISNULL(SUM(amount),0) FROM payments p WHERE p.business_id=@business_id AND p.biz_date BETWEEN @from_date AND @to_date),2) AS [Collected],
  ROUND((SELECT ISNULL(SUM(amount),0) FROM expenses e WHERE e.business_id=@business_id AND e.biz_date BETWEEN @from_date AND @to_date),2) AS [Expenses]`,
  },
];

module.exports = { entries };
