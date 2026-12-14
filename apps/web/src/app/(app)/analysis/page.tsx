import { debtAnalysis, liquidityForecast, addMonths, performanceAttribution, portfolioOptimization, riskFactors, runScenario, SCENARIO_PRESETS } from "@trackr/domain";
import Link from "next/link";
import { AnalysisHead } from "@/components/analysis-head";
import { liquiditySettings, loadAnalysis } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { money, monthLabel, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";

/** One line from each analysis, with a link to the full page. */
export default async function AnalysisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope, settings, period } = await loadAnalysis(ctx, sp);
  const cur = ds.currency;
  const q = property ? `?property=${property.id}` : "";
  const severe = SCENARIO_PRESETS.find((p) => p.key === "severe")!;
  const st = runScenario(ds, scope, severe.shock);
  const f = riskFactors(ds, scope, settings);
  const ls = await liquiditySettings(ctx);
  const liq = liquidityForecast(ds, scope, { openingCash: ls.openingCash, minimumCash: ls.minimumCash, months: 24, refinance: true, collectionStress: 0, rateRise: 0 }, settings);
  const prev = await getDataset(ctx.orgId, ctx.userId, addMonths(period.asOf, -12));
  const att = performanceAttribution(ds, prev, scope);
  const debt = debtAnalysis(ds, scope, settings);
  const opt = portfolioOptimization(ds, scope, settings);
  const eqChange = st.base.equity > 0 ? (st.stressed.equity - st.base.equity) / st.base.equity : null;
  const cards: { href: string; title: string; big: string; text: string; tone?: "bad" | "warn" }[] = [
    {
      href: `/analysis/stress${q}`, title: say("Stress test", "Test de stres"), big: eqChange != null ? pct(eqChange, L, 0) : "–",
      text: say(`Equity in a severe downturn; ${st.stressed.breaches} covenant${st.stressed.breaches === 1 ? "" : "s"} broken, LTV ${pct(st.stressed.ltv, L, 0)}.`, `Capitalul propriu într-o recesiune severă; ${st.stressed.breaches} covenante încălcate, LTV ${pct(st.stressed.ltv, L, 0)}.`),
      tone: st.stressed.breaches > 0 ? "bad" : undefined,
    },
    {
      href: `/analysis/scenarios${q}`, title: say("Scenarios", "Scenarii"), big: String(SCENARIO_PRESETS.length),
      text: say("Preset scenarios side by side with today, plus the ones you save.", "Scenarii predefinite comparate cu azi, plus cele pe care le salvezi."),
    },
    {
      href: `/analysis/factors${q}`, title: say("Risk factors", "Factori de risc"), big: f.rows[0] ? money(f.rows[0].down.equity, cur, L) : "–",
      text: f.rows[0] ? say(`Equity change from the biggest single factor: ${f.rows[0].name.en.toLowerCase()}.`, `Schimbarea capitalului din cel mai mare factor: ${f.rows[0].name.ro.toLowerCase()}.`) : "",
    },
    {
      href: `/analysis/liquidity${q}`, title: say("Liquidity", "Lichiditate"), big: money(liq.lowest.cash, cur, L),
      text: ls.openingCash ? say(`Lowest cash in the next 24 months, in ${monthLabel(liq.lowest.month, L)}.${liq.firstBelowMinimum ? ` Below your minimum from ${monthLabel(liq.firstBelowMinimum, L)}.` : ""}`, `Numerarul minim în următoarele 24 de luni, în ${monthLabel(liq.lowest.month, L)}.${liq.firstBelowMinimum ? ` Sub minimul tău din ${monthLabel(liq.firstBelowMinimum, L)}.` : ""}`)
        : say("Enter the cash in the bank today to see when it runs short.", "Introdu numerarul din bancă de azi ca să vezi când nu ajunge."),
      tone: liq.firstBelowMinimum ? "warn" : undefined,
    },
    {
      href: `/analysis/attribution${q}`, title: say("Performance", "Performanță"), big: pct(att.total.totalReturn, L, 1),
      text: say(`Total return over 12 months: ${pct(att.total.incomeReturn, L, 1)} income, ${pct(att.total.capitalReturn, L, 1)} value.`, `Randament total pe 12 luni: ${pct(att.total.incomeReturn, L, 1)} venit, ${pct(att.total.capitalReturn, L, 1)} valoare.`),
    },
    {
      href: `/analysis/debt${q}`, title: say("Debt", "Datorie"), big: pct(debt.averageRate, L, 2),
      text: debt.tightest ? say(`Average rate. Tightest test: ${debt.tightest.kind.toUpperCase()} on ${debt.tightest.loan}, ${debt.tightest.headroom! < 0 ? "failing" : `${pct(debt.tightest.headroom, L, 0)} headroom`}.`, `Dobânda medie. Cel mai strâns test: ${debt.tightest.kind.toUpperCase()} la ${debt.tightest.loan}, ${debt.tightest.headroom! < 0 ? "nerespectat" : `${pct(debt.tightest.headroom, L, 0)} marjă`}.`) : say("No loans.", "Niciun credit."),
      tone: debt.tightest && debt.tightest.headroom! < 0 ? "bad" : undefined,
    },
    {
      href: `/analysis/optimize${q}`, title: say("Optimisation", "Optimizare"), big: money(opt.opportunities.slice(0, 15).reduce((a, x) => a + (x.valueUplift ?? 0), 0), cur, L),
      text: say(`Value the top improvements would add. ${opt.reviews.filter((r) => r.verdict === "review").length} properties to review.`, `Valoarea pe care ar adăuga-o principalele îmbunătățiri. ${opt.reviews.filter((r) => r.verdict === "review").length} proprietăți de reanalizat.`),
    },
    {
      href: "/analysis/ask", title: say("Ask Trackr", "Întreabă Trackr"), big: "?",
      text: say("Questions in plain words, answered from these figures.", "Întrebări în cuvinte simple, cu răspunsuri din aceste cifre."),
    },
  ];
  return (
    <>
      <AnalysisHead tab="overview" locale={L} title={say("Analysis", "Analiză")} properties={ds.properties} propertyId={property?.id ?? null}
        lede={say(
          "How the portfolio holds up and where its return comes from: stress tests and scenarios, risk factors, cash, performance, debt and what to change. Every figure is a fixed rule over your data, shown on each page.",
          "Cum rezistă portofoliul și de unde vine randamentul: teste de stres și scenarii, factori de risc, numerar, performanță, datorie și ce să schimbi. Fiecare cifră este o regulă fixă aplicată datelor tale, explicată pe fiecare pagină.",
        )} />
      <div className="grid g3 analysis-cards">
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className="card analysis-card">
            <span className="muted small">{c.title}</span>
            <span className={`big${c.tone ? ` ${c.tone === "bad" ? "neg" : "warn-ink"}` : ""}`}>{c.big}</span>
            <span className="small">{c.text}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
