import { createDb, databaseUrl } from "@trackr/db";
import { syncBnrRates } from "../fx";
import { runNightly } from "./nightly";
import { syncAllFeeds } from "./bank-feed";
import { recheckRegister, syncEfactura } from "./efactura";
import { runReminders } from "./reminders";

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
    if (process.env.SKIP_REMINDERS !== "1") {
      const r = await runReminders(db);
      console.log(`Rent reminders: ${r.sent} sent, ${r.failed} failed`);
      for (const e of r.errors) console.error(e);
    }
    if (process.env.SKIP_REGISTER !== "1") {
      try {
        const r = await recheckRegister(db);
        if (r.checked) console.log(`ANAF register: ${r.checked} companies checked`);
        for (const e of r.errors) console.error(`ANAF register: ${e}`);
      } catch (err) {
        console.error(`ANAF register check failed: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (process.env.SKIP_EFACTURA !== "1") {
      const e = await syncEfactura(db);
      if (e.orgs) console.log(`e-Factura: ${e.orgs} organizations synced`);
      for (const err of e.errors) console.error(`e-Factura: ${err}`);
    }
    if (process.env.SKIP_BANK !== "1") {
      const b = await syncAllFeeds(db);
      if (b.synced) console.log(`Bank feeds: ${b.synced} synced, ${b.added} new transactions`);
      for (const err of b.errors) console.error(`Bank feed: ${err}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
