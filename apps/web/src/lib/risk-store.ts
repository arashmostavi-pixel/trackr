import { schema } from "@trackr/db";
import { mergeRiskSettings, type RiskSettings } from "@trackr/domain";
import { eq } from "drizzle-orm";
import { type Ctx, inOrg } from "@/lib/context";

/** The organization's risk targets and assumptions, completed with Trackr's defaults. */
export async function getRiskSettings(ctx: Ctx): Promise<RiskSettings> {
  const [row] = await inOrg(ctx, (tx) => tx.select({ s: schema.organization.riskSettings }).from(schema.organization).where(eq(schema.organization.id, ctx.orgId)));
  return mergeRiskSettings(row?.s ?? null);
}
