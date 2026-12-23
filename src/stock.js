'use strict';
/** Per-warehouse stock. products.stock stays the total, so every report keeps one number. */
const { round2 } = require('./ledger');

function defaultWarehouse(db, businessId) {
  return db.prepare('SELECT * FROM warehouses WHERE business_id = ? AND archived = 0 ORDER BY is_default DESC, id LIMIT 1').get(businessId);
}

function ensureLevel(db, businessId, warehouseId, productId) {
  db.prepare('INSERT OR IGNORE INTO stock_levels (business_id, warehouse_id, product_id, qty) VALUES (?,?,?,0)')
    .run(businessId, warehouseId, productId);
}

function levelOf(db, warehouseId, productId) {
  return db.prepare('SELECT qty FROM stock_levels WHERE warehouse_id = ? AND product_id = ?').get(warehouseId, productId)?.qty ?? 0;
}

/** Move stock inside one warehouse and keep the product total in step. */
function addLevel(db, businessId, warehouseId, productId, delta) {
  ensureLevel(db, businessId, warehouseId, productId);
  db.prepare('UPDATE stock_levels SET qty = ? WHERE warehouse_id = ? AND product_id = ?')
    .run(round2(levelOf(db, warehouseId, productId) + delta), warehouseId, productId);
  const total = db.prepare('SELECT COALESCE(SUM(qty),0) AS s FROM stock_levels WHERE product_id = ? AND business_id = ?').get(productId, businessId).s;
  db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(round2(total), productId);
}

function levelsFor(db, businessId, productId) {
  return db.prepare(`SELECT sl.warehouse_id, w.name, w.name_ar, sl.qty FROM stock_levels sl
    JOIN warehouses w ON w.id = sl.warehouse_id
    WHERE sl.business_id = ? AND sl.product_id = ? AND w.archived = 0 ORDER BY w.is_default DESC, w.name`).all(businessId, productId);
}

module.exports = { defaultWarehouse, ensureLevel, levelOf, addLevel, levelsFor };
