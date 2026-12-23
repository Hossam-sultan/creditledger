PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS businesses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  currency   TEXT NOT NULL DEFAULT 'EGP',
  lang       TEXT NOT NULL DEFAULT 'ar',
  phone      TEXT NOT NULL DEFAULT '',
  address    TEXT NOT NULL DEFAULT '',
  tz         TEXT NOT NULL DEFAULT 'Africa/Cairo',
  vat_rate   REAL NOT NULL DEFAULT 0,
  late_fee_type TEXT NOT NULL DEFAULT 'none',
  late_fee_value REAL NOT NULL DEFAULT 0,
  late_fee_grace_days INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL DEFAULT '',
  address      TEXT NOT NULL DEFAULT '',
  credit_limit REAL NOT NULL DEFAULT 0,
  notes        TEXT NOT NULL DEFAULT '',
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS customers_business ON customers(business_id);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id   INTEGER REFERENCES customers(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE COLLATE NOCASE,
  phone         TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'cashier' CHECK (role IN ('owner','manager','cashier','customer')),
  lang          TEXT NOT NULL DEFAULT 'ar',
  active        INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS users_business ON users(business_id);
CREATE UNIQUE INDEX IF NOT EXISTS users_phone ON users(business_id, phone) WHERE phone <> '';
CREATE INDEX IF NOT EXISTS users_customer ON users(customer_id);



CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS demo_accounts (
  business_id  INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS demo_accounts_oldest ON demo_accounts(created_at, business_id);

CREATE TABLE IF NOT EXISTS products (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  sku           TEXT NOT NULL,
  name          TEXT NOT NULL,
  name_ar       TEXT NOT NULL DEFAULT '',
  unit          TEXT NOT NULL DEFAULT 'piece',
  cost_price    REAL NOT NULL DEFAULT 0,
  sale_price    REAL NOT NULL DEFAULT 0,
  stock         REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  archived      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, sku)
);
CREATE INDEX IF NOT EXISTS products_business ON products(business_id);

CREATE TABLE IF NOT EXISTS stock_moves (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty         REAL NOT NULL,
  reason      TEXT NOT NULL,
  ref_type    TEXT NOT NULL DEFAULT '',
  ref_id      INTEGER,
  user_id     INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS stock_moves_product ON stock_moves(product_id);


CREATE TABLE IF NOT EXISTS sales (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code         TEXT NOT NULL,
  customer_id  INTEGER NOT NULL REFERENCES customers(id),
  subtotal     REAL NOT NULL DEFAULT 0,
  vat          REAL NOT NULL DEFAULT 0,
  total        REAL NOT NULL,
  paid_upfront REAL NOT NULL DEFAULT 0,
  financed     REAL NOT NULL DEFAULT 0,
  months       INTEGER NOT NULL DEFAULT 1,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  note         TEXT NOT NULL DEFAULT '',
  user_id      INTEGER REFERENCES users(id),
  biz_date     TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, code)
);
CREATE INDEX IF NOT EXISTS sales_business ON sales(business_id);
CREATE INDEX IF NOT EXISTS sales_customer ON sales(customer_id);

CREATE TABLE IF NOT EXISTS sale_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id    INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty        REAL NOT NULL,
  unit_price REAL NOT NULL,
  cost_price REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sale_items_sale ON sale_items(sale_id);

CREATE TABLE IF NOT EXISTS installments (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id  INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  no       INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  amount   REAL NOT NULL,
  fee      REAL NOT NULL DEFAULT 0,
  fee_applied_at TEXT,
  UNIQUE (sale_id, no)
);
CREATE INDEX IF NOT EXISTS installments_due ON installments(due_date);

CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  amount      REAL NOT NULL,
  method      TEXT NOT NULL DEFAULT 'cash',
  paid_at     TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  biz_date    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS payments_customer ON payments(customer_id);

CREATE TABLE IF NOT EXISTS returns (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  sale_id     INTEGER NOT NULL REFERENCES sales(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  amount      REAL NOT NULL,
  refunded    INTEGER NOT NULL DEFAULT 0,
  restock     INTEGER NOT NULL DEFAULT 1,
  reason      TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  biz_date    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS returns_sale ON returns(sale_id);

CREATE TABLE IF NOT EXISTS return_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id  INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty        REAL NOT NULL,
  unit_price REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS return_items_return ON return_items(return_id);

CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category    TEXT NOT NULL DEFAULT 'other',
  amount      REAL NOT NULL,
  paid_at     TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  biz_date    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS expenses_business ON expenses(business_id);

-- One row per chunk of money applied to an instalment. A payment or a credit note
-- both allocate through here, so "what is still owed" has exactly one source.
CREATE TABLE IF NOT EXISTS allocations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  source_type    TEXT NOT NULL CHECK (source_type IN ('payment','return','credit_note')),
  source_id      INTEGER NOT NULL,
  installment_id INTEGER NOT NULL REFERENCES installments(id) ON DELETE CASCADE,
  amount         REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS alloc_installment ON allocations(installment_id);
CREATE INDEX IF NOT EXISTS alloc_source ON allocations(source_type, source_id);

CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id),
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   INTEGER,
  detail      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS activity_business ON activity(business_id);

CREATE TABLE IF NOT EXISTS warehouses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  name_ar     TEXT NOT NULL DEFAULT '',
  location    TEXT NOT NULL DEFAULT '',
  is_default  INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS warehouses_business ON warehouses(business_id);

-- Quantity of one product in one warehouse. products.stock stays as the total across
-- warehouses so every existing report keeps one number to read.
CREATE TABLE IF NOT EXISTS stock_levels (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty          REAL NOT NULL DEFAULT 0,
  UNIQUE (warehouse_id, product_id)
);
CREATE INDEX IF NOT EXISTS stock_levels_product ON stock_levels(product_id);

CREATE TABLE IF NOT EXISTS suppliers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL DEFAULT '',
  address     TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS suppliers_business ON suppliers(business_id);

CREATE TABLE IF NOT EXISTS purchases (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  supplier_id  INTEGER NOT NULL REFERENCES suppliers(id),
  code         TEXT NOT NULL,
  total        REAL NOT NULL,
  paid_amount  REAL NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  note         TEXT NOT NULL DEFAULT '',
  user_id      INTEGER REFERENCES users(id),
  biz_date     TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, code)
);
CREATE INDEX IF NOT EXISTS purchases_supplier ON purchases(supplier_id);

CREATE TABLE IF NOT EXISTS purchase_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id  INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  qty          REAL NOT NULL,
  unit_price   REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS purchase_items_purchase ON purchase_items(purchase_id);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  amount      REAL NOT NULL,
  method      TEXT NOT NULL DEFAULT 'cash',
  paid_at     TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  biz_date    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS supplier_payments_supplier ON supplier_payments(supplier_id);


-- A quote holds prices for a customer without touching stock, the customer's balance or the books.
-- Converting it is what creates a real credit sale.
CREATE TABLE IF NOT EXISTS quotes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','invoiced')),
  valid_until TEXT NOT NULL DEFAULT '',
  subtotal    REAL NOT NULL DEFAULT 0,
  vat         REAL NOT NULL DEFAULT 0,
  total       REAL NOT NULL DEFAULT 0,
  note        TEXT NOT NULL DEFAULT '',
  sale_id     INTEGER REFERENCES sales(id),
  user_id     INTEGER REFERENCES users(id),
  biz_date    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, code)
);
CREATE INDEX IF NOT EXISTS quotes_business ON quotes(business_id);
CREATE INDEX IF NOT EXISTS quotes_customer ON quotes(customer_id);

CREATE TABLE IF NOT EXISTS quote_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id   INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty        REAL NOT NULL,
  unit_price REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS quote_items_quote ON quote_items(quote_id);

-- A credit note is money the shop owes back to a customer, with no goods necessarily coming back.
-- It reduces what the customer owes (through allocations) before it ever becomes cash.
CREATE TABLE IF NOT EXISTS credit_notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  sale_id     INTEGER REFERENCES sales(id),
  net         REAL NOT NULL DEFAULT 0,
  vat         REAL NOT NULL DEFAULT 0,
  total       REAL NOT NULL,
  applied     REAL NOT NULL DEFAULT 0,
  refunded    INTEGER NOT NULL DEFAULT 0,
  refunded_amount REAL NOT NULL DEFAULT 0,
  reason      TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  biz_date    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, code)
);
CREATE INDEX IF NOT EXISTS credit_notes_customer ON credit_notes(customer_id);

-- A template that the shop turns into a real invoice on a schedule.
CREATE TABLE IF NOT EXISTS recurring_invoices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  name        TEXT NOT NULL,
  freq        TEXT NOT NULL DEFAULT 'monthly' CHECK (freq IN ('weekly','monthly')),
  months      INTEGER NOT NULL DEFAULT 1,
  next_run    TEXT NOT NULL,
  last_run    TEXT,
  runs        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  note        TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS recurring_business ON recurring_invoices(business_id);

CREATE TABLE IF NOT EXISTS recurring_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  recurring_id INTEGER NOT NULL REFERENCES recurring_invoices(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  qty          REAL NOT NULL,
  unit_price   REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS recurring_items_parent ON recurring_items(recurring_id);

-- One row per month: what the owner said he wanted to sell and to collect.
CREATE TABLE IF NOT EXISTS targets (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id       INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  period            TEXT NOT NULL,
  sales_target      REAL NOT NULL DEFAULT 0,
  collection_target REAL NOT NULL DEFAULT 0,
  note              TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, period)
);

ALTER TABLE stock_moves ADD COLUMN warehouse_id INTEGER;
ALTER TABLE products ADD COLUMN barcode TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS accounts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  name_ar     TEXT NOT NULL DEFAULT '',
  type        TEXT NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
  parent_id   INTEGER REFERENCES accounts(id),
  is_system   INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (business_id, code)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  biz_date    TEXT NOT NULL,
  memo        TEXT NOT NULL DEFAULT '',
  ref_type    TEXT NOT NULL,
  ref_id      INTEGER NOT NULL,
  user_id     INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, ref_type, ref_id)
);
CREATE INDEX IF NOT EXISTS journal_entries_date ON journal_entries(business_id, biz_date);

CREATE TABLE IF NOT EXISTS journal_lines (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id   INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  debit      REAL NOT NULL DEFAULT 0,
  credit     REAL NOT NULL DEFAULT 0,
  memo       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS journal_lines_account ON journal_lines(account_id);

CREATE TABLE IF NOT EXISTS reminders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  channel     TEXT NOT NULL DEFAULT 'whatsapp',
  kind        TEXT NOT NULL DEFAULT 'due',
  body        TEXT NOT NULL DEFAULT '',
  amount      REAL NOT NULL DEFAULT 0,
  due_date    TEXT NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS reminders_customer ON reminders(customer_id);

ALTER TABLE users ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id);

-- What the shop's own money costs it per year, used to price the credit it gives customers.
ALTER TABLE businesses ADD COLUMN cost_of_money_rate REAL NOT NULL DEFAULT 18;
