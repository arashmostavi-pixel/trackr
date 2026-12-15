import { schema } from "@trackr/db";
import { type Dashboard, type Dataset, type Finding, groupFindings, type RuleConfig, runInsights } from "@trackr/domain";
import { type Ctx, inOrg } from "./context";

export type FindingStatus = "open" | "acknowledged" | "dismissed";
export interface TrackedFinding { f: Finding; status: FindingStatus; firstSeen: string | null }

export const findingKey = (f: Pick<Finding, "ruleKey" | "entityType" | "entityId">) => `${f.ruleKey}|${f.entityType}|${f.entityId}`;

/**
 * Every finding with its review status, and the to-do groups built from the ones nobody has
 * dismissed. A finding someone marked as seen stays in the list: seen is not solved.
 */
export async function loadTodo(ctx: Ctx, ds: Dataset, dash: Dashboard, configs: RuleConfig[]) {
  const stored = await inOrg(ctx, (tx) => tx.select().from(schema.insightFinding));
  const statusOf = new Map(stored.map((s) => [`${s.ruleKey}|${s.entityType}|${s.entityId}`, s]));
  const all: TrackedFinding[] = runInsights(ds, configs, dash).map((f) => {
    const s = statusOf.get(findingKey(f));
    const status: FindingStatus = s?.status === "acknowledged" || s?.status === "dismissed" ? s.status : "open";
    return { f, status, firstSeen: s?.firstSeen ?? null };
  });
  const groups = groupFindings(all.filter((x) => x.status !== "dismissed").map((x) => x.f), ds.asOf);
  return { all, groups };
}
