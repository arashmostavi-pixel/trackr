import { schema } from "@trackr/db";
import type { Mapping, Sheet } from "@trackr/importer";
import { and, eq } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";

export interface BatchState {
  propertyId: string;
  mapping: Mapping;
}

/** An import batch with its stored sheet. Server-only: never export this from a "use server" file. */
export async function loadBatch(ctx: Pick<Ctx, "orgId" | "userId">, id: string) {
  return inOrg(ctx, async (tx) => {
    const [batch] = await tx.select().from(schema.importBatch).where(eq(schema.importBatch.id, id));
    if (!batch) return null;
    const [raw] = await tx
      .select()
      .from(schema.rawPayload)
      .where(and(eq(schema.rawPayload.importBatchId, id), eq(schema.rawPayload.contentType, "application/vnd.trackr.sheet+json")));
    if (!raw) return null;
    const state = batch.mapping as BatchState;
    const [property] = await tx.select().from(schema.property).where(eq(schema.property.id, state.propertyId));
    return { batch, sheet: JSON.parse(raw.body) as Sheet, state, property };
  });
}
