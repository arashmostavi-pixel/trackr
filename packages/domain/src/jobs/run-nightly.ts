import { createDb, databaseUrl } from "@trackr/db";
import { syncBnrRates } from "../fx";
import { runNightly } from "./nightly";

async function main() {
  const url = databaseUrl("app");
  const { db, pool } = createDb(url);
  try {
    if (process.env.SKIP_FX !== "1") {
      try {
        const fx = await syncBnrRates(db);
        console.log(`BNR rates: ${fx.count} currencies for ${fx.date}`);
      } catch (err) {
        console.error(`BNR sync failed, continuing with stored rates: ${err instanceof Error ? err.message : err}`);
      }
    }
    const out = await runNightly(db, process.env.AS_OF);
    for (const r of out.results) console.log(JSON.stringify(r));
    for (const e of out.errors) console.error(JSON.stringify(e));
    if (out.errors.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
