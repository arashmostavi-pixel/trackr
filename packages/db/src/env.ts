/**
 * Connection strings for the three database roles.
 *
 * Each can be given explicitly (APP_DATABASE_URL, AUTH_DATABASE_URL). On hosts that only
 * hand out one connection string, the other two are derived from MIGRATION_DATABASE_URL:
 * same server and database, different role and password.
 */
export type DbRole = "migration" | "app" | "auth";

const ROLE_NAME: Record<Exclude<DbRole, "migration">, string> = { app: "trackr_app", auth: "trackr_auth" };
const EXPLICIT: Record<DbRole, string> = { migration: "MIGRATION_DATABASE_URL", app: "APP_DATABASE_URL", auth: "AUTH_DATABASE_URL" };
const PASSWORD: Record<Exclude<DbRole, "migration">, string> = { app: "APP_DB_PASSWORD", auth: "AUTH_DB_PASSWORD" };

export function deriveRoleUrl(base: string, role: string, password: string): string {
  const u = new URL(base);
  u.username = encodeURIComponent(role);
  u.password = encodeURIComponent(password);
  return u.toString();
}

export function databaseUrl(role: DbRole, env: Record<string, string | undefined> = process.env): string {
  const explicit = env[EXPLICIT[role]];
  if (explicit) return explicit;
  if (role === "migration") throw new Error("MIGRATION_DATABASE_URL is not set");
  const base = env.MIGRATION_DATABASE_URL;
  const password = env[PASSWORD[role]];
  if (!base || !password) {
    throw new Error(`${EXPLICIT[role]} is not set (or set MIGRATION_DATABASE_URL and ${PASSWORD[role]} to derive it)`);
  }
  return deriveRoleUrl(base, ROLE_NAME[role], password);
}
