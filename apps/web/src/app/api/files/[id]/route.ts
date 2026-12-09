import { schema } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import { inOrg, requireCtx } from "@/lib/context";

/** Downloads an attached file. Row-level security limits it to the signed-in user's organization. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const found = await inOrg(ctx, async (tx) => {
    const [a] = await tx.select().from(schema.attachment).where(and(eq(schema.attachment.id, id), isNull(schema.attachment.deletedAt)));
    if (!a) return null;
    const [b] = await tx.select().from(schema.fileBlob).where(eq(schema.fileBlob.id, a.blobId));
    return b ? { a, data: b.data } : null;
  });
  if (!found) return new Response("Not found", { status: 404 });
  const inline = found.a.contentType === "application/pdf" || found.a.contentType.startsWith("image/");
  return new Response(new Uint8Array(found.data), {
    headers: {
      "Content-Type": found.a.contentType,
      "Content-Length": String(found.data.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(found.a.fileName)}`,
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "sandbox",
    },
  });
}
