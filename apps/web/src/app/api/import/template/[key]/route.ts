import { KIND_HINT, templateOf } from "@trackr/importer";
import ExcelJS from "exceljs";
import { requireCtx } from "@/lib/context";

/** A blank workbook for one import type: the headers the importer recognises, an example row, and instructions. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const ctx = await requireCtx();
  const template = templateOf((await params).key);
  if (!template) return new Response("Not found", { status: 404 });
  const L = ctx.locale;
  const fields = template.fields.filter((f) => !(template.key === "rent_roll" && (f.key === "period" || f.key === "comment")));

  const wb = new ExcelJS.Workbook();
  wb.creator = "Trackr";
  const ws = wb.addWorksheet(template.label[L].slice(0, 31));
  ws.columns = fields.map((f) => ({ header: f.label.ro, width: Math.max(14, f.label.ro.length + 4) }));
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF2F7" } };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.addRow(fields.map((f) => f.example ?? (template.key === "rent_roll" ? RENT_EXAMPLE[f.key] ?? null : null)));
  fields.forEach((f, i) => {
    if (f.required) ws.getRow(1).getCell(i + 1).font = { bold: true, color: { argb: "FFB42318" } };
  });

  const help = wb.addWorksheet(L === "ro" ? "Instrucțiuni" : "Instructions");
  help.columns = [{ header: L === "ro" ? "Coloană" : "Column", width: 30 }, { header: L === "ro" ? "Obligatorie" : "Required", width: 12 }, { header: L === "ro" ? "Ce conține" : "What goes in it", width: 100 }];
  help.getRow(1).font = { bold: true };
  help.addRow([template.label[L], null, template.description[L]]).font = { italic: true };
  for (const f of fields) {
    const values = f.options ? ` (${Object.keys(f.options).join(", ")})` : "";
    help.addRow([f.label.ro, f.required ? (L === "ro" ? "da" : "yes") : "", `${f.hint?.[L] ?? KIND_HINT[f.kind ?? "text"][L]}${values}`]);
  }
  help.addRow([]);
  help.addRow([L === "ro" ? "Șterge rândul de exemplu înainte de import." : "Delete the example row before importing.", null, L === "ro" ? "Numele coloanelor pot fi și în engleză; le poți asocia manual la import. Reimportul aceluiași fișier nu dublează nimic." : "Column names may also be in English, and you can map them by hand on import. Importing the same file again duplicates nothing."]);

  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="trackr-template-${template.key}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}

const RENT_EXAMPLE: Record<string, string | number> = {
  tenantName: "Exemplu Comerț SRL", taxId: "RO123456", unitCode: "P.01", area: 120, rent: 2400, serviceCharge: 360,
  start: "01.01.2026", end: "31.12.2030", currency: "EUR", vatPct: "21%",
};
