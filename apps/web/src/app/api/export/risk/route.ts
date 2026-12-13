import {
  actionPlan,
  type PlanItem,
  RISK_TAB_INDICATORS,
  riskProfile,
  riskTabMatrix,
  stressTest,
  thresholdOf,
  unitRiskList,
} from "@trackr/domain";
import ExcelJS from "exceljs";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { riskParams } from "@/lib/risk-params";
import { getRiskSettings } from "@/lib/risk-store";
import { gradeLabel, PLAN_KIND, signalWord, STAGES, STATUS_WORD, targetText } from "@/components/risk-view";

const MONEY = "#,##0;[Red]-#,##0";
const PCT = "0.0%";
const FMT: Record<string, string> = { pct: PCT, ratio: '0.00"x"', years: "0.0", months: "0.0", money: MONEY };

function header(ws: ExcelJS.Worksheet) {
  const row = ws.getRow(1);
  row.font = { bold: true };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF2F7" } };
  row.alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
}
const FILL = { bad: "FFF6D5D3", warn: "FFF7EBCB", good: "FFDDEFE2" } as const;
function tint(cell: ExcelJS.Cell, level: string) {
  const c = FILL[level as keyof typeof FILL];
  if (c) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c } };
}

/**
 * The Risks tab as a workbook, for the portfolio or one property: signals against their targets
 * and limits, the action plan, the expected loss lease by lease with the assumptions used,
 * properties, loans, tenants, units, the stress test and the assumptions themselves.
 */
export async function GET(req: Request) {
  const ctx = await requireCtx();
  const url = new URL(req.url);
  const sp = Object.fromEntries(url.searchParams);
  const period = readPeriod(sp);
  const rp = riskParams(sp);
  const propertyId = url.searchParams.get("property");
  const [ds, dash, settings] = await Promise.all([getDataset(ctx.orgId, ctx.userId, period.asOf), getDashboard(ctx.orgId, ctx.userId, period.asOf), getRiskSettings(ctx)]);
  const property = propertyId ? ds.properties.find((p) => p.id === propertyId) : null;
  if (propertyId && !property) return new Response("Not found", { status: 404 });
  const scope = property ? new Set([property.id]) : undefined;
  const kpis = property ? dash.properties.find((p) => p.id === property.id)?.kpis : dash.portfolio;
  const profile = riskProfile(ds, scope, { refi: rp.refi, kpis, settings });
  const plan = actionPlan(ds, profile, scope);
  const stress = stressTest(ds, scope, rp.stress);
  const L = ctx.locale;
  const ro = L === "ro";
  const t = (en: string, roText: string) => (ro ? roText : en);
  const cur = profile.currency;
  const names = new Map(ds.properties.map((p) => [p.id, p.name]));
  const groupName: Record<string, string> = { office: t("Offices", "Birouri"), retail: t("Retail", "Comercial"), industrial: t("Industrial", "Industrial"), residential: t("Residential", "Rezidențial"), other: t("Other", "Altele") };

  const wb = new ExcelJS.Workbook();
  wb.creator = "Trackr";
  wb.created = new Date();

  // Summary
  const sum = wb.addWorksheet(t("Summary", "Rezumat"));
  sum.columns = [
    { header: t("Signal", "Indicator"), width: 34 }, { header: t("Value", "Valoare"), width: 14 }, { header: t("Target or limit", "Țintă sau limită"), width: 30 },
    { header: t("Kind", "Tip"), width: 12 }, { header: t("State", "Stare"), width: 18 }, { header: t("Rule", "Regulă"), width: 80 }, { header: t("Why it matters", "De ce contează"), width: 80 },
  ];
  header(sum);
  sum.addRow([`${ctx.orgName}${property ? `, ${property.name}` : ""}`, null, `${t("As of", "La data de")} ${profile.asOf}`, null, null, `${t("Amounts in", "Sume în")} ${cur}`]).font = { bold: true };
  const e = profile.income.expected;
  for (const [label, v] of [
    [t("Expected rent loss, next 12 months", "Pierdere de chirie așteptată, 12 luni"), e.total],
    [t("  from months empty after tenants leave", "  din luni libere după plecări"), e.void],
    [t("  from letting fees and rent-free months", "  din comisioane și luni gratuite"), e.letting],
    [t("  from tenants failing", "  din chiriași în dificultate"), e.credit],
    [t("Contracted rent a year", "Chirie contractată pe an"), profile.income.contractedAnnual],
  ] as const) sum.addRow([label, v]).getCell(2).numFmt = MONEY;
  sum.addRow([]);
  for (const i of RISK_TAB_INDICATORS) {
    const lv = profile.levels[i.key];
    const r = sum.addRow([i.name[L], profile.values[i.key], targetText(i, profile, L), i.kind === "limit" ? t("Lender limit", "Limită") : t("Your target", "Țintă"), signalWord(i, lv, L), i.rule[L], i.why[L]]);
    r.getCell(2).numFmt = FMT[i.format] ?? "0.00";
    tint(r.getCell(5), lv);
  }

  // Action plan
  const ap = wb.addWorksheet(t("Action plan", "Plan de acțiune"));
  ap.columns = [
    { header: t("Status", "Stare"), width: 18 }, { header: t("Act by", "Acționează din"), width: 13 }, { header: t("Date of the event", "Data evenimentului"), width: 13 },
    { header: t("Area", "Domeniu"), width: 12 }, { header: t("Item", "Punct"), width: 30 }, { header: t("Property", "Proprietate"), width: 26 },
    { header: t("What is happening", "Ce se întâmplă"), width: 70 }, { header: t("Next step", "Pasul următor"), width: 80 },
    { header: t("Money", "Bani"), width: 14, style: { numFmt: MONEY } }, { header: t("Money is", "Suma este"), width: 18 }, { header: t("Renewal stage", "Stadiul reînnoirii"), width: 16 },
  ];
  header(ap);
  const kindWord: Record<PlanItem["impactKind"], string> = { expected: t("expected cost", "cost așteptat"), at_stake: t("at stake", "în joc"), per_year: t("a year", "pe an"), per_month: t("a month", "pe lună") };
  for (const w of plan) {
    const r = ap.addRow([
      STATUS_WORD[w.status][L], w.actBy, w.eventDate, PLAN_KIND[w.kind][L], w.kind === "data" ? t("Data to fill in", "Date de completat") : w.title, w.propertyName,
      w.situation[L], w.next[L], w.impact || null, w.impact ? kindWord[w.impactKind] : null, w.stage ? STAGES.find((s) => s.key === w.stage)?.[L] : null,
    ]);
    r.alignment = { vertical: "top", wrapText: true };
    tint(r.getCell(1), w.severity);
  }
  ap.autoFilter = { from: "A1", to: "K1" };

  // Expected loss, lease by lease
  const el = wb.addWorksheet(t("Expected loss", "Pierdere așteptată"));
  el.columns = [
    { header: t("Property", "Proprietate"), width: 26 }, { header: t("Tenant", "Chiriaș"), width: 30 }, { header: t("Space type", "Tip spațiu"), width: 12 },
    { header: t("Next event", "Următorul eveniment"), width: 11 }, { header: t("Date", "Data"), width: 12 }, { header: t("Months to it", "Luni până la el"), width: 10, style: { numFmt: "0.0" } },
    { header: t("Rent a month", "Chirie pe lună"), width: 13, style: { numFmt: MONEY } }, { header: t("Market rent a month", "Chirie de piață pe lună"), width: 13, style: { numFmt: MONEY } },
    { header: t("Security", "Garanții"), width: 13, style: { numFmt: MONEY } }, { header: t("Renewal stage", "Stadiul reînnoirii"), width: 15 },
    { header: t("Base chance of staying", "Șansa de bază"), width: 11, style: { numFmt: "0%" } }, { header: t("Chance used", "Șansa folosită"), width: 11, style: { numFmt: "0%" } },
    { header: t("Months empty if it leaves", "Luni libere la plecare"), width: 11 }, { header: t("Credit grade", "Notă de credit"), width: 16 }, { header: t("Default rate a year", "Rată de neplată pe an"), width: 11, style: { numFmt: "0.0%" } },
    { header: t("Expected: empty months", "Așteptat: luni libere"), width: 14, style: { numFmt: MONEY } }, { header: t("Expected: letting", "Așteptat: reînchiriere"), width: 14, style: { numFmt: MONEY } },
    { header: t("Expected: tenant failing", "Așteptat: neplată"), width: 14, style: { numFmt: MONEY } }, { header: t("Expected total, 12 months", "Total așteptat, 12 luni"), width: 15, style: { numFmt: MONEY } },
    { header: t("Talks from", "Discuții din"), width: 12 },
  ];
  header(el);
  for (const o of [...profile.income.outlooks].sort((a, b) => b.total - a.total)) {
    el.addRow([
      names.get(o.propertyId), o.tenantName, groupName[o.group] ?? o.group, o.event === "break" ? t("break", "reziliere") : t("expiry", "expirare"), o.eventDate, Math.max(0, o.monthsTo),
      o.rentMonth, o.marketMonth, o.security, STAGES.find((s) => s.key === (o.stage ?? "none"))?.[L], o.baseChance, o.chance, o.downtime,
      gradeLabel(o.grade, L), o.pd, o.voidLoss, o.lettingCost, o.creditLoss, o.total, o.talkBy,
    ]);
  }
  const tr = el.addRow([t("Total", "Total")]);
  tr.font = { bold: true };
  const last = el.rowCount - 1;
  for (const col of ["P", "Q", "R", "S"]) { const c = el.getCell(`${col}${tr.number}`); c.value = { formula: `SUM(${col}2:${col}${last})` }; c.numFmt = MONEY; }

  // Properties (portfolio only)
  if (!property) {
    const rows = riskTabMatrix(ds, dash, rp.refi, undefined, settings);
    const cols = RISK_TAB_INDICATORS.filter((i) => i.heat);
    const pr = wb.addWorksheet(t("Properties", "Proprietăți"));
    pr.columns = [{ header: t("Property", "Proprietate"), width: 28 }, { header: t("Type", "Tip"), width: 12 }, { header: t("Value", "Valoare"), width: 15, style: { numFmt: MONEY } },
      ...cols.map((c) => ({ header: c.name[L], width: 14 }))];
    header(pr);
    for (const r of rows) {
      const row = pr.addRow([r.name, r.type, r.value, ...cols.map((c) => r.values[c.key])]);
      cols.forEach((c, j) => { const cell = row.getCell(4 + j); cell.numFmt = FMT[c.format] ?? "0.00"; tint(cell, r.levels[c.key]); if (r.levels[c.key] !== "good" && r.levels[c.key] !== "na") cell.note = signalWord(c, r.levels[c.key], L); });
    }
  }

  // Loans
  const ln = wb.addWorksheet(t("Loans", "Credite"));
  ln.columns = [
    { header: t("Loan", "Credit"), width: 28 }, { header: t("Lender", "Creditor"), width: 20 }, { header: t("Currency", "Monedă"), width: 9 }, { header: t("Ends", "Scadență"), width: 12 },
    { header: t("Months left", "Luni rămase"), width: 10, style: { numFmt: "0" } }, { header: t("Balance", "Sold"), width: 15, style: { numFmt: MONEY } }, { header: t("Due at the end", "Scadent la final"), width: 15, style: { numFmt: MONEY } },
    { header: "LTV", width: 9, style: { numFmt: PCT } }, { header: "ICR", width: 9, style: { numFmt: '0.00"x"' } }, { header: "DSCR", width: 9, style: { numFmt: '0.00"x"' } }, { header: t("Debt yield", "Randament datorie"), width: 10, style: { numFmt: PCT } },
    { header: t("Rate type", "Tip dobândă"), width: 10 }, { header: t("Hedged", "Acoperit"), width: 9, style: { numFmt: "0%" } }, { header: t("Hedge ends", "Acoperire până la"), width: 12 },
    { header: t("Largest new loan", "Cel mai mare credit nou"), width: 15, style: { numFmt: MONEY } }, { header: t("Equity needed", "Capital necesar"), width: 15, style: { numFmt: MONEY } }, { header: t("Set by", "Limitat de"), width: 10 },
  ];
  header(ln);
  for (const l of profile.debt.loans) {
    const r = ln.addRow([l.name, l.lender, l.currency, l.maturity, Math.max(0, l.monthsLeft), l.balance, l.atMaturity, l.ltv, l.icr, l.dscr, l.debtYield, l.rateType, l.hedgedShare, l.hedgeEndsOn, l.maxNewLoan, l.equityNeeded || null, l.binding]);
    if (l.equityNeeded > 0) tint(r.getCell(16), l.monthsLeft <= 12 ? "bad" : "warn");
  }
  ln.addRow([]);
  ln.addRow([t("Refinancing test", "Test de refinanțare"), `${t("rate +", "dobândă +")}${(rp.refi.rateUp * 100).toFixed(1)}%`, `LTV ≤ ${(rp.refi.maxLtv * 100).toFixed(0)}%`, `ICR ≥ ${rp.refi.minIcr.toFixed(2)}x`, `${t("debt yield", "randament")} ≥ ${(rp.refi.minDebtYield * 100).toFixed(1)}%`]);

  // Tenants
  const tn = wb.addWorksheet(t("Tenants", "Chiriași"));
  tn.columns = [{ header: t("Tenant", "Chiriaș"), width: 32 }, { header: t("Rent a year", "Chirie pe an"), width: 15, style: { numFmt: MONEY } }, { header: t("Share of rent", "Pondere"), width: 10, style: { numFmt: PCT } },
    { header: t("Credit grade", "Notă de credit"), width: 18 }, { header: t("Security", "Garanții"), width: 14, style: { numFmt: MONEY } }, { header: t("Next lease event", "Următorul eveniment"), width: 13 }, { header: t("Late rent", "Restanțe"), width: 13, style: { numFmt: MONEY } }];
  header(tn);
  for (const x of profile.income.tenants) tn.addRow([x.label, x.rent, x.pct, gradeLabel(x.grade, L), x.security, x.nextEvent, x.arrears || null]);

  // Units (property only)
  if (property) {
    const un = wb.addWorksheet(t("Units", "Unități"));
    un.columns = [{ header: t("Unit", "Unitate"), width: 12 }, { header: t("Floor", "Etaj"), width: 10 }, { header: "sqm", width: 9, style: { numFmt: "#,##0.0" } }, { header: t("Tenant", "Chiriaș"), width: 30 },
      { header: t("Next event", "Următorul eveniment"), width: 12 }, { header: t("Chance of staying", "Șansa de a rămâne"), width: 11, style: { numFmt: "0%" } }, { header: t("Expected cost, 12 months", "Cost așteptat, 12 luni"), width: 14, style: { numFmt: MONEY } },
      { header: t("Status", "Stare"), width: 16 }, { header: t("Notes", "Note"), width: 70 }];
    header(un);
    for (const u of unitRiskList(ds, property.id, settings).filter((x) => x.lettable)) {
      const r = un.addRow([u.code, u.floor, u.gla, u.lease?.tenantName ?? t("empty", "liber"), u.eventDate, u.outlook?.chance ?? null, u.outlook?.total ?? null, u.plan ? STATUS_WORD[u.plan.status][L] : null, u.notes.map((n) => n.text[L]).join(" ")]);
      r.alignment = { vertical: "top", wrapText: true };
    }
  }

  // Stress test
  const st = wb.addWorksheet(t("Stress test", "Test de stres"));
  st.columns = [{ header: t("Figure", "Indicator"), width: 28 }, { header: t("Today", "Azi"), width: 15 }, { header: t("Stressed", "În stres"), width: 15 }];
  header(st);
  st.addRow([t("Scenario", "Scenariu"), `${t("rent", "chirie")} −${(rp.stress.rentFall * 100).toFixed(0)}%, ${t("value", "valoare")} −${(rp.stress.valueFall * 100).toFixed(0)}%`, `${t("rates", "dobânzi")} +${(rp.stress.rateRise * 100).toFixed(1)}%, ${t("costs", "costuri")} +${(rp.stress.costRise * 100).toFixed(0)}%`]);
  for (const [label, k, f] of [
    [t("Net operating income", "Venit net din exploatare"), "noi", MONEY], [t("Value", "Valoare"), "value", MONEY], [t("Interest", "Dobândă"), "interest", MONEY],
    ["LTV", "ltv", PCT], ["ICR", "icr", '0.00"x"'], ["DSCR", "dscr", '0.00"x"'], [t("Debt yield", "Randament datorie"), "debtYield", PCT],
    [t("Covenant breaches", "Covenante încălcate"), "breaches", "0"], [t("Equity to cure", "Capital pentru remediere"), "equityToCure", MONEY],
  ] as const) {
    const r = st.addRow([label, stress.base[k], stress.stressed[k]]);
    r.getCell(2).numFmt = f; r.getCell(3).numFmt = f;
  }

  // Assumptions
  const as = wb.addWorksheet(t("Assumptions", "Ipoteze"));
  as.columns = [{ header: t("Assumption", "Ipoteză"), width: 46 }, { header: t("Value", "Valoare"), width: 14 }, { header: t("Notes", "Note"), width: 80 }];
  header(as);
  as.addRow([t("Leasing, if a tenant's lease ends", "Închiriere, la finalul unui contract")]).font = { bold: true };
  for (const [g, a] of Object.entries(settings.leasing)) {
    as.addRow([`${groupName[g]}: ${t("chance the tenant stays", "șansa de a rămâne")}`, a.renewal]).getCell(2).numFmt = "0%";
    as.addRow([`${groupName[g]}: ${t("months empty if it leaves", "luni libere la plecare")}`, a.downtime]);
    as.addRow([`${groupName[g]}: ${t("rent-free months for a new tenant", "luni gratuite pentru un chiriaș nou")}`, a.freeRent]);
    as.addRow([`${groupName[g]}: ${t("letting cost, share of a year's rent", "cost de închiriere, din chiria pe un an")}`, a.lettingCost]).getCell(2).numFmt = "0%";
  }
  as.addRow([t("Yearly default rate by credit grade", "Rata anuală de neplată pe note")]).font = { bold: true };
  for (const [g, v] of Object.entries(settings.pd)) as.addRow([g === "unrated" ? t("Not graded, and natural persons", "Fără notă și persoane fizice") : gradeLabel(Number(g.slice(1)), L), v]).getCell(2).numFmt = "0.0%";
  as.addRow([t("Months of rent lost when a tenant fails, before re-letting", "Luni de chirie pierdute la neplată, înainte de reînchiriere"), settings.recoveryMonths]);
  as.addRow([t("Lead times", "Termene")]).font = { bold: true };
  as.addRow([t("Renewal talks, commercial, months before the end", "Discuții de reînnoire, comercial, luni înainte"), settings.talkMonths.commercial]);
  as.addRow([t("Renewal talks, residential, months before the end", "Discuții de reînnoire, rezidențial, luni înainte"), settings.talkMonths.residential]);
  as.addRow([t("Refinancing, months before a loan ends", "Refinanțare, luni înainte de scadență"), settings.refiLeadMonths]);
  as.addRow([t("Targets and limits", "Ținte și limite")]).font = { bold: true };
  for (const i of RISK_TAB_INDICATORS) {
    const th = thresholdOf(i, settings);
    const r = as.addRow([i.name[L], th.warn, i.kind === "limit" ? `${t("over the limit at", "peste limită la")} ${th.bad}` : t("your target", "ținta ta")]);
    r.getCell(2).numFmt = FMT[i.format] ?? "0.00";
  }

  // Data coverage
  const dc = wb.addWorksheet(t("Data coverage", "Acoperirea datelor"));
  dc.columns = [{ header: t("Data", "Date"), width: 40 }, { header: t("Filled in", "Completat"), width: 12, style: { numFmt: "0%" } }];
  header(dc);
  for (const c of profile.coverage) dc.addRow([c.name[L], c.share]);

  const buf = await wb.xlsx.writeBuffer();
  const slug = (property?.name ?? ctx.orgName).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "portfolio";
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="risk-${slug}-${profile.asOf}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
