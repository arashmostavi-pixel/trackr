import { withOrg } from "@trackr/db";
import { computeDashboard, type Dashboard, type Dataset, loadDataset, loadRuleConfigs, type RuleConfig } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { cache } from "react";
import { db } from "./db";

/**
 * Datasets are kept in memory between requests, one per organization and date, so moving
 * between tabs does not reload and recompute the whole portfolio each time.
 *
 * Safety: every audited write raises the organization's counter in app.data_version in the
 * same transaction (see security.sql). A cached entry is reused only while that counter is
 * unchanged, so a page is never built from data older than the last committed change.
 * Shared reference data without an organization (exchange rates) can change on its own, so
 * entries also expire after MAX_AGE_MS. Entries never cross organizations: the key holds the
 * org id, and the counter is read under that org's row-level security.
 */
const MAX_AGE_MS = 60_000;
const MAX_ENTRIES = 64;

interface Entry { version: string; at: number; dataset: Promise<Dataset>; dashboard?: Promise<Dashboard> }
const store = new Map<string, Entry>();

async function dataVersion(orgId: string, userId: string | null): Promise<string> {
  const rows = await withOrg(db(), { orgId, userId }, (tx) =>
    tx.execute<{ version: string }>(sql`select version::text as version from app.data_version where org_id = ${orgId}`),
  );
  return rows.rows[0]?.version ?? "0";
}

/** The cache entry for this organization and date, fresh against the current data version. */
const entry = cache(async (orgId: string, userId: string | null, asOf: string): Promise<Entry> => {
  const key = `${orgId}|${asOf}`;
  const version = await dataVersion(orgId, userId);
  const hit = store.get(key);
  if (hit && hit.version === version && Date.now() - hit.at < MAX_AGE_MS) {
    store.delete(key); // move to the end: most recently used
    store.set(key, hit);
    return hit;
  }
  const fresh: Entry = { version, at: Date.now(), dataset: withOrg(db(), { orgId, userId }, (tx) => loadDataset(tx, asOf)) };
  // A failed load must not stay cached.
  fresh.dataset.catch(() => store.get(key) === fresh && store.delete(key));
  store.set(key, fresh);
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  return fresh;
});

/** One dataset per organization and date, shared across requests while the data is unchanged. */
export const getDataset = cache(async (orgId: string, userId: string | null, asOf: string): Promise<Dataset> => {
  return (await entry(orgId, userId, asOf)).dataset;
});

export const getDashboard = cache(async (orgId: string, userId: string | null, asOf: string): Promise<Dashboard> => {
  const e = await entry(orgId, userId, asOf);
  e.dashboard ??= e.dataset.then(computeDashboard);
  return e.dashboard;
});

export const getRuleConfigs = cache(
  (orgId: string, userId: string | null): Promise<RuleConfig[]> => withOrg(db(), { orgId, userId }, (tx) => loadRuleConfigs(tx)),
);
