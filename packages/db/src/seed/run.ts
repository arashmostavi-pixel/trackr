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
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
