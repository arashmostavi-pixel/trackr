import { sql } from "drizzle-orm";
import { type Db, withOrg } from "@trackr/db";
import { computeDashboard } from "../compute";
import { today } from "../dates";
import { runInsights } from "../insights/index";
import { loadDataset } from "../loader";
import { loadRuleConfigs, syncFindings, writeSnapshots } from "../persist";

/** Recomputes metrics and insights for one organization and stores them. */
export async function refreshOrganization(db: Db, orgId: string, asOf = today()) {
  return withOrg(db, { orgId }, async (tx) => {
    const ds = await loadDataset(tx, asOf);
    const dash = computeDashboard(ds);
    const snapshots = await writeSnapshots(tx, orgId, dash);
    const findings = runInsights(ds, await loadRuleConfigs(tx), dash);
    const sync = await syncFindings(tx, orgId, findings, asOf);
    return { orgId, asOf, snapshots, ...sync };
  });
}

/** The nightly job: every organization, one transaction each, so one failure does not stop the rest. */
export async function runNightly(db: Db, asOf = today()) {
  const orgs = await db.execute<{ id: string }>(sql`select app.list_org_ids() as id`);
  const results: Awaited<ReturnType<typeof refreshOrganization>>[] = [];
  const errors: { orgId: string; error: string }[] = [];
  for (const o of orgs.rows) {
    try {
      results.push(await refreshOrganization(db, o.id, asOf));
    } catch (err) {
      errors.push({ orgId: o.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { results, errors };
}
