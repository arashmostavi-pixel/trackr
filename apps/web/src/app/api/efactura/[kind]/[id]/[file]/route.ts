import { schema } from "@trackr/db";
import { pdfAtAnaf } from "@trackr/domain/anaf";
import { buildUbl } from "@trackr/domain/efactura";
import { documentFor, readBlob } from "@trackr/domain/efactura-jobs";
import { eq } from "drizzle-orm";
import { inOrg, requireCtx } from "@/lib/context";

/**
 * Files of an e-Factura invoice: the XML, ANAF's signed answer (ZIP) and a PDF rendered by ANAF's
 * own service. Row-level security limits every read to the signed-in user's organization.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string; id: string; file: string }> }) {
  const ctx = await requireCtx();
  const { kind, id, file } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["issued", "received"].includes(kind) || !["xml", "zip", "pdf"].includes(file)) return new Response("Not found", { status: 404 });
  const out = await inOrg(ctx, async (tx) => {
    let name = "factura";
    let xml: string | null = null;
    let zipId: string | null = null;
    if (kind === "issued") {
      const doc = await documentFor(tx, id);
      if (!doc) return null;
      name = doc.row.number ?? "ciorna";
      xml = doc.row.xmlBlobId ? (await readBlob(tx, doc.row.xmlBlobId))!.toString("utf8") : buildUbl(doc.inv);
      zipId = doc.row.signedBlobId;
    } else {
      const [r] = await tx.select().from(schema.einvoiceReceived).where(eq(schema.einvoiceReceived.id, id));
      if (!r) return null;
      name = `${r.supplierName ?? r.supplierCui ?? "furnizor"}-${r.number ?? r.messageId}`;
      xml = r.xmlBlobId ? (await readBlob(tx, r.xmlBlobId))!.toString("utf8") : null;
      zipId = r.signedBlobId;
    }
    if (file === "zip") return zipId ? { name: `${name}.zip`, type: "application/zip", data: (await readBlob(tx, zipId))! } : null;
    if (!xml) return null;
    if (file === "xml") return { name: `${name}.xml`, type: "application/xml", data: Buffer.from(xml, "utf8") };
    const pdf = await pdfAtAnaf(xml, "FACT1", { tx, orgId: ctx.orgId }).catch(() => null);
    return pdf ? { name: `${name}.pdf`, type: "application/pdf", data: pdf } : { error: true as const };
  });
  if (!out) return new Response("Not found", { status: 404 });
  if ("error" in out) return new Response("ANAF could not render this invoice as PDF right now. Download the XML instead.", { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const safe = out.name.replace(/[^\w.-]+/g, "_");
  return new Response(new Uint8Array(out.data), {
    headers: {
      "Content-Type": out.type,
      "Content-Length": String(out.data.length),
      "Content-Disposition": `${out.type === "application/pdf" ? "inline" : "attachment"}; filename="${safe}"`,
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "sandbox",
    },
  });
}
