/**
 * First-run setup: creates the first owner and their organization from the environment.
 *   ADMIN_EMAIL, ADMIN_PASSWORD (12+ characters), ADMIN_NAME (optional), ADMIN_ORG_NAME (optional)
 * Safe to run on every deploy: an existing user keeps their password, and a user who
 * already belongs to an organization gets no new one. Does nothing when ADMIN_EMAIL is unset.
 */
import { randomUUID } from "node:crypto";
import { createDb, databaseUrl, schema, withOrg, withUser } from "@trackr/db";
import { findOrCreateUser, normaliseEmail } from "../src/lib/users";

async function main() {
  const rawEmail = process.env.ADMIN_EMAIL;
  if (!rawEmail) {
    console.log("bootstrap: ADMIN_EMAIL is not set, nothing to do");
    return;
  }
  const email = normaliseEmail(rawEmail);
  if (!email) throw new Error("ADMIN_EMAIL is not a valid email address");
  const auth = createDb(databaseUrl("auth"));
  const app = createDb(databaseUrl("app"));
  try {
    const user = await findOrCreateUser(auth.db, {
      email,
      name: process.env.ADMIN_NAME?.trim() || email.split("@")[0]!,
      password: process.env.ADMIN_PASSWORD ?? "",
    });
    const memberships = await withUser(app.db, user.id, (tx) => tx.select().from(schema.membership));
    if (memberships.some((m) => !m.deletedAt)) {
      console.log(`bootstrap: ${email} ${user.created ? "created" : "already exists"} and already has an organization`);
      return;
    }
    const orgId = randomUUID();
    await withOrg(app.db, { orgId, userId: user.id }, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: process.env.ADMIN_ORG_NAME?.trim() || "My portfolio" });
      await tx.insert(schema.membership).values({ orgId, userId: user.id, role: "owner" });
    });
    console.log(`bootstrap: ${email} ${user.created ? "created" : "found"}; organization created with ${email} as owner`);
  } finally {
    await auth.pool.end();
    await app.pool.end();
  }
}

main().catch((err) => {
  console.error(`bootstrap failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
