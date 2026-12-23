"use server";

import { schema, type Tx } from "@trackr/db";
import { today } from "@trackr/domain";
import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const backOf = (f: FormData) => { const b = String(f.get("back") ?? ""); return /^\/collections(\?[\w=&-]*)?$/.test(b) ? b : "/collections"; };
const go = (f: FormData, k: string, v: string, tenantId?: string): never => {
  const b = backOf(f);
  return redirect(`${b}${b.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}${tenantId ? `&open=${tenantId}#t-${tenantId}` : ""}`);
};

type Open = { id: string; tenant_id: string; legal_entity_id: string | null; currency: string; open: string; period: string };

async function book(tx: Tx, orgId: string, rows: { r: Open; amount: number }[], paidOn: string, reference: string | null, part = false) {
  const total = rows.reduce((a, x) => a + x.amount, 0);
  const periods = [...new Set(rows.map((x) => x.r.period))].sort();
  const first = rows[0]!.r;
  const [p] = await tx.insert(schema.payment).values({
    orgId, tenantId: first.tenant_id, legalEntityId: first.legal_entity_id, receivedOn: paidOn, amount: total.toFixed(2), currency: first.currency,
    reference: reference ?? `${part ? "Received for" : "Marked paid:"} ${periods[0]}${periods.length > 1 ? ` to ${periods.at(-1)}` : ""}`, source: "manual", reconStatus: "reconciled",
  }).returning({ id: schema.payment.id });
  await tx.insert(schema.paymentAllocation).values(rows.map((x) => ({ orgId, paymentId: p!.id, chargeId: x.r.id, amount: x.amount.toFixed(2) })));
}

const openRows = (where: ReturnType<typeof sql>) => sql`
  select c.id, l.tenant_id, l.legal_entity_id, c.currency, to_char(c.period_from, 'YYYY-MM') as period,
         (c.net_amount + c.vat_amount - coalesce((select sum(a.amount) from payment_allocation a where a.charge_id = c.id and a.deleted_at is null), 0))::text as open
  from charge c join lease l on l.id = c.lease_id
  where c.deleted_at is null and c.status = 'open' and ${where}
  order by c.due_date, c.type`;

/**
 * Records that the selected charges were paid in full on a date: one payment per tenant,
 * allocated to each charge. Charges already settled are skipped, so a double click is harmless.
 */
export async function markPaidAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const say = sayer(ctx.locale);
  const ids = [...new Set(formData.getAll("chargeId").map(String).filter((s) => UUID.test(s)))].slice(0, 2000);
  const rawDate = String(formData.get("paidOn") ?? "");
  const paidOn = DATE.test(rawDate) && rawDate <= today() ? rawDate : today();
  if (ids.length === 0) go(formData, "error", say("Tick at least one charge.", "Bifează cel puțin o sumă."), String(formData.get("tenantId") ?? ""));
  const count = await inOrg(ctx, async (tx) => {
    const open = await tx.execute<Open>(openRows(sql`c.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`));
    const groups = new Map<string, { r: Open; amount: number }[]>();
    for (const r of open.rows) {
      if (Number(r.open) <= 0.005) continue;
      const key = `${r.tenant_id}|${r.currency}`;
      groups.set(key, [...(groups.get(key) ?? []), { r, amount: Number(r.open) }]);
    }
    let n = 0;
    for (const rows of groups.values()) { await book(tx, ctx.orgId, rows, paidOn, null); n += rows.length; }
    return n;
  });
  revalidatePath("/", "layout");
  go(formData, "paid", String(count));
}

/** Records an amount received from a tenant and settles the oldest charges first. A part payment stays part paid. */
export async function recordAmountAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const say = sayer(ctx.locale);
  const tenantId = String(formData.get("tenantId") ?? "");
  if (!UUID.test(tenantId)) throw new Error("Unknown tenant");
  let raw = String(formData.get("amount") ?? "").replace(/[\s€]|RON|EUR/gi, "");
  raw = /,\d{1,2}$/.test(raw) ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(/,/g, "");
  const amount = Math.round(Number(raw) * 100) / 100;
  const currency = String(formData.get("currency") ?? "EUR");
  const rawDate = String(formData.get("paidOn") ?? "");
  const paidOn = DATE.test(rawDate) && rawDate <= today() ? rawDate : today();
  if (!Number.isFinite(amount) || amount <= 0) go(formData, "error", say("Enter the amount received, for example 1,250.00.", "Introdu suma primită, de exemplu 1.250,00."), tenantId);
  const res = await inOrg(ctx, async (tx) => {
    const open = (await tx.execute<Open>(openRows(sql`l.tenant_id = ${tenantId}::uuid and c.currency = ${currency}`))).rows.filter((r) => Number(r.open) > 0.005);
    const owed = open.reduce((a, r) => a + Number(r.open), 0);
    if (amount > owed + 0.01) return { owed };
    let left = amount;
    const rows: { r: Open; amount: number }[] = [];
    for (const r of open) {
      if (left <= 0.005) break;
      const a = Math.min(left, Number(r.open));
      rows.push({ r, amount: Math.round(a * 100) / 100 });
      left -= a;
    }
    await book(tx, ctx.orgId, rows, paidOn, String(formData.get("reference") ?? "").trim().slice(0, 200) || null, true);
    return { owed: null };
  });
  if (res.owed != null) go(formData, "error", say(`That is more than the ${money(res.owed, currency, "en", { compact: false, digits: 2 })} owed. Check the amount.`, `Suma depășește datoria de ${money(res.owed, currency, "ro", { compact: false, digits: 2 })}. Verifică suma.`), tenantId);
  revalidatePath("/", "layout");
  go(formData, "received", money(amount, currency, ctx.locale, { compact: false, digits: 2 }));
}

/** What a late tenant promised: a day and a few words. The words also go into the tenant's history. */
export async function savePromiseAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = String(formData.get("tenantId") ?? "");
  if (!UUID.test(tenantId)) throw new Error("Unknown tenant");
  const day = String(formData.get("promisedOn") ?? "");
  const note = String(formData.get("note") ?? "").trim().slice(0, 2000) || null;
  const promisedOn = DATE.test(day) ? day : null;
  await inOrg(ctx, async (tx) => {
    const [before] = await tx.select({ on: schema.tenant.promisedOn, note: schema.tenant.promiseNote }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
    await tx.update(schema.tenant).set({ promisedOn, promiseNote: note }).where(eq(schema.tenant.id, tenantId));
    const say = sayer(ctx.locale);
    const words = [promisedOn && promisedOn !== before?.on ? say(`Promised to pay by ${date(promisedOn, "en")}.`, `A promis plata până la ${date(promisedOn, "ro")}.`) : null, note && note !== before?.note ? note : null].filter(Boolean).join(" ");
    if (words) await tx.insert(schema.tenantNote).values({ orgId: ctx.orgId, tenantId, body: words, notedOn: today() });
  });
  revalidatePath("/", "layout");
  go(formData, "promise", "1", tenantId);
}
