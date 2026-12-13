/** Writes METRICS.md from the metric and rule definitions, so the document cannot drift from the code. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { METRICS } from "./definitions";
import { RULES } from "./insights/index";
import { RISK_INDICATORS } from "./risk";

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
  "Each rule is one file in `packages/domain/src/insights/rules`. Thresholds are per organization under Insights, in Rules and thresholds.",
  "",
  "| Rule | Class | Thresholds (default) | Why it matters |",
  "| --- | --- | --- | --- |",
  ...RULES.map((r) => `| ${r.title.en} | ${r.impactClass} | ${Object.values(r.params as Record<string, { label: { en: string }; default: number }>).map((p) => `${p.label.en}: ${p.default}`).join("; ")} | ${r.why.en} |`),
  "",
  "## Heatmaps",
  "",
  "Both heatmaps are fixed rules over the figures above; nothing is estimated or learned.",
  "",
  "### Risk by property",
  "",
  "One row per operating property (land and developments are left out), the most worrying first. A missing value is hatched, never green.",
  "A property's state on the map and in lists is its worst cell: red if any cell is red, ochre if any is ochre, otherwise green.",
  "",
  "| Sign | Rule |",
  "| --- | --- |",
  ...RISK_INDICATORS.map((i) => `| ${i.name.en} | ${i.rule.en} |`),
  "",
  "The loan-to-value and debt-cover limits follow common lender practice; the others are conventions chosen for this product.",
  "",
  "### Lease endings by property and year",
  "",
  "For each property, the share of its contracted rent whose lease ends in each of the next five 12-month periods, and later. Shading steps: under 10%, 10-25%, 25-50%, over 50%. The last row is the whole portfolio.",
  "",
];

writeFileSync(fileURLToPath(new URL("../../../METRICS.md", import.meta.url)), lines.join("\n"));
console.log("METRICS.md written");
