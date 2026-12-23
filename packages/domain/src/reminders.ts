/**
 * Rent reminders: which tenant gets which email, and what it says. Pure functions; sending and
 * storage live in jobs/reminders.ts.
 *
 * Each open charge can trigger, at most once each: a reminder `daysBefore` days before it is due,
 * one on the due date, and one per step in `overdueDays` after it. A step that was missed (the
 * server was off) is sent late rather than skipped, but only the latest step is sent, never a
 * backlog. A tenant gets at most one email a day; once something is overdue it lists everything late.
 */

export interface ReminderSettings {
  enabled: boolean;
  /** Days before the due date for the first reminder; 0 turns it off. */
  daysBefore: number;
  onDueDay: boolean;
  /** Days after the due date for each overdue reminder, ascending. */
  overdueDays: number[];
  /** Charges with less than this left to pay are ignored. */
  minAmount: number;
  /** How to pay, printed in every email: IBAN, bank, reference to quote. */
  paymentDetails: string;
  /** Replies go here. Empty: the sender address. */
  replyTo: string;
  /** Closing line, such as the company name and a phone number. */
  signature: string;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false,
  daysBefore: 5,
  onDueDay: true,
  overdueDays: [3, 10, 30],
  minAmount: 1,
  paymentDetails: "",
  replyTo: "",
  signature: "",
};

const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function mergeReminderSettings(raw: unknown): ReminderSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_REMINDER_SETTINGS;
  const overdue = Array.isArray(r.overdueDays)
    ? [...new Set(r.overdueDays.map((x) => clampInt(x, 1, 180, 0)).filter((x) => x > 0))].sort((a, b) => a - b).slice(0, 5)
    : d.overdueDays;
  return {
    enabled: r.enabled === true,
    daysBefore: clampInt(r.daysBefore, 0, 30, d.daysBefore),
    onDueDay: typeof r.onDueDay === "boolean" ? r.onDueDay : d.onDueDay,
    overdueDays: overdue,
    minAmount: Math.max(0, typeof r.minAmount === "number" && Number.isFinite(r.minAmount) ? r.minAmount : d.minAmount),
    paymentDetails: text(r.paymentDetails, 1000),
    replyTo: text(r.replyTo, 254),
    signature: text(r.signature, 500),
  };
}

export type ReminderKind = "due_soon" | "due_today" | "overdue" | "manual";

export interface ReminderCharge {
  chargeId: string;
  tenantId: string;
  type: string;
  period: string;
  dueDate: string;
  open: number;
  currency: string;
  place: string;
}

export interface ReminderRecipient {
  tenantId: string;
  tenantName: string;
  language: "ro" | "en";
  /** The tenant allows reminders. */
  reminders: boolean;
  emails: { contactId: string; email: string; name: string }[];
}

export interface PlannedReminder {
  tenantId: string;
  kind: Exclude<ReminderKind, "manual">;
  /** Step index for overdue reminders, 0 otherwise. */
  step: number;
  charges: ReminderCharge[];
  /** One per charge: "<charge id>:<kind>[:<step>]". */
  keys: string[];
}

const DAY = 86_400_000;
/** Charges overdue this many days past the last reminder step get no more automatic emails. */
export const STALE_AFTER_DAYS = 30;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** The reminder step a charge is at today, or null when none is due. */
export function stepOf(dueDate: string, today: string, s: ReminderSettings): { kind: PlannedReminder["kind"]; step: number; key: string } | null {
  const late = days(dueDate, today);
  for (let i = s.overdueDays.length - 1; i >= 0; i--) {
    if (late >= s.overdueDays[i]!) return { kind: "overdue", step: i, key: `overdue:${i}` };
  }
  if (late >= 0) return s.onDueDay && late < (s.overdueDays[0] ?? Infinity) ? { kind: "due_today", step: 0, key: "due_today" } : null;
  if (s.daysBefore > 0 && -late <= s.daysBefore) return { kind: "due_soon", step: 0, key: "due_soon" };
  return null;
}

/** What to send today. `sent` holds the keys of reminders already sent. */
export function planReminders(charges: ReminderCharge[], recipients: Map<string, ReminderRecipient>, sent: Set<string>, today: string, s: ReminderSettings): PlannedReminder[] {
  if (!s.enabled) return [];
  const groups = new Map<string, PlannedReminder>();
  for (const c of charges) {
    if (c.open < s.minAmount) continue;
    const r = recipients.get(c.tenantId);
    if (!r || !r.reminders || r.emails.length === 0) continue;
    const st = stepOf(c.dueDate, today, s);
    if (!st) continue;
    // Old arrears are a matter for a call or a letter, not an automatic email.
    if (days(c.dueDate, today) > (s.overdueDays.at(-1) ?? 0) + STALE_AFTER_DAYS) continue;
    const key = `${c.chargeId}:${st.key}`;
    if (sent.has(key)) continue;
    // A later step supersedes an earlier one that was never sent; an earlier step is never sent after a later one.
    if (st.kind === "overdue" && [...Array(s.overdueDays.length - st.step - 1)].some((_, j) => sent.has(`${c.chargeId}:overdue:${st.step + 1 + j}`))) continue;
    const g = `${c.tenantId}|${st.kind}|${st.step}`;
    const cur = groups.get(g) ?? { tenantId: c.tenantId, kind: st.kind, step: st.step, charges: [], keys: [] };
    cur.charges.push(c);
    cur.keys.push(key);
    groups.set(g, cur);
  }
  // One email a day per tenant: the furthest step decides its tone. Once anything is overdue the
  // email is a statement of everything late, however old, so the total is what they really owe.
  const rank = (g: PlannedReminder) => (g.kind === "overdue" ? 2 + g.step : g.kind === "due_today" ? 1 : 0);
  const byTenant = new Map<string, PlannedReminder[]>();
  for (const g of groups.values()) byTenant.set(g.tenantId, [...(byTenant.get(g.tenantId) ?? []), g]);
  const out: PlannedReminder[] = [];
  for (const [tenantId, gs] of byTenant) {
    const top = [...gs].sort((a, b) => rank(b) - rank(a))[0]!;
    if (top.kind !== "overdue") { out.push(top); continue; }
    const used = gs.filter((g) => g.kind !== "due_soon");
    const late = charges.filter((c) => c.tenantId === tenantId && c.open >= s.minAmount && c.dueDate <= today);
    out.push({ ...top, charges: late, keys: used.flatMap((g) => g.keys) });
  }
  return out.sort((a, b) => a.tenantId.localeCompare(b.tenantId));
}

export interface ComposedEmail {
  subject: string;
  text: string;
  html: string;
  total: number;
  currency: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmtMoney = (v: number, cur: string, lang: "ro" | "en") =>
  new Intl.NumberFormat(lang === "ro" ? "ro-RO" : "en-GB", { style: "currency", currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
const fmtDate = (d: string, lang: "ro" | "en") =>
  new Intl.DateTimeFormat(lang === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

const TYPE: Record<string, { ro: string; en: string }> = {
  rent: { ro: "Chirie", en: "Rent" },
  service_charge: { ro: "Servicii comune", en: "Service charge" },
  utilities: { ro: "Utilități", en: "Utilities" },
  parking: { ro: "Parcare", en: "Parking" },
  penalty: { ro: "Penalități", en: "Late fee" },
  other: { ro: "Alte sume", en: "Other" },
};

/**
 * The email for one tenant. Plain and polite: what is due, by when, how to pay, and what to do
 * if it has already been paid. Amounts are grouped by currency; the subject shows the first.
 */
export function composeReminder(kind: ReminderKind, charges: ReminderCharge[], r: Pick<ReminderRecipient, "tenantName" | "language">, orgName: string, s: Pick<ReminderSettings, "paymentDetails" | "signature">, today: string): ComposedEmail {
  const lang = r.language;
  const ro = lang === "ro";
  const sorted = [...charges].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.type.localeCompare(b.type));
  const byCur = new Map<string, number>();
  for (const c of sorted) byCur.set(c.currency, (byCur.get(c.currency) ?? 0) + c.open);
  const [cur, total] = [...byCur.entries()][0] ?? ["RON", 0];
  const totals = [...byCur.entries()].map(([k, v]) => fmtMoney(v, k, lang)).join(" + ");
  const first = sorted[0]?.dueDate ?? today;
  const late = sorted.length ? Math.max(0, days(first, today)) : 0;
  const subject =
    kind === "due_soon" ? (ro ? `Reamintire: ${totals} scadent la ${fmtDate(first, lang)}` : `Reminder: ${totals} due on ${fmtDate(first, lang)}`)
    : kind === "due_today" ? (ro ? `Scadență azi: ${totals}` : `Due today: ${totals}`)
    : kind === "overdue" ? (ro ? `Plată restantă: ${totals}` : `Payment overdue: ${totals}`)
    : ro ? `Situația plăților: ${totals} de plată` : `Account statement: ${totals} to pay`;
  const hello = ro ? `Bună ziua,` : `Hello,`;
  const intro =
    kind === "due_soon" ? (ro ? `Vă reamintim că următoarele sume pentru ${r.tenantName} devin scadente în curând:` : `This is a reminder that the following amounts for ${r.tenantName} fall due soon:`)
    : kind === "due_today" ? (ro ? `Următoarele sume pentru ${r.tenantName} sunt scadente astăzi:` : `The following amounts for ${r.tenantName} are due today:`)
    : kind === "overdue" ? (ro ? `Conform evidențelor noastre, următoarele sume pentru ${r.tenantName} nu au fost încă achitate (cea mai veche este restantă de ${late} zile):` : `Our records show the following amounts for ${r.tenantName} are still unpaid (the oldest is ${late} days overdue):`)
    : ro ? `Vă transmitem situația sumelor neachitate pentru ${r.tenantName}:` : `Here is the statement of unpaid amounts for ${r.tenantName}:`;
  const paid = ro
    ? "Dacă ați efectuat deja plata, vă rugăm să ignorați acest mesaj sau să ne răspundeți cu data și referința plății."
    : "If you have already paid, please ignore this message or reply with the payment date and reference.";
  const pay = s.paymentDetails.trim();
  const sign = s.signature.trim() || orgName;
  const lines = sorted.map((c) => {
    const what = `${(TYPE[c.type] ?? TYPE.other!)[lang]} ${c.period}${c.place ? `, ${c.place}` : ""}`;
    return { what, due: fmtDate(c.dueDate, lang), amount: fmtMoney(c.open, c.currency, lang) };
  });
  const h = { what: ro ? "Ce" : "What", due: ro ? "Scadență" : "Due", amount: ro ? "Sumă" : "Amount", total: ro ? "Total" : "Total", pay: ro ? "Detalii de plată" : "How to pay" };
  const text = [
    hello, "", intro, "",
    ...lines.map((l) => `- ${l.what}: ${l.amount}, ${h.due.toLowerCase()} ${l.due}`),
    "", `${h.total}: ${totals}`, "",
    ...(pay ? [`${h.pay}:`, pay, ""] : []),
    paid, "", ro ? "Cu stimă," : "Kind regards,", sign,
  ].join("\n");
  const td = 'style="padding:6px 10px;border-bottom:1px solid #e3e6ea;text-align:left"';
  const tdn = 'style="padding:6px 10px;border-bottom:1px solid #e3e6ea;text-align:right;white-space:nowrap"';
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#f5f6f8;font:14px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2330">
<div style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #e3e6ea;border-radius:8px;padding:24px">
<p style="margin:0 0 12px">${esc(hello)}</p>
<p style="margin:0 0 16px">${esc(intro)}</p>
<table style="border-collapse:collapse;width:100%;margin:0 0 16px">
<thead><tr><th ${td}>${h.what}</th><th ${td}>${h.due}</th><th ${tdn}>${h.amount}</th></tr></thead>
<tbody>${lines.map((l) => `<tr><td ${td}>${esc(l.what)}</td><td ${td}>${esc(l.due)}</td><td ${tdn}>${esc(l.amount)}</td></tr>`).join("")}
<tr><td ${td}><b>${h.total}</b></td><td ${td}></td><td ${tdn}><b>${esc(totals)}</b></td></tr></tbody></table>
${pay ? `<p style="margin:0 0 4px"><b>${h.pay}</b></p><p style="margin:0 0 16px;white-space:pre-line">${esc(pay)}</p>` : ""}
<p style="margin:0 0 16px;color:#4a5263">${esc(paid)}</p>
<p style="margin:0">${ro ? "Cu stimă," : "Kind regards,"}<br>${esc(sign).replace(/\n/g, "<br>")}</p>
</div></body></html>`;
  return { subject, text, html, total, currency: cur };
}
