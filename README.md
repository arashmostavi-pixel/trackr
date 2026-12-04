# Trackr

A property portfolio platform for real-estate owners and investors. Phase 1 is a CEO dashboard:
portfolio performance at a glance, drill-down to any property, and ranked actions to improve it.

No AI services are called at runtime. Every metric and insight is deterministic, rule-based code.

## Status

| Increment | State |
| --- | --- |
| 1a. Database foundation: multi-tenancy, row-level security, audit log, core schema | Done |
| 1b. Full Phase 1 schema (63 tables) and fictional demo portfolio | Done |
| 1c. Sign-in with two-factor, web app shell | Next |
| 2. Excel/CSV import | Planned |
| 3. Portfolio overview | Planned |
| 4. Property drill-down and stacking plan | Planned |
| 5. Insights engine | Planned |
| 6. PDF/Excel exports and share links | Planned |

## Run it locally

Requirements: Node 22, pnpm 10, Docker.

```bash
cp .env.example .env
docker compose up -d          # PostgreSQL 16
pnpm install
set -a && source .env && set +a
pnpm db:migrate               # schema + security policies
pnpm db:seed                  # optional: fictional demo portfolio
pnpm test                     # isolation, audit and seed tests
```

## Layout

```
packages/db        Drizzle schema, migrations, security policies, org-scoped client
apps/              web app and worker (from increment 1b)
```

## Working with the database

- Change the schema in `packages/db/src/schema`, then run `pnpm db:generate` and commit the SQL it writes.
- Give every organization-owned table the `orgCols()` columns. Row-level security, the audit
  trigger and grants are then applied automatically by `pnpm db:migrate`.
- Application code reads and writes only through `withOrg(db, { orgId, userId }, fn)`.

## Demo data

`pnpm db:seed` creates one separate organization, "Carpathia Estates (demo)": 8 fictional
Bucharest properties, 151 units, about 200 leases and 36 months of charges, payments,
expenses, budgets and valuations, two loans and a development project with a sales pipeline.
Everything in it is invented, including tenant names and exchange rates. It is deterministic
for a given date (`SEED_AS_OF=2026-12-01 pnpm db:seed`). A new organization always starts empty.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and [METRICS.md](METRICS.md) for metric definitions.
