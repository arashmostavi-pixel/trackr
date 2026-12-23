import { schema } from "@trackr/db";
import { type Dashboard, type Dataset, type Finding, groupFindings, type RuleConfig, runInsights } from "@trackr/domain";
import { type Ctx, inOrg } from "./context";

export type FindingStatus = "open" | "acknowledged" | "dismissed";
export interface TrackedFinding {
  f: Finding;
  status: FindingStatus;
  firstSeen: string | null;
  ownerId: string | null;
  note: string | null;
  followUpOn: string | null;
  /** Set aside until its follow-up date, which is still ahead. */
  waiting: boolean;
}

export const findingKey = (f: Pick<Finding, "ruleKey" | "entityType" | "entityId">) => `${f.ruleKey}|${f.entityType}|${f.entityId}`;

/**
 * Every finding with its review status, and the to-do groups built from the ones nobody has
 * dismissed or set aside until a later date. A finding someone marked as seen stays in the list:
 * seen is not solved. One with a follow-up date comes back by itself on that day.
 */
export async function loadTodo(ctx: Ctx, ds: Dataset, dash: Dashboard, configs: RuleConfig[]) {
  const stored = await inOrg(ctx, (tx) => tx.select().from(schema.insightFinding));
  const statusOf = new Map(stored.map((s) => [`${s.ruleKey}|${s.entityType}|${s.entityId}`, s]));
  const all: TrackedFinding[] = runInsights(ds, configs, dash).map((f) => {
    const s = statusOf.get(findingKey(f));
    const status: FindingStatus = s?.status === "acknowledged" || s?.status === "dismissed" ? s.status : "open";
    return {
      f, status, firstSeen: s?.firstSeen ?? null, ownerId: s?.ownerId ?? null, note: s?.note ?? null, followUpOn: s?.followUpOn ?? null,
      waiting: status !== "dismissed" && !!s?.followUpOn && s.followUpOn > ds.asOf,
    };
  });
  const groups = groupFindings(all.filter((x) => x.status !== "dismissed" && !x.waiting).map((x) => x.f), ds.asOf);
  return { all, groups };
}
