"use server";

import { eq } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { entity, parseForm } from "@/lib/entities";

const UUID = /^[0-9a-f-]{36}$/i;

function friendly(err: unknown): string {
  const text = `${err instanceof Error ? err.message : err} ${err instanceof Error && err.cause instanceof Error ? err.cause.message : ""}`;
  console.error(`[data] save failed: ${text.slice(0, 500)}`);
  if (/lease_unit_no_overlap/.test(text)) return "This unit is already let for an overlapping period.";
  if (/unique/i.test(text)) return "A record with these values already exists.";
  if (/foreign key/i.test(text)) return "A linked record does not exist in this organization.";
  if (/row-level security/i.test(text)) return "This record belongs to another organization.";
  return "The record could not be saved. Check the values and try again.";
}

export async function saveEntityAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const def = entity(String(formData.get("_entity")));
  if (!def) throw new Error("Unknown entity");
  const id = String(formData.get("_id") ?? "");
  const { values, errors } = parseForm(def, formData);
  const back = id ? `/data/${def.key}/${id}` : `/data/${def.key}/new`;
  if (errors.length) redirect(`${back}?error=${encodeURIComponent(errors.join(". "))}`);

  let message: string | null = null;
  try {
    await inOrg(ctx, async (tx) => {
      const idCol = (def.table as unknown as { id: AnyPgColumn }).id;
      if (id && UUID.test(id)) await tx.update(def.table).set(values).where(eq(idCol, id));
      else await tx.insert(def.table).values({ ...values, orgId: ctx.orgId } as never);
    });
  } catch (err) {
    message = friendly(err);
  }
  if (message) redirect(`${back}?error=${encodeURIComponent(message)}`);
  revalidatePath("/", "layout");
  redirect(`/data/${def.key}?saved=1`);
}

/** Soft delete: the row is hidden and the change is recorded; nothing is physically removed. */
export async function deleteEntityAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const def = entity(String(formData.get("_entity")));
  const id = String(formData.get("_id") ?? "");
  if (!def || !UUID.test(id)) throw new Error("Invalid request");
  await inOrg(ctx, (tx) => {
    const idCol = (def.table as unknown as { id: AnyPgColumn }).id;
    return tx.update(def.table).set({ deletedAt: new Date() } as never).where(eq(idCol, id));
  });
  revalidatePath("/", "layout");
  redirect(`/data/${def.key}?deleted=1`);
}
