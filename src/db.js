'use strict';
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

/** Open (or create) the database file with the pragmas a ledger needs. */
function openDb(file, opts = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file, opts);
  if (!opts.readonly) {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
  }
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}

/** Apply the schema. Every statement is CREATE ... IF NOT EXISTS, so this is safe on every boot. */
function migrate(db) {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  // ALTER TABLE ... ADD COLUMN is not idempotent, so each one is applied only when missing.
  const [main, ...alters] = sql.split(/(?=ALTER TABLE )/);
  db.exec(main);
  for (const stmt of alters) {
    const m = stmt.match(/ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)/i);
    if (!m) continue;
    const [, table, column] = m;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(stmt.trim().replace(/;\s*$/, ';'));
  }
  widenAllocationSources(db);
}

/** A second, read-only handle used by the staff query library. It physically cannot write. */
function openReadOnly(file) {
  return openDb(file, { readonly: true, fileMustExist: true });
}


/**
 * The allocations table carries a CHECK on source_type, and SQLite cannot alter one in place, so a
 * database created before credit notes existed is rebuilt once to widen it. Rows are copied, so no
 * allocation is lost.
 */
function widenAllocationSources(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'allocations'").get();
  if (!row || row.sql.includes('credit_note')) return false;
  const fk = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`CREATE TABLE allocations_new (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        source_type    TEXT NOT NULL CHECK (source_type IN ('payment','return','credit_note')),
        source_id      INTEGER NOT NULL,
        installment_id INTEGER NOT NULL REFERENCES installments(id) ON DELETE CASCADE,
        amount         REAL NOT NULL
      )`);
      db.exec('INSERT INTO allocations_new (id, source_type, source_id, installment_id, amount) SELECT id, source_type, source_id, installment_id, amount FROM allocations');
      db.exec('DROP TABLE allocations');
      db.exec('ALTER TABLE allocations_new RENAME TO allocations');
      db.exec('CREATE INDEX IF NOT EXISTS alloc_installment ON allocations(installment_id)');
      db.exec('CREATE INDEX IF NOT EXISTS alloc_source ON allocations(source_type, source_id)');
    })();
  } finally {
    db.pragma(`foreign_keys = ${fk ? 'ON' : 'OFF'}`);
  }
  return true;
}

module.exports = { openDb, migrate, openReadOnly, widenAllocationSources };
