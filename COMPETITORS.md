# What we studied, and what we took

Sixteen real products were studied before building. For each: the thing it does best, and the
decision it produced here. Every source is linked so the claim can be checked.

| # | Product | What it does best | What CreditLedger took from it |
|---|---------|-------------------|-------------------------------|
| 1 | [Khatabook](https://khatabook.com/en/) | A shopkeeper's credit book in his own language: who owes what, payment reminders in any language | Arabic-first UI, per-customer running balance, reminder by WhatsApp link |
| 2 | [OkCredit](https://okcredit.in/en/) | Both sides of the book: customers who owe you and suppliers you owe | Supplier accounts and payables, not just receivables |
| 3 | [Vyapar](https://vyaparapp.in/) | Credit limit per customer, low-stock alert, invoices shared on WhatsApp | Credit limit enforced at the moment of sale, re-order list, shareable statement |
| 4 | [myBillBook](https://mybillbook.in/s/features/payment-reminders/) | One-click WhatsApp payment reminders from the party screen | Reminder button on the customer and on every overdue row |
| 5 | [Zoho Books](https://www.zoho.com/us/books/help/credit-note/) | Credit notes that are applied to open invoices, not just recorded | Returns allocate against open instalments and reduce the receivable |
| 6 | [Wave](https://support.waveapps.com/hc/en-us/articles/208621816-Create-and-send-customer-statements) | Two statement types: outstanding invoices and full account activity | Customer statement with a running balance, printable |
| 7 | [QuickBooks Online](https://qbo.support/topics/aging/) | A/R aging with configurable buckets and as-of dates | Aging by customer with 1-30/31-60/61-90/90+ buckets and an as-of date |
| 8 | [Xero](https://central.xero.com/0/article/How-invoice-reminders-work) | Automatic invoice reminders before and after the due date | "Due in the next 7 days" list that also shows what is already late |
| 9 | [FreshBooks](https://support.freshbooks.com/hc/en-us/articles/115013879027-What-are-payment-schedules) | Payment schedules: split one invoice into dated instalments | Instalment schedules built at the moment of sale, with end-of-month clamping |
| 10 | [Manager.io](https://www.manager.io/) | Complete desktop accounting, inventory included, no subscription | One-command self-hosted deploy with a local database the owner keeps |
| 11 | [Odoo](https://apps.odoo.com/apps/modules/20.0/cc_credit_control) | Credit limits plus overdue blocks and customer statements in one control panel | Credit control as a first-class rule, not a warning |
| 12 | [Loyverse](https://support.loyverse.com/en/articles/7984713-faq-sales-process-and-settings) | Fast POS, but no customer credit at all (its own users ask for it) | We do the thing POS tools leave out: credit sales with instalments |
| 13 | [Daftra](https://www.daftra.com/en/features/) | Egypt-focused: instalments management, client management, Arabic invoices | Arabic-first vocabulary and Egyptian business shape (EGP, phone-first customers) |
| 14 | [Wafeq](https://www.wafeq.com/en-sa/features/inventory) | Inventory costed inside accounting, per warehouse | Stock value at cost, per-warehouse quantities, cost updated on purchase |
| 15 | [Qoyod](https://www.qoyod.com/en/sectors/accounting-software-for-retail/) | Retail: stock across branches, real-time updates | Multiple warehouses with transfers, one product total across them |
| 16 | [Qastagy](https://qastagy.com/) | Egyptian instalment sales: contract schedule, arrears, WhatsApp reminder, customer sees his own instalments with a contract code | Customer portal where the buyer sees his own instalments, and a reminder message built for him |
| 17 | [Taqseet 360](https://taqseet360.com/) | "Who has an instalment today" as the first screen | Dashboard leads with what is due today and what is late |

## The decisions that came out of it

1. **Credit control is a rule, not a warning.** Odoo and Vyapar both let a sale through and warn afterwards; here the sale is refused, with the exact amount still available.
2. **One receivable, one history.** Zoho's credit notes and OkCredit's two-sided book both show that returns and payments must move the same balance. Payments and returns both allocate to instalments through one table.
3. **Both directions of money.** OkCredit's second book is the reason suppliers and payables exist here, not only customers.
4. **Arabic first.** Khatabook, Daftra and Qastagy all win on local language. Arabic is the default language, RTL is the default direction, and the numbers use Latin digits because that is what traders read on a phone.
5. **The owner keeps the data.** Manager.io proves people will pay for software they host themselves. SQLite file + one Docker command + a backup button.
6. **Staff need answers, not a query console.** Every product here has reports; none gives a non-technical staff member a safe, explained query with its SQL attached. That is the staff data library.
