# Architecture

One codebase, one web process, one database, one scheduled job. Business logic lives in
framework-free packages; the web app only loads data, calls them and renders.

```
browser ──> apps/web (Next.js: pages, server actions, exports)
                │
                ├── packages/domain    metrics, dashboard, insights, nightly job
                ├── packages/importer  spreadsheet parsing, rent-roll upsert
                └── packages/db        schema, migrations, security, withOrg()
                        │
                    PostgreSQL 16 (row-level security)
```

## Stack

| Area | Choice | Why |
| --- | --- | --- |
| Language | TypeScript end to end | One type system from database to UI |
| Database | PostgreSQL 16 with forced row-level security | Isolation enforced by the database, not only by code |
| ORM | Drizzle | SQL-first; composite keys and per-transaction settings are natural |
| Web | Next.js 16 App Router, server components and server actions | Pages call the packages directly with full types; no separate API layer to keep in sync |
| Auth | Better Auth, self-hosted | Email + password, TOTP two-factor with backup codes; SSO plugin available; user data stays in our database |
| Charts | Apache ECharts (SVG renderer) | Crisp on screen and in print |
| Excel | ExcelJS | Reading .xlsx imports and writing exports |
| Tests | Vitest; Playwright driving Chrome for the end-to-end run | |

## Multi-tenancy

"Organization" is the SaaS customer. "Tenant" always means a lessee.

- Every organization-owned table has `org_id NOT NULL` and a policy `org_id = app.current_org_id()`,
  with `FORCE ROW LEVEL SECURITY`.
- `withOrg()` opens a transaction and sets `app.org_id` and `app.user_id` for that transaction only.
  Outside it, every organization-owned table returns zero rows.
- Foreign keys between organization-owned tables are composite `(org_id, id)`: a row cannot point at
  another organization's parent. (Foreign-key checks bypass row-level security, so this matters.)
- `packages/db/src/sql/security.sql` is idempotent and runs after every migration. It applies the
  policy, grants and triggers to every table with an `org_id` column. A schema-guard test fails the
  build if any table lacks a forced policy.

### Three database roles

| Role | Used by | Can | Cannot |
| --- | --- | --- | --- |
| owner (`trackr`) | migrations only | change the schema | be used at runtime |
| `trackr_app` | pages, actions, jobs | read and write business data inside an organization context | bypass RLS, hard-delete, read the `auth` schema |
| `trackr_auth` | the authentication library | read and write sessions, password hashes, TOTP secrets, and the user table | read any business table |

A SQL injection in a business query therefore cannot reach password hashes or sessions, and a bug in
the auth library cannot reach leases or payments.

Three narrow `SECURITY DEFINER` functions cross organizations on purpose: `app.resolve_share_link`
(token hash to its organization), `app.list_org_ids` (ids only, for the nightly job) and
`app.anonymise_tenant` (GDPR erasure, limited to the current organization).

## Roles in the application

Owner and Asset Manager administer (rules, share links, privacy tools). Property Manager and
Accountant can enter and import data. Viewer (investor, bank) is read-only. Checks are in server
code (`assertWrite`, `assertAdmin`), not only in the UI. Scoping a member to specific properties is
modelled in the design but not enforced yet: every member sees the whole organization.

## Audit, soft delete, GDPR

- `audit_log` gets one row per insert or update, written by trigger in the same transaction, with
  the acting user and before/after values. The application role can only insert and read it.
- The application role has no `DELETE` grant. `deleted_at` marks a soft delete.
- Data portability: Settings → export all organization data as JSON.
- Erasure: Settings → anonymise a tenant. The financial records stay; the person's name and contact
  details are removed, including from the audit trail, the tenant's notes and the emails sent to them.
- Personal ID numbers (CNP) are detected on import and never stored.
- Hosting region and a data-processing agreement are deployment matters and are not decided here.

## Money and currency

- Amounts are `numeric(18,2)` with a currency code; never floats.
- Rent is agreed in a contract currency (EUR by default) and invoiced in RON at the BNR rate of the
  invoice date. Reporting is in the organization's reporting currency.
- `fx_rate` holds BNR daily rates historically. `app.convert()` uses the rate on or before a date.
  The feed URL is configurable (`BNR_FX_URL`) and the parser ignores XML namespaces, because BNR has
  changed both.

## Metrics

- `loadDataset()` reads one organization for one as-of date in a fixed number of aggregate queries.
- Everything after that is pure functions in `metrics.ts` and `compute.ts`: no database, no clock.
- The dashboard is computed live from the dataset, so any past date and any comparison is exact.
  Measured: about 0.4 s to load the demo portfolio (151 units, 8,500 charges) and under 0.5 s to
  compute a 5,000-unit dashboard with its insights. A test fails if the computation exceeds 2 s.
  Loading 5,000 units from the database has not been measured.
- The nightly job stores `metric_snapshot` rows per organization and property. They are the audit
  trail of what was reported on each day and the basis for long history; the dashboard does not
  depend on them yet.

## Insights engine

- A rule exports `key`, `version`, an impact class, titles and reasons in both languages, typed
  parameters with defaults and ranges, and `evaluate(context)`.
- Rules are registered in one array. Adding a rule is one file plus a test.
- Organization overrides are validated against the rule's ranges; an invalid value falls back to
  the default rather than breaking the rule.
- Findings are persisted with a stable key (rule + entity), so each has a status and a history, and
  a dismissed finding stays dismissed. Opportunities and risks are ranked separately and never summed.
- The list of decisions (`packages/domain/src/insights/priority.ts`, page `/insights`, titled "To
  decide") bundles findings by rule, property and deadline band, from fixed thresholds (METRICS.md,
  "To-do list"). It is the only such list: `rules/from-plan.ts` brings in loans, hedges, insurance,
  surveys, energy classes, weak tenants and old debt from the risk plan. The overview, the property
  pages, the monthly report and Ask Nerva use the same groups. Money a year and money owed are
  added up separately.
- A decision is recorded on the finding: owner, note and a day to look again (`follow_up_on`).
  Until that day it waits in its own section, then comes back by itself.
- A signed renewal stays on the list until the lease has its new end date, because every figure
  still counts the lease as ending. `recordLeaseTerms` (apps/web/src/lib/leasing.ts) writes the new
  end date, rent and break option from the list or from the unit page, and resets the stage.

## Briefing, data checks and the monthly report

- The briefing (`apps/web/src/lib/story.ts`) is five sentences built from the dashboard by
  templates; the same figures always give the same words. No model writes it.
- Data checks (`packages/domain/src/data-checks.ts`) are pure functions on the dataset.
- The monthly report (`packages/domain/src/report.ts`, page `/reports`) covers the last full month
  before its date and reuses the dashboard functions. It prints on A4 portrait through a named
  CSS page, with page numbers.

## Import and the connector layer

- Six templates live in `packages/importer/src/templates.ts`: rent roll, expenses, valuations, budgets,
  loans, loan schedule. Each declares its columns once; header guessing, the downloadable Excel
  template and validation all come from that declaration. Adding one is a new `Template` in that file.

- Files are parsed into a grid, the header row is found by matching known column names, and a
  mapping is proposed; the user can change it and it can be remembered.
- Validation never guesses: a cell that cannot be read becomes a row in the error report.
- Applying is an upsert keyed on a stable row key. Re-importing changes nothing; a changed rent,
  area or end date becomes a new lease version, so history is kept.
- The uploaded file and the parsed sheet are stored unchanged in `raw_payload` before anything is
  written, and every financial record carries `source`, `external_id` and `recon_status`.
- Bank statements import into `bank_transaction` (one row per line; the key is a hash of account,
  date, amount, details and counterparty, numbered when a statement has identical lines, so a
  re-upload adds nothing). `connection`, `sync_run` and `document` are still empty: PSD2 bank feeds
  and e-Factura are later implementations writing to the same tables.

## Matching receipts to rent

`packages/domain/src/banking.ts`, pure and unit-tested. For each incoming line not yet matched or
set aside:

1. Who paid: an IBAN the tenant paid from before (confidence base 0.60), the tenant's tax ID in the
   details (0.55), or every distinctive word of the tenant's name (0.45; capped at 0.50 when two
   tenants match by name).
2. What it covers, oldest unpaid charge first, converted to the account's currency at the BNR rate of
   the charge's period (tolerance 0.5%, at least 1 unit): one charge exactly (+0.38), one month's
   charges (+0.33), the oldest charges exactly (+0.28), part of the rent (+0.10), more than owed (+0.05).
3. A proposal at 0.85 or above is "Sure" and can be confirmed in bulk; the rest are confirmed one by
   one. Confirming creates a `payment` (in the charge's currency, linked by `bank_transaction_id`,
   allocated to the charges) and `reconciliation_match` rows marked confirmed. "Not this" stores a
   rejected pair that is never proposed again. Proposals are recomputed on the server at confirmation.

## Development sales

- `development_sale` is the sales inventory: one row per unit for sale with its own type, floor,
  rooms and area. Units are not created in the rental model while they are for sale, so they never
  count in occupancy. Prices exclude VAT; the VAT rate is per unit (new homes: 21% since 1 Oct 2026).
- Stages: available, reserved, pre_contract, sold, and withdrawn (moved to rentals). Moving to a
  stage fills its date if empty (`stageDates`); a reservation ends 60 days after it starts unless
  another date is given. Going back to available clears buyer, price and dates.
- "Rent it instead" creates the unit (and optionally its lease) in a rental property through the
  same code path as a rent roll import, then marks the sale row withdrawn and links it to the unit.
- `salesSummary` (packages/domain/src/sales.ts, unit-tested) gives sold share, stock, values, price
  per sqm, discount from list, collected, pace (units committed per month over 6 months) and months
  of stock, and the reservation warnings.
- The price list import is keyed on the unit name within the project; a re-import without a status
  column keeps each unit's stage. Personal ID numbers in buyer names are removed.

## Before the app: sign-in and the opening

- `components/auth-stage.tsx` holds the sign-in, two-factor and no-organization screens. The
  wordmark's letters rise on near-black, flat bands of blue sweep up on a canvas, and the form arrives
  on a sheet with a curved edge. The canvas draws only while something moves.
- After sign-in the bands sink away and the sheet leaves, so the field is plain near-black, while the
  wordmark moves to the sidebar logo's place. That is the first frame of the app's own opening (`components/intro.tsx`), told by `trackr.entry` in the tab's session storage.
- Any key or click finishes either one. Reduced motion and test automation go straight to the end.

## Saving, and being told about it

- An action ends in a redirect with its result in the address, and the page shows a `.notice`.
  `components/feedback.tsx` repeats that notice in the corner when it is off screen, and puts back
  what was typed when a form is refused.
- "In the last days" on the overview (`lib/changes.ts`) compares with the last visit, kept in the
  `trackr_visit` cookie of that browser.

## Charges, invoices and due dates

- `ensureCharges` creates a month's rent and service charges, part months by the day.
  `missingCharges` says what it would create, without writing. The Invoices and Month-end pages use both.
- A charge is due on the lease's day until an invoice for it is issued. Issuing writes the invoice's
  due date on the charge and keeps the lease's own in `charge.lease_due_date`; a storno puts it back.
  A draft changes nothing.
- For a past date, `loader.ts` takes the due date from the invoices issued by that date, so issuing
  or reversing an invoice later does not change an earlier report. A payment or cost recorded later
  with an earlier date does change it, until the month is closed.
- Closing a month (`lib/closing.ts`, table `month_close`) keeps the whole report as gzipped JSON in
  `file_blob`. The report page prints that copy, compares it with today's records and lists what was
  entered since. Nothing is refused: an import or a late cost still goes in, and moves only the live
  figures. Reopening (owner or asset manager) drops the copy. Erasing a person under GDPR also
  rewrites the names in every kept report.
- `/month-end` counts what is left for one month. An invoice belongs to the month of its charges.
- Payments recorded by hand can be undone on the tenant's page; matched ones in Bank.
- `/costs` records supplier costs with their file and warns about a repeated invoice number.

## Editing in the app

- A new property value is a new `valuation` row dated as entered, so past yields and LTV keep the
  value they had. Market rent is a new `market_rent` row from today.
- A unit's area change closes the current `unit_area` row yesterday and opens one from today.
- `amendLease` (packages/importer/src/apply.ts, tested) extends, ends early or changes rent from a
  date by opening a new lease version; a version that starts on or after that date is corrected in
  place. Charges for the current month are refreshed afterwards.

## Adding, splitting and letting units

`packages/importer/src/apply.ts`, tested:

- `addUnit` puts a unit on an existing floor or a new one, with its area from a date.
- `splitUnit` keeps the unit's name for the part that stays, changes its area from the date
  (earlier area kept in `unit_area`), creates the new unit next to it on the plan with the rest of
  the area and the same market rent, and amends any lease on it from that date with the smaller
  area (and new rent if given) through `amendLease`.
- Letting an empty unit goes through `applyRentRoll` with one row, so a later Excel import with the
  same tenant and unit matches that lease. A unit's row with a different tenant creates a new lease
  (reference suffixed with the tenant) instead of changing the previous tenant's lease; if the
  previous lease still covers those dates the row is refused until it is ended.
- `removeUnit` only removes units without any lease history; others are marked not lettable.
- Unit names are unique per property, ignoring case and spaces.

## Tenants and rent reminders

- A tenant page reads `tenant`, `contact`, leases with their latest version, charges with their
  allocations, payments, `tenant_note` and `tenant_message`, and builds a history from those plus
  the audit log (contact added, credit grade changed). `TenantLink` is used wherever a tenant is named.
- Reminder rules are pure (`packages/domain/src/reminders.ts`): each open charge has at most one
  reminder per step (before, on the day, each overdue step). A missed step is sent late, but only
  the latest; charges more than 30 days past the last step get no more automatic emails. One email
  a day per tenant; an overdue one lists everything late.
- `tenant_message.reminder_keys` records "<charge>:<step>" for each automatic email, so a step is
  never sent twice, even after a restart. Every email is stored as sent, with its text.
- Sending (`packages/domain/src/jobs/reminders.ts`, imported as `@trackr/domain/mail`) uses
  nodemailer with SMTP_URL; SMTP_URL=log records without sending. The web server runs it hourly from
  `instrumentation.ts` on working days 09:00-17:00 Romanian time, and the nightly job runs it too;
  `REMINDER_TIMER=off` stops the hourly check. Settings are the `reminders` key in `org_setting`.

## Analysis

- `packages/domain/src/analysis.ts` holds the stress and scenario engine (`runScenario`), risk
  factors, the liquidity forecast, performance attribution (between two datasets a year apart),
  debt analysis and portfolio optimisation. All pure functions over the dataset, tested with
  worked examples. Pages under `/analysis` load the dataset once and render.
- Saved scenarios (`analysis.scenarios`, at most 8) and the cash for the liquidity forecast
  (`analysis.liquidity`) are `org_setting` keys.

## RO e-Factura through SPV

- Pure parts in `packages/domain/src/efactura/`:
  - working days and the deadline;
  - CUI, counties and sectors;
  - the UBL 2.1 / CIUS-RO writer, checker and reader;
  - ANAF response parsers;
  - lines from charges and booking proposals.
- Database work in `packages/domain/src/jobs/efactura.ts`, and the ANAF client with token
  encryption in `jobs/anaf.ts`.
- Tables:
  - `einvoice` (issued), `einvoice_received`, `supplier_rule`;
  - `connection_secret` (AES-256-GCM, excluded from the audit trigger);
  - `anaf_log` (calls without payloads).
  - XML and signed ZIPs live in `file_blob`.
  - The connection row reuses the connector layer (`connection`, connector key `anaf`).
- One OAuth application serves every organization: ANAF's tokens identify the certificate holder.
- Hosts can be pointed at the stand-in in `apps/web/e2e/fake-anaf.ts`.
- Sync runs hourly from the web server (`instrumentation-node.ts`) and nightly
  (`jobs/run-nightly.ts`, with the monthly register re-check).
- Research, rules and setup steps are in `docs/efactura.md`.

## Ask Nerva (optional AI)

The panel (`apps/web/src/components/coach.tsx`) follows NN/g's guidelines for AI chatbots and Material's container transform:
- The corner button grows into the panel and the panel shrinks back into it.
- The panel names the page it is on and says what it can and cannot do, with starter questions for that page.
- While it works, it lists the figures it is reading.
- A new question moves to the top, so each answer is read from the start rather than followed down as it streams.
- Answers can be copied, and the last one asked again.
- Dictation works where the browser supports it.
- With reduced motion, the panel only fades.


- The brief kept AI out of the runtime; the owner later asked for a chat. It is built so the
  numbers still come only from the code above: the model gets 21 tools (`apps/web/src/lib/ai/tools.ts`)
  that run Nerva's functions inside the asking user's organization and return rounded figures,
  and the system prompt forbids figures that did not come from a tool.
- Off by default per organization (`ai` in `org_setting`, owner or asset manager), and only
  when `ANTHROPIC_API_KEY` is set. Tenant names can be replaced by labels before anything is
  sent; contact details are never sent. The model cannot write: no tool changes data.
- `POST /api/ai/chat` runs up to six tool rounds, limits each user to 40 questions an hour and
  writes one audit row per question (tools used, length; not the text). The conversation lives
  in the browser tab. `ANTHROPIC_BASE_URL` can point to another endpoint; the end-to-end test
  uses a local stand-in.

## Risks tab

`packages/domain/src/risk-profile.ts` turns a Dataset into a risk profile for any set of properties: the portfolio, one property, and a separate function for one unit. It is pure like the rest of the domain package and reuses `computeKpis`, `pnl` and the loan schedules, so a figure on the Risks tab agrees with the same figure elsewhere.

- Signals are listed once in `RISK_TAB_INDICATORS`, each with its family, format, kind (lender limit or owner target), default levels and the rule text shown in the tooltip and in METRICS.md. A target has no red level. The organization's own targets, leasing assumptions, default rates and lead times are stored as JSON in `organization.risk_settings` and merged with the defaults by `mergeRiskSettings` (`risk-settings.ts`); only values that differ from the defaults are stored.
- `leaseOutlooks` gives each lease its chance of staying (default by type of space, replaced by the recorded renewal stage) and its expected cost over 12 months. `actionPlan` turns leases, loans, covenants, hedges, insurance, seismic and energy classes, weak tenants, late rent, long vacancies and missing data into dated items with a next step and money; the page itself points to the one list of decisions. `GET /api/export/risk` writes the same as a workbook. Seismic, energy and insurance levels add rules that are not a single threshold; they sit next to the threshold levels in `riskProfile`.
- Not applicable is fine, missing is "no data": a property without debt is fine on debt signals; residential leases are left out of lease-term signals.
- Loans are measured on their own security pool. The refinancing test and the stress test run loan by loan and are then added up.
- Refinancing assumptions and the stress scenario live in the page address (`lib/risk-params.ts`), so a scenario can be bookmarked or sent.
- New inputs: the property risk profile (EPC class and energy use, seismic class, flood zone, sum insured and end date, fire safety permit), the tenant credit grade (1 to 5, with date and source; a child tenant inherits its parent's grade) and the loan hedge (share, type, end date, cap strike). Check constraints in migration 0007 keep the classes, grades and shares valid. The rent roll and two new import templates fill them from Excel.
- Pages: `/risk`, `/risk/[id]`, `/risk/[id]/[unitId]`. The property page holds the forms for the risk profile and the tenant grades.

## Map, photos and heatmaps

- **Position.** `property.latitude/longitude` (WGS84). A person sets it on the edit page by clicking the map or pasting two numbers or a Google Maps link (`parseCoordinates`, unit-tested). No geocoding service is called. Without a position the pin stands at the city centre from a built-in table (`cityCentre`) and is drawn dashed.
- **Map.** MapLibre GL JS 5 (BSD-3), copied into `apps/web/public/vendor/maplibre` and loaded only on pages with a map. Street tiles come from OpenFreeMap by default (EU servers, no key). The browser then contacts `tiles.openfreemap.org`, which sees the visitor's IP address like any website; it receives no data from Nerva. `MAP_TILES=off` stops that; `MAP_STYLE_URL` points to another style, for example self-hosted PMTiles.
- **Fallback.** If the street style does not load in 7 seconds or errors, the map redraws with county outlines served by the app itself (`public/geo/ro-counties.geojson`, geoBoundaries / World Bank, CC BY 4.0). The property list under the map always works without it.
- **Photos.** Stored like other files (`attachment` kind `photo`, bytes in `file_blob`, behind row-level security). The browser shrinks a photo to 2,000 px and re-encodes it; the server also strips Exif, IPTC and comment segments from JPEGs, so no GPS position or device data is kept. `property.cover_photo_id` picks the cover.
- **Heatmaps.** `packages/domain/src/risk.ts`: `riskMatrix` (property x seven signs, limits in `RISK_INDICATORS`) and `expiryMatrix` (property x year, share of rent ending). Pure functions with worked-example tests; the rules are printed in METRICS.md and under the table itself. Cells always print their number, carry "!" / "!!" marks, and hatch missing data, so colour is never the only signal.

## Visual system

- One stylesheet, `apps/web/src/app/globals.css`, with light and dark token sets; charts (ECharts, SVG) read the same tokens at run time. DESIGN.md records the system; docs/linear-analysis.md holds the measurements it was matched against.
- Font: Inter Variable, self-hosted from `apps/web/public/fonts` (SIL OFL), so no request goes to a font service.
- Search: `GET /api/search` returns the names the person may open (properties, tenants, loans, bank accounts, projects). Row-level security limits it to their organization; matching happens in the browser, so typing sends nothing.
- The property list sorts and filters in the browser.
- Colours are OKLCH. Charts (ECharts) and the map (MapLibre) read tokens through `lib/css-color.ts`, which paints each colour on a 1-pixel canvas and returns plain RGB.
- Heavy browser work (starting the map, drawing each chart) waits for the page to paint and then runs one piece per idle moment (`lib/idle.ts`), so the loading animation never drops below 24 fps.
- Checks: `scripts/perf/tab-timing.mjs` (tab switch speed), `scripts/perf/frame-rate.mjs` (frames during tab switches and scrolling), `scripts/perf/contrast.mjs` (text contrast in both themes). Each needs the app running and DEMO_PASSWORD set.

## Speed

- **Dataset cache.** `apps/web/src/lib/data.ts` keeps each organization's dataset and dashboard in server memory, keyed by organization and date (at most 64 entries, 60 s at most). Before reuse it reads `app.data_version`, a counter that the audit trigger raises inside every write transaction, so a page is never built from data older than the last committed change. The counter is readable only under the organization's row-level security and cannot be set by the application role; `packages/db/test/isolation.test.ts` checks both.
- **Instant feedback.** The sidebar marks the clicked tab at once and `app/(app)/loading.tsx` shows a placeholder while the page is prepared. All sidebar tabs are prefetched.
- **Client cache.** `staleTimes.dynamic = 30` keeps visited tabs in the browser for 30 s; every save (a server action with `revalidatePath`) clears it, so a person's own edits always show at once. A colleague's edit can take up to 30 s to appear without a reload.
- **Measured.** `scripts/perf/tab-timing.mjs` (run with the app started and DEMO_PASSWORD set) on the demo portfolio: warm tab switches went from 54-398 ms to 46-113 ms, first visits from 84-570 ms to 42-248 ms, and visible feedback from 58-405 ms to 29-76 ms.

## Loans and documents

- A loan's all-in rate is the fixed rate, or margin + the current reference rate value entered by
  the user. A schedule built from the terms uses interest = balance × rate × months ÷ 12 (30/360);
  it replaces only `scheduled` lines, and is not offered for loans on the bank's own schedule.
- Bank conditions show "All good" with 10% or more headroom, "Close to the limit" under 10%, and
  "Limit broken" past it (headroom as defined in METRICS.md).
- Files (contracts, addenda, statements) are stored in `file_blob` (bytea, up to 15 MB, PDF / Office /
  CSV / images) with metadata and SHA-256 in `attachment`, both under row-level security. Downloads
  go through `/api/files/[id]`, which reads inside the organization's transaction, so another
  organization gets 404. `file_blob` is excluded from the audit trigger; `attachment` is audited.

## Decisions that shape the model

- Ownership shares are not tracked; a property counts at 100%. `legal_entity` is a plain owner record.
- Every lease has a user-entered end date. An extension is a new `lease_version`.
- Rent indexation is not modelled. A rent change is a new `rent_step` or lease version.
- A unit cannot be let twice for overlapping periods (database exclusion constraint).
- A new organization starts empty. Demo data lives only in a separate, fictional organization.

## Known gaps

Deliberate cuts and unfinished edges, in rough order of importance.

| Gap | Detail |
| --- | --- |
| Hosting | Nothing is deployed. `render.yaml` and DEPLOY.md describe a Frankfurt deployment that has not been run yet |
| User management | Members are added with an initial password, not by email invitation. A forgotten password is reset by the operator's command, not by email. One organization per bootstrap; no self-service sign-up. No SSO configured |
| Import templates | No import for payments yet: they are recorded on the Collections page. Expenses import as accounting exports, not from e-Factura |
| Payments | An amount above what a tenant owes in that currency is refused: there is no credit balance yet. A payment in RON for rent in EUR has to come through Bank or be converted by hand |
| Closing a month | It freezes the monthly report, not the other pages: the overview opened for a past date follows today's records |
| Bank pack | A page to print, with no Excel version. It shows the position today, not on a past date |
| Development | No payment schedule per buyer (instalments): collected is one amount per unit. Construction budget and stages are edited under Data |
| Files | Stored in the database; fine for contracts, but a large archive should move to EU object storage |
| Background jobs | One command to schedule daily (`pnpm jobs:nightly`), not a queue. Imports run in the request |
| PDF | Board-pack layout through the browser's print dialog, not server-rendered files |
| Property-level access | Members see the whole organization |
| Vacancy from a rent roll | Occupancy is right only if the file also lists the empty space (rows named Vacant or Liber), or the vacant units are added by hand |
| Market rent and valuations | Entered by hand under Data. Until they are, reversion, vacancy cost, yields and LTV show a dash or zero |
| Snapshots | Written nightly but not yet read by the dashboard |
| Rate limiting | The auth library's defaults only; no limits on share links or exports |

## Bank

- Matching rules are pure (`packages/domain/src/banking.ts`); `jobs/bank.ts` reads the inbox across all accounts and records or undoes a decision. `reconciliation_match` holds every decision, including rejections.
- `components/bank-inbox.tsx` hides a decided row at once and calls server actions; the server recalculates the match before recording it.
- The live feed (`jobs/bank-feed.ts`, connector key `enablebanking`) reuses `connection` and `connection_secret`. It runs from `instrumentation-node.ts` every six hours and from the nightly job.
- Rules, limits and setup: `docs/bank.md`.

## Smoothness and the opening

Measured with Chrome slowed 4x (`Emulation.setCPUThrottlingRate`); the scripts are described in the commit message.

- **Scroll.** While the page scrolls, `ScrollCalm` (`apps/web/src/components/smooth.tsx`) shows a transparent layer over it. Rows passing under a still cursor no longer repaint for hover, and charts get no mouse events. Slow frames fell from 10% to 0% on the overview, 9% to 0% on tenants and 6% to 2% on risks.
  - The layer appears only for continuous scrolling with a mouse or trackpad, and goes as soon as the pointer moves.
  - A press that lands on it is passed to the element underneath, so no click is lost.
  - An earlier version toggled an attribute on `<html>` instead, which recalculated every element's style twice per scroll.
- **Navigation.** `NavProgress` shows a 2 px bar at the top after any link click, if the page takes more than 120 ms, and completes it when the page arrives. It animates with transform only, so it keeps moving while React builds a long page.
  - A new page rises in with a 220 ms CSS animation as it is inserted (`.page-frame > *`).
  - React view transitions were tried and dropped: snapshotting the old page added 200 to 500 ms to every navigation.
- **Prefetching.**
  - The sidebar prefetches each tab's shell, down to its loading skeleton, and fetches the full page on hover or focus. Prefetching every tab in full rendered 15 pages on the server for every page load; on a fresh database two of those took 9 s and held up the page that was asked for.
  - The seed runs `ANALYZE` so a reset database starts with planner statistics.
- **Long tables.** Row links (`RowLink`, and `TenantLink`, which uses it) fetch their page on hover or focus, not when they scroll into view. The tenants list has about 200 of them.
- **The opening** (`components/intro.tsx`) plays once per browser tab on a full load.
  - Before the first paint, an inline script decides whether it plays. It skips under reduced motion and under test automation; `localStorage trackr.intro=force` overrides the automation check.
  - Opened directly, the letters rise in the middle of the screen, in CSS from the first frame.
  - The wordmark only ever sits on near-black: it is printed on the near-black sheet and leaves with it, and the sidebar logo is already in place underneath. After sign-in both pages show it at the sidebar logo's exact position, so `.as-mark` and `.intro-mark` in `globals.css` must keep the same numbers as `.side .brand`.
  - The lift starts from one attribute once the page's content is in, and no sooner than 1.05 s (0.2 s after sign-in), or at 7 s regardless. After 2 s it says that the portfolio is loading. Only the sheets move, with transform; the page below is finished and no figure counts up.
  - Any click or key ends it. Without JavaScript it fades after 8 s.
