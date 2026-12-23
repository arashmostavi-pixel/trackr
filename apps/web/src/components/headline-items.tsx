import { type Dashboard, METRIC } from "@trackr/domain";
import { delta, metric, money, num, pct } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { type HeadlineItem, Meter, Sparkline } from "./brief";

/** The six headline figures of a portfolio, shared by the overview and the monthly report. */
export function headlineItems({ dash, prev, locale, tracksPayments = true, links = true, asOf = null }: { dash: Dashboard; prev: Dashboard | null; locale: Locale; tracksPayments?: boolean; links?: boolean; asOf?: string | null }): HeadlineItem[] {
  const cur = dash.currency;
  const k = dash.portfolio;
  const p = prev?.portfolio;
  const cmp = (f: (x: Dashboard["portfolio"]) => number | null) => (p ? f(p) : undefined);
  const budgetVar = k.noiBudgetTtm ? (k.noiTtm - k.noiBudgetTtm) / Math.abs(k.noiBudgetTtm) : null;
  const priorVar = k.noiPriorTtm ? (k.noiTtm - k.noiPriorTtm) / Math.abs(k.noiPriorTtm) : null;
  const signed = (v: number | null) => (v == null ? "–" : `${v > 0 ? "+" : ""}${num(v * 100, locale, 1)}%`);
  const toneOf = (v: number | null) => (v == null ? "flat" : v >= 0 ? "good" : "bad") as "good" | "bad" | "flat";
  const aging = [
    { key: "0–30", v: k.arrears.d0_30, c: "var(--a-1)" },
    { key: "31–60", v: k.arrears.d31_60, c: "var(--a-2)" },
    { key: "61–90", v: k.arrears.d61_90, c: "var(--a-3)" },
    { key: "90+", v: k.arrears.d90plus, c: "var(--a-4)" },
  ];
  const dOf = (metricKey: string, v: number | null, pv: number | null | undefined) => {
    if (pv === undefined) return null;
    const def = METRIC[metricKey];
    const d = delta(v, pv ?? null, def?.format ?? "count", locale);
    if (!d) return null;
    const tone: "good" | "bad" | "flat" = d.sign === 0 || def?.higherIsBetter == null ? "flat" : (d.sign > 0) === def.higherIsBetter ? "good" : "bad";
    return { text: d.text, tone };
  };
  const link = (h: string) => (links ? (asOf ? `${h}${h.includes("?") ? "&" : "?"}asOf=${asOf}` : h) : null);
  const last24 = dash.pnl.slice(-24);
  const ltvLimit = (() => {
    const v = dash.covenants.filter((c) => c.kind === "ltv").map((c) => c.threshold);
    return v.length ? Math.min(...v) : null;
  })();
  const late = k.arrears.d61_90 + k.arrears.d90plus;
  const name = (key: string) => METRIC[key]?.name[locale] ?? key;
  return [
    { key: "gav", label: name("gav"), value: metric(k.gav, "money", cur, locale), delta: dOf("gav", k.gav, cmp((x) => x.gav)), sub: k.netYield != null ? `${name("netYield")} ${pct(k.netYield, locale, 2)}` : null, href: link("/properties") },
    {
      key: "rent", label: name("passingRent"), value: metric(k.passingRent, "money", cur, locale), delta: dOf("passingRent", k.passingRent, cmp((x) => x.passingRent)),
      sub: `ERV ${money(k.erv, cur, locale)}`, href: link("/tenants"),
      visual: <Sparkline values={last24.map((x) => x.rent)} label={locale === "ro" ? "Chiria pe ultimele 24 de luni" : "Rent over the last 24 months"} />,
    },
    {
      key: "noi", label: locale === "ro" ? "NOI, 12 luni" : "NOI, 12 months", value: metric(k.noiTtm, "money", cur, locale),
      delta: budgetVar != null ? { text: signed(budgetVar), tone: toneOf(budgetVar), vs: locale === "ro" ? "față de buget" : "vs budget" } : null,
      sub: priorVar != null ? `${signed(priorVar)} ${locale === "ro" ? "față de anul anterior" : "on last year"}` : null,
      href: link("/analysis/attribution"),
      visual: <Sparkline values={last24.map((x) => x.noi)} budget={last24.map((x) => x.budgetNoi)} label={locale === "ro" ? "NOI lunar și bugetul" : "Monthly NOI and budget"} />,
    },
    {
      key: "occ", label: name("occPhysical"), value: metric(k.occPhysical, "pct", cur, locale), delta: dOf("occPhysical", k.occPhysical, cmp((x) => x.occPhysical)),
      sub: `${num(k.letGla, locale)} / ${num(k.lettableGla, locale)} ${locale === "ro" ? "mp" : "sqm"}`, href: link("/properties"),
      visual: k.occPhysical != null ? <Meter value={k.occPhysical} label={pct(k.occPhysical, locale, 1)} /> : null,
    },
    ...(tracksPayments ? [{
      key: "arrears", label: name("arrears"), value: metric(k.arrears.total, "money", cur, locale), delta: dOf("arrears", k.arrears.total, cmp((x) => x.arrears.total)),
      sub: late > 0.5 ? `${money(late, cur, locale)} ${locale === "ro" ? "peste 60 de zile" : "over 60 days"}` : locale === "ro" ? "Nimic peste 60 de zile" : "Nothing over 60 days",
      href: link("/collections"),
      visual: k.arrears.total > 0 ? (
        <div className="aging-bar" role="img" aria-label={locale === "ro" ? "Restanțe pe vechime" : "Arrears by age"}>
          {aging.map((a) => <span key={a.key} style={{ width: `${(a.v / k.arrears.total) * 100}%`, background: a.c }} title={`${a.key}: ${money(a.v, cur, locale)}`} />)}
        </div>
      ) : null,
    }] : []),
    ...(k.debt > 0 ? [{
      key: "ltv", label: name("ltv"), value: metric(k.ltv, "pct", cur, locale), delta: dOf("ltv", k.ltv, cmp((x) => x.ltv)),
      sub: `${locale === "ro" ? "Credite" : "Debt"} ${money(k.debt, cur, locale)}`, href: link("/debt"),
      visual: k.ltv != null ? <Meter value={k.ltv} limit={ltvLimit} tone={ltvLimit != null && k.ltv > ltvLimit * 0.9 ? "warn" : undefined} label={`LTV ${pct(k.ltv, locale, 1)}${ltvLimit != null ? `, ${locale === "ro" ? "limită" : "limit"} ${pct(ltvLimit, locale, 0)}` : ""}`} /> : null,
    }] : []),
  ];
}
