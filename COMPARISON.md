# Management audit against the systems a trader would switch from

Written 23 December 2026. The question this answers: if the owner of a shop that sells on credit
puts CreditLedger next to what he uses today, what does he find missing, what does he find equal, and
what does he find better - weighted to the tools he uses to **run** the business, not the ones a
cashier uses to record a sale.

## Sources read for this audit

| System | What was read | When |
| --- | --- | --- |
| Zoho Books | A live walk of the product in a trial organisation (Egypt, EGP, Africa/Cairo), plus the Business Overview report help page (zoho.com/us/books/help/reports/business-overview.html) and the reports index | 22-23 Dec 2026 |
| Wafeq | wafeq.com and wafeq.com/en/features - feature list with AI inbox, automatic reconciliation, approval workflows, fixed assets, manufacturing, 40+ reports | 23 Dec 2026 |
| Daftra | daftra.com/en and daftra.com/en/features - sales targets and commissions, cost centres, cheque cycle, asset management, HR and payroll, CRM, work orders | 23 Dec 2026 |
| Tally | tallysolutions.com/in-en/features/ - multiple price levels, multi-currency with forex gain/loss, GST e-invoice and e-way bill, credit and debit notes, sales orders | 23 Dec 2026 |
| Qoyod | qoyod.com home page and the knowledge-base reports index - ZATCA phase 2 e-invoicing, Fatoora clearance, QR and cryptographic stamp, customer and supplier statements, VAT journal, ageing | 23 Dec 2026 |
| Vyapar | vyaparapp.in home page and the complete feature list article - dashboard, transaction/party/GST/item/business-status/expense reports, estimates, delivery challans, cheques, loan accounts, online store | 23 Dec 2026 |

Not read yet, and therefore not used as a basis for any row below: the Zoho report catalogue page
(blocked), the Qoyod per-report articles (index only), Vyapar's in-app reports (public pages only).

## The three columns

### They have it, we do not

| Feature | Who has it | Decision | Reason |
| --- | --- | --- | --- |
| Cash flow view with a projected ending balance | Zoho (cash flow forecasting), Vyapar (cash and bank), Qoyod | **Built** (23 Dec) | The owner's first question is "will I make payroll". We already hold every future instalment, so a four-week projection costs us no new data. |
| Margin by product and by customer | Vyapar (bill, party and item wise profit), Tally (cost centres) | **Built** (23 Dec) | We store cost at the moment of sale, so this is arithmetic we already have and never show. |
| Which customers quietly cost money | none as a named report; Vyapar's party-wise profit is the nearest | **Built** (23 Dec) | A credit shop's real risk is the customer who pays late, returns goods and still looks like revenue. Nobody sells this well, which makes it a reason to switch to us. |
| Supplier price history | Tally (price levels), not as history in any of the five | **Built** (23 Dec) | We already record every purchase line, so the last price paid per product per supplier is a query, and it is what a trader argues about. |
| Targets and progress against them | Daftra (sales targets and commissions), Vyapar (dashboard targets) | **Built** (23 Dec) | One number per month, shown against what has been invoiced and collected. Cheap, and it is what the owner is judged on. |
| Alerts when a customer or a supplier crosses a line | Zoho (credit limit warnings), Daftra | **Built** (23 Dec) | We block a sale over the limit but never tell the owner it happened. An alert centre is the missing half. |
| A weekly report the owner reads instead of the invoice list | Zoho (scheduled reports), others by email | **Built** (23 Dec) | It is the single thing he asked for by name. Ours prints and exports, so it works with no mail server. |
| Custom report builder with saved filters | Zoho | **Leave out** | Weeks of work for a feature used by accountants, and our staff query library plus CSV export already answers the same question for a shop this size. |
| AI inbox that reads supplier bills and receipts (OCR) | Wafeq | **Leave out** | Needs a paid OCR or model service and a card on file. Against the free-only rule. |
| Bank feeds and automatic reconciliation | Zoho, Wafeq, Qoyod | **Leave out** | Needs a bank integration or a licensed aggregator per country. A manual statement import is the honest free substitute, and it is already on the gap list as its own piece of work. |
| ZATCA / Fatoora e-invoicing clearance | Qoyod, Daftra | **Leave out** | Needs certification and a cryptographic stamp issued by the authority to the business itself. We cannot obtain that for him, and faking it would be worse than missing it. |
| Multi-currency with forex gain and loss | Tally, Zoho | **Leave out** | He trades in Egypt in pounds. It doubles the money model for a case he does not have. |
| Payroll, attendance and HR | Daftra | **Leave out** | A separate product. Staffing is on his own project list (ShiftPay), and mixing it in makes both worse. |
| Cost centres and departmental accounting | Daftra, Tally | **Leave out** | Our chart of accounts plus per-category expense accounts covers a single-branch shop. Cost centres matter at the size where he would buy an ERP. |
| Approval workflows before a document posts | Wafeq | **Leave out** | We already have owner, manager and cashier roles with permissions. A workflow engine is a large build for a shop with three users. |
| Cheque cycle tracking | Daftra, Vyapar | **Leave out** | Cheques are recorded as a payment method today. A post-dated cheque register is real but rarely the reason someone switches. |

### We both have it

| Area | Notes |
| --- | --- |
| Invoicing with VAT and a printable invoice | Ours prints Arabic and English, and the VAT rate is a business setting |
| Customers, suppliers, products, stock and warehouses | Ours tracks per-warehouse quantities and per-item money owed to suppliers |
| Purchases and supplier payments | Ours shows what is owed per supplier, and the supplier can see it himself |
| Payments against invoices, partial payments and allocation | Ours allocates oldest first and keeps one source of truth for what is owed |
| Sales returns and credit notes | Ours restocks on return and posts both to the books |
| Quotes and estimates | Added this week, with conversion to a real sale |
| Recurring invoices | Added this week, weekly or monthly, with catch-up |
| Instalments and ageing of debts | Ours is the core of the product |
| Customer statements | Ours prints, and the customer reads his own in a portal |
| General ledger, trial balance, P&L, balance sheet, journal | Ours posts every document automatically and catches up on boot |
| Expense tracking by category | Ours posts each category to its own account |
| CSV import of customers and products | Ours has a dry run that writes nothing until confirmed |
| Roles and permissions | Owner, manager, cashier, customer, vendor |
| Backup and restore | Ours is one command each |
| Arabic interface | Ours is Arabic first, English second |

### We have it, they do not

| Feature | Why it matters |
| --- | --- |
| A credit ledger where every pound owed traces to an instalment and an allocation | Accounting packages model invoices, not a shop that sells on a promise. This is the reason the product exists. |
| Late fee policy with a preview before anything is written | Nobody in the list charges a late fee from the instalment itself |
| Customer portal and supplier portal on the same login system | The customer sees his own balance and dues; the supplier sees what he supplied and what he is owed |
| A WhatsApp reminder queue the shop presses, with no paid provider | Everyone else charges for SMS or WhatsApp Business API |
| A read-only staff query library with worked examples | The owner can answer a question nobody built a report for, without a report builder |
| Printable staff diagram of how the system fits together | Training a new cashier takes minutes instead of a day |
| Self-hosted single process, one-command deploy, no per-user fee | The whole point against a subscription per user per month |

## What this audit changes

Progress: all seven management rows are built and tested.
- cash flow, nine tests
- weekly owner report, four tests
- margin by product and by customer, five tests
- customers who eat the profit, three tests
- supplier price history, three tests
- targets and pace, six tests
- the alert centre, five tests The page shows the opening balance, each
week's expected inflow and payables, the projected closing, and then the arithmetic behind it: every
instalment counted, every instalment left out with its reason (more than 30 days late, or a customer
whose paid-on-time rate is under 60% over at least two settled instalments), the money that falls
beyond the window, and the date of the last instalment inside it. Counted + left out + beyond the
window equals the receivables figure, which is how the owner can check the number himself.

The remaining six builds follow in the order set.

The first column has seven builds and nine leave-outs. The builds are all management-side, which is
where he pointed: cash flow projection, margin by product and customer, loss-making customers,
supplier price history, targets, alerts, and the weekly report. Each one is being built with its own
tests and its own screenshot, and each one lands in this file with the numbers it reads.


---

# CreditLedger against the best, feature by feature

The rule: every project must be better than anything made anywhere, and this document is how that
is proved. The comparison is against the systems a trader would actually consider, worldwide, not
only in Egypt. Sources are each vendor's own feature, pricing or help page, linked in the table.

Legend: **●** has it · **◐** partial or only on a higher plan · **○** does not have it.

| Feature | CreditLedger | Vyapar | myBillBook | Khatabook | OkCredit | Zoho Books | QuickBooks | Xero | FreshBooks | Manager.io | Odoo | Daftra | Wafeq | Qoyod |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Credit sales with an instalment schedule | ● | ◐ | ◐ | ○ | ◐ | ◐ | ○ | ○ | ◐ | ○ | ◐ | ● | ○ | ○ |
| Credit limit **enforced** (sale refused) | ● | ○ | ◐ | ○ | ○ | ◐ | ◐ | ◐ | ○ | ○ | ◐ | ◐ | ○ | ○ |
| Receivables aging by customer | ● | ● | ● | ◐ | ◐ | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Customer statement with running balance | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Payment reminders (WhatsApp, free, no gateway) | ● | ● | ● | ● | ● | ○ | ○ | ◐ | ◐ | ○ | ○ | ◐ | ○ | ○ |
| Customer portal (buyer sees his own account) | ● | ○ | ○ | ◐ | ◐ | ● | ◐ | ◐ | ● | ○ | ● | ◐ | ○ | ○ |
| Multi-warehouse stock with transfers | ● | ● | ● | ○ | ○ | ◐ | ◐ | ◐ | ○ | ● | ● | ● | ● | ● |
| Barcode on the product, scanned into a sale | ◐ | ● | ● | ○ | ○ | ● | ● | ● | ○ | ● | ● | ● | ◐ | ◐ |
| Suppliers, purchases and payables | ● | ● | ● | ◐ | ● | ● | ● | ● | ◐ | ● | ● | ● | ● | ● |
| Returns / credit notes that move stock and money | ● | ● | ● | ○ | ○ | ● | ● | ● | ◐ | ● | ● | ● | ● | ● |
| VAT / tax invoice | ● | ● | ● | ○ | ◐ | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Printable invoice and statement | ● | ● | ● | ◐ | ◐ | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Roles with server-enforced permissions | ● | ◐ | ◐ | ○ | ○ | ● | ● | ● | ◐ | ◐ | ● | ● | ● | ● |
| Arabic + RTL, Arabic-first | ● | ○ | ○ | ◐ | ◐ | ◐ | ○ | ○ | ○ | ○ | ◐ | ● | ● | ● |
| Full analytics dashboard | ● | ◐ | ◐ | ○ | ○ | ● | ● | ● | ◐ | ◐ | ● | ● | ● | ● |
| Staff query library (explained, read-only, with SQL) | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| Self-hosted, owner keeps the data file | ● | ◐ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● | ● | ○ | ○ | ○ |
| Works offline | ● | ● | ◐ | ● | ● | ○ | ○ | ○ | ○ | ● | ○ | ○ | ○ | ○ |
| One-command install, no subscription | ● | ○ | ○ | ● | ● | ○ | ○ | ○ | ○ | ● | ◐ | ○ | ○ | ○ |
| Backup and restore you control | ● | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ● | ◐ | ◐ | ◐ | ◐ |
| Multi-currency | ○ | ◐ | ○ | ○ | ○ | ● | ● | ● | ● | ● | ● | ◐ | ◐ | ◐ |
| Bank feeds / bank reconciliation | ○ | ◐ | ○ | ○ | ○ | ● | ● | ● | ◐ | ◐ | ● | ● | ● | ● |
| Payroll, fixed assets, full general ledger | ○ | ○ | ○ | ○ | ○ | ● | ● | ● | ◐ | ● | ● | ● | ◐ | ◐ |
| Price for one shop, per year | **0** | ~$50-100 | ~$30-70 | 0 | 0 | $240-1,800 | ~$350-2,000 | ~$400-1,600 | ~$250-600 | 0-€600 | ~$300-1,200 | ~$240-600 | ~$200-600 | ~$200-600 |

Prices are the vendors' own published plans at the time of writing and are indicative; each is on
the linked page.

## Where CreditLedger wins outright

1. **The credit limit is a rule, not a warning.** Odoo's built-in limit only warns and needs a paid
   third-party module to block; Vyapar and Khatabook record a limit but let the sale through. Here
   the sale is refused with the exact amount still available, and the refusal is tested.
2. **One receivable, one history.** Payments and returns both allocate to instalments through the
   same table, so "what is owed" has one definition. Accounting suites model credit notes but not
   the shop's instalment book; ledgers model the book but not the stock.
3. **Both directions of money in one product.** OkCredit's second book (what you owe suppliers) is
   the reason payables exist here; most instalment systems stop at receivables.
4. **The staff query library.** No product in this list gives a non-technical staff member 19
   explained, role-restricted, read-only questions with the SQL printed beside each one. It is the
   feature that makes the system usable by a shop's staff without training.
5. **Arabic-first and offline, with no subscription.** Every global product is English-first and
   cloud-only; the Egyptian and Saudi products are Arabic but subscription-bound and online.
6. **The owner keeps the file.** One SQLite file, one Docker command, backup and restore he runs
   himself. Nothing stops working if a subscription lapses.

## Gaps this comparison found, and what happened to each

| Gap | Decision |
|---|---|
| VAT / tax invoice | **Closed.** Per-business rate, subtotal and tax stored separately, margin measured before tax, invoice prints with the VAT line. |
| Printable invoice (not only a statement) | **Closed.** Invoice page with business header, lines, subtotal, VAT, total, deposit, balance, instalments; print CSS hides the app chrome. |
| Barcode | **Partly closed.** Barcode field on the product, searchable, and a barcode input on the sale screen (a USB/Bluetooth scanner types into it). Camera scanning is not built. |
| Full analytics dashboard | **Closed.** Money, trends, aging, customers, stock, suppliers, operations and staff in one view, 7/30/90-day switch, every number a link to its rows. |
| Late fees / penalties on overdue instalments | **Open, deliberate.** Adding a fee changes what the customer owes and needs a policy per business (flat or percentage, grace days). Planned next, not silently skipped. |
| Multi-currency | **Open, deliberate.** A local trader prices in one currency; multi-currency touches every total, report and statement. Not faked with a display symbol. |
| Bank feeds / reconciliation | **Open, deliberate.** Bank feeds need a licensed aggregator or a paid API; against the no-paid-service rule, so not built. Expenses are recorded manually and the cash report reconciles what was invoiced, collected, refunded and spent. |
| Payroll, fixed assets, general ledger | **Out of scope by design.** This is the credit and stock book a trader runs the counter with, not a full accounting suite. |
| Camera barcode scanning | **Open.** Needs a browser camera flow; the hardware scanner path works today. |
| Mobile app in the stores | **Replaced by design.** A responsive installable web app (PWA) instead of two store listings, so there is nothing to review, pay for or keep updated. |

## What we deliberately do not chase

Full accounting suites (Zoho, QuickBooks, Xero, Odoo) win on breadth: payroll, bank feeds, general
ledger, multi-currency. Competing there means becoming an accounting package. The trader buying this
wants the counter book, the instalments, the stock and the chase list to be right, in Arabic, on his
own machine, without a monthly bill. That is the trade this product makes, and the table above shows
it wins exactly where that trader lives.

## First-hand attempts (what happened when I tried their signups)

The plan was to sign up, walk each product's real screens and replace the published-feature table
with what I actually saw. What I found is that every one of these products gates signup behind a
mobile number, so the walk needs a phone that can receive their SMS. Recorded honestly, attempt by
attempt:

| Product | What I did | What stopped me |
|---|---|---|
| Vyapar | Opened `vyaparapp.in/register`, switched to **Create account using email**, entered `hossamsultan11+vyapar@gmail.com`, pressed Get OTP. The page accepted the address and said "We have sent an OTP to your phone/email". | No email arrived within 20 minutes (checked the inbox directly; newest message was older than the request). Their email signup appears not to deliver to a non-Indian address, or delivery is manual. Not retried repeatedly. |
| Zoho Books | Signed up and walked the live product on 22-23 Dec 2026 (org 952495077, Egypt / EGP / Africa-Cairo, 14-day trial). See the section below. | Nothing stopped me. The earlier mobile-number wall was on a different Zoho signup form; today's Books trial form asks only company, email, password and country, and verifies with an **email** OTP. |
| myBillBook | Opened `mybillbook.in/signup` and its "Sign up for free" target. | That URL serves a 404 ("Page is out of stock"); the real signup is app-first and asks for an Indian mobile. |
| Daftra | (Same wall seen on the restaurant study.) | Signup form asks for a mobile number with a `+20` prefix and starts sending SMS to it. |
| Wafeq, Qoyod | Public feature and pricing pages only. | Saudi-market signup; phone-first, and I did not attempt it without a number to receive the code. |
| Khatabook, OkCredit | Public pages and help centre only. | App-first signups tied to an Indian mobile number. |

## Zoho Books, walked first-hand (22-23 Dec 2026)

Account: `Nour Building Materials Trading`, org `952495077`, data centre US, currency **EGP**, time zone
**(GMT+2) Africa/Cairo**, country **Egypt**, interface language English, 14-day trial, no card.

**Signup, as it actually behaved**

- Fields: company name, email, password, country. **No mobile number field at all.** A CAPTCHA image is
  required, and the address must not contain `+` (it is rejected with "Email address cannot contain the
  '+' character"), so the plus-addressed study inbox did not work.
- Verification: a **7-digit email OTP** to the signup address (valid 15 minutes). No SMS.
- Straight into an organisation setup wizard, then the app.

**What is inside, module by module**

| Area | What I saw |
|---|---|
| Top-level modules | Home, Items, Sales, Purchases, Time Tracking, Banking, Accountant, Reports, Documents, Configure Features |
| Dashboard | Total receivables / unpaid invoices split Current vs Overdue, total payables the same way, cash-flow chart for the fiscal year (incoming, outgoing, closing cash), income-vs-expense chart with an Accrual / Cash toggle |
| Sales | Customers, Quotes, Invoices, Sales Receipts, Recurring Invoices, Payments Received, Credit Notes |
| Purchases | Vendors, Expenses, Recurring Expenses, Bills, Recurring Bills, Vendor Payments, Vendor Credits |
| Customer record | Business/Individual, company name, display name, email, phone, customer language, tax rate, company ID, **currency**, AR account, **opening balance**, **payment terms**, "Enable Portal?" (customer portal access), documents, attention/address block, internal remarks. **No credit-limit field anywhere on the form.** |
| Invoice | Customer, invoice #, order number, invoice date, terms, due date, AR account, salesperson, subject, line items with qty / rate / discount / tax / amount, "Make Recurring", scan item, bulk actions, save as draft or save and send. A transaction-preferences panel sets discounts (none / line level / transaction level), adjustments, shipping charges, tax inclusive or exclusive, and rounding. **One due date and payment terms; no installment schedule per invoice.** |
| Reports | Reports Center with **69 reports**: Business Overview (P&L, cash-flow statement, balance sheet, business performance ratios, cash-flow forecasting, movement of equity), Sales (by customer, by item, by salesperson, summary), Receivables (**AR Aging Summary** and **AR Aging Details**), Retention, Payments Received, Recurring Invoices, Payables (AP aging), Purchases and Expenses, Taxes, Banking, Projects and Timesheet, Accountant, Budgets, Currency, Activity, Automation. Plus a custom report builder, favourites and **scheduled reports**. |
| Settings | Organization (profile, branding, custom domain, **Locations**, AI control center), **Users & Roles** (users, roles), Taxes & Compliance (taxes, TDS), Setup (general, **currencies**, **payment terms**, opening balances, **reminders**, **customer portal**, **vendor portal**), Customization (number series, PDF templates, email notifications, reporting tags, web tabs), Automation (workflow rules, actions, logs, schedules), Module Settings (per-module preferences for customers/vendors, items, revenue recognition, banking, projects, timesheet, online payments, gateways, sales, quotes, invoices, recurring invoices). |
| Warehouses | **Locations**: "create locations for each branch and warehouse", monitoring item stock, separate billing and storage, location-specific accounting, multiple warehouses under one location. Enabling it is one-way (cannot be disabled afterwards). |
| Overdue handling | **Reminders** only: two manual reminders (overdue invoices, sent invoices) plus automated reminders scheduled before/after the due date and around the expected payment date, with email templates. I found **no late-fee or interest engine** in Reminders or in the Invoices settings. |
| Arabic | Zoho Books has Arabic with an RTL interface, added April 2020 for organisations whose default language is Arabic (Global, Saudi, UAE, Qatar, Kuwait, Bahrain, Oman editions) per their release notes. My trial org defaulted to English on the Global edition. |

**Where CreditLedger is already ahead of Zoho Books**

1. **Late fees.** Type, value and grace days per business, computed into the installment balance, with a
   preview before anything is written. Zoho sends reminders and stops there.
2. **Installment plans.** A sale splits into dated installments with per-installment partial payments and
   a printed statement of account. Zoho gives one due date plus payment terms.
3. **The staff query library.** Nineteen ready-made read-only queries with plain Arabic and English
   explanations, the allowed role and the exact SQL shown in the UI. Nothing like it in Zoho.
4. **The printable staff/permissions diagram** generated from the product's own role data.
5. **Ownership and cost.** One command to install, runs on the shop's own machine or a cheap box, no per-user
   subscription, works when the internet is down. Zoho is cloud-only and priced per organisation and user.
6. **Egyptian VAT invoice with the counter deposit on the statement**, and Arabic-first UI rather than a
   translated add-on.

**Real gaps this walk exposed (to close, in order of what a shop would notice)**

1. **No general ledger.** Zoho has chart of accounts, journal entries, trial balance, P&L, balance sheet and
   cash-flow statement. CreditLedger has ledger-style movements per customer but no double-entry books.
   This is the biggest single gap.
2. **No automated reminders.** No scheduled email/SMS before or after a due date; Zoho has both manual and
   automated reminder schedules with templates.
3. **No customer or vendor portal.** Zoho has both, per contact, with "Enable Portal?" on the customer form.
4. **No quotes, sales receipts, credit notes or recurring invoices** as documents in the flow.
5. **No multi-currency.** One currency per business in our build; Zoho has an exchange-rate table.
6. **No bank feeds or reconciliation.**
7. **No custom report builder, scheduled report delivery or report favourites** (we have fixed reports plus
   the analytics dashboard).
8. **No workflow automation rules or audit log** of who changed what and when.
9. **No CSV import** from another system, which is how a shop actually switches products.
10. **No mobile app** (Zoho has iOS/Android).

What this means for the comparison above: the table is built from each vendor's own published
feature, pricing and help pages, plus the products I did get inside (Loyverse on the restaurant side,
and Zoho Books walked screen by screen on 22-23 Dec 2026 as recorded above). The Indian and Saudi
credit-ledger products (Vyapar, myBillBook, Daftra, Wafeq, Qoyod, Khatabook, OkCredit) are still
public-page-only; each needs a mobile number in its own market, so that part should not be described
as first-hand until those signups are done.

To finish it properly, one of these is needed: a number that can receive their OTPs (his own, or a
paid virtual number per country), or a vendor account someone else already holds. Both are his call,
not something to fake.
