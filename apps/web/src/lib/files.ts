import { schema, type Tx } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export type EntityType = "loan" | "property" | "lease" | "bank_account" | "sale" | "expense";
export type FileKind = "contract" | "amendment" | "schedule" | "statement" | "photo" | "invoice" | "other";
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
  webp: "image/webp",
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

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const PHOTO_ACCEPT = ".jpg,.jpeg,.png,.webp";

/** Checks a photo from a form and returns why it cannot be stored, or null. */
export function photoProblem(f: File | null): string | null {
  if (!f || f.size === 0) return "Choose a photo first.";
  if (f.size > MAX_PHOTO_BYTES) return "The photo is larger than 10 MB.";
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  if (!["jpg", "jpeg", "png", "webp"].includes(ext)) return "Use a JPG, PNG or WebP photo.";
  return null;
}

/**
 * Removes the hidden notes a camera writes into a JPEG (Exif with GPS position and device, IPTC, comments),
 * so a photo never reveals where or with what it was taken. The picture itself is untouched.
 */
export function stripJpegMetadata(data: Buffer): Buffer {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return data;
  const keep: Buffer[] = [data.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= data.length && data[pos] === 0xff) {
    const marker = data[pos + 1]!;
    if (marker === 0xda) break; // start of the picture data: keep everything from here
    const len = data.readUInt16BE(pos + 2);
    if (len < 2 || pos + 2 + len > data.length) return data;
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) keep.push(data.subarray(pos, pos + 2 + len));
    pos += 2 + len;
  }
  keep.push(data.subarray(pos));
  return Buffer.concat(keep);
}

/** Stores a file in the organization's database rows (encrypted at rest with the database). */
export async function storeFile(tx: Tx, orgId: string, entityType: EntityType, entityId: string, f: File, kind: FileKind, note: string | null) {
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  const raw = Buffer.from(await f.arrayBuffer());
  const data = kind === "photo" && (ext === "jpg" || ext === "jpeg") ? stripJpegMetadata(raw) : raw;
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
