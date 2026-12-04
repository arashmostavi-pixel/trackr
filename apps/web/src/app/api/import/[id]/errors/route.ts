import { issuesToCsv, validateRows } from "@trackr/importer";
import { loadBatch } from "@/lib/import-batch";
import { requireCtx } from "@/lib/context";

/** The error report for an import: every row that could not be read, with the reason. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const loaded = await loadBatch(ctx, id);
  if (!loaded) return new Response("Not found", { status: 404 });
  const v = validateRows(loaded.sheet, loaded.state.mapping, { defaultCurrency: ctx.currency });
  return new Response(issuesToCsv(v.issues), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="import-errors-${id.slice(0, 8)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
