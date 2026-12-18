/**
 * Background work run by the web server itself, so no separate scheduler is needed.
 *
 * Rent reminders: sent automatically.
 * Checks once an hour and sends only on working days between 09:00 and 17:00 Romanian time; each
 * reminder goes out once (see packages/domain/src/reminders.ts). REMINDER_TIMER=off turns this off,
 * for example when the nightly job sends them instead.
 */
export async function startTimers() {
  await efacturaTimer();
  if (process.env.REMINDER_TIMER === "off" || !process.env.SMTP_URL) return;
  const { runReminders } = await import("@trackr/domain/mail");
  const { db } = await import("@/lib/db");
  const { getMailer } = await import("@/lib/mail");
  const tick = async () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const hour = Number(parts.hour);
    if (parts.weekday === "Sat" || parts.weekday === "Sun" || hour < 9 || hour >= 17) return;
    try {
      const r = await runReminders(db(), getMailer());
      if (r.sent || r.failed || r.errors.length) console.log(`rent reminders: ${r.sent} sent, ${r.failed} failed${r.errors.length ? `, ${r.errors.join("; ")}` : ""}`);
    } catch (err) {
      console.error("rent reminders:", err);
    }
  };
  setTimeout(tick, 60_000);
  setInterval(tick, 60 * 60_000).unref();
}

/**
 * RO e-Factura: every hour between 07:00 and 22:00 Romanian time, asks ANAF about invoices still
 * being processed and fetches new supplier invoices, for organizations connected to SPV with
 * automatic sync on. Needs ANAF_CLIENT_ID and ANAF_CLIENT_SECRET; EFACTURA_TIMER=off turns it off.
 */
async function efacturaTimer() {
  if (process.env.EFACTURA_TIMER === "off" || !process.env.ANAF_CLIENT_ID || !process.env.ANAF_CLIENT_SECRET) return;
  const { syncEfactura } = await import("@trackr/domain/efactura-jobs");
  const { db } = await import("@/lib/db");
  const tick = async () => {
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    if (hour < 7 || hour >= 22) return;
    try {
      const r = await syncEfactura(db());
      if (r.errors.length) console.error(`e-Factura sync: ${r.errors.join("; ")}`);
    } catch (err) {
      console.error("e-Factura sync:", err);
    }
  };
  setTimeout(tick, 90_000);
  setInterval(tick, 60 * 60_000).unref();
}
