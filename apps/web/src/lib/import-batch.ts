import { schema } from "@trackr/db";
import { type ImportContext, type Mapping, type Sheet, type Template, type TemplateKey, templateOf } from "@trackr/importer";
import { and, eq, isNull } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";

export interface BatchState {
  /** Missing on batches created before templates existed: those are rent rolls. */
  template?: TemplateKey;
  propertyId: string | null;
  /** For bank statements: the account the file belongs to. */
  bankAccountId?: string | null;
  mapping: Mapping;
}

/** Properties and loans by name, for templates that refer to them. */
export async function loadImportContext(ctx: Pick<Ctx, "orgId" | "userId" | "currency">, defaultPropertyId: string | null, defaultBankAccountId: string | null = null): Promise<ImportContext> {
  return inOrg(ctx, async (tx) => ({
    defaultCurrency: ctx.currency,
    defaultPropertyId,
    defaultBankAccountId,
    bankAccounts: await tx.select({ id: schema.bankAccount.id, iban: schema.bankAccount.iban, currency: schema.bankAccount.currency }).from(schema.bankAccount).where(isNull(schema.bankAccount.deletedAt)),
    properties: await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property).where(isNull(schema.property.deletedAt)),
    loans: await tx.select({ id: schema.loan.id, name: schema.loan.name }).from(schema.loan).where(isNull(schema.loan.deletedAt)),
  }));
}

/** An import batch with its stored sheet and template. Server-only: never export this from a "use server" file. */
export async function loadBatch(ctx: Pick<Ctx, "orgId" | "userId" | "currency">, id: string) {
  const found = await inOrg(ctx, async (tx) => {
    const [batch] = await tx.select().from(schema.importBatch).where(eq(schema.importBatch.id, id));
    if (!batch) return null;
    const [raw] = await tx
      .select()
      .from(schema.rawPayload)
      .where(and(eq(schema.rawPayload.importBatchId, id), eq(schema.rawPayload.contentType, "application/vnd.trackr.sheet+json")));
    if (!raw) return null;
    const state = batch.mapping as BatchState;
    const [property] = state.propertyId ? await tx.select().from(schema.property).where(eq(schema.property.id, state.propertyId)) : [];
    return { batch, sheet: JSON.parse(raw.body) as Sheet, state, property: property ?? null };
  });
  if (!found) return null;
  const template: Template = templateOf(found.state.template ?? "rent_roll") ?? templateOf("rent_roll")!;
  const importCtx = await loadImportContext(ctx, found.state.propertyId, found.state.bankAccountId ?? null);
  return { ...found, template, importCtx };
}
