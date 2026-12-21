import { sql } from "drizzle-orm";
import { createDb } from "../client";
import { databaseUrl } from "../env";
import { seedDemo } from "./demo";

async function main() {
  const url = databaseUrl("app");
  const { db, pool } = createDb(url);
  try {
    const summary = await seedDemo(db, { asOf: process.env.SEED_AS_OF });
    console.log(
      summary.created
        ? `demo organization created: ${JSON.stringify(summary)}`
        : "demo organization already exists; reset the database to seed again",
    );
    // Planner statistics for the freshly loaded tables. Without them the first pages after a reset
    // pick slow plans (two queries took 9 s in testing) until autovacuum gets round to it.
    if (summary.created) await db.execute(sql`analyze`).catch((e: Error) => console.warn(`analyze skipped: ${e.message}`));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
