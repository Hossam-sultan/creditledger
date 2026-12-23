# CreditLedger

Credit sales, stock, instalments and receivables for a trader who sells on credit — in Arabic and
English, on one machine, with no subscription and no external service.

Built for the way a building-materials or appliance trader actually works: a customer takes goods
today, pays a deposit, and the rest is a schedule of monthly instalments that somebody has to
chase. CreditLedger keeps that book, enforces the credit limit, and tells the owner every morning
who is late.

## What it does

- **Stock and warehouses.** Products with cost, price, re-order level. Quantities per warehouse,
  transfers between warehouses, a movement log for every change.
- **Customers and credit limits.** Each customer has a limit; a credit sale that would cross it is
  refused with the exact amount still available.
- **Credit sales.** Multi-line, deposit upfront, instalment schedule (monthly, end-of-month safe),
  stock drawn from a chosen warehouse, margin per line at cost-at-sale.
- **Payments.** Allocated to the oldest unpaid instalment first; the remainder stays as customer
  credit. Nothing is lost when a customer pays early or pays a round number.
- **Returns.** Restock, credit the customer, reduce what is owed — one transaction.
- **Suppliers and payables.** Purchases on credit add stock, update the cost, and create a real
  liability; supplier payments pay the oldest purchase first.
- **Reports a trader uses daily.** Dashboard, aging by customer, overdue list with a WhatsApp
  reminder, collections by day and method, profit per product after returns, stock value with low
  and dead stock, cash reconciliation (invoiced, collected, refunded, spent, still owed), debtors
  ranked by risk.
- **Staff data library.** 19 ready-made read-only questions, each with a plain Arabic and English
  explanation, the role allowed to run it, its parameters, the SQL the app runs, and the T-SQL
  version for anyone working in SQL Server. Run in the app with filters and CSV, or copy the SQL.
- **Customer portal.** The buyer gets his own login (phone + password) and sees only his balance,
  instalments, sales and payments.
- **Roles.** Owner, manager, cashier, customer. Enforced on the server for every request.
- **Arabic and English**, RTL by default, switchable per user.
- **Full analytics dashboard**: money, trends, aging, customers, stock, suppliers, operations and staff in one view, every number a link to the rows behind it.

## Demo mode

`DEMO_MODE=1 npm start` runs a public demo: the shared sample book is seeded on boot, a banner says it is a demo, signup creates an isolated read-only copy, and the shared owner can reset. The cap is 50 registered demo accounts; new signups at the cap remove the oldest account. See `docs/DEMO.md` and `render.yaml`.

## Styling

The UI is built with **Tailwind CSS v4**. `src/styles/app.css` is the source (theme tokens, base
layer, and component classes grouped with `@apply`); `public/styles.css` is the built, minified
output and is committed, so the app needs no build step to run and works offline.

```bash
npm run css        # rebuild public/styles.css after changing markup or the stylesheet
npm run css:watch  # same, on save
```

## Run it

```bash
npm ci
npm start            # http://localhost:3000
```

First visit creates the business and the owner account. The database is a single SQLite file at
`$DATA_DIR/creditledger.db` (default `./data`).

With Docker (one command, data on a volume):

```bash
sh deploy/install.sh          # or: docker compose -f deploy/docker-compose.yml up -d --build
```

## Configuration

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | 3000 | HTTP port |
| `DATA_DIR` | `./data` | Where the database file lives |
| `NODE_ENV` | — | `production` enables Secure cookies, HSTS, and hides error details |
| `LICENSE_KEY` | — | Optional signed licence (see `docs/LICENSING.md`); the free tier runs without it |

## Tests

```bash
npm test
```

50 tests, all passing, against the real server and a real database. See `TEST_PLAN.md` for what
each one proves and what is not covered.

## Backup and restore

- In the app: Settings → Backup downloads a consistent snapshot (`VACUUM INTO`), owner only.
- On the command line: `npm run backup` writes `backups/creditledger-<timestamp>.db`;
  `npm run restore -- backups/<file>.db` replaces the live database (it keeps a copy of the old one).

## How the data fits together

`docs/diagram.svg` (also in the app under **How it works**) shows the flow: customer → credit sale
→ instalments → payments and returns → receivable, with stock movements and expenses alongside.
The diagram source is in the repo so it can be edited.

## Licence

MIT for the code. The `LICENSE_KEY` mechanism is optional and documented in `docs/LICENSING.md`.
