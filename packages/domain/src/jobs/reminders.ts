import { schema, type Db, type Tx, withOrg } from "@trackr/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import nodemailer from "nodemailer";
import { today as todayIso } from "../dates";
import {
  composeReminder,
  mergeReminderSettings,
  planReminders,
  type ReminderCharge,
  type ReminderKind,
  type ReminderRecipient,
  type ReminderSettings,
} from "../reminders";

export const REMINDER_SETTING_KEY = "reminders";

/**
 * The outgoing mail server, from SMTP_URL (smtp://user:pass@host:587 or smtps://…:465) and
 * MAIL_FROM. SMTP_URL=log records messages as sent without sending them, for tests and demos.
 * Null when email is not set up.
 */
export function mailer(env: Record<string, string | undefined> = process.env) {
  const url = env.SMTP_URL?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!url) return null;
  if (url === "log") return { transport: nodemailer.createTransport({ jsonTransport: true }), from: from || "Trackr <no-reply@trackr.test>", test: true };
  if (!from) return null;
  return { transport: nodemailer.createTransport(url), from, test: false };
}
export type Mailer = NonNullable<ReturnType<typeof mailer>>;

export async function readReminderSettings(tx: Tx): Promise<ReminderSettings> {
  const [row] = await tx.select({ v: schema.orgSetting.value }).from(schema.orgSetting)
    .where(and(eq(schema.orgSetting.key, REMINDER_SETTING_KEY), isNull(schema.orgSetting.deletedAt)));
  return mergeReminderSettings(row?.v ?? null);
}

/** Open charges (due on or before `until`) and who can receive emails, for some or all tenants. */
export async function loadReminderData(tx: Tx, asOf: string, tenantIds?: string[]) {
  const only = tenantIds?.length ? sql`and l.tenant_id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
  const charges = await tx.execute<{ charge_id: string; tenant_id: string; type: string; period: string; due: string; open: number; currency: string; place: string | null }>(sql`
    select c.id as charge_id, l.tenant_id, c.type::text as type, to_char(c.period_from, 'MM/YYYY') as period, c.due_date::text as due,
           (c.net_amount + c.vat_amount - coalesce(pa.paid, 0))::float8 as open, c.currency,
           nullif(concat_ws(' ', p.name, u.code), '') as place
    from charge c
    join lease l on l.id = c.lease_id and l.deleted_at is null
    left join unit u on u.id = c.unit_id
    left join property p on p.id = u.property_id
    left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
    where c.deleted_at is null and c.status = 'open' and c.period_from <= (${asOf}::date + interval '40 days')
      and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005 ${only}
    order by c.due_date`);
  const people = await tx.execute<{ tenant_id: string; name: string; language: "ro" | "en"; reminders: boolean; contact_id: string | null; contact_name: string | null; email: string | null }>(sql`
    select t.id as tenant_id, t.name, t.language, t.reminders, c.id as contact_id, c.name as contact_name, c.email
    from tenant t
    left join contact c on c.tenant_id = t.id and c.deleted_at is null and c.email is not null and c.receives_reminders
    where t.deleted_at is null ${tenantIds?.length ? sql`and t.id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}
    order by c.is_primary desc nulls last, c.created_at`);
  const recipients = new Map<string, ReminderRecipient>();
  for (const p of people.rows) {
    const r = recipients.get(p.tenant_id) ?? { tenantId: p.tenant_id, tenantName: p.name, language: p.language, reminders: p.reminders, emails: [] };
    if (p.contact_id && p.email) r.emails.push({ contactId: p.contact_id, email: p.email, name: p.contact_name ?? "" });
    recipients.set(p.tenant_id, r);
  }
  const list: ReminderCharge[] = charges.rows.map((c) => ({ chargeId: c.charge_id, tenantId: c.tenant_id, type: c.type, period: c.period, dueDate: c.due, open: c.open, currency: c.currency, place: c.place ?? "" }));
  return { charges: list, recipients };
}

export async function sentKeys(tx: Tx): Promise<Set<string>> {
  const r = await tx.execute<{ k: string }>(sql`
    select distinct unnest(reminder_keys) as k from tenant_message
    where status = 'sent' and deleted_at is null and reminder_keys is not null and sent_at > now() - interval '400 days'`);
  return new Set(r.rows.map((x) => x.k));
}

export interface SendResult { tenantId: string; to: string[]; kind: ReminderKind; status: "sent" | "failed"; error?: string }

/** Sends one email to every reminder contact of a tenant and records it, one row per address. */
async function deliver(
  db: Db, orgId: string, userId: string | null, m: Mailer, r: ReminderRecipient, kind: ReminderKind, charges: ReminderCharge[], keys: string[] | null,
  orgName: string, s: ReminderSettings, asOf: string, onlyContactIds?: string[],
): Promise<SendResult> {
  const mail = composeReminder(kind, charges, r, orgName, s, asOf);
  const to = r.emails.filter((e) => !onlyContactIds || onlyContactIds.includes(e.contactId));
  let status: "sent" | "failed" = "sent";
  let error: string | undefined;
  try {
    await m.transport.sendMail({
      from: m.from,
      to: to.map((e) => (e.name ? { name: e.name, address: e.email } : e.email)),
      replyTo: s.replyTo || undefined,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      headers: { "Auto-Submitted": kind === "manual" ? "no" : "auto-generated" },
    });
  } catch (err) {
    status = "failed";
    error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  }
  await withOrg(db, { orgId, userId }, (tx) =>
    tx.insert(schema.tenantMessage).values(to.map((e, i) => ({
      orgId,
      tenantId: r.tenantId,
      contactId: e.contactId,
      kind,
      // Keys sit on the first row only, so a resend is decided once per email.
      reminderKeys: i === 0 && status === "sent" ? keys : null,
      toEmail: e.email,
      subject: mail.subject,
      body: mail.text,
      language: r.language,
      amount: mail.total.toFixed(2),
      currency: mail.currency,
      status,
      error: error ?? null,
      sentVia: userId ? ("user" as const) : ("schedule" as const),
    }))),
  );
  return { tenantId: r.tenantId, to: to.map((e) => e.email), kind, status, error };
}

let running = false;

/** Automatic reminders for one organization: plans today's emails and sends them. */
export async function runRemindersForOrg(db: Db, orgId: string, m: Mailer, asOf = todayIso()) {
  const prep = await withOrg(db, { orgId }, async (tx) => {
    const s = await readReminderSettings(tx);
    if (!s.enabled) return null;
    const [org] = await tx.select({ name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, orgId));
    const data = await loadReminderData(tx, asOf);
    const plan = planReminders(data.charges, data.recipients, await sentKeys(tx), asOf, s);
    return { s, orgName: org?.name ?? "", plan, recipients: data.recipients };
  });
  if (!prep) return [];
  const out: SendResult[] = [];
  for (const p of prep.plan) {
    out.push(await deliver(db, orgId, null, m, prep.recipients.get(p.tenantId)!, p.kind, p.charges, p.keys, prep.orgName, prep.s, asOf));
  }
  return out;
}

/** Every organization that has reminders on. One failure does not stop the rest. */
export async function runReminders(db: Db, m: Mailer | null = mailer(), asOf = todayIso()) {
  if (!m || running) return { sent: 0, failed: 0, errors: [] as string[] };
  running = true;
  try {
    const orgs = await db.execute<{ id: string }>(sql`select app.list_org_ids() as id`);
    let sent = 0, failed = 0;
    const errors: string[] = [];
    for (const o of orgs.rows) {
      try {
        for (const r of await runRemindersForOrg(db, o.id, m, asOf)) r.status === "sent" ? sent++ : failed++;
      } catch (err) {
        errors.push(`${o.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { sent, failed, errors };
  } finally {
    running = false;
  }
}

/** A statement of everything unpaid, sent now by a user from the tenant's page. */
export async function sendTenantStatement(db: Db, ctx: { orgId: string; userId: string }, tenantId: string, m: Mailer, contactIds?: string[], asOf = todayIso()) {
  const prep = await withOrg(db, ctx, async (tx) => {
    const s = await readReminderSettings(tx);
    const [org] = await tx.select({ name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, ctx.orgId));
    const data = await loadReminderData(tx, asOf, [tenantId]);
    return { s, orgName: org?.name ?? "", data };
  });
  const r = prep.data.recipients.get(tenantId);
  if (!r) throw new Error("tenant not found");
  const due = prep.data.charges.filter((c) => c.dueDate <= addDays(asOf, Math.max(prep.s.daysBefore, 7)));
  if (!due.length) return { status: "nothing" as const };
  const ids = contactIds?.length ? contactIds : r.emails.map((e) => e.contactId);
  if (!r.emails.some((e) => ids.includes(e.contactId))) return { status: "no_email" as const };
  const res = await deliver(db, ctx.orgId, ctx.userId, m, r, "manual", due, null, prep.orgName, prep.s, asOf, ids);
  return { status: res.status, error: res.error };
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** What today's automatic run would send, without sending: for the settings page. */
export async function previewReminders(tx: Tx, asOf = todayIso(), settings?: ReminderSettings) {
  const s = settings ?? (await readReminderSettings(tx));
  const data = await loadReminderData(tx, asOf);
  const plan = planReminders(data.charges, data.recipients, await sentKeys(tx), asOf, { ...s, enabled: true });
  const missing = new Set<string>();
  for (const c of data.charges) {
    const r = data.recipients.get(c.tenantId);
    if (r && r.reminders && r.emails.length === 0 && c.dueDate <= asOf) missing.add(c.tenantId);
  }
  return { plan, recipients: data.recipients, noEmail: [...missing].map((id) => data.recipients.get(id)!).filter(Boolean) };
}

