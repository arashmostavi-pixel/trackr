import { actionPlan, computeDashboard, riskProfile, today } from "@trackr/domain";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { money, pct } from "@/lib/format";
import { getRiskSettings } from "@/lib/risk-store";
import { tenantProfile } from "@/lib/tenants";

/**
 * The opening card of Ask Trackr, like a daily outlook: three things worth knowing about where
 * the user is, from Trackr's own rules. No AI is called for this.
 */
export async function GET(req: Request) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = (en: string, ro: string) => (L === "ro" ? ro : en);
  const path = new URL(req.url).searchParams.get("path") ?? "/";
  const asOf = today();
  const ds = await getDataset(ctx.orgId, ctx.userId, asOf);
  const cur = ds.currency;
  const items: { text: string; href: string | null; tone: "bad" | "warn" | "good" | null }[] = [];
  const tenant = /^\/tenants\/([0-9a-f-]{36})/.exec(path)?.[1];
  const prop = /^\/(?:properties|risk)\/([0-9a-f-]{36})/.exec(path)?.[1];
  if (tenant) {
    const p = await tenantProfile(ctx, tenant);
    if (p) {
      const open = p.charges.filter((c) => c.status === "open" && c.gross - c.paid > 0.005);
      const late = open.filter((c) => c.due < asOf).reduce((a, c) => a + c.gross - c.paid, 0);
      items.push(late > 0.5 ? { text: say(`${money(late, cur, L, { compact: false })} overdue.`, `${money(late, cur, L, { compact: false })} restant.`), href: `/tenants/${tenant}#account`, tone: "warn" } : { text: say("Nothing overdue.", "Nimic restant."), href: null, tone: "good" });
      const next = p.leases.filter((l) => l.status === "active").map((l) => l.end_date).sort()[0];
      if (next) items.push({ text: say(`Next lease end: ${next}.`, `Următoarea expirare: ${next}.`), href: `/tenants/${tenant}#leases`, tone: null });
      if (!p.contacts.some((c) => c.email)) items.push({ text: say("No email for rent reminders.", "Niciun email pentru notificări."), href: `/tenants/${tenant}#contacts`, tone: "warn" });
    }
  } else {
    const scope = prop && ds.properties.some((p) => p.id === prop) ? new Set([prop]) : undefined;
    const settings = await getRiskSettings(ctx);
    const profile = riskProfile(ds, scope, { settings });
    const plan = actionPlan(ds, profile, scope).filter((p) => ["decision", "late", "now"].includes(p.status));
    const k = computeDashboard(ds, scope).portfolio;
    if (k.noiBudgetTtm) {
      const d = (k.noiTtm - k.noiBudgetTtm) / Math.abs(k.noiBudgetTtm);
      items.push({ text: say(`NOI over 12 months ${money(k.noiTtm, cur, L)}, ${pct(Math.abs(d), L, 1)} ${d >= 0 ? "above" : "below"} budget.`, `NOI pe 12 luni ${money(k.noiTtm, cur, L)}, cu ${pct(Math.abs(d), L, 1)} ${d >= 0 ? "peste" : "sub"} buget.`), href: scope ? `/properties/${prop}` : "/", tone: d < -0.03 ? "warn" : null });
    } else if (k.noiTtm) {
      items.push({ text: say(`NOI over 12 months ${money(k.noiTtm, cur, L)}, occupancy ${pct(k.occPhysical, L, 0)}.`, `NOI pe 12 luni ${money(k.noiTtm, cur, L)}, grad de ocupare ${pct(k.occPhysical, L, 0)}.`), href: scope ? `/properties/${prop}` : "/", tone: null });
    }
    for (const p of plan.slice(0, 2)) {
      items.push({ text: `${p.title}${p.propertyName && p.propertyName !== p.title ? `, ${p.propertyName}` : ""}: ${p.situation[L]}`, href: p.loanId ? `/debt/${p.loanId}` : p.tenantId ? `/tenants/${p.tenantId}` : p.propertyId ? `/risk/${p.propertyId}#plan` : "/risk#plan", tone: p.severity === "bad" ? "bad" : p.severity === "warn" ? "warn" : null });
    }
    if (plan.length > 2) items.push({ text: say(`${plan.length - 2} more items to do in the action plan.`, `Încă ${plan.length - 2} puncte de făcut în planul de acțiune.`), href: scope ? `/risk/${prop}#plan` : "/risk#plan", tone: null });
  }
  return Response.json({ items: items.slice(0, 4) }, { headers: { "cache-control": "no-store" } });
}
