# The general ledger: design and posting rules

Why this exists: the Zoho Books walk (see COMPARISON.md) showed the one structural gap a shop will
notice. CreditLedger records who owes what, but it is not double-entry books: there is no chart of
accounts, no journal, no trial balance, no P&L and no balance sheet. This document is the design I am
building against, so the code can be checked against it rather than against memory.

## Tables

```
accounts(id, business_id, code, name, name_ar, type, parent_id, is_system, archived)
  type in ('asset','liability','equity','income','expense')

journal_entries(id, business_id, biz_date, memo, ref_type, ref_id, user_id, created_at)
  unique (business_id, ref_type, ref_id)      -- posting a source twice is impossible

journal_lines(id, entry_id, account_id, debit, credit, memo)
  every entry must balance: sum(debit) = sum(credit), enforced in one transaction
```

Both are added to `src/schema.sql` as `CREATE TABLE IF NOT EXISTS`, so `migrate()` stays idempotent.

## Default chart, seeded per business at registration

| Code | Account | Type |
|---|---|---|
| 1000 | Cash | asset |
| 1010 | Bank | asset |
| 1100 | Accounts receivable | asset |
| 1200 | Inventory | asset |
| 2000 | Accounts payable | liability |
| 2100 | VAT payable | liability |
| 3000 | Owner's equity | equity |
| 3100 | Retained earnings | equity |
| 4000 | Sales | income |
| 4010 | Sales returns | income (contra) |
| 4020 | Late fee income | income |
| 5000 | Cost of goods sold | expense |
| 5100 | Operating expenses | expense |

Each account also carries an Arabic name in the app (`name_ar`), because the product is bilingual;
the database and the code stay in English.

Expense categories map onto 5100 by default, with one account per category created on demand
(`51xx`), so the P&L shows a real breakdown rather than one lump.

## Posting rules, one entry per source document

| Source | Debit | Credit |
|---|---|---|
| Credit sale (per sale) | 1100 AR `total`; 5000 COGS `cost` | 4000 Sales `subtotal`; 2100 VAT `vat`; 1200 Inventory `cost` |
| Upfront paid at the sale | 1000 Cash `paid_upfront` | 1100 AR `paid_upfront` |
| Payment received | 1000 Cash (or 1010 Bank) `amount` | 1100 AR `amount` |
| Sales return | 4010 Returns `subtotal`; 2100 VAT `vat`; 1200 Inventory `cost` | 1100 AR `total`; 5000 COGS `cost` |
| Purchase on credit | 1200 Inventory `subtotal` | 2000 AP `total`; 2100 VAT `vat` (input) |
| Purchase paid | 2000 AP `paid` | 1000/1010 `paid` |
| Supplier payment | 2000 AP `amount` | 1000/1010 `amount` |
| Expense | 51xx `amount` | 1000/1010 `amount` |
| Late fee applied | 1100 AR `fee` | 4020 Late fee income `fee` |
| Voided sale | reverse the original entry, never edit it |

Cash vs bank comes from the payment's `method` (`cash`/`wallet` → 1000, `bank`/`cheque` → 1010).

## Posting mechanism

`src/gl.js` exposes `post(db, businessId, { refType, refId, date, memo, userId, lines })` and one
builder per source (`saleEntry`, `paymentEntry`, `purchaseEntry`, `expenseEntry`, `feeEntry`,
`returnEntry`). Each builder returns plain lines; `post()` validates balance, writes entry + lines in
one transaction, and refuses a duplicate `(ref_type, ref_id)`.

Existing databases get caught up by `postMissing(db, businessId)`: it walks sales, payments, purchases,
expenses, returns and applied fees, skips anything already posted, and writes the rest. Idempotent, so
it can run on every boot or from a settings button.

## Reports (all read `journal_lines`)

- **Trial balance** as of a date: per account, sum debit, sum credit, net. A totals row proves balance.
- **P&L** for a range: income accounts minus expense accounts, with the expense breakdown by account.
- **Balance sheet** as of a date: assets, liabilities, equity, and the retained-earnings line computed as
  income minus expenses to date so the sheet balances without a closing entry.
- **Journal** listing with filters by date, account and source type.

Each report gets a CSV export and a print layout, like the existing reports.

## Tests to write before calling it done

1. A credit sale posts one balanced entry: AR debit equals subtotal + VAT, COGS equals inventory credit.
2. The upfront payment posts cash against AR and the AR balance equals the financed amount.
3. A payment posts to cash and reduces AR; AR total equals customer balances across the book.
4. A purchase posts inventory against AP; paying it clears AP.
5. An expense posts to its category account and appears in the P&L breakdown.
6. Applying a late fee posts AR against late-fee income, once.
7. Posting the same document twice writes nothing new (unique ref).
8. Trial balance balances after every operation in the suite.
9. Balance sheet balances as of a date, with retained earnings computed.
10. A voided sale reverses rather than deletes.
11. `postMissing` on a database with existing sales catches up exactly once.
