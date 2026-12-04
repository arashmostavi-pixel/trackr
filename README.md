# Trackr

A property portfolio platform for real-estate owners and investors. Phase 1 is a CEO dashboard:
portfolio performance at a glance, drill-down to any property, and ranked actions to improve it.

No AI services are called at runtime. Every metric and insight is deterministic, rule-based code.

## Status

| Increment | State |
| --- | --- |
| 1a. Database foundation: multi-tenancy, row-level security, audit log, core schema | Done |
| 1b. Remaining schema, authentication, web app shell, demo seed | Next |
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
pnpm test                     # 13 isolation and audit tests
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

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and [METRICS.md](METRICS.md) for metric definitions.
