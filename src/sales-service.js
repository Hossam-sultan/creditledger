'use strict';
/**
 * One place that creates a credit sale. The sales screen, a quote being converted and a recurring
 * template all go through here, so stock, the credit limit, the instalment plan and the books behave
 * the same way no matter which door the sale came through.
 *
 * Returns { ok: true, saleId } or { ok: false, status, error } - the caller decides how to answer.
 */
const gl = require('./gl');
const stock = require('./stock');
const { buildSchedule, saleTotal, round2 } = require('./ledger');
const { num, todayIn, logActivity } = require('./util');

function createSale(ctx, opts) {
  const { db } = ctx;
  const {
    businessId, userId, customerId, date: wantDate, items: rawItems, upfront: wantUpfront,
    months: wantMonths, note = '', warehouseId = null, source = 'sale',
  } = opts;

  const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId);
  if (!business) return { ok: false, status: 404, error: { code: 'business_not_found' } };
  const date = wantDate || todayIn(business.tz, ctx.now());
  const rows = Array.isArray(rawItems) ? rawItems : [];
  if (!customerId) return { ok: false, status: 400, error: { code: 'customer_required', params: { field: 'customerId' } } };
  if (!rows.length) return { ok: false, status: 400, error: { code: 'items_required', params: { field: 'items' } } };
  if (rows.length > 40) return { ok: false, status: 400, error: { code: 'too_many_lines', params: { field: 'items' } } };

  const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND archived = 0').get(Number(customerId), businessId);
  if (!customer) return { ok: false, status: 404, error: { code: 'customer_not_found', params: { field: 'customerId' } } };

  const items = [];
  const errors = [];
  for (const raw of rows) {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND archived = 0').get(Number(raw?.productId), businessId);
    if (!product) { errors.push({ code: 'product_not_found', field: 'items', params: { id: raw?.productId } }); continue; }
    const qty = num(raw?.qty);
    const price = raw?.unitPrice === undefined || raw?.unitPrice === '' ? product.sale_price : num(raw?.unitPrice);
    if (!(qty > 0)) { errors.push({ code: 'qty_invalid', field: 'items', params: { product: product.name } }); continue; }
    if (!(price >= 0)) { errors.push({ code: 'price_invalid', field: 'items', params: { product: product.name } }); continue; }
    if (qty > product.stock) { errors.push({ code: 'insufficient_stock', field: 'items', params: { product: product.name, stock: product.stock } }); continue; }
    items.push({ productId: product.id, qty, unitPrice: round2(price), costPrice: product.cost_price, name: product.name });
  }
  if (errors.length) return { ok: false, status: 422, error: errors[0], errors };

  const subtotal = saleTotal(items);
  const vatRate = business.vat_rate || 0;
  const vat = round2(subtotal * (vatRate / 100));
  const total = round2(subtotal + vat);
  const upfront = wantUpfront === undefined || wantUpfront === '' || wantUpfront === null ? 0 : num(wantUpfront);
  if (!(upfront >= 0)) return { ok: false, status: 400, error: { code: 'upfront_invalid', params: { field: 'paidUpfront' } } };
  if (upfront > total) return { ok: false, status: 400, error: { code: 'upfront_exceeds_total', params: { field: 'paidUpfront', params: { total } } } };
  const financed = round2(total - upfront);
  const months = financed > 0 ? Math.max(1, Math.min(60, Number(wantMonths) || 1)) : 0;

  const repo = require('./repo');
  const balance = repo.customerBalance(db, businessId, customer.id);
  if (round2(balance + financed) > customer.credit_limit) {
    return { ok: false, status: 422, error: { code: 'credit_limit_exceeded', params: {
      customer: customer.name, limit: round2(customer.credit_limit), used: balance,
      available: round2(customer.credit_limit - balance), needed: financed,
    } } };
  }

  const wh = (warehouseId ? db.prepare('SELECT * FROM warehouses WHERE id = ? AND business_id = ?').get(Number(warehouseId), businessId) : null)
    || stock.defaultWarehouse(db, businessId);
  if (!wh) return { ok: false, status: 422, error: { code: 'warehouse_required', params: { field: 'warehouseId' } } };

  const saleId = db.transaction(() => {
    const seq = db.prepare('SELECT COALESCE(MAX(id),0) + 1 AS n FROM sales WHERE business_id = ?').get(businessId).n;
    const code = `CR-${1000 + seq}`;
    const s = db.prepare(`INSERT INTO sales (business_id, code, customer_id, subtotal, vat, total, paid_upfront, financed, months, note, user_id, biz_date, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(businessId, code, customer.id, subtotal, vat, total, round2(upfront), financed, months || 1, String(note).slice(0, 300), userId, date, new Date(ctx.now()).toISOString());
    const id = Number(s.lastInsertRowid);
    for (const it of items) {
      db.prepare('INSERT INTO sale_items (sale_id, product_id, qty, unit_price, cost_price) VALUES (?,?,?,?,?)')
        .run(id, it.productId, it.qty, it.unitPrice, it.costPrice);
      stock.addLevel(db, businessId, wh.id, it.productId, -it.qty);
      db.prepare(`INSERT INTO stock_moves (business_id, product_id, qty, reason, ref_type, ref_id, user_id, warehouse_id) VALUES (?,?,?,?,?,?,?,?)`)
        .run(businessId, it.productId, -it.qty, 'sale', 'sale', id, userId, wh.id);
    }
    if (financed > 0) {
      for (const row of buildSchedule(financed, months, date)) {
        db.prepare('INSERT INTO installments (sale_id, no, due_date, amount) VALUES (?,?,?,?)').run(id, row.no, row.dueDate, row.amount);
      }
    }
    logActivity(db, businessId, userId, 'sale.create', 'sale', id, `${code} ${total}${source === 'sale' ? '' : ` via ${source}`}`);
    return id;
  })();

  gl.postSale(db, businessId, db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId));
  return { ok: true, saleId };
}

module.exports = { createSale };
