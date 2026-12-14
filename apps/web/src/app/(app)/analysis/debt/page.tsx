import { debtAnalysis } from "@trackr/domain";
import Link from "next/link";
import { AnalysisHead } from "@/components/analysis-head";
import { ratio } from "@/components/analysis-bits";
import { Chart } from "@/components/chart";
import { loadAnalysis } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { date, money, num, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";

/** Every loan's cost, maturity and tests, with how far each test is from failing. */
export default async function DebtAnalysisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope, settings } = await loadAnalysis(ctx, sp);
  const d = debtAnalysis(ds, scope, settings);
  const cur = ds.currency;
  const tag = L === "ro" ? "ro-RO" : "en-GB";
  const KIND: Record<string, string> = { ltv: "LTV", icr: "ICR", dscr: "DSCR", debt_yield: say("Debt yield", "Randamentul datoriei") };
  const actual = (kind: string, v: number | null) => (kind === "ltv" || kind === "debt_yield" ? pct(v, L, 1) : ratio(v, L));
  const away = (v: number | null, what: string) => (v == null ? null : v < 0 ? <span className="neg">{say("already failing", "deja nerespectat")}</span> : <span>{what} {pct(v, L, 0)}</span>);
  const tight = d.tightest;
  return (
    <>
      <AnalysisHead tab="debt" locale={L} title={say("Debt risk", "Riscul datoriei")} properties={ds.properties} propertyId={property?.id ?? null}
        lede={d.loans.length === 0 ? say("No loans in this scope.", "Niciun credit în această selecție.") : say(
          `${money(d.total, cur, L)} across ${d.loans.length} loan${d.loans.length === 1 ? "" : "s"}, at ${pct(d.averageRate, L, 2)} on average, ${num(d.averageYears, L, 1)} years to maturity on average. ${tight ? `The tightest test is ${KIND[tight.kind] ?? tight.kind} on ${tight.loan}: ${tight.headroom! < 0 ? "it already fails" : `${pct(tight.headroom, L, 0)} of headroom`}.` : ""}`,
          `${money(d.total, cur, L)} în ${d.loans.length} credite, la ${pct(d.averageRate, L, 2)} în medie, ${num(d.averageYears, L, 1)} ani până la scadență în medie. ${tight ? `Cel mai strâns test este ${KIND[tight.kind] ?? tight.kind} la ${tight.loan}: ${tight.headroom! < 0 ? "deja nu este respectat" : `${pct(tight.headroom, L, 0)} marjă`}.` : ""}`,
        )} />
      {d.loans.length > 0 && (
        <>
          <div className="kpis c3" style={{ marginBottom: 16 }}>
            <div className="kpi"><span className="lab">{say("Debt", "Datorie")}</span><span className="val">{money(d.total, cur, L)}</span><span className="sub">{say(`${money(d.due12, cur, L)} ends within 12 months`, `${money(d.due12, cur, L)} scadent în 12 luni`)}</span></div>
            <div className="kpi"><span className="lab">{say("Average rate", "Dobânda medie")}</span><span className="val">{pct(d.averageRate, L, 2)}</span><span className="sub">{say(`interest ${money(d.interest, cur, L)} a year`, `dobândă ${money(d.interest, cur, L)} pe an`)}</span></div>
            <div className="kpi"><span className="lab">{say("Average years to maturity", "Ani medii până la scadență")}</span><span className="val">{num(d.averageYears, L, 1)}</span><span className="sub" /></div>
            <div className="kpi"><span className="lab">{say("Fixed rate", "Dobândă fixă")}</span><span className="val">{pct(d.fixedShare, L, 0)}</span><span className="sub">{say(`hedged floating ${pct(d.hedgedShare, L, 0)}`, `variabilă acoperită ${pct(d.hedgedShare, L, 0)}`)}</span></div>
            <div className="kpi"><span className="lab">{say("Floating and not hedged", "Variabilă neacoperită")}</span><span className="val">{money(d.floatingOpen, cur, L)}</span><span className="sub" /></div>
            <div className="kpi"><span className="lab">{say("Interest if rates rise 1, 2, 3 points", "Dobânda la +1, +2, +3 puncte")}</span><span className="val">{money(d.interestUp.up2, cur, L)}</span><span className="sub">{money(d.interestUp.up1, cur, L)} / {money(d.interestUp.up2, cur, L)} / {money(d.interestUp.up3, cur, L)}</span></div>
          </div>
          <section className="card" style={{ marginBottom: 16 }}>
            <h2 className="sub-h">{say("Repayments by year", "Rambursări pe ani")}</h2>
            <Chart locale={tag} currency={cur} height={230} spec={{ kind: "bars", labels: d.ladder.map((x) => x.year), series: [{ name: say("Scheduled repayments", "Rate programate"), values: d.ladder.map((x) => Math.round(x.scheduled)) }, { name: say("Due when the loan ends", "Scadent la final"), values: d.ladder.map((x) => Math.round(x.final)) }] }} />
          </section>
          <section className="risk-section">
            <h2>{say("Loans and the distance to each breach", "Credite și distanța până la încălcare")}</h2>
            <div className="card scroll">
              <table className="tbl">
                <thead><tr>
                  <th>{say("Loan", "Credit")}</th><th className="num">{say("Balance", "Sold")}</th><th className="num">{say("Rate", "Dobândă")}</th><th>{say("Ends", "Scadență")}</th>
                  <th>{say("Test", "Test")}</th><th className="num">{say("Now", "Acum")}</th><th className="num">{say("Line", "Prag")}</th>
                  <th>{say("Before it fails", "Până la încălcare")}</th>
                </tr></thead>
                <tbody>
                  {d.loans.flatMap((l) => l.tests.map((t, i) => (
                    <tr key={`${l.id}-${t.kind}-${t.source}`}>
                      {i === 0 && <td rowSpan={l.tests.length}><Link className="link" href={`/debt/${l.id}`}><b>{l.name}</b></Link><div className="muted small">{l.lender}, {l.currency}, {l.rateType === "floating" ? say(`floating, ${pct(l.balance > 0 ? l.hedged / l.balance : 0, L, 0)} hedged`, `variabilă, ${pct(l.balance > 0 ? l.hedged / l.balance : 0, L, 0)} acoperit`) : say("fixed", "fixă")}</div></td>}
                      {i === 0 && <td rowSpan={l.tests.length} className="num">{money(l.balance, cur, L)}</td>}
                      {i === 0 && <td rowSpan={l.tests.length} className="num">{pct(l.rate, L, 2)}</td>}
                      {i === 0 && <td rowSpan={l.tests.length} className="nowrap">{date(l.maturity, L)}<div className="muted small">{say(`${num(l.yearsLeft, L, 1)} years`, `${num(l.yearsLeft, L, 1)} ani`)}</div></td>}
                      <td>{KIND[t.kind] ?? t.kind} <span className="muted small">{t.source === "covenant" ? say("covenant", "covenantă") : say("your limit", "limita ta")}</span></td>
                      <td className="num">{t.headroom != null && t.headroom < 0 ? <span className="neg"><b>{actual(t.kind, t.actual)}</b></span> : actual(t.kind, t.actual)}</td>
                      <td className="num">{t.operator === "max" ? "≤" : "≥"} {actual(t.kind, t.threshold)}</td>
                      <td className="small">
                        {[away(t.valueFall, say("value can fall", "valoarea poate scădea")), away(t.noiFall, say("NOI can fall", "NOI poate scădea")), t.rateRise != null && t.rateRise >= 0 ? <span>{say(`rates can rise ${(t.rateRise * 100).toFixed(1)} points`, `dobânzile pot crește ${(t.rateRise * 100).toFixed(1)} puncte`)}</span> : null]
                          .filter(Boolean).map((x, j) => <div key={j}>{x}</div>)}
                      </td>
                    </tr>
                  )))}
                </tbody>
              </table>
              <p className="muted small">{say(
                "Loan covenants are used where recorded; otherwise the lender limits under Risks, Targets and assumptions. Value can fall = 1 - debt / (LTV line x value). NOI can fall = 1 - line x interest (ICR) or x debt service (DSCR) / NOI. Rates can rise = the extra interest the test can carry, on the floating debt not hedged.",
                "Se folosesc covenantele înregistrate; altfel limitele creditorilor din Riscuri, Ținte și ipoteze. Valoarea poate scădea = 1 - datorie / (pragul LTV x valoare). NOI poate scădea = 1 - prag x dobândă (ICR) sau x serviciul datoriei (DSCR) / NOI. Dobânzile pot crește = dobânda în plus pe care o suportă testul, pe datoria variabilă neacoperită.",
              )}</p>
            </div>
          </section>
        </>
      )}
    </>
  );
}
