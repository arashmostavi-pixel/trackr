/**
 * Sends automatic rent reminders from the web server itself, so no separate scheduler is needed.
 * Checks once an hour and sends only on working days between 09:00 and 17:00 Romanian time; each
 * reminder goes out once (see packages/domain/src/reminders.ts). REMINDER_TIMER=off turns this off,
 * for example when the nightly job sends them instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.REMINDER_TIMER === "off") return;
  if (!process.env.SMTP_URL) return;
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
