import { planReminders, today } from "@trackr/domain";
import { loadReminderData, readReminderSettings, sentKeys } from "@trackr/domain/mail";
import Link from "next/link";
import { type Ctx, inOrg } from "@/lib/context";
import { date, money } from "@/lib/format";
import { getMailer } from "@/lib/mail";
import { sayer } from "@/lib/i18n";
import type { TenantProfile } from "@/lib/tenants";
import { sendStatementAction } from "../actions";

const KIND = {
  due_soon: { en: "Due soon", ro: "Scadență apropiată" },
  due_today: { en: "Due today", ro: "Scadent azi" },
  overdue: { en: "Overdue", ro: "Restanță" },
  manual: { en: "Statement", ro: "Situație" },
} as const;

/** Whether reminders reach this tenant, the next one due, a send-now form and every email sent. */
export async function ReminderPanel({ ctx, profile: p, overdue, balance, currency }: { ctx: Ctx; profile: TenantProfile; overdue: number; balance: number; currency: string }) {
  const L = ctx.locale;
  const say = sayer(L);
  const now = today();
  const m = getMailer();
  const { s, next } = await inOrg(ctx, async (tx) => {
    const s = await readReminderSettings(tx);
    const data = await loadReminderData(tx, now, [p.tenant.id]);
    const charges = data.charges.filter((c) => c.tenantId === p.tenant.id);
    const sent = await sentKeys(tx);
    // The next day a reminder would go out, looking ahead up to 40 days.
    let next: { on: string; kind: string; amount: number } | null = null;
    for (let d = 1; d <= 40 && !next; d++) {
      const day = new Date(Date.parse(`${now}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
      const hit = planReminders(charges, data.recipients, sent, day, { ...s, enabled: true })[0];
      if (hit) next = { on: day, kind: hit.kind, amount: hit.charges.reduce((a, c) => a + c.open, 0) };
    }
    return { s, next };
  });
  const reach = p.contacts.filter((c) => c.email && c.receives_reminders);
  const status = !m
    ? say("Email is not set up on this server yet. Set SMTP_URL and MAIL_FROM in .env to send reminders.", "Emailul nu este configurat încă pe acest server. Setează SMTP_URL și MAIL_FROM în .env ca să trimiți notificări.")
    : !s.enabled
      ? say("Automatic reminders are off for the organization. You can still send a statement now.", "Notificările automate sunt oprite pentru organizație. Poți trimite totuși o situație acum.")
      : !p.tenant.reminders
        ? say("Reminders are turned off for this tenant.", "Notificările sunt oprite pentru acest chiriaș.")
        : reach.length === 0
          ? say("No contact gets reminders: add a contact with an email address.", "Niciun contact nu primește notificări: adaugă un contact cu adresă de email.")
          : say(`Automatic reminders go to ${reach.map((c) => c.email).join(", ")}.`, `Notificările automate merg la ${reach.map((c) => c.email).join(", ")}.`);
  const ok = m && s.enabled && p.tenant.reminders && reach.length > 0;
  return (
    <div className="grid g2">
      <div className="card">
        <p style={{ marginTop: 0 }}>{status}</p>
        {ok && next && <p className="muted small">{say(`Next reminder: ${KIND[next.kind as keyof typeof KIND].en.toLowerCase()} on ${date(next.on, L)}, ${money(next.amount, currency, L, { compact: false })}.`, `Următoarea notificare: ${KIND[next.kind as keyof typeof KIND].ro.toLowerCase()} pe ${date(next.on, L)}, ${money(next.amount, currency, L, { compact: false })}.`)}</p>}
        <p className="muted small">
          {s.enabled ? say(`Schedule: ${s.daysBefore ? `${s.daysBefore} days before the due date, ` : ""}${s.onDueDay ? "on the due date, " : ""}${s.overdueDays.map((d) => `${d}`).join(", ")} days after.`, `Program: ${s.daysBefore ? `cu ${s.daysBefore} zile înainte de scadență, ` : ""}${s.onDueDay ? "în ziua scadenței, " : ""}la ${s.overdueDays.join(", ")} zile după.`) : ""}{" "}
          {ctx.canAdmin && <Link className="link" href="/tenants/reminders">{say("Reminder settings", "Setări notificări")}</Link>}
        </p>
        {ctx.canWrite && p.contacts.some((c) => c.email) && (
          <form action={sendStatementAction} style={{ marginTop: 12 }}>
            <input type="hidden" name="tenantId" value={p.tenant.id} />
            <h3 className="sub-h">{say("Send a statement now", "Trimite o situație acum")}</h3>
            <p className="muted small" style={{ marginTop: 0 }}>{say(
              `Lists everything unpaid or due within a week: ${money(balance, currency, L, { compact: false })} open, ${money(overdue, currency, L, { compact: false })} overdue.`,
              `Cuprinde tot ce e neplătit sau scadent într-o săptămână: ${money(balance, currency, L, { compact: false })} deschis, ${money(overdue, currency, L, { compact: false })} restant.`,
            )}</p>
            {p.contacts.filter((c) => c.email).map((c) => (
              <label key={c.id} className="field check"><input type="checkbox" name="contactId" value={c.id} defaultChecked={c.receives_reminders} /> <span>{c.name}, {c.email}</span></label>
            ))}
            <div className="bar"><button className="btn" type="submit" disabled={!m}>{say("Send statement", "Trimite situația")}</button></div>
          </form>
        )}
      </div>
      <div className="card scroll">
        <h3 className="sub-h">{say("Emails sent", "Emailuri trimise")}</h3>
        {p.messages.length === 0 ? <p className="muted">{say("None yet.", "Niciunul încă.")}</p> : (
          <ul className="msg-list">
            {p.messages.slice(0, 40).map((x) => (
              <li key={x.id}>
                <div className="bar" style={{ justifyContent: "space-between" }}>
                  <span><span className={`badge ${x.status === "failed" ? "bad" : x.kind === "overdue" ? "warn" : ""}`}>{x.status === "failed" ? say("Not sent", "Netrimis") : KIND[x.kind as keyof typeof KIND]?.[L] ?? x.kind}</span> <b>{x.subject}</b></span>
                  <span className="muted small nowrap">{date(x.sent_at.slice(0, 10), L)}</span>
                </div>
                <div className="muted small">{say("to", "către")} {x.to_email}, {x.sent_via === "schedule" ? say("automatic", "automat") : say("sent by hand", "trimis manual")}{x.error ? `. ${x.error}` : ""}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
