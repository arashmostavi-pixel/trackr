"use server";

import { autoConfirm } from "@trackr/domain/bank";
import { createHash } from "node:crypto";
import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { ensureCharges, readGrid, type Mapping, type Sheet, type Template, templateOf, toSheet, UnsupportedFileError } from "@trackr/importer";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { type BatchState, loadBatch } from "@/lib/import-batch";

const MAX_BYTES = 6 * 1024 * 1024;
const TYPES = schema.propertyType.enumValues;

function fail(message: string, template?: string): never {
  redirect(`/import?error=${encodeURIComponent(message)}${template ? `&template=${template}` : ""}`);
}

/** Step 1: read the file, guess the mapping, store the raw payload. Nothing is written to the model yet. */
export async function uploadAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const template = templateOf(formData.get("template")) ?? templateOf("rent_roll")!;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) fail("Choose a file to upload.", template.key);
  if (file.size > MAX_BYTES) fail("The file is larger than 6 MB.", template.key);
  const bytes = new Uint8Array(await file.arrayBuffer());

  let sheet: Sheet;
  try {
    sheet = toSheet(await readGrid(file.name, bytes));
  } catch (err) {
    fail(err instanceof UnsupportedFileError ? err.message : "The file could not be read. Check that it is a valid .xlsx, .xls or .csv file.", template.key);
  }
  if (sheet.headers.length === 0 || sheet.rows.length === 0) fail("No table was found in the file: it needs a header row and at least one data row.", template.key);

  const newName = String(formData.get("newProperty") ?? "").trim();
  const chosen = String(formData.get("propertyId") ?? "");
  const type = TYPES.find((x) => x === formData.get("newType")) ?? "office";
  if (template.needsProperty && !newName && !chosen) fail("Choose a property or enter a name for a new one.", template.key);
  const bankAccountId = String(formData.get("bankAccountId") ?? "") || null;
  if (template.needsBankAccount && !bankAccountId) fail("Choose the bank account this statement belongs to.", template.key);

  const batchId = await inOrg(ctx, async (tx) => {
    let propertyId: string | null = chosen || null;
    if (newName) {
      const [p] = await tx.insert(schema.property).values({ orgId: ctx.orgId, name: newName, type }).returning({ id: schema.property.id });
      propertyId = p!.id;
    }
    if (bankAccountId) {
      const [a] = await tx.select({ id: schema.bankAccount.id }).from(schema.bankAccount).where(eq(schema.bankAccount.id, bankAccountId));
      if (!a) throw new Error("Bank account not found");
    }
    if (!newName && chosen) {
      const [p] = await tx.select({ id: schema.property.id }).from(schema.property).where(eq(schema.property.id, chosen));
      if (!p) throw new Error("Property not found");
    }
    // A saved mapping for this template wins over guessing, when its columns still exist.
    const [saved] = await tx.select().from(schema.importMapping).where(and(eq(schema.importMapping.entityType, template.key), eq(schema.importMapping.name, "default")));
    const fromSaved: Mapping = {};
    if (saved) {
      for (const [k, header] of Object.entries(saved.columnMap as Record<string, string>)) {
        const i = sheet.headers.indexOf(header);
        if (i >= 0) fromSaved[k] = i;
      }
    }
    const mapping = Object.keys(fromSaved).length >= 2 ? fromSaved : template.guess(sheet.headers);
    const state: BatchState = { template: template.key, propertyId, bankAccountId, mapping };
    const [b] = await tx
      .insert(schema.importBatch)
      .values({ orgId: ctx.orgId, fileName: file.name.slice(0, 200), entityType: template.key, mapping: state, status: "uploaded", rowCounts: { rows: sheet.rows.length } })
      .returning({ id: schema.importBatch.id });
    await tx.insert(schema.rawPayload).values([
      { orgId: ctx.orgId, importBatchId: b!.id, contentType: "application/vnd.trackr.sheet+json", contentHash: createHash("sha256").update(JSON.stringify(sheet)).digest("hex"), body: JSON.stringify(sheet) },
      { orgId: ctx.orgId, importBatchId: b!.id, externalId: file.name.slice(0, 200), contentType: file.type || "application/octet-stream", contentHash: createHash("sha256").update(bytes).digest("hex"), body: Buffer.from(bytes).toString("base64") },
    ]);
    return b!.id;
  });
  redirect(`/import/${batchId}`);
}

function readMapping(formData: FormData, template: Template, headerCount: number): Mapping {
  const mapping: Mapping = {};
  for (const f of template.fields) {
    const v = formData.get(`map_${f.key}`);
    const i = v == null || v === "" ? Number.NaN : Number(v);
    if (Number.isInteger(i) && i >= 0 && i < headerCount) mapping[f.key] = i;
  }
  return mapping;
}

/** Step 2: save the column mapping and show the validation again. Step 3 (intent=apply): write the valid rows. */
export async function saveMappingAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = String(formData.get("batchId"));
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/import");
  const loaded = await loadBatch(ctx, id);
  if (!loaded || loaded.batch.status === "applied") redirect("/import");
  const { template, sheet, importCtx } = loaded;
  const mapping = readMapping(formData, template, sheet.headers.length);
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.importBatch).set({ mapping: { ...loaded.state, template: template.key, mapping }, status: "validated" }).where(eq(schema.importBatch.id, id));
    if (formData.get("remember") === "on") {
      const columnMap = Object.fromEntries(Object.entries(mapping).map(([k, i]) => [k, sheet.headers[i!]]));
      await tx
        .insert(schema.importMapping)
        .values({ orgId: ctx.orgId, name: "default", entityType: template.key, columnMap })
        .onConflictDoUpdate({ target: [schema.importMapping.orgId, schema.importMapping.entityType, schema.importMapping.name], set: { columnMap } });
    }
  });
  if (formData.get("intent") !== "apply") redirect(`/import/${id}`);

  // Valid rows are written; rows with errors are kept in the error report.
  if (template.missing(mapping).length) redirect(`/import/${id}`);
  const v = template.validate(sheet, mapping, importCtx);
  const asOf = today();
  await inOrg(ctx, async (tx) => {
    const result = await template.apply(tx, { orgId: ctx.orgId, rows: v.rows, asOf, ctx: importCtx });
    if (template.key === "rent_roll") await ensureCharges(tx, ctx.orgId, asOf);
    if (template.key === "bank_statement") await autoConfirm(tx, ctx.orgId);
    const errors = [
      ...v.issues.map((i) => ({ orgId: ctx.orgId, batchId: id, rowNo: i.rowNo, columnName: i.column, code: `${i.severity}:${i.code}`, message: i.message, rawRow: i.raw })),
      ...result.failed.map((f) => ({ orgId: ctx.orgId, batchId: id, rowNo: f.rowNo, columnName: null, code: "error:not_applied", message: f.message, rawRow: null })),
    ];
    for (let i = 0; i < errors.length; i += 500) await tx.insert(schema.importRowError).values(errors.slice(i, i + 500));
    await tx
      .update(schema.importBatch)
      .set({ status: "applied", rowCounts: { rows: sheet.rows.length, valid: v.rows.length, skipped: v.skipped, issues: v.issues.length, ...result, failed: result.failed.length } })
      .where(eq(schema.importBatch.id, id));
  });
  revalidatePath("/", "layout");
  redirect(`/import/${id}?done=1`);
}
