'use strict';
/**
 * Demo data. Used by `npm run seed` and by DEMO_MODE, where the public instance shows a working
 * book that anyone can reset. It is sample data, clearly labelled, never mixed with real data.
 *
 * The book is deliberately a plausible month for a building-materials trader: a few hundred
 * thousand pounds of credit sales, a healthy margin, five customers with balances, two of them
 * overdue so the aging report has something to show, stock on the shelf and money in the till.
 * Amounts are fixed; only the dates move with the calendar, so every boot produces the same figures.
 */
const { hashPassword } = require('./auth');
const { buildSchedule } = require('./ledger');
const gl = require('./gl');

const DEMO_BUSINESS = 'النور لتجارة مواد البناء (بيانات تجريبية)';
const DEMO_EMAIL = 'demo@creditledger.local';
const DEMO_PASSWORD = 'demo12345';
const DEMO_ACCOUNT_CAP = 50;
const VAT_RATE = 14;

const dayOffset = (offset) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const r2 = (n) => Math.round(n * 100) / 100;
const OPENING_CASH = 300000;

function seedDemo(db, options = {}) {
  const businessName = options.businessName || DEMO_BUSINESS;
  const ownerName = options.ownerName || 'حسام سلطان';
  const ownerEmail = options.ownerEmail || DEMO_EMAIL;
  const ownerPassword = options.ownerPassword || DEMO_PASSWORD;
  const lang = options.lang === 'en' ? 'en' : 'ar';
  const includePortalAccounts = options.includePortalAccounts !== false;
  return db.transaction(() => {
    const b = db.prepare('INSERT INTO businesses (name, currency, lang, tz, phone, address, vat_rate) VALUES (?,?,?,?,?,?,?)')
      .run(businessName, 'EGP', lang, 'Africa/Cairo', '01000000000', 'القاهرة', VAT_RATE).lastInsertRowid;
    const wh = db.prepare('INSERT INTO warehouses (business_id, name, name_ar, is_default) VALUES (?,?,?,1)')
      .run(b, 'Main warehouse', 'المخزن الرئيسي').lastInsertRowid;
    const wh2 = db.prepare('INSERT INTO warehouses (business_id, name, name_ar) VALUES (?,?,?)')
      .run(b, 'Second store', 'فرع المعادي').lastInsertRowid;

    db.prepare('INSERT INTO users (business_id, name, email, password_hash, role, lang) VALUES (?,?,?,?,?,?)')
      .run(b, ownerName, ownerEmail, hashPassword(ownerPassword), 'owner', lang);
    if (includePortalAccounts) db.prepare('INSERT INTO users (business_id, name, email, password_hash, role) VALUES (?,?,?,?,?)')
      .run(b, 'سارة (كاشير)', 'cashier@creditledger.local', hashPassword(DEMO_PASSWORD), 'cashier');

    // What the shelf was worth on day one, before a single sale moved it.
    let openingStockValue = 0;
    const products = [
      ['CEM-50', 'Cement 50kg', 'أسمنت ٥٠ كيلو', 180, 240, 600, 100, '6221031000011'],
      ['TILE-60', 'Tile 60x60', 'سيراميك ٦٠×٦٠', 95, 140, 400, 80, '6221031000028'],
      ['PAINT-20', 'Paint 20L', 'دهان ٢٠ لتر', 610, 800, 60, 15, '6221031000035'],
      ['STEEL-12', 'Steel bar 12mm', 'حديد ١٢ مم', 420, 560, 120, 30, '6221031000042'],
    ].map(([sku, name, nameAr, cost, price, stock, reorder, barcode]) => {
      const id = db.prepare(`INSERT INTO products (business_id, sku, barcode, name, name_ar, cost_price, sale_price, stock, reorder_level)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(b, sku, barcode, name, nameAr, cost, price, stock, reorder).lastInsertRowid;
      db.prepare('INSERT INTO stock_levels (business_id, warehouse_id, product_id, qty) VALUES (?,?,?,?)').run(b, wh, id, stock);
      db.prepare('INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, warehouse_id) VALUES (?,?,?,?,?,?)').run(b, id, stock, 'opening', 'manual', wh);
      openingStockValue = r2(openingStockValue + stock * cost);
      return { id, cost, price };
    });

    const customers = [
      ['مقاولات النيل', '01012345678', 400000],
      ['دلتا للبناء', '01198765432', 250000],
      ['أبراج المعادي', '01234567890', 300000],
      ['الزهراء للتشطيبات', '01098765432', 150000],
      ['ورشة الأمل للنجارة', '01555667788', 80000],
    ].map(([name, phone, limit]) => db.prepare('INSERT INTO customers (business_id, name, phone, credit_limit) VALUES (?,?,?,?)').run(b, name, phone, limit).lastInsertRowid);

    const sale = (code, customerIdx, lines, upfront, months, date) => {
      const linePrice = ([idx, , unitPrice]) => (unitPrice === undefined ? products[idx].price : unitPrice);
      const subtotal = r2(lines.reduce((s, line) => s + line[1] * linePrice(line), 0));
      const vat = r2(subtotal * (VAT_RATE / 100));
      const total = r2(subtotal + vat);
      const financed = r2(total - upfront);
      const s = db.prepare(`INSERT INTO sales (business_id, code, customer_id, subtotal, vat, total, paid_upfront, financed, months, biz_date, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(b, code, customers[customerIdx], subtotal, vat, total, upfront, financed, months, date, `${date}T10:00:00.000Z`).lastInsertRowid;
      for (const line of lines) {
        const [idx, qty] = line;
        const p = products[idx];
        db.prepare('INSERT INTO sale_items (sale_id, product_id, qty, unit_price, cost_price) VALUES (?,?,?,?,?)').run(s, p.id, qty, linePrice(line), p.cost);
        db.prepare('UPDATE stock_levels SET qty = qty - ? WHERE warehouse_id = ? AND product_id = ?').run(qty, wh, p.id);
        db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(qty, p.id);
        db.prepare('INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, ref_id, warehouse_id) VALUES (?,?,?,?,?,?,?)').run(b, p.id, -qty, 'sale', 'sale', s, wh);
      }
      if (financed > 0) {
        for (const row of buildSchedule(financed, months, date)) {
          db.prepare('INSERT INTO installments (sale_id, no, due_date, amount) VALUES (?,?,?,?)').run(s, row.no, row.dueDate, row.amount);
        }
      }
      return s;
    };

    // Roughly 317,200 of credit sales this period, at a 26% margin, spread over five customers.
    const s1 = sale('CR-1001', 0, [[0, 500]], 20000, 4, dayOffset(-80));   // 120,000 cement
    const s2 = sale('CR-1002', 1, [[1, 300], [2, 20]], 8000, 3, dayOffset(-45)); // 42,000 + 16,000
    const s3 = sale('CR-1003', 2, [[3, 120]], 7200, 6, dayOffset(-25));   // 67,200 steel
    sale('CR-1004', 3, [[0, 200]], 0, 2, dayOffset(-40));                  // 48,000 cement, nothing paid
    sale('CR-1005', 0, [[2, 30]], 0, 1, dayOffset(-35));                   // 24,000 paint, overdue

    // Two sales this week, so the weekly report has a current week to report on rather than zeros.
    sale('CR-1006', 1, [[0, 40], [1, 25]], 3000, 2, dayOffset(-2));
    sale('CR-1007', 4, [[2, 4]], 0, 1, dayOffset(-1));
    // A negotiated price below the list price, so the margin screen has a real discount to show.
    sale('CR-1008', 0, [[0, 60, 215], [1, 20, 125]], 5000, 2, dayOffset(-6));
    // A distressed sale below cost, still unpaid after two months: the customer who quietly costs
    // money, which is the point of the customers-value screen.
    sale('CR-1009', 4, [[2, 4, 560]], 0, 1, dayOffset(-70));

    // Two collections: one on time, one late, so "paid late" and the aging buckets both show.
    const payAgainst = (customerIdx, amount, when, note, saleId) => {
      const open = db.prepare(`SELECT i.id, i.amount - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.installment_id = i.id), 0) AS due
        FROM installments i JOIN sales s ON s.id = i.sale_id
        WHERE s.customer_id = ? AND i.due_date <= ? AND i.amount - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.installment_id = i.id), 0) > 0.004
        ORDER BY i.due_date, i.no`).all(customers[customerIdx], when);
      // Collect only what is actually due, so nothing sits as an unallocated credit: the ledger's
      // receivables and the aging report must tell the same story.
      const dueTotal = r2(open.reduce((sum, i) => sum + i.due, 0));
      const take = r2(Math.min(amount, dueTotal));
      if (take <= 0) return;
      const pay = db.prepare('INSERT INTO payments (business_id, customer_id, amount, method, paid_at, biz_date, note) VALUES (?,?,?,?,?,?,?)')
        .run(b, customers[customerIdx], take, 'cash', when, when, note).lastInsertRowid;
      let left = take;
      for (const i of open) {
        if (left <= 0) break;
        const part = r2(Math.min(left, i.due));
        db.prepare("INSERT INTO allocations (source_type, source_id, installment_id, amount) VALUES ('payment',?,?,?)").run(pay, i.id, part);
        left = r2(left - part);
      }
      void saleId;
    };
    payAgainst(0, 40000, dayOffset(-30), 'تحصيل من مقاولات النيل', s1);
    payAgainst(1, 20000, dayOffset(-10), 'تحصيل من دلتا للبناء', s2);
    payAgainst(2, 30000, dayOffset(-5), 'تحصيل من أبراج المعادي', s3);
    payAgainst(4, 2000, dayOffset(-1), 'دفعة من ورشة الأمل', null);
    payAgainst(0, 10000, dayOffset(-1), 'تحصيل هذا الأسبوع من مقاولات النيل', null);

    // A supplier, a purchase on credit and a payment against it.
    const supplier = db.prepare('INSERT INTO suppliers (business_id, name, phone) VALUES (?,?,?)').run(b, 'شركة الدلتا للأسمنت', '01055555555').lastInsertRowid;
    const purchase = db.prepare('INSERT INTO purchases (business_id, supplier_id, code, total, paid_amount, biz_date) VALUES (?,?,?,?,?,?)')
      .run(b, supplier, 'PO-1001', 68000, 30000, dayOffset(-50)).lastInsertRowid;
    db.prepare('INSERT INTO purchase_items (purchase_id, product_id, warehouse_id, qty, unit_price) VALUES (?,?,?,?,?)').run(purchase, products[0].id, wh, 400, 170);
    const cementOnHand = db.prepare('SELECT stock, cost_price FROM products WHERE id = ?').get(products[0].id);
    const cementCost = Math.round((((cementOnHand.stock * cementOnHand.cost_price) + (400 * 170)) / (cementOnHand.stock + 400)) * 10000) / 10000;
    db.prepare('UPDATE products SET stock = stock + 400, cost_price = ? WHERE id = ?').run(cementCost, products[0].id);
    db.prepare('UPDATE stock_levels SET qty = qty + 400 WHERE warehouse_id = ? AND product_id = ?').run(wh, products[0].id);
    db.prepare('INSERT INTO supplier_payments (business_id, supplier_id, amount, paid_at, biz_date) VALUES (?,?,?,?,?)').run(b, supplier, 20000, dayOffset(-20), dayOffset(-20));

    // A second supplier and three more purchases, so the price history has a direction to show:
    // cement went 180 -> 170 -> 165 -> 172, and steel has two suppliers to compare.
    const supplier2 = db.prepare('INSERT INTO suppliers (business_id, name, phone) VALUES (?,?,?)').run(b, 'مورد الحديد الحديث', '01122223333').lastInsertRowid;
    const buy = (supplierId, code, date, lines, paid) => {
      const total = r2(lines.reduce((sum, l) => sum + l[1] * l[2], 0));
      const pid = db.prepare('INSERT INTO purchases (business_id, supplier_id, code, total, paid_amount, biz_date) VALUES (?,?,?,?,?,?)')
        .run(b, supplierId, code, total, paid, date).lastInsertRowid;
      for (const [idx, qty, price] of lines) {
        db.prepare('INSERT INTO purchase_items (purchase_id, product_id, warehouse_id, qty, unit_price) VALUES (?,?,?,?,?)').run(pid, products[idx].id, wh, qty, price);
        db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(qty, products[idx].id);
        db.prepare('UPDATE stock_levels SET qty = qty + ? WHERE warehouse_id = ? AND product_id = ?').run(qty, wh, products[idx].id);
        db.prepare('INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, ref_id, warehouse_id) VALUES (?,?,?,?,?,?,?)')
          .run(b, products[idx].id, qty, 'purchase', 'purchase', pid, wh);
      }
      return pid;
    };
    buy(supplier, 'PO-1002', dayOffset(-35), [[0, 200, 165]], 0);
    buy(supplier, 'PO-1003', dayOffset(-20), [[0, 150, 172], [1, 100, 92]], 0);
    buy(supplier2, 'PO-1004', dayOffset(-12), [[3, 80, 405]], 0);
    buy(supplier2, 'PO-1005', dayOffset(-4), [[3, 60, 412]], 0);
    buy(supplier2, 'PO-1006', dayOffset(-2), [[0, 50, 168]], 0);


    // A month of overheads.
    const expense = (category, amount, when, note) => db.prepare('INSERT INTO expenses (business_id, category, amount, paid_at, biz_date, note) VALUES (?,?,?,?,?,?)')
      .run(b, category, amount, when, when, note);
    expense('rent', 18000, dayOffset(-28), 'إيجار المخزن');
    expense('salaries', 25000, dayOffset(-25), 'مرتبات الشهر');
    expense('transport', 3500, dayOffset(-12), 'نقل بضاعة للعميل');
    expense('utilities', 2200, dayOffset(-8), 'كهربا ومياه');

    if (includePortalAccounts) {
      // A supplier login so the vendor portal can be shown.
      db.prepare("INSERT INTO users (business_id, supplier_id, name, phone, password_hash, role) VALUES (?,?,?,?,?,'customer')")
        .run(b, supplier, 'شركة الدلتا للأسمنت', '01055555555', hashPassword(DEMO_PASSWORD));

      // A customer login so the portal can be shown.
      db.prepare("INSERT INTO users (business_id, customer_id, name, phone, password_hash, role) VALUES (?,?,?,?,?,'customer')")
        .run(b, customers[0], 'مقاولات النيل', '01012345678', hashPassword(DEMO_PASSWORD));
    }


    // One instalment deliberately long overdue, so the cash flow screen has money it refuses to
    // count and the ageing report has a 31-60 day bucket to show.
    db.prepare(`UPDATE installments SET due_date = ? WHERE id = (
        SELECT i.id FROM installments i JOIN sales s ON s.id = i.sale_id
        WHERE s.business_id = ? AND s.customer_id = ? ORDER BY i.no DESC LIMIT 1)`).run(dayOffset(-45), b, customers[2]);

    // A quote out with a customer: prices promised, nothing moved yet.
    const quote = db.prepare(`INSERT INTO quotes (business_id, code, customer_id, status, valid_until, subtotal, vat, total, note, biz_date, created_at)
      VALUES (?,?,?,'sent',?,?,?,?,?,?,?)`)
      .run(b, 'QT-1001', customers[1], dayOffset(11), 52000, 7280, 59280, 'عرض توريد حديد التسليح', dayOffset(-3), dayOffset(-3)).lastInsertRowid;
    db.prepare('INSERT INTO quote_items (quote_id, product_id, qty, unit_price) VALUES (?,?,?,?)').run(quote, products[0].id, 100, 400);
    db.prepare('INSERT INTO quote_items (quote_id, product_id, qty, unit_price) VALUES (?,?,?,?)').run(quote, products[1].id, 40, 300);

    // A credit note: a discount agreed after the invoice, landing on the open instalments.
    const note = db.prepare(`INSERT INTO credit_notes (business_id, code, customer_id, net, vat, total, reason, biz_date, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(b, 'CN-1001', customers[0], 5000, 700, 5700, 'خصم كمية اتفق عليه بعد الفاتورة', dayOffset(-6), dayOffset(-6)).lastInsertRowid;
    let noteLeft = 5700;
    for (const i of db.prepare(`SELECT i.id, i.amount + i.fee - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.installment_id = i.id), 0) AS due
        FROM installments i JOIN sales s ON s.id = i.sale_id
        WHERE s.business_id = ? AND s.customer_id = ? AND s.status = 'active' ORDER BY i.due_date, i.no`).all(b, customers[0])) {
      if (noteLeft <= 0) break;
      const part = r2(Math.min(noteLeft, Math.max(0, i.due)));
      if (part <= 0) continue;
      db.prepare("INSERT INTO allocations (source_type, source_id, installment_id, amount) VALUES ('credit_note',?,?,?)").run(note, i.id, part);
      noteLeft = r2(noteLeft - part);
    }
    db.prepare('UPDATE credit_notes SET applied = ? WHERE id = ?').run(r2(5700 - noteLeft), note);

    // A monthly maintenance contract, due today, so the recurring screen shows a real template.
    const template = db.prepare(`INSERT INTO recurring_invoices (business_id, customer_id, name, freq, months, next_run, note, created_at)
      VALUES (?,?,?,'monthly',1,?,?,?)`)
      .run(b, customers[2], 'عقد توريد شهري', dayOffset(0), 'توريد أسمنت شهري', dayOffset(-40)).lastInsertRowid;
    db.prepare('INSERT INTO recurring_items (recurring_id, product_id, qty, unit_price) VALUES (?,?,?,?)').run(template, products[0].id, 20, 400);

    // Targets for this month and the two before it, so the history shows a target against real sales.
    const periodOf = (dateStr) => dateStr.slice(0, 7);
    const setTarget = (period, sales, collections) => db.prepare(`INSERT INTO targets (business_id, period, sales_target, collection_target, note)
      VALUES (?,?,?,?,?) ON CONFLICT (business_id, period) DO UPDATE SET sales_target = excluded.sales_target, collection_target = excluded.collection_target`)
      .run(b, period, sales, collections, '');
    setTarget(periodOf(dayOffset(-60)), 300000, 200000);
    setTarget(periodOf(dayOffset(-30)), 350000, 220000);
    setTarget(periodOf(dayOffset(0)), 400000, 250000);

    // The books: what the shop already had on day one, then every document above.
    gl.ensureChart(db, b);
    gl.post(db, b, {
      refType: 'opening', refId: 1, date: dayOffset(-120), memo: 'Opening balances',
      lines: [
        { code: '1000', debit: OPENING_CASH, memo: 'Opening cash' },
        { code: '1200', debit: openingStockValue, memo: 'Opening stock' },
        { code: '3000', credit: r2(OPENING_CASH + openingStockValue), memo: 'Opening capital' },
      ],
    });
    gl.catchUp(db, b);

    return b;
  })();
}

/** Reset only the shared sample business; registered demo copies must stay isolated. */
function resetDemo(db, businessId) {
  return db.transaction(() => {
    db.prepare('DELETE FROM businesses WHERE id = ?').run(businessId);
    return seedDemo(db);
  })();
}

module.exports = { seedDemo, resetDemo, DEMO_EMAIL, DEMO_PASSWORD, DEMO_BUSINESS, DEMO_ACCOUNT_CAP };
