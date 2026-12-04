import { createDb, databaseUrl, type Db } from "@trackr/db";

/**
 * Two connection pools with two different database roles:
 *  - `db`     (trackr_app):  business data, always inside withOrg(); cannot read auth tables.
 *  - `authDb` (trackr_auth): sessions, password hashes, TOTP secrets; cannot read business data.
 */
const g = globalThis as unknown as { __trackrDb?: Db; __trackrAuthDb?: Db };

export function db(): Db {
  g.__trackrDb ??= createDb(databaseUrl("app")).db;
  return g.__trackrDb;
}

export function authDb(): Db {
  g.__trackrAuthDb ??= createDb(databaseUrl("auth")).db;
  return g.__trackrAuthDb;
}
