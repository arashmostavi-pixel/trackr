"use server";

import { createHash } from "node:crypto";
import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { applyRentRoll, ensureCharges, FIELDS, type FieldKey, guessMapping, type Mapping, missingRequired, readGrid, type Sheet, toSheet, UnsupportedFileError, validateRows } from "@trackr/importer";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { type BatchState, loadBatch } from "@/lib/import-batch";

const MAX_BYTES = 6 * 1024 * 1024;
const TYPES = schema.propertyType.enumValues;

function fail(message: string): never {
  redirect(`/import?error=${encodeURIComponent(message)}`);
}

/** Step 1: read the file, guess the mapping, store the raw payload. Nothing is written to the model yet. */
export async function uploadAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) fail("Choose a file to upload.");
  if (file.size > MAX_BYTES) fail("The file is larger than 6 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());

  let sheet: Sheet;
  try {
    sheet = toSheet(await readGrid(file.name, bytes));
  } catch (err) {
    fail(err instanceof UnsupportedFileError ? err.message : "The file could not be read. Check that it is a valid .xlsx, .xls or .csv file.");
  }
  if (sheet.headers.length === 0 || sheet.rows.length === 0) fail("No table was found in the file: it needs a header row and at least one data row.");

  const newName = String(formData.get("newProperty") ?? "").trim();
  const chosen = String(formData.get("propertyId") ?? "");
  const type = TYPES.find((x) => x === formData.get("newType")) ?? "office";
  if (!newName && !chosen) fail("Choose a property or enter a name for a new one.");

  const batchId = await inOrg(ctx, async (tx) => {
    let propertyId = chosen;
    if (newName) {
      const [p] = await tx.insert(schema.property).values({ orgId: ctx.orgId, name: newName, type }).returning({ id: schema.property.id });
      propertyId = p!.id;
    } else {
      const [p] = await tx.select({ id: schema.property.id }).from(schema.property).where(eq(schema.property.id, chosen));
      if (!p) throw new Error("Property not found");
    }
    // A saved mapping for this template wins over guessing, when its columns still exist.
    const [saved] = await tx.select().from(schema.importMapping).where(and(eq(schema.importMapping.entityType, "rent_roll"), eq(schema.importMapping.name, "default")));
    const fromSaved: Mapping = {};
    if (saved) {
      for (const [k, header] of Object.entries(saved.columnMap as Record<string, string>)) {
        const i = sheet.headers.indexOf(header);
        if (i >= 0) fromSaved[k as FieldKey] = i;
      }
    }
    const mapping = Object.keys(fromSaved).length >= 3 ? fromSaved : guessMapping(sheet.headers);
    const state: BatchState = { propertyId, mapping };
    const [b] = await tx
      .insert(schema.importBatch)
      .values({ orgId: ctx.orgId, fileName: file.name.slice(0, 200), entityType: "rent_roll", mapping: state, status: "uploaded", rowCounts: { rows: sheet.rows.length } })
      .returning({ id: schema.importBatch.id });
    await tx.insert(schema.rawPayload).values([
      { orgId: ctx.orgId, importBatchId: b!.id, contentType: "application/vnd.trackr.sheet+json", contentHash: createHash("sha256").update(JSON.stringify(sheet)).digest("hex"), body: JSON.stringify(sheet) },
      { orgId: ctx.orgId, importBatchId: b!.id, externalId: file.name.slice(0, 200), contentType: file.type || "application/octet-stream", contentHash: createHash("sha256").update(bytes).digest("hex"), body: Buffer.from(bytes).toString("base64") },
    ]);
    return b!.id;
  });
  redirect(`/import/${batchId}`);
}

function readMapping(formData: FormData, headerCount: number): Mapping {
  const mapping: Mapping = {};
  for (const f of FIELDS) {
    const v = formData.get(`map_${f.key}`);
    const i = v == null || v === "" ? Number.NaN : Number(v);
    if (Number.isInteger(i) && i >= 0 && i < headerCount) mapping[f.key] = i;
  }
  return mapping;
}

/** Step 2: save the column mapping and show the validation again. */
export async function saveMappingAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = String(formData.get("batchId"));
  const loaded = await loadBatch(ctx, id);
  if (!loaded || loaded.batch.status === "applied") redirect("/import");
  const mapping = readMapping(formData, loaded.sheet.headers.length);
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.importBatch).set({ mapping: { ...loaded.state, mapping }, status: "validated" }).where(eq(schema.importBatch.id, id));
    if (formData.get("remember") === "on") {
      const columnMap = Object.fromEntries(Object.entries(mapping).map(([k, i]) => [k, loaded.sheet.headers[i!]]));
      await tx
        .insert(schema.importMapping)
        .values({ orgId: ctx.orgId, name: "default", entityType: "rent_roll", columnMap })
        .onConflictDoUpdate({ target: [schema.importMapping.orgId, schema.importMapping.entityType, schema.importMapping.name], set: { columnMap } });
    }
  });
  if (formData.get("intent") !== "apply") redirect(`/import/${id}`);

  // Step 3: apply. Valid rows are written; rows with errors are kept in the error report.
  if (missingRequired(mapping).length) redirect(`/import/${id}`);
  const v = validateRows(loaded.sheet, mapping, { defaultCurrency: ctx.currency });
  const asOf = today();
  await inOrg(ctx, async (tx) => {
    const result = await applyRentRoll(tx, { orgId: ctx.orgId, propertyId: loaded.state.propertyId, rows: v.rows, asOf, batchId: id });
    await ensureCharges(tx, ctx.orgId, asOf);
    const errors = [
      ...v.issues.map((i) => ({ orgId: ctx.orgId, batchId: id, rowNo: i.rowNo, columnName: i.column, code: `${i.severity}:${i.code}`, message: i.message, rawRow: i.raw })),
      ...result.failed.map((f) => ({ orgId: ctx.orgId, batchId: id, rowNo: f.rowNo, columnName: null, code: "error:not_applied", message: f.message, rawRow: null })),
    ];
    for (let i = 0; i < errors.length; i += 500) await tx.insert(schema.importRowError).values(errors.slice(i, i + 500));
    await tx
      .update(schema.importBatch)
      .set({ status: "applied", rowCounts: { rows: loaded.sheet.rows.length, valid: v.rows.length, skipped: v.skipped, issues: v.issues.length, ...result, failed: result.failed.length } })
      .where(eq(schema.importBatch.id, id));
  });
  revalidatePath("/", "layout");
  redirect(`/import/${id}?done=1`);
}
