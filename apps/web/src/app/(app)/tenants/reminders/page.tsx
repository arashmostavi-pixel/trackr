import { composeReminder, DEFAULT_REMINDER_SETTINGS, today } from "@trackr/domain";
import { previewReminders, readReminderSettings } from "@trackr/domain/mail";
import { sql } from "drizzle-orm";
import Link from "next/link";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money } from "@/lib/format";
import { getMailer } from "@/lib/mail";
import { sayer } from "@/lib/i18n";
import { runRemindersNowAction, saveReminderSettingsAction } from "./actions";

/** When rent reminders go out, what they say, what goes out today, and every email sent. */
export default async function RemindersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const now = today();
  const m = getMailer();
  const { s, preview, log } = await inOrg(ctx, async (tx) => {
    const s = await readReminderSettings(tx);
    const preview = await previewReminders(tx, now, s);
    const log = await tx.execute<{ id: string; tenant_id: string; tenant: string; kind: string; to_email: string; subject: string; status: string; error: string | null; sent_at: string; sent_via: string; [k: string]: unknown }>(sql`
      select m.id, m.tenant_id, t.name as tenant, m.kind, m.to_email, m.subject, m.status, m.error, m.sent_at::text, m.sent_via
      from tenant_message m join tenant t on t.id = m.tenant_id
      where m.deleted_at is null order by m.sent_at desc limit 100`);
    return { s, preview, log: log.rows };
  });
  const sample = preview.plan[0];
  const sampleMail = sample ? composeReminder(sample.kind, sample.charges, preview.recipients.get(sample.tenantId)!, ctx.orgName, s, now) : null;
  const can = ctx.canAdmin;
  const err = typeof sp.error === "string" ? sp.error : null;
  return (
    <>
      <div className="crumbs"><Link href="/tenants">{say("Tenants", "Chiriași")}</Link> /</div>
      <div className="page-head">
        <div>
          <h1>{say("Rent reminders", "Notificări de plată")}</h1>
          <p>{say(
            "Trackr emails each tenant's reminder contacts before rent is due, on the due date and after it, once per step. All the charges of one tenant go in one email. Tenants can be left out on their page.",
            "Trackr trimite email contactelor fiecărui chiriaș înainte de scadență, în ziua scadenței și după, o singură dată pe etapă. Toate sumele unui chiriaș merg într-un singur email. Un chiriaș poate fi exclus din pagina lui.",
          )}</p>
        </div>
      </div>
      {sp.saved && <div className="notice ok" role="status">{say("Settings saved.", "Setările au fost salvate.")}</div>}
      {typeof sp.ran === "string" && <div className="notice ok" role="status">{say(`${sp.ran} reminders sent${sp.failed && sp.failed !== "0" ? `, ${sp.failed} failed` : ""}.`, `${sp.ran} notificări trimise${sp.failed && sp.failed !== "0" ? `, ${sp.failed} eșuate` : ""}.`)}</div>}
      {err && <div className="notice err" role="alert">{err}</div>}
      {!m && <div className="notice" role="note">{say(
        "Email is not set up on this server. Add SMTP_URL (for example smtp://user:password@smtp.example.com:587) and MAIL_FROM (for example Rent <rent@yourcompany.ro>) to .env and restart. Any mail provider works.",
        "Emailul nu este configurat pe acest server. Adaugă SMTP_URL (de exemplu smtp://utilizator:parola@smtp.exemplu.ro:587) și MAIL_FROM (de exemplu Chirii <chirii@firmata.ro>) în .env și repornește. Merge cu orice furnizor de email.",
      )}</div>}

      <div className="grid g2">
        <section className="card">
          <h2 className="sub-h">{say("Schedule and wording", "Program și text")}</h2>
          <form action={saveReminderSettingsAction}>
            <fieldset disabled={!can} style={{ border: 0, padding: 0, margin: 0 }}>
              <label className="field check"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> <span><b>{say("Send reminders automatically", "Trimite notificări automat")}</b></span></label>
              <div className="form-grid">
                <label className="field"><span>{say("Days before the due date (0 for none)", "Zile înainte de scadență (0 pentru niciuna)")}</span><input type="number" name="daysBefore" min={0} max={30} defaultValue={s.daysBefore} /></label>
                <label className="field check"><input type="checkbox" name="onDueDay" defaultChecked={s.onDueDay} /> <span>{say("On the due date", "În ziua scadenței")}</span></label>
                <label className="field"><span>{say("Days after the due date, separated by commas", "Zile după scadență, separate prin virgulă")}</span><input type="text" name="overdueDays" defaultValue={s.overdueDays.join(", ")} placeholder={DEFAULT_REMINDER_SETTINGS.overdueDays.join(", ")} /></label>
                <label className="field"><span>{say(`Ignore amounts below (${ctx.currency})`, `Ignoră sumele sub (${ctx.currency})`)}</span><input type="text" name="minAmount" inputMode="decimal" defaultValue={s.minAmount} /></label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>{say("How to pay: IBAN, bank, reference to quote", "Cum se plătește: IBAN, bancă, referința de menționat")}</span><textarea name="paymentDetails" rows={3} defaultValue={s.paymentDetails} maxLength={1000} /></label>
                <label className="field"><span>{say("Replies go to", "Răspunsurile merg la")}</span><input type="email" name="replyTo" defaultValue={s.replyTo} maxLength={254} /></label>
                <label className="field"><span>{say("Signature", "Semnătură")}</span><textarea name="signature" rows={2} defaultValue={s.signature} placeholder={ctx.orgName} maxLength={500} /></label>
              </div>
              {can && <div className="bar"><button className="btn primary" type="submit">{say("Save reminder settings", "Salvează setările")}</button></div>}
            </fieldset>
          </form>
          {!can && <p className="muted small">{say("Only an owner or asset manager can change these.", "Doar un proprietar sau administrator de active le poate schimba.")}</p>}
          <p className="muted small">{say("Charges overdue more than 30 days past the last step get no more automatic emails; follow those up by phone or letter.", "Sumele restante cu peste 30 de zile după ultima etapă nu mai primesc emailuri automate; urmărește-le telefonic sau prin scrisoare.")}</p>
        </section>

        <section className="card">
          <h2 className="sub-h">{say(`Due today (${preview.plan.length})`, `De trimis azi (${preview.plan.length})`)}</h2>
          {preview.plan.length === 0 ? <p className="muted">{say("No reminder is due today.", "Nicio notificare de trimis azi.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Tenant", "Chiriaș")}</th><th>{say("Reminder", "Notificare")}</th><th className="num">{say("Amount", "Sumă")}</th></tr></thead>
              <tbody>
                {preview.plan.slice(0, 30).map((x) => {
                  const r = preview.recipients.get(x.tenantId)!;
                  return (
                    <tr key={`${x.tenantId}-${x.kind}-${x.step}`}>
                      <td><Link className="link" href={`/tenants/${x.tenantId}#messages`}>{r.tenantName}</Link><div className="muted small">{r.emails.map((e) => e.email).join(", ")}</div></td>
                      <td>{x.kind === "due_soon" ? say("Due soon", "Scadență apropiată") : x.kind === "due_today" ? say("Due today", "Scadent azi") : say(`Overdue, step ${x.step + 1}`, `Restanță, etapa ${x.step + 1}`)}</td>
                      <td className="num">{money(x.charges.reduce((a, c) => a + c.open, 0), x.charges[0]!.currency, L, { compact: false })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {!s.enabled && preview.plan.length > 0 && <p className="muted small">{say("Automatic sending is off, so these will not go out on their own.", "Trimiterea automată e oprită, deci acestea nu pleacă singure.")}</p>}
          {can && m && s.enabled && preview.plan.length > 0 && (
            <form action={runRemindersNowAction}><button className="btn" type="submit">{say("Send these now", "Trimite-le acum")}</button></form>
          )}
          {preview.noEmail.length > 0 && (
            <p className="small">{say(`${preview.noEmail.length} tenants with money due have no email for reminders:`, `${preview.noEmail.length} chiriași cu sume scadente nu au email pentru notificări:`)}{" "}
              {preview.noEmail.slice(0, 8).map((r, i) => <span key={r.tenantId}>{i ? ", " : ""}<Link className="link" href={`/tenants/${r.tenantId}#contacts`}>{r.tenantName}</Link></span>)}{preview.noEmail.length > 8 ? say(` and ${preview.noEmail.length - 8} more`, ` și încă ${preview.noEmail.length - 8}`) : ""}.
            </p>
          )}
          {sampleMail && (
            <details className="more">
              <summary>{say("Preview the first email", "Previzualizează primul email")}</summary>
              <p><b>{sampleMail.subject}</b></p>
              <pre className="mail-preview">{sampleMail.text}</pre>
            </details>
          )}
        </section>
      </div>

      <section className="risk-section">
        <h2>{say("Emails sent", "Emailuri trimise")}</h2>
        <div className="card scroll">
          {log.length === 0 ? <p className="muted" style={{ margin: 0 }}>{say("None yet.", "Niciunul încă.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Sent", "Trimis")}</th><th>{say("Tenant", "Chiriaș")}</th><th>{say("To", "Către")}</th><th>{say("Subject", "Subiect")}</th><th>{say("How", "Cum")}</th><th>{say("Status", "Stare")}</th></tr></thead>
              <tbody>
                {log.map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap">{date(x.sent_at.slice(0, 10), L)} <span className="muted small">{x.sent_at.slice(11, 16)}</span></td>
                    <td><Link className="link" href={`/tenants/${x.tenant_id}#messages`}>{x.tenant}</Link></td>
                    <td className="small">{x.to_email}</td>
                    <td>{x.subject}</td>
                    <td className="small">{x.sent_via === "schedule" ? say("Automatic", "Automat") : say("By hand", "Manual")}</td>
                    <td>{x.status === "sent" ? <span className="badge good">{say("Sent", "Trimis")}</span> : <span className="badge bad" title={x.error ?? ""}>{say("Failed", "Eșuat")}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  );
}
