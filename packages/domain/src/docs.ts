/** Writes METRICS.md from the metric and rule definitions, so the document cannot drift from the code. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { METRICS } from "./definitions";
import { RULES } from "./insights/index";

const UNIT: Record<string, string> = { money: "currency", pct: "%", years: "years", ratio: "x", days: "days", moneyPerSqm: "currency / sqm / year", sqm: "sqm", count: "count" };

const lines = [
  "# Metric definitions",
  "",
  "Generated from `packages/domain/src/definitions.ts` by `pnpm docs:metrics`. Do not edit by hand.",
  "Each metric has one definition, used by the dashboard, the exports, the insights engine and the tests.",
  "The same text is shown in the tooltip next to every figure, in English and Romanian.",
  "",
  "## Conventions",
  "",
  "- Stock metrics (occupancy, WAULT, LTV) are measured on the as-of date.",
  "- Flow metrics (NOI, collection, OPEX) cover the 12 full calendar months before the as-of month.",
  "- Amounts are net of VAT in the organization's reporting currency, converted at the official BNR rate. Collection and arrears include VAT.",
  "- Area is GLA in sqm. Units flagged not lettable are excluded.",
  "- Land and development properties count in value and debt only, not in occupancy, rent or yield.",
  "- Expenses are accrued over their service period: an annual invoice is spread over the months it covers.",
  "- A metric that cannot be computed (for example a yield with no valuation) is shown as a dash, never as zero.",
  "",
  "## Metrics",
  "",
  "| Metric | Unit | Definition |",
  "| --- | --- | --- |",
  ...METRICS.map((m) => `| ${m.name.en} | ${UNIT[m.format]} | ${m.definition.en} |`),
  "",
  "Worked examples for every formula are in `packages/domain/test/metrics.test.ts`.",
  "",
  "## Insight rules",
  "",
  "Each rule is one file in `packages/domain/src/insights/rules`. Thresholds are per organization (Insights → Rules and thresholds).",
  "",
  "| Rule | Class | Thresholds (default) | Why it matters |",
  "| --- | --- | --- | --- |",
  ...RULES.map((r) => `| ${r.title.en} | ${r.impactClass} | ${Object.values(r.params as Record<string, { label: { en: string }; default: number }>).map((p) => `${p.label.en}: ${p.default}`).join("; ")} | ${r.why.en} |`),
  "",
];

writeFileSync(fileURLToPath(new URL("../../../METRICS.md", import.meta.url)), lines.join("\n"));
console.log("METRICS.md written");
