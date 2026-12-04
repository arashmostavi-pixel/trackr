"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Records that the selected charges were paid in full on a date: one payment per tenant,
 * allocated to each charge. Charges already settled are skipped, so a double click is harmless.
 */
export async function markPaidAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const ids = [...new Set(formData.getAll("chargeId").map(String).filter((s) => UUID.test(s)))].slice(0, 2000);
  const rawDate = String(formData.get("paidOn") ?? "");
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && rawDate <= today() ? rawDate : today();
  const back = String(formData.get("back") ?? "");
  const target = back.startsWith("/collections") ? back : "/collections";
  if (ids.length === 0) redirect(`${target}${target.includes("?") ? "&" : "?"}error=${encodeURIComponent("Select at least one charge.")}`);

  const count = await inOrg(ctx, async (tx) => {
    const open = await tx.execute<{ id: string; tenant_id: string; legal_entity_id: string | null; currency: string; open: string; period: string }>(sql`
      select c.id, l.tenant_id, l.legal_entity_id, c.currency, to_char(c.period_from, 'YYYY-MM') as period,
             (c.net_amount + c.vat_amount - coalesce((select sum(a.amount) from payment_allocation a where a.charge_id = c.id and a.deleted_at is null), 0))::text as open
      from charge c join lease l on l.id = c.lease_id
      where c.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) and c.deleted_at is null and c.status = 'open'`);
    const groups = new Map<string, typeof open.rows>();
    for (const r of open.rows) {
      if (Number(r.open) <= 0.005) continue;
      const key = `${r.tenant_id}|${r.currency}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    let n = 0;
    for (const rows of groups.values()) {
      const total = rows.reduce((a, r) => a + Number(r.open), 0);
      const periods = [...new Set(rows.map((r) => r.period))].sort();
      const [p] = await tx
        .insert(schema.payment)
        .values({
          orgId: ctx.orgId, tenantId: rows[0]!.tenant_id, legalEntityId: rows[0]!.legal_entity_id, receivedOn: paidOn, amount: total.toFixed(2),
          currency: rows[0]!.currency, reference: `Marked paid: ${periods[0]}${periods.length > 1 ? ` to ${periods.at(-1)}` : ""}`, source: "manual", reconStatus: "reconciled",
        })
        .returning({ id: schema.payment.id });
      await tx.insert(schema.paymentAllocation).values(rows.map((r) => ({ orgId: ctx.orgId, paymentId: p!.id, chargeId: r.id, amount: Number(r.open).toFixed(2) })));
      n += rows.length;
    }
    return n;
  });
  revalidatePath("/", "layout");
  redirect(`${target}${target.includes("?") ? "&" : "?"}paid=${count}`);
}
