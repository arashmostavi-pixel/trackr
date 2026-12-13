import { computeKpis, type Kpis, METRICS, pnlSeries, RULES, runInsights, unitViews } from "@trackr/domain";
import ExcelJS from "exceljs";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset, getRuleConfigs } from "@/lib/data";
import { describeFinding } from "@/lib/findings";

const MONEY = '#,##0;[Red]-#,##0';
const PCT = "0.0%";
const FMT: Record<string, string> = { money: MONEY, pct: PCT, years: "0.0", ratio: '0.00"x"', days: "0", moneyPerSqm: "#,##0.0", sqm: "#,##0", count: "0" };

function header(ws: ExcelJS.Worksheet) {
  const row = ws.getRow(1);
  row.font = { bold: true };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF2F7" } };
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

/** The dashboard as a workbook: summary with definitions, properties, rent roll, P&L, cash flow, insights. */
export async function GET(req: Request) {
  const ctx = await requireCtx();
  const url = new URL(req.url);
  const period = readPeriod(Object.fromEntries(url.searchParams));
  const propertyId = url.searchParams.get("property");
  const [ds, dash, configs] = await Promise.all([getDataset(ctx.orgId, ctx.userId, period.asOf), getDashboard(ctx.orgId, ctx.userId, period.asOf), getRuleConfigs(ctx.orgId, ctx.userId)]);
  const property = propertyId ? ds.properties.find((p) => p.id === propertyId) : null;
  if (propertyId && !property) return new Response("Not found", { status: 404 });
  const scope = property ? new Set([property.id]) : new Set(ds.properties.map((p) => p.id));
  const k: Kpis = property ? computeKpis(ds, scope) : dash.portfolio;
  const L = ctx.locale;
  const names = new Map(ds.properties.map((p) => [p.id, p.name]));

  const wb = new ExcelJS.Workbook();
  wb.creator = "Trackr";
  wb.created = new Date();

  const sum = wb.addWorksheet("Summary");
  sum.columns = [{ header: "Metric", width: 30 }, { header: `Value (${dash.currency})`, width: 18 }, { header: "Definition", width: 110 }];
  header(sum);
  sum.addRow([ctx.orgName + (property ? ` · ${property.name}` : ""), null, `As of ${period.asOf}`]);
  for (const def of METRICS) {
    const raw = def.key === "arrears" ? k.arrears.total : (k as unknown as Record<string, unknown>)[def.key];
    if (typeof raw !== "number" && raw !== null) continue;
    const r = sum.addRow([def.name[L], raw, def.definition[L]]);
    r.getCell(2).numFmt = FMT[def.format] ?? "0.00";
  }

  if (!property) {
    const ws = wb.addWorksheet("Properties");
    ws.columns = [
      { header: "Property", width: 30 }, { header: "Type", width: 14 }, { header: "Value", width: 16, style: { numFmt: MONEY } }, { header: "Lettable sqm", width: 13, style: { numFmt: "#,##0" } },
      { header: "Occupancy", width: 12, style: { numFmt: PCT } }, { header: "Passing rent", width: 16, style: { numFmt: MONEY } }, { header: "NOI 12m", width: 16, style: { numFmt: MONEY } },
      { header: "Net yield", width: 11, style: { numFmt: "0.00%" } }, { header: "WAULT, years", width: 12, style: { numFmt: "0.0" } }, { header: "Arrears", width: 14, style: { numFmt: MONEY } },
    ];
    header(ws);
    for (const p of dash.properties) ws.addRow([p.name, p.type, p.kpis.gav, p.kpis.lettableGla, p.kpis.occPhysical, p.kpis.passingRent, p.kpis.noiTtm, p.kpis.netYield, p.kpis.waultExpiry, p.kpis.arrears.total]);
  }

  const rr = wb.addWorksheet("Rent roll");
  rr.columns = [
    { header: "Property", width: 28 }, { header: "Floor", width: 14 }, { header: "Unit", width: 12 }, { header: "Status", width: 14 }, { header: "Tenant", width: 32 },
    { header: "Area sqm", width: 11, style: { numFmt: "#,##0.0" } }, { header: "Rent / month", width: 14, style: { numFmt: MONEY } }, { header: "Rent / sqm", width: 11, style: { numFmt: "0.00" } },
    { header: "ERV / sqm", width: 11, style: { numFmt: "0.00" } }, { header: "vs ERV", width: 9, style: { numFmt: "0%" } }, { header: "Service charge", width: 14, style: { numFmt: MONEY } },
    { header: "Lease start", width: 12 }, { header: "Lease end", width: 12 }, { header: "Break", width: 12 }, { header: "Arrears", width: 12, style: { numFmt: MONEY } },
  ];
  header(rr);
  for (const u of unitViews(ds, scope)) {
    rr.addRow([names.get(u.propertyId), u.floorLabel, u.code, u.status, u.lease?.tenantName ?? null, u.gla, u.lease?.passingRent ?? null, u.rentPerSqm, u.ervPerSqm, u.ervGapPct, u.lease?.serviceCharge ?? null, u.lease?.start ?? null, u.lease?.end ?? null, u.lease?.breakDate ?? null, u.arrears || null]);
  }

  const pl = wb.addWorksheet("P&L 36 months");
  pl.columns = [{ header: "Month", width: 10 }, ...["Rent", "Service charges", "Other income", "OPEX", "NOI", "Budget NOI"].map((h) => ({ header: h, width: 16, style: { numFmt: MONEY } }))];
  header(pl);
  for (const m of pnlSeries(ds, scope)) pl.addRow([m.month, m.rent, m.serviceCharge, m.otherIncome, -m.opex, m.noi, m.budgetNoi]);

  if (!property) {
    const cf = wb.addWorksheet("Cash flow 12 months");
    cf.columns = [{ header: "Month", width: 10 }, ...["Rent", "Service charges", "OPEX", "Debt service", "CAPEX", "Net"].map((h) => ({ header: h, width: 16, style: { numFmt: MONEY } }))];
    header(cf);
    for (const c of dash.cashFlow) cf.addRow([c.month, c.rent, c.serviceCharge, -c.opex, -c.debtService, -c.capex, c.net]);
  }

  const ins = wb.addWorksheet("Insights");
  ins.columns = [{ header: "Class", width: 13 }, { header: "Rule", width: 34 }, { header: "Property", width: 28 }, { header: "Subject", width: 34 }, { header: "Impact / year", width: 16, style: { numFmt: MONEY } }, { header: "Detected", width: 110 }];
  header(ins);
  for (const f of runInsights(ds, configs, dash)) {
    if (property && f.propertyId !== property.id) continue;
    ins.addRow([f.impactClass, RULES.find((r) => r.key === f.ruleKey)?.title[L], f.propertyId ? names.get(f.propertyId) : null, f.subject, f.impactPerYear, describeFinding(f, L, dash.currency)]);
  }

  const buf = await wb.xlsx.writeBuffer();
  const file = `trackr-${(property?.name ?? "portfolio").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${period.asOf}.xlsx`;
  return new Response(buf as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${file}"`,
      "cache-control": "no-store",
    },
  });
}
