import { withOrg } from "@trackr/db";
import { computeDashboard, type Dashboard, type Dataset, loadDataset, loadRuleConfigs, type RuleConfig } from "@trackr/domain";
import { cache } from "react";
import { db } from "./db";

/** One dataset per organization and date per request, however many components ask for it. */
export const getDataset = cache(
  (orgId: string, userId: string | null, asOf: string): Promise<Dataset> =>
    withOrg(db(), { orgId, userId }, (tx) => loadDataset(tx, asOf)),
);

export const getDashboard = cache(async (orgId: string, userId: string | null, asOf: string): Promise<Dashboard> => {
  return computeDashboard(await getDataset(orgId, userId, asOf));
});

export const getRuleConfigs = cache(
  (orgId: string, userId: string | null): Promise<RuleConfig[]> => withOrg(db(), { orgId, userId }, (tx) => loadRuleConfigs(tx)),
);
