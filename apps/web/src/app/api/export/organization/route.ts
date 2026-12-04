import { isNull } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { inOrg, requireCtx } from "@/lib/context";
import { ENTITIES } from "@/lib/entities";

/** Data portability (GDPR): everything the organization entered, as one JSON file. Owners and asset managers only. */
export async function GET() {
  const ctx = await requireCtx();
  if (!ctx.canAdmin) return new Response("Forbidden", { status: 403 });
  const out: Record<string, unknown> = { organization: ctx.orgName, exportedAt: new Date().toISOString(), exportedBy: ctx.email };
  await inOrg(ctx, async (tx) => {
    for (const e of ENTITIES) {
      const deletedAt = (e.table as unknown as Record<string, AnyPgColumn>).deletedAt!;
      out[e.key] = await tx.select().from(e.table).where(isNull(deletedAt)).limit(200_000);
    }
  });
  return new Response(JSON.stringify(out), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="trackr-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
}
