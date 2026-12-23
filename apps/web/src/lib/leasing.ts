import { schema, type Tx } from "@trackr/db";
import { today } from "@trackr/domain";
import { and, eq, isNull } from "drizzle-orm";

export const RENEWAL_STAGES = ["none", "contacted", "negotiating", "heads_of_terms", "signed", "lost"] as const;
export type RenewalStage = (typeof RENEWAL_STAGES)[number];

/** Records where a lease renewal stands: the one place every page reads it from. */
export async function writeRenewalStage(tx: Tx, orgId: string, leaseId: string, stage: RenewalStage) {
  const where = and(eq(schema.leasingActivity.leaseId, leaseId), eq(schema.leasingActivity.kind, "renewal"), isNull(schema.leasingActivity.deletedAt));
  const [hit] = await tx.select().from(schema.leasingActivity).where(where);
  if (hit) await tx.update(schema.leasingActivity).set({ stage, updatedOn: today() }).where(eq(schema.leasingActivity.id, hit.id));
  else await tx.insert(schema.leasingActivity).values({ orgId, leaseId, kind: "renewal", stage, updatedOn: today() });
}

/** The lease number people see. Names Nerva made for its own matching during an import stay hidden. */
export const leaseNumber = (reference: string | null | undefined) => (reference && !/^(imp|auto):/.test(reference) ? reference : null);
