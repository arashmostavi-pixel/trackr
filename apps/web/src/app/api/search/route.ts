import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { isNull, sql } from "drizzle-orm";
import { inOrg, requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { leaseNumber } from "@/lib/leasing";
import { typeLabel } from "@/lib/i18n";

export interface SearchItem { kind: "property" | "tenant" | "loan" | "account" | "project" | "unit" | "invoice" | "lease"; label: string; sub: string; href: string }

/**
 * Everything the signed-in person can jump to, for the search box. Plain text matching happens in
 * the browser; row-level security limits the list to the person's organization.
 */
export async function GET() {
  const ctx = await requireCtx();
  const ro = ctx.locale === "ro";
  const ds = await getDataset(ctx.orgId, ctx.userId, today());
  const items: SearchItem[] = [];
  const propName = new Map(ds.properties.map((p) => [p.id, p.name]));
  for (const p of ds.properties) items.push({ kind: "property", label: p.name, sub: [typeLabel(ctx.locale, p.type), p.city].filter(Boolean).join(", "), href: `/properties/${p.id}` });
  const tenantProps = new Map<string, { name: string; props: Set<string> }>();
  for (const l of ds.leases) {
    const t = tenantProps.get(l.tenantId) ?? { name: l.tenantName, props: new Set<string>() };
    t.props.add(propName.get(l.propertyId) ?? "");
    tenantProps.set(l.tenantId, t);
  }
  for (const [id, t] of tenantProps) items.push({ kind: "tenant", label: t.name, sub: [...t.props].filter(Boolean).join(", "), href: `/tenants/${id}` });
  const seen = new Set<string>();
  for (const l of ds.leases) {
    const no = leaseNumber(l.reference);
    if (no && !seen.has(l.leaseId)) items.push({ kind: "lease", label: no, sub: `${l.tenantName}, ${propName.get(l.propertyId) ?? ""}`, href: `/leases/${l.leaseId}` });
    seen.add(l.leaseId);
  }
  const letTo = new Map(ds.leases.map((l) => [l.unitId, l.tenantName]));
  for (const u of ds.units) items.push({ kind: "unit", label: `${u.code}`, sub: `${propName.get(u.propertyId) ?? ""}, ${letTo.get(u.id) ?? (u.lettable ? (ro ? "liber" : "empty") : ro ? "nu se închiriază" : "not let")}`, href: `/properties/${u.propertyId}?unit=${u.id}#unit` });
  const more = await inOrg(ctx, async (tx) => ({
    loans: await tx.select({ id: schema.loan.id, name: schema.loan.name, lender: schema.loan.lender }).from(schema.loan).where(isNull(schema.loan.deletedAt)),
    accounts: await tx.select({ id: schema.bankAccount.id, name: schema.bankAccount.name, iban: schema.bankAccount.iban, bank: schema.bankAccount.bank }).from(schema.bankAccount).where(isNull(schema.bankAccount.deletedAt)),
    invoices: ctx.canWrite ? (await tx.execute<{ id: string; number: string; tenant: string; [k: string]: unknown }>(sql`select i.id, i.number, t.name as tenant from einvoice i join tenant t on t.id = i.tenant_id where i.number is not null and i.deleted_at is null order by i.issue_date desc limit 2000`)).rows : [],
    projects: await tx.select({ id: schema.developmentProject.id, name: schema.developmentProject.name }).from(schema.developmentProject).where(isNull(schema.developmentProject.deletedAt)),
  }));
  for (const i of more.invoices) items.push({ kind: "invoice", label: i.number, sub: i.tenant, href: `/efactura/invoices/${i.id}` });
  for (const l of more.loans) items.push({ kind: "loan", label: l.name, sub: l.lender, href: `/debt/${l.id}` });
  for (const a of more.accounts) items.push({ kind: "account", label: a.name || a.iban, sub: [a.bank, a.name ? a.iban : null].filter(Boolean).join(", "), href: `/bank/${a.id}` });
  for (const p of more.projects) items.push({ kind: "project", label: p.name, sub: ro ? "Proiect de dezvoltare" : "Development project", href: `/development/${p.id}` });
  return Response.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}
