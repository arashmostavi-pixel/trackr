import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { isNull } from "drizzle-orm";
import { inOrg, requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { typeLabel } from "@/lib/i18n";

export interface SearchItem { kind: "property" | "tenant" | "loan" | "account" | "project"; label: string; sub: string; href: string }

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
  const more = await inOrg(ctx, async (tx) => ({
    loans: await tx.select({ id: schema.loan.id, name: schema.loan.name, lender: schema.loan.lender }).from(schema.loan).where(isNull(schema.loan.deletedAt)),
    accounts: await tx.select({ id: schema.bankAccount.id, name: schema.bankAccount.name, iban: schema.bankAccount.iban, bank: schema.bankAccount.bank }).from(schema.bankAccount).where(isNull(schema.bankAccount.deletedAt)),
    projects: await tx.select({ id: schema.developmentProject.id, name: schema.developmentProject.name }).from(schema.developmentProject).where(isNull(schema.developmentProject.deletedAt)),
  }));
  for (const l of more.loans) items.push({ kind: "loan", label: l.name, sub: l.lender, href: `/debt/${l.id}` });
  for (const a of more.accounts) items.push({ kind: "account", label: a.name || a.iban, sub: [a.bank, a.name ? a.iban : null].filter(Boolean).join(", "), href: `/bank/${a.id}` });
  for (const p of more.projects) items.push({ kind: "project", label: p.name, sub: ro ? "Proiect de dezvoltare" : "Development project", href: `/development/${p.id}` });
  return Response.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}
