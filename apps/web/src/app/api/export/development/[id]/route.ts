import ExcelJS from "exceljs";
import { requireCtx } from "@/lib/context";
import { loadProject } from "@/lib/development";
import { stageLabel, typeName } from "@/lib/sale-labels";

/** The development's price list as Excel, in the same columns the import reads back. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const data = await loadProject(ctx, id);
  if (!data) return new Response("Not found", { status: 404 });
  const ro = ctx.locale === "ro";
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(ro ? "Lista de preturi" : "Price list");
  ws.columns = [
    { header: ro ? "Unitate" : "Unit", key: "unit", width: 12 },
    { header: ro ? "Tip" : "Type", key: "type", width: 16 },
    { header: ro ? "Bloc" : "Building", key: "building", width: 9 },
    { header: ro ? "Etaj" : "Floor", key: "floor", width: 7 },
    { header: ro ? "Nr camere" : "Rooms", key: "rooms", width: 9 },
    { header: ro ? "Suprafata utila" : "Usable area", key: "area", width: 13, style: { numFmt: "#,##0.00" } },
    { header: ro ? "Balcon" : "Balcony", key: "outdoor", width: 10, style: { numFmt: "#,##0.00" } },
    { header: ro ? "Pret lista" : "List price", key: "list", width: 14, style: { numFmt: "#,##0" } },
    { header: ro ? "Pret pe mp" : "Price per sqm", key: "perSqm", width: 12, style: { numFmt: "#,##0" } },
    { header: ro ? "Valuta" : "Currency", key: "currency", width: 8 },
    { header: ro ? "Cota TVA" : "VAT %", key: "vat", width: 9 },
    { header: "Status", key: "status", width: 16 },
    { header: ro ? "Cumparator" : "Buyer", key: "buyer", width: 22 },
    { header: ro ? "Pret vanzare" : "Sale price", key: "agreed", width: 14, style: { numFmt: "#,##0" } },
  ];
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  for (const s of data.sales) {
    const area = s.areaSqm == null ? null : Number(s.areaSqm);
    ws.addRow({
      unit: s.unitLabel, type: typeName(ctx.locale, s.unitType), building: s.building, floor: s.floor, rooms: s.rooms, area, outdoor: s.outdoorSqm == null ? null : Number(s.outdoorSqm),
      list: Number(s.listPrice), perSqm: area ? Math.round(Number(s.listPrice) / area) : null, currency: s.currency, vat: s.vatPct == null ? null : Number(s.vatPct),
      status: stageLabel(ctx.locale, s.stage), buyer: s.buyerName, agreed: s.agreedPrice == null ? null : Number(s.agreedPrice),
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  const name = `${data.project.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "price-list"} ${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new Response(new Uint8Array(buf as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
