import { createDb } from "../client";
import { seedDemo } from "./demo";

async function main() {
  const url = process.env.APP_DATABASE_URL;
  if (!url) throw new Error("APP_DATABASE_URL is not set");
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
