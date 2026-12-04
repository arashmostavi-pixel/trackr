import { type Db, schema } from "@trackr/db";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

export const MIN_PASSWORD = 12;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase();
  return EMAIL.test(s) && s.length <= 254 ? s : null;
}

/**
 * Finds a user by email or creates one with a password. Takes the AUTH database handle.
 * An existing account is returned untouched: its password is never changed here, because
 * the same person may belong to other organizations.
 */
export async function findOrCreateUser(authDb: Db, input: { email: string; name: string; password: string }): Promise<{ id: string; created: boolean }> {
  const [existing] = await authDb.select({ id: schema.appUser.id }).from(schema.appUser).where(eq(schema.appUser.email, input.email));
  if (existing) return { id: existing.id, created: false };
  if (input.password.length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters`);
  const hash = await hashPassword(input.password);
  return authDb.transaction(async (tx) => {
    const [user] = await tx.insert(schema.appUser).values({ email: input.email, name: input.name, emailVerified: true }).returning({ id: schema.appUser.id });
    await tx.insert(schema.authAccount).values({ userId: user!.id, providerId: "credential", accountId: user!.id, password: hash });
    return { id: user!.id, created: true };
  });
}

/** Sets a password and signs the user out everywhere. For the operator's command line only. */
export async function setPassword(authDb: Db, email: string, password: string): Promise<boolean> {
  if (password.length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters`);
  const [user] = await authDb.select({ id: schema.appUser.id }).from(schema.appUser).where(eq(schema.appUser.email, email));
  if (!user) return false;
  const hash = await hashPassword(password);
  const where = and(eq(schema.authAccount.userId, user.id), eq(schema.authAccount.providerId, "credential"));
  const [account] = await authDb.select({ id: schema.authAccount.id }).from(schema.authAccount).where(where);
  if (account) await authDb.update(schema.authAccount).set({ password: hash }).where(where);
  else await authDb.insert(schema.authAccount).values({ userId: user.id, providerId: "credential", accountId: user.id, password: hash });
  await authDb.delete(schema.authSession).where(eq(schema.authSession.userId, user.id));
  return true;
}
