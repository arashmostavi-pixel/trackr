# Nerva

A property portfolio platform for real-estate owners and investors. Phase 1 is a CEO dashboard:
how the portfolio is performing at a glance, drill-down to any property, unit and lease, and a
ranked list of concrete actions with their value per year.

Every metric, insight and analysis is deterministic, rule-based code with a documented definition.
The one optional AI feature, Ask Nerva, is off until an owner switches it on and needs an
ANTHROPIC_API_KEY; it only reads figures this code has calculated.

## What is in Phase 1

| Area | What it does |
| --- | --- |
| Portfolio overview | Opens with six headline figures (each a link to the rows behind it, with a 24-month trend or a bar), a five-line briefing written from the figures by fixed templates (income against budget, space and lease length, money owed, debt and covenants, decisions due), the four most urgent decisions and a check of the data behind the figures. Then value, NOI against budget and prior year, yields, occupancy, WAULT, collection, arrears, costs, debt and covenants, 12-month forward cash flow; year-on-year or quarter-on-quarter comparison for any past date |
| Property drill-down | The same metrics per property against the portfolio, an interactive stacking plan, unit table, lease detail, 36-month P&L |
| To decide | One list of decisions: leases ending, rents under market, long vacancies, late payers, costs, covenants, loans, hedges, insurance, surveys, energy classes. Bundled per property into three deadline bands, then by money. Each can be dealt with in place: renewal stage, a note, who has it, a day to look again. A signed renewal records its new end date, rent and break option there. Dismissing can be undone |
| Monthly report | A board and lender pack for any of the last 12 months, laid out as an A4 document to print or save as PDF: summary with headline figures, briefing and decisions; NOI against budget per property for the month, year to date and 12 months, with the largest gaps in words; occupancy, rent ending by quarter and leases ending in six months; collections and largest amounts owed; loans and covenant tests; the next 12 months of cash by quarter; notes on the data |
| Opening and motion | A short opening once per tab: the wordmark on a near-black sheet that lifts, trailed by three bands of blue, off the finished page. Figures never count up. Skipped under reduced motion; any click or key ends it. Pages rise in on arrival, a progress bar shows after slow clicks, and scrolling no longer repaints rows under the cursor |
| Bank | One inbox for every account: money in matched to rent and issued invoices, money out to supplier invoices, sure matches confirmed in one click, everything undoable. Payments without an invoice become costs in place. Statements as Excel or CSV, or a live read-only feed through open banking (Enable Banking); setup in docs/bank.md |
| e-Factura (SPV) | Invoices to tenants built from the month's charges (one per lease, EUR converted at the BNR rate of the invoice date, VAT 21% or exempt under art. 292), checked against the CIUS-RO rules in plain words, numbered per company series, sent to ANAF through SPV (B2B and B2C with 13 zeros), followed to acceptance with the signed copy kept, reversed with a storno. Deadlines of 5 working days with Romanian holidays. Supplier invoices fetched from SPV every hour, matched to a property by supplier rule or address, booked as costs in one click or automatically. Tenants and the organization's companies checked in ANAF's public register (name, address, VAT, inactive, struck off), monthly. Works with ANAF's test environment first; setup in docs/efactura.md |
| Data checks | Old or missing valuations, months with no costs recorded, missing budgets, units with no market rent and missing payments, on the overview, each property page, the report and in Ask Nerva, each with the page that fixes it |
| Import | Wizard for .xlsx, .xls and .csv with column mapping, validation, error report and re-import as an update, for ten kinds of file: rent rolls (rows named Vacant or Liber create empty units; optional columns for tenant break date, deposit, bank guarantee, credit grade and sector), expenses, valuations, budgets, loans (with interest-rate hedging), loan repayment schedules, bank statements, development price lists, property risk profiles and tenant credit grades. A blank Excel template with instructions can be downloaded for each |
| VAT | Generated charges carry VAT: the lease's own rate, else 0% for residential and the organization's default for commercial (21% unless changed in Settings) |
| Collections | One line per tenant with what is late by age, the last contact and any promise to pay. Open a tenant to tick charges as paid, record another amount (oldest charges first), note what was agreed or send a statement. Payments recorded by hand can be undone |
| Month-end | The month's work on one page: charges, invoices, bank, late payers, costs, report, with what is left at each step. Closing the month keeps its report; entries made later are shown beside it, not mixed in |
| Leases | A page per lease: terms today, latest months, signed documents, extension or new terms, deposit, and how the terms changed |
| Bank pack | From a loan: balance, bank conditions tested, buildings pledged, rent roll, payments and income, to print for the bank, with or without tenant names |
| Costs | Supplier costs by month and property, with the invoice file, what is still to pay and a warning on a repeated invoice number |
| Tenants | A page per tenant: contacts (main contact, who gets reminders), leases with spaces and security, charges and payments, balance and overdue, emails sent, a history of lease events, payments, notes, credit grades and contact changes, and details (address, language, reminders on or off). Every tenant name in the app links to it. Rent rolls can carry a contact person, email and phone |
| Rent reminders | Emails to each tenant's reminder contacts before rent is due, on the due date and after it (5 days before, on the day, 3, 10 and 30 days after by default), once per step, all of a tenant's charges in one email, in Romanian or English, with the organization's payment details. Off until an owner switches it on. A statement can be sent from a tenant's page at any time. Any mail provider through SMTP_URL and MAIL_FROM in `.env`; the web server checks hourly on working days 09:00-17:00 |
| Loans | One page per loan in plain words: left to pay, next payment, rate, final date, bank conditions (OK / close to the limit / broken). Signed contract and addenda uploaded and kept with the loan. Repayment schedule built from the terms (equal payments, equal principal or all at the end) or imported from the bank |
| Bank accounts | Add an account by IBAN (checked, bank recognised). Upload the statement from internet banking; receipts are matched to unpaid rent by known IBAN, tax ID or name and by amount (EUR rent paid in RON at the BNR rate), confirmed one by one or all sure ones at once. Not-rent lines can be set aside; any match can be undone. Automatic PSD2 connection is shown as coming next |
| Development | Units built to sell, per project: import the price list from Excel (unit, type, floor, rooms, sqm, price, status, buyer) or add units by hand. Status Available → Reserved → Pre-contract → Sold, one unit or many at once; buyer, agreed price, deposit, dates and documents per unit. "Rent it instead" moves a unit to a rental property, with its first lease if wanted. Sold share, stock at list price, price per sqm sold vs list, discount, collected and left to collect, sales pace and months to sell out. Warnings for reservations past or near their end and deposits above 5% (2025 law on off-plan sales). Reprice available units by a %, download the price list as Excel |
| Edit in the app | Property details, purchase price, a new current value (kept as history) and market rent from an Edit page; unit name, use, area and market rent; extend a lease, end it early or change its rent from a date (history kept) |
| Units | Add a unit after import (space missing from the Excel); split a unit from a date (the tenant keeps part, at a new rent if wanted, the rest becomes a new empty unit); let an empty unit to a new or existing tenant; remove a unit never let |
| Risks | A risk tab for the portfolio, each property and each unit, built on what bank risk departments and portfolio managers check (ECB, EBA, ESRB, Basel III, EU buildings directive, Law 212/2022). Six families of signals. Lender limits (LTV, ICR, DSCR, debt yield, covenants) can be breached and show red; everything else is measured against the organization's own targets, editable under Targets and assumptions, and never shows as a breach: leverage and debt service (LTV, ICR, DSCR, debt yield, break-even occupancy, covenant headroom), refinancing (LTV at maturity and the equity needed under an editable refinancing test), interest rates and currency (unhedged floating debt, rates up 1 to 3 points, currency mismatch), income and tenants (expected rent loss in money from months empty, letting costs and tenant defaults, WAULT to break, concentration, credit grades, deposits held, over-renting, late rent), asset and collateral (vacancy, valuation age and yield sensitivity, concentration by asset, city and type) and physical and regulatory (seismic class, energy class, flood zone, insurance, fire safety permit). A property heatmap, a link to the list of decisions, a stress test with presets and custom values, the share of data filled in, and an Excel export of all of it. Sources and design: `docs/risk-research.md` |
| Analysis | Portfolio stress test (portfolio, each property and each loan before and after; six presets and your own scenarios), scenarios side by side, risk factors (sensitivity of NOI, value and equity to each factor, concentration of rent, value and debt), liquidity forecast (12 to 36 months from the cash entered for today, with refinancing at maturity), performance attribution (income, capital and total return by property and segment, return on equity, rent and NOI bridges), debt risk (cost, maturity, hedging and the distance to each covenant breach) and portfolio optimisation (properties after their risks, what a sale would do, best use of spare cash for debt, improvements ranked by value added). Method in METRICS.md |
| Ask Nerva | Optional chat: questions in plain words, answered by Claude from Nerva's own calculated figures through fixed tools. Off by default; an owner switches it on and can hide tenant names; questions are audited, conversations are not stored |
| Map, property page, heatmaps | A map of the properties (pins coloured by state, a card on click), a property page that opens with photo, key facts and place before the figures, photos and documents per property, and two heatmaps on the Portfolio page: risk by property (seven signs with fixed, published limits) and lease endings by property and year. Positions are set by hand: click the map or paste coordinates or a Google Maps link; no geocoding service |
| Look and feel | Quiet, dense work interface measured against Linear (docs/linear-analysis.md): Inter at 13 px, a 244 px sidebar on the canvas, content in one inset panel, 28 px pill controls, cool one-hue neutrals in light and dark, colour only for state and Nerva's navy accent. Ctrl/Cmd+K search; sortable, filterable lists |
| Speed | A tab click responds in about 30-40 ms and shows its content in about 50-110 ms once warm (measured with a browser test, before: 270-400 ms). Datasets are cached per organization and date and reloaded the moment anything is saved |
| Members | Add people with a role, change roles, remove; change your own password |
| Manual data | Add, edit and delete for 39 record types, generated from the database schema |
| Exports | Excel workbook per dashboard; print layout for PDF; expiring, revocable read-only share links |
| Security | Row-level isolation per organization, separate database role for authentication, two-factor sign-in, roles, audit log, soft deletes |
| Languages | Romanian and English; EUR and RON with BNR rates |

## Use it on your own computer (Docker only)

```bash
git clone https://github.com/arashmostavi-pixel/trackr && cd trackr
cp .env.example .env                 # then edit ADMIN_EMAIL, ADMIN_PASSWORD and BETTER_AUTH_SECRET
docker compose --profile app up -d --build
```

Open http://localhost:3000 and sign in with the `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`: that is
your own, empty organization. With `DEMO_DATA=1` (the default) you can also sign in as `demo@trackr.test`
with `DEMO_PASSWORD` to see the fictional demo portfolio. Data is kept in a Docker volume between restarts.

- Stop: `docker compose --profile app down`. Update: `git pull`, then the `up` command again.
- Daily job (rates, charges, snapshots, rent reminders): `docker compose --profile jobs run --rm nightly`.
- Ask Nerva: set `ANTHROPIC_API_KEY` in `.env` (optionally `AI_MODEL`), restart, then switch it on under Analysis, Ask Nerva.
- Rent reminders: set `SMTP_URL` (for example `smtp://user:password@smtp.example.com:587`) and `MAIL_FROM` (quoted, `MAIL_FROM="Rent <rent@yourcompany.ro>"`) in `.env`, restart, then switch reminders on under Tenants, Rent reminders.
- To put it on the internet instead, see [DEPLOY.md](DEPLOY.md).

## Develop it

Requirements: Node 22, pnpm 10, Docker.

```bash
cp .env.example .env                 # then change BETTER_AUTH_SECRET
docker compose up -d                 # PostgreSQL 16
pnpm install
set -a && source .env && set +a
pnpm db:migrate                      # schema and security policies
pnpm db:seed                         # optional: fictional demo portfolio
pnpm demo:user                       # optional: gives the demo user the DEMO_PASSWORD from .env
pnpm dev                             # http://localhost:3000
```

Sign in as `demo@trackr.test` with the `DEMO_PASSWORD` from your `.env`. A new organization
always starts empty; the demo portfolio lives in its own organization and is entirely invented.

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Web app |
| `pnpm db:generate` | Write a migration after changing `packages/db/src/schema` |
| `pnpm db:migrate` | Apply migrations and security policies |
| `pnpm db:seed` | Create the demo organization (`SEED_AS_OF=2026-12-01` to fix the date) |
| `pnpm bootstrap` | Create the first owner and organization from `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_ORG_NAME` |
| `pnpm user:password` | Reset a forgotten password: `USER_EMAIL=... NEW_PASSWORD=... pnpm user:password` |
| `pnpm jobs:nightly` | Sync BNR rates, create the month's expected charges, store metric snapshots and findings. Schedule it once a day |
| `pnpm test` | Unit and integration tests (needs a migrated database) |
| `pnpm e2e` | Browser test against a running app with the demo data (needs Google Chrome) |
| `pnpm docs:metrics` | Regenerate METRICS.md from the code |

## Layout

```
apps/web            Next.js app: pages, server actions, exports
packages/db         Schema, migrations, security policies, org-scoped client, demo seed
packages/domain     Metric definitions and functions, dashboard computation, insights engine, nightly job
packages/importer   Spreadsheet parsing, rent-roll validation and upsert
```

## Working rules

- Application code reads and writes business data only inside `withOrg()` / `inOrg()`.
- Give every organization-owned table the `orgCols()` columns; security, audit and grants follow automatically.
- A metric is added in `definitions.ts` (name and definition in both languages) and `metrics.ts` (a pure function with a worked-example test).
- An insight rule is one file in `packages/domain/src/insights/rules`, registered in `insights/index.ts`.
- Never export a helper that takes an organization id from a `"use server"` file: every export there is callable from the browser.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and the known gaps, and [METRICS.md](METRICS.md) for every definition.
