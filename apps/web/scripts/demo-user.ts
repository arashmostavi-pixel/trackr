/**
 * Gives the seeded demo user (demo@trackr.test) a password so you can sign in locally.
 * Run after `pnpm db:seed`. In production it runs only when DEMO_DATA=1.
 */
import { createDb, databaseUrl, schema } from "@trackr/db";
import { DEMO_USER_ID } from "@trackr/db/seed";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

async function main() {
  // On a real deployment the demo login exists only if someone asks for the demo data explicitly.
  if (process.env.NODE_ENV === "production" && process.env.DEMO_DATA !== "1") {
    throw new Error("The demo user is not created in production unless DEMO_DATA=1");
  }
  const url = databaseUrl("auth");
  const password = process.env.DEMO_PASSWORD;
  if (!password || password.length < 12) throw new Error("DEMO_PASSWORD must be set and at least 12 characters long");

  const { db, pool } = createDb(url);
  try {
    const [user] = await db.select().from(schema.appUser).where(eq(schema.appUser.id, DEMO_USER_ID));
    if (!user) throw new Error("Demo user not found: run `pnpm db:seed` first");
    const hash = await hashPassword(password);
    const where = and(eq(schema.authAccount.userId, DEMO_USER_ID), eq(schema.authAccount.providerId, "credential"));
    const [existing] = await db.select().from(schema.authAccount).where(where);
    if (existing) await db.update(schema.authAccount).set({ password: hash }).where(where);
    else await db.insert(schema.authAccount).values({ userId: DEMO_USER_ID, providerId: "credential", accountId: DEMO_USER_ID, password: hash });
    await db.update(schema.appUser).set({ emailVerified: true }).where(eq(schema.appUser.id, DEMO_USER_ID));
    console.log(`demo login ready: ${user.email} / (the DEMO_PASSWORD you set)`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
