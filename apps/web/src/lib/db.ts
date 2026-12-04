import { createDb, type Db } from "@trackr/db";

/**
 * Two connection pools with two different database roles:
 *  - `db`     (trackr_app):  business data, always inside withOrg(); cannot read auth tables.
 *  - `authDb` (trackr_auth): sessions, password hashes, TOTP secrets; cannot read business data.
 */
const g = globalThis as unknown as { __trackrDb?: Db; __trackrAuthDb?: Db };

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export function db(): Db {
  g.__trackrDb ??= createDb(need("APP_DATABASE_URL")).db;
  return g.__trackrDb;
}

export function authDb(): Db {
  g.__trackrAuthDb ??= createDb(need("AUTH_DATABASE_URL")).db;
  return g.__trackrAuthDb;
}
