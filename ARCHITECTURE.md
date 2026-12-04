# Architecture

One codebase, two processes, one database. The web app (Next.js) serves the UI and API; the worker
runs imports, FX sync, metric snapshots, insight runs and exports. Business logic lives in
framework-free packages that both processes call.

## Stack

| Area | Choice | Why |
| --- | --- | --- |
| Language | TypeScript end to end | One type system from database to UI |
| Database | PostgreSQL 16 with row-level security | Isolation enforced by the database, not only by code |
| ORM | Drizzle | SQL-first; composite keys and per-transaction settings are natural |
| Jobs | pg-boss (from increment 2) | Runs on PostgreSQL; jobs enqueue in the same transaction as the change |
| Web | Next.js App Router + tRPC (from increment 1b) | One deploy; routers call packages only, so the API can be extracted later |
| Auth | Better Auth, self-hosted (from increment 1b) | Email + password, TOTP, SSO plugin; user data stays in our database |
| Charts | Apache ECharts | Same chart options on screen and in PDF |

## Multi-tenancy

"Organization" is the SaaS customer. "Tenant" always means a lessee.

- Every organization-owned table has `org_id NOT NULL` and a policy
  `org_id = app.current_org_id()`, with `FORCE ROW LEVEL SECURITY`.
- The application connects as `trackr_app`: no superuser, no `BYPASSRLS`, no `DELETE` grant.
  Migrations run as a separate owner role.
- `withOrg()` opens a transaction and sets `app.org_id` and `app.user_id` with `SET LOCAL`
  semantics. Outside it, every organization-owned table returns zero rows.
- Foreign keys between organization-owned tables are composite `(org_id, id)`, so a row cannot
  reference another organization's parent. Foreign-key checks bypass row-level security, which
  is why this is needed.
- `packages/db/src/sql/security.sql` is idempotent and runs after every migration. It finds every
  table with an `org_id` column and applies the policy, grants and triggers. A new table cannot
  be forgotten; the schema-guard test fails the build if any table lacks a forced policy.

## Audit and soft delete

- `audit_log` gets one row per insert or update, written by trigger in the same transaction, with
  the acting user and before/after values. The application role can only insert and read it.
- Rows are never deleted by the application. `deleted_at` marks a soft delete, which the audit
  log records as `soft_delete`.

## Money and currency

- Amounts are `numeric(18,2)` with a currency code; never floats.
- Rent is agreed in a contract currency (EUR by default) and invoiced in RON at the BNR rate of
  the invoice date. Reporting is in the organization's reporting currency.
- BNR daily rates are stored historically in a global `fx_rate` table (increment 2).

## Decisions that shape the model

- Ownership shares are not tracked; a property counts at 100%. `legal_entity` is a plain owner
  record, kept because bank accounts and e-Factura attach to it later.
- Every lease has a user-entered end date. An extension is a new `lease_version`.
- Rent indexation is not modelled. A rent change is a new `rent_step` or lease version.
- Personal ID numbers (CNP) are never stored.
- A new organization starts empty. Demo data lives only in a separate, fictional organization.

## Schema so far

Identity: `organization`, `app_user`, `membership`, `audit_log`.
Assets: `legal_entity`, `portfolio`, `portfolio_property`, `property`, `building`, `floor`, `unit`, `unit_area`.
Leasing: `tenant`, `lease`, `lease_version`, `lease_unit`, `rent_step`.

Still to add (increment 1b): lease options, incentives, securities, service-charge terms, market
rent, charges, payments, expenses, budgets, valuations, loans and covenants, development
projects, metric snapshots, insight findings, and the connector and reconciliation tables.
