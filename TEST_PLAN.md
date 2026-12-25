# Test plan

## How to run

```bash
npm ci
npm test          # node --test tests/*.test.js
```

The suite boots the real Express app on an ephemeral port against a throwaway SQLite file in the
system temp directory, drives it over HTTP exactly as the browser does, and deletes the file
afterwards. Nothing is mocked: the same middleware, the same SQL, the same transactions that run
in production.

## What the suite proves

| Area | Test | What it shows |
|------|------|----------------|
| Money arithmetic | `ledger.test.js` — totals and profit | Line totals and margin use cost at sale time |
| Money arithmetic | splits instalments exactly | 1000 over 3 months is 333.33 + 333.33 + 333.34, never 999.99 |
| Dates | clamps to short months | 31 Jan + 1 month is 28 Feb, not 3 March |
| Credit control | refuses past the limit / allows exactly on it | The limit is a rule, enforced server-side |
| Stock | refuses more than on hand, draws stock down | A sale cannot create stock out of nothing |
| Receivables | outstanding, aging buckets, overdue ordering | Only unpaid instalments count; buckets are 1-30/31-60/61-90/90+ |
| Receivables | a payment never exceeds its instalment | Overpayment cannot corrupt a schedule |
| Allocation | oldest instalment first, remainder as credit | One rule for payments and returns |
| Statement | running balance in date order | Debits minus credits, always |
| Risk | late + large + near-limit scores higher | The ranking used by the debtors report |
| Auth | register, login, wrong password, logout | Session cookie is issued, checked and destroyed |
| Auth | short password, duplicate email | Validation happens on the server |
| CSRF | POST without the fetch header is refused | Cross-site form posts cannot mutate data |
| Roles | cashier cannot see costs or settings; manager can | Permissions are enforced per request, not hidden in the UI |
| Customer portal | customer sees his own account only | A customer login is refused everywhere else (403) |
| Sales | credit limit, stock draw, instalments created | The whole sale transaction, end to end |
| Payments | allocated oldest first, balance falls, overpay refused | Real balance arithmetic over HTTP |
| Returns | restock, credit the customer, refuse more than sold | Returns move stock and money together |
| Reports | dashboard and cash report agree | The same money counted twice must match |
| Backup | owner downloads a real SQLite snapshot | The bytes start with `SQLite format 3` |
| Warehouses | default warehouse, per-warehouse levels, transfer | Stock lives in a place, and the product total stays right |
| Suppliers | purchase adds stock, updates cost, creates a payable | Buying on credit is a real liability |
| Payables | payment pays the oldest purchase, cannot overpay | Same FIFO rule as the customer side |
| Staff library | every entry runs against real data | All 19 queries execute, not just the easy ones |
| Staff library | read-only, both languages, roles, parameters | No entry can write; each is explained in Arabic and English |
| Staff library | CSV export | Header row, attachment disposition, Excel-safe |
| Staff library | a role that may not run an entry is refused | Role rules are enforced server-side |
| Front end | signed-out visitor gets the login form | The page boots and shows auth first |
| Front end | signed-in owner gets the shell, nav and real numbers | The app renders from the API, not from hard-coded markup |
| Front end | language switch flips direction and labels | Arabic is RTL by default, English is LTR |
| Analytics | every dashboard block is present | kpis, aging, trends, customers, stock, suppliers, operations, staff |
| Analytics | numbers agree with the individual reports | stock value, payables, expenses and outstanding match the reports page |
| Analytics | customers, dormancy and over-limit | counts come from real rows, not from the UI |
| Analytics | stock, dead stock and warehouses | per-warehouse value and margin leaders are computed |
| Analytics | trends and staff activity | daily series and per-user totals are present |
| VAT | tax on top, margin before tax | subtotal 400 + 14% = 456, margin stays 200, instalments sum to the gross |
| Demo | advertises itself and its login | `/api/demo` names the sample logins |
| Demo | owner signs in and sees the sample book | real seeded rows, not empty screens |
| Demo | signup is closed | a shared demo cannot fill with junk |
| Demo | reset restores the sample book and signs everyone out | the throwaway row is gone |
| Demo | reset is throttled | a visitor cannot hammer the database |
| Late fees | a business with no policy is never charged | default policy is `none` and the preview stays empty |
| Late fees | a flat policy previews each instalment past its grace period | 3 overdue instalments at 50 = 150, and the preview writes nothing |
| Late fees | the grace period holds a recently late instalment back | 400-day grace produces an empty preview |
| Late fees | applying writes the fee onto the instalment and raises the balance | fee stored per instalment, remaining includes it, balance +150 |
| Late fees | pressing apply twice never charges twice | second apply returns 0, no instalment is charged again |
| Late fees | a percentage policy charges a share of each instalment | 5% of 300 = 15 per instalment, 45 in total |
| Late fees | a cashier cannot preview or apply fees | both routes answer 403 for a role without `costs` / `settings` |
| Demo | a visitor cannot write into the shared book | customer, product, payment, settings, user and late-fee writes all answer 403 `demo_read_only`, and nothing is created |
| Demo | every page still reads | customers, products, sales, analytics, library and aging all answer 200 |
| Demo | running a staff query is allowed | it is a POST but reads only, on a read-only handle |
| Front end | the add-customer form submits | regression for a comma operator that left the form unwired, so the browser did a native submit and nothing saved |
| Books | every business starts with a chart of accounts | 13 accounts, each with an Arabic name |
| Books | a credit sale posts one balanced entry | AR = gross total, sales net, VAT a liability, cost of goods and stock moving together |
| Books | the upfront payment moves cash against the debtor | counter deposit hits cash, AR falls, and AR equals what customers owe |
| Books | a payment posts to cash and reduces the debtor | a bank payment lands in the bank account, not the cash box |
| Books | a purchase and its payment move stock, the payable and cash | AP rises by the unpaid part, then falls when the supplier is paid |
| Books | an expense lands in operating expenses and the P&L | expense total and the per-category breakdown agree |
| Books | a late fee posts to late-fee income, once | a second apply posts nothing |
| Books | posting the same documents again writes nothing new | catch-up returns 0 when the books are up to date |
| Books | the trial balance balances and the balance sheet agrees | assets equal liabilities plus equity plus profit |
| Books | the journal lists each document with its lines | every entry balances on its own |
| Books | catch-up posts documents that were never in the journal, exactly once | a direct database insert is posted on the first run and skipped after |
| Books | opening balances post once, against the owner capital | cash and stock debit, capital credits their sum, a second attempt is refused with 409 |
| Books | the demo seed is a coherent business | positive cash, positive stock, a modest profit, trial balance balanced and balance sheet difference zero |
| Books | an expense gets its own category account | the account is created on first use, carries an Arabic name, and the P&L breakdown comes from the books |
| Reminders | the queue lists overdue and due-soon instalments with a ready message | customer, phone, amount, days late and the Arabic wording are all present |
| Reminders | the same queue reads in English | the message follows the requested language |
| Reminders | a zero-day window leaves out what is not due yet | the queue only looks forward as far as asked |
| Reminders | recording a reminder keeps a log | the shop can read back who was reminded |
| Reminders | a reminder needs a real customer and a message | a bad customer is 404, empty words are refused |
| Import | a clean customer file previews and then lands | the preview writes nothing, the apply creates both rows |
| Import | Arabic headers and semicolons work | the delimiter is detected and the columns map |
| Import | duplicates by phone are skipped | against the book and inside the file, with a reason per row |
| Import | a file without a name column is refused | 422 before anything is written |
| Import | products land with their stock in the default warehouse | product, cost, Arabic name and the stock level all correct |
| Import | re-running the same product file creates nothing new | the sku check holds |
| Import | quoted values with commas survive | a name with a comma imports intact |
| Vendor portal | the shop can give a supplier a login | a vendor user is created and listed |
| Vendor portal | a short password or a taken phone is refused | 422 and 409 respectively |
| Vendor portal | signing in shows only that supplier's own account | own purchases, own payments, owed total |
| Vendor portal | a supplier login cannot reach the shop books | customers, sales, analytics, suppliers and books all answer 403 |
| Vendor portal | the customer portal stays closed to a supplier login | 403 |
| Vendor portal | a supplier payment shows on their side | the payment appears and the owed total falls |
| Repo language | documentation, comments, test names and file names are English | the product's own Arabic strings are excluded by design |
| Quotes | a quote writes no stock, no balance and no journal entry | counts identical before and after |
| Quotes | a zero quantity or a missing customer is refused | 422 and 400 with the reason |
| Quotes | status moves draft to sent to rejected, and a rejected quote cannot be invoiced | 400 quote_rejected |
| Quotes | a quote past its date reports itself as expired | status expired in the list and the detail |
| Quotes | converting creates a real credit sale with instalments and a journal entry | stock falls, 3 instalments, sale entry in the books, second convert refused |
| Credit notes | a note lands on the oldest instalment first | balance 1000 becomes 700, first instalment paid 300 |
| Credit notes | a note bigger than the debt leaves usable credit | applied 700, left 300, balance 0 |
| Credit notes | the leftover is refunded in cash exactly once | second refund refused with nothing_left_to_refund |
| Credit notes | note and refund both post balanced entries | 4010 debit, 1100 credit, cash credit on refund |
| Credit notes | zero amount, unknown customer and a sale of another customer are refused | 400, 404, 400 |
| Recurring | a template stores its lines and next run date | subtotal and next_run match the request |
| Recurring | a run creates one sale per missed period and moves the date | 3 sales, stock 97, 3 sale entries posted |
| Recurring | a second run on the same day creates nothing | created length 0 |
| Recurring | a paused template never fires and resumes on demand | 0 then 1 |
| Recurring | a template that cannot be billed reports why and keeps its date | credit_limit_exceeded, next_run unchanged |
| Recurring | a template with no lines is refused | 400 items_required |
| Cash flow | an instalment lands in the week it is due | weekly inflow and closing match by hand |
| Cash flow | an instalment more than 30 days late is left out, with its reason | excluded, reason long_overdue, balance unchanged by it |
| Cash flow | a poor payer is left out, a customer with too little history is not | poor_history at 40%, one settled instalment still counted |
| Cash flow | an overdue instalment inside the grace window is expected this week | counted in week one |
| Cash flow | payables come off the week they fall due | closing falls by the payable |
| Cash flow | an instalment past the window is counted but outside it | beyondHorizon carries it |
| Cash flow | counted + left out + beyond the window = everything owed | the three add up to the total |
| Cash flow | opening cash comes from the books | a 500 deposit shows as 500 in the drawer |
| Cash flow | the window can be widened without losing money | 4 weeks and 12 weeks split the same total |
| Weekly report | an empty week reports zeros, not blanks | every figure 0, period and previous period dated |
| Weekly report | sale, deposit, collection and expense land in their week | invoiced 2000, collected 300, expenses 150, net cash 650 |
| Weekly report | a week with nothing invoiced after 2000 shows -100% | comparison.invoiced -100 |
| Weekly report | a product under its reorder level is listed under attention | lowStock holds only that product |
| Margin | revenue, cost and margin per product come from the sale lines | 2300 revenue, 1240 cost, 1060 margin |
| Margin | a price below the list price is recorded as a discount | 4 units at 25 below list = 100 |
| Margin | the customer row carries the same money plus the balance owed | revenue, margin, invoices, balance, discount |
| Margin | a returned line reduces the revenue it earned | 2 units back, revenue 1600, qty 8 |
| Margin | the window can be narrowed and widened | 1 day empty, 10 years full |
| Customers value | a customer who paid at the counter carries no credit cost | contribution equals gross margin, verdict good |
| Customers value | a sale below cost makes the customer a loss | gross -400, discount 1200, contribution negative, verdict loss |
| Customers value | raising the cost of money raises the cost of credit | 18% to 36% doubles it |
| Supplier prices | each supplier keeps its own history and its own last price | Delta 170 after 180, change -5.56% |
| Supplier prices | the cheapest supplier and the gap between them are on the product row | cheapest 165, spread 5 |
| Supplier prices | one purchase is not a trend | changePct null, spread 0 |
| Targets | a month with no target says so | hasTarget false, percentages null |
| Targets | the current month reports progress and the pace needed | 33.33%, projection and per-day figures match by hand |
| Targets | setting the same month replaces rather than adds | one row per month |
| Targets | a finished month reports its own figures without a pace | daysLeft 0, per-day 0 |
| Targets | the history walks back month by month, oldest first | three periods, this month last |
| Targets | a negative target is refused | 400 target_invalid |
| Alerts | a clean book has no alerts | no rows beyond stock notices |
| Alerts | stock below reorder is medium, out of stock is urgent | low_stock then out_of_stock |
| Alerts | a customer over his limit is urgent, with the amount over | amount 500, link to the customer |
| Alerts | an instalment over 30 days late is urgent | overdue_30 with the days |
| Alerts | the list is ordered by urgency | high before medium before low |

## What is not covered yet

- The UI test runs the real `app.js` in jsdom with a stubbed API: it proves the page renders, the
  direction switches and the numbers come from the API. It does not prove pixels, layout or print
  output; that needs a browser against a deployed instance.
- No load or concurrency test; SQLite with WAL handles one writer at a time by design.
- The T-SQL versions of the staff queries are reference text and are not executed by the suite.

## Adding a test

Put it in `tests/*.test.js`, use `boot()` from `tests/helpers.js`, and assert on HTTP responses.
A test that only calls a function without going through the route does not prove the route.
