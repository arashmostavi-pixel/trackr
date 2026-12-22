# Bank: matching and the live feed

## Matching

Code: `packages/domain/src/banking.ts` (rules, no database), `packages/domain/src/jobs/bank.ts` (reading, recording, undoing).
Worked examples: `packages/domain/test/bank-matching.test.ts`.

- **Money in.** Who paid, strongest first:
  1. the number of an issued invoice in the payment details, however it is typed ("CO0042", "co 42", "seria CO nr 42");
  2. an account the tenant paid from before;
  3. the tenant's tax ID in the details;
  4. the tenant's name;
  5. only one tenant owes this exact amount. This is a suggestion, never a sure match.
- **What it pays.** One invoice, one charge, a month, or the oldest rent, within 0.5% or 1 unit of currency. Otherwise it is a part payment, applied first to the invoice the payer named.
- **Currency.** Rent agreed in EUR and invoiced in RON is compared at the BNR rate printed on the invoice. Rent without an invoice uses the rate of the first day of its period.
- **Money out.** Matched to supplier invoices from SPV and to unpaid recorded costs: by number, by the account printed on the invoice or paid before, by tax ID, by name.
- **Set aside by itself.** Transfers between the organization's own accounts, bank fees under 500, and payers a person chose to always set aside.
- **Sure** means a confidence of 0.85 or more. "Book certain matches without asking" is off by default. When on, it needs a number, a known account or a tax ID as well as an exact amount. A name alone is never enough.
- Confirming recalculates the match on the server and locks the bank line, so two people cannot book it twice. Everything can be undone.
- An issued invoice counts as paid when the rent it covers is paid. A supplier invoice is paid when the bank lines matched to it reach its total; the cost it was booked as gets the same date.

## Live feed

Code: `packages/domain/src/jobs/bank-feed.ts`. Provider: Enable Banking (https://enablebanking.com/docs/api/reference/).

- The account holder approves at their own bank. Trackr asks only for balances and transactions. The session is stored encrypted, like ANAF's tokens.
- Approval lasts up to 180 days, or less if the bank says so. Trackr asks to renew it 14 days before the end.
- The first update asks for a year of history, or 90 days if the bank refuses. After that Trackr updates every six hours, because many banks allow about four background reads a day.
- Only booked transactions are stored, by the bank's own reference (`entry_reference`). `transaction_id` changes and is not used.
- An account that had statements uploaded can be connected, and the other way round: a line with the same date and amount from the other source is not added twice.

### Switching it on

1. Register an application at enablebanking.com with the redirect `<BETTER_AUTH_URL>/api/bank/callback`.
2. Put its ID and private key in `.env` as `ENABLEBANKING_APP_ID` and `ENABLEBANKING_PRIVATE_KEY` (`base64 -i key.pem | tr -d '\n'`), then restart.
3. In Bank, choose the bank and approve in its app.

Before a contract, Enable Banking gives access only to accounts linked in its own control panel, for evaluation or personal use. Commercial use needs a contract and a company check.

### Tests

`apps/web/e2e/fake-bank.ts` stands in for the provider and checks the signature of every call. The end-to-end test connects, fetches, matches an invoice and a bill, books and undoes a cost, and renews an ended approval.
