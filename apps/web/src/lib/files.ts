import { schema, type Tx } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export type EntityType = "loan" | "property" | "lease" | "bank_account" | "sale";
export type FileKind = "contract" | "amendment" | "schedule" | "statement" | "other";
export const FILE_KINDS: FileKind[] = ["contract", "amendment", "schedule", "statement", "other"];

const ALLOWED: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  txt: "text/plain",
};
export const ACCEPT = Object.keys(ALLOWED).map((e) => `.${e}`).join(",");

/** Checks a file from a form and returns why it cannot be stored, or null. */
export function fileProblem(f: File | null): string | null {
  if (!f || f.size === 0) return "Choose a file first.";
  if (f.size > MAX_FILE_BYTES) return "The file is larger than 15 MB.";
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED[ext]) return "Use a PDF, Word, Excel, CSV or image file.";
  return null;
}

/** Stores a file in the organization's database rows (encrypted at rest with the database). */
export async function storeFile(tx: Tx, orgId: string, entityType: EntityType, entityId: string, f: File, kind: FileKind, note: string | null) {
  const data = Buffer.from(await f.arrayBuffer());
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  const [blob] = await tx.insert(schema.fileBlob).values({ orgId, data }).returning({ id: schema.fileBlob.id });
  const [att] = await tx
    .insert(schema.attachment)
    .values({
      orgId, entityType, entityId, kind, note,
      fileName: f.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200),
      contentType: ALLOWED[ext] ?? "application/octet-stream",
      sizeBytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      blobId: blob!.id,
    })
    .returning();
  return att!;
}

export async function listFiles(tx: Tx, entityType: EntityType, entityId: string) {
  return tx
    .select()
    .from(schema.attachment)
    .where(and(eq(schema.attachment.entityType, entityType), eq(schema.attachment.entityId, entityId), isNull(schema.attachment.deletedAt)))
    .orderBy(schema.attachment.createdAt);
}

export const sizeLabel = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
