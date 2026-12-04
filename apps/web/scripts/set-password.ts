/**
 * Operator tool for a forgotten password (there is no email reset yet):
 *   USER_EMAIL=someone@example.com NEW_PASSWORD='at least 12 characters' pnpm user:password
 * Signs the user out of every device.
 */
import { createDb, databaseUrl } from "@trackr/db";
import { normaliseEmail, setPassword } from "../src/lib/users";

async function main() {
  const email = normaliseEmail(process.env.USER_EMAIL);
  if (!email) throw new Error("Set USER_EMAIL to the user's email address");
  const { db, pool } = createDb(databaseUrl("auth"));
  try {
    const ok = await setPassword(db, email, process.env.NEW_PASSWORD ?? "");
    console.log(ok ? `password changed for ${email}; all their sessions were ended` : `no user with email ${email}`);
    if (!ok) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
