/** Writes computed results back: metric snapshots and insight findings. Call inside `withOrg`. */
import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Tx } from "@trackr/db";
import type { Dashboard, Kpis } from "./compute";
import type { Finding, RuleConfig } from "./insights/index";

const SNAPSHOT_KEYS: (keyof Kpis)[] = [
  "gav", "passingRent", "contractedRent", "erv", "noiTtm", "grossYield", "netYield", "yieldOnCost", "occPhysical",
  "occEconomic", "vacancyCostMonth", "underRented", "overRented", "waultExpiry", "waultBreak", "collectionRate", "dso",
  "top10Concentration", "opexPerSqm", "opexRatio", "scRecovery", "debt", "ltv", "dscr", "icr",
];

/** One row per metric per scope for the as-of date. Re-running the same day overwrites. */
export async function writeSnapshots(tx: Tx, orgId: string, dash: Dashboard) {
  const scopes: { type: "organization" | "property"; id: string; kpis: Kpis }[] = [
    { type: "organization", id: orgId, kpis: dash.portfolio },
    ...dash.properties.map((p) => ({ type: "property" as const, id: p.id, kpis: p.kpis })),
  ];
  const rows = scopes.flatMap((s) => [
    ...SNAPSHOT_KEYS.map((k) => ({ scope: s, key: k as string, value: s.kpis[k] as number | null })),
    { scope: s, key: "arrears", value: s.kpis.arrears.total },
  ]);
  for (let i = 0; i < rows.length; i += 500) {
    await tx
      .insert(schema.metricSnapshot)
      .values(
        rows.slice(i, i + 500).map((r) => ({
          orgId, scopeType: r.scope.type, scopeId: r.scope.id, metricKey: r.key, asOfDate: dash.asOf, period: "point",
          value: r.value == null || !Number.isFinite(r.value) ? null : r.value.toFixed(6), currency: dash.currency,
        })),
      )
      .onConflictDoUpdate({
        target: [
          schema.metricSnapshot.orgId, schema.metricSnapshot.scopeType, schema.metricSnapshot.scopeId,
          schema.metricSnapshot.metricKey, schema.metricSnapshot.asOfDate, schema.metricSnapshot.period,
        ],
        set: { value: sql`excluded.value`, computedAt: sql`now()` },
      });
  }
  return rows.length;
}

export async function loadRuleConfigs(tx: Tx): Promise<RuleConfig[]> {
  const rows = await tx.select().from(schema.insightRuleConfig);
  return rows.map((r) => ({ ruleKey: r.ruleKey, enabled: r.enabled, params: (r.params ?? {}) as Record<string, unknown> }));
}

/**
 * Reconciles today's findings with the stored ones.
 * New ones are opened; known ones are refreshed but keep their status (a dismissed
 * finding stays dismissed); ones no longer detected are marked resolved.
 */
export async function syncFindings(tx: Tx, orgId: string, findings: Finding[], asOf: string) {
  const existing = await tx.select().from(schema.insightFinding);
  const key = (r: { ruleKey: string; entityType: string; entityId: string }) => `${r.ruleKey}|${r.entityType}|${r.entityId}`;
  const byKey = new Map(existing.map((e) => [key(e), e]));
  const seen = new Set<string>();
  let opened = 0;

  for (const f of findings) {
    const k = key(f);
    seen.add(k);
    const prev = byKey.get(k);
    const values = {
      ruleVersion: f.ruleVersion, propertyId: f.propertyId, impactClass: f.impactClass,
      impactEurPerYear: f.impactPerYear == null ? null : f.impactPerYear.toFixed(2),
      evidence: { ...f.evidence, subject: f.subject, pinned: f.pinned ?? false }, lastSeen: asOf,
    };
    if (!prev) {
      const [row] = await tx
        .insert(schema.insightFinding)
        .values({ orgId, ruleKey: f.ruleKey, entityType: f.entityType, entityId: f.entityId, firstSeen: asOf, ...values })
        .returning({ id: schema.insightFinding.id });
      await tx.insert(schema.insightFindingEvent).values({ orgId, findingId: row!.id, toStatus: "open", note: "detected" });
      opened += 1;
    } else {
      const reopened = prev.status === "resolved";
      await tx
        .update(schema.insightFinding)
        .set({ ...values, ...(reopened ? { status: "open" as const } : {}) })
        .where(eq(schema.insightFinding.id, prev.id));
      if (reopened) {
        await tx.insert(schema.insightFindingEvent).values({ orgId, findingId: prev.id, fromStatus: "resolved", toStatus: "open", note: "detected again" });
      }
    }
  }

  const gone = existing.filter((e) => !seen.has(key(e)) && (e.status === "open" || e.status === "acknowledged"));
  if (gone.length) {
    await tx
      .update(schema.insightFinding)
      .set({ status: "resolved" })
      .where(and(inArray(schema.insightFinding.id, gone.map((g) => g.id))));
    await tx.insert(schema.insightFindingEvent).values(
      gone.map((g) => ({ orgId, findingId: g.id, fromStatus: g.status, toStatus: "resolved", note: "no longer detected" })),
    );
  }
  return { opened, resolved: gone.length, total: findings.length };
}
