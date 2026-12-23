import { portfolioOptimization } from "@trackr/domain";
import Link from "next/link";
import { AnalysisHead } from "@/components/analysis-head";
import { ratio } from "@/components/analysis-bits";
import { loadAnalysis } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { num, money, pct } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";

const amountOf = (raw: unknown) => {
  const s = String(raw ?? "").replace(/[\s€]|RON|EUR/gi, "");
  const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** What to keep, improve or review; what a sale would do; where spare cash should go; what adds value. */
export default async function OptimizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope, settings } = await loadAnalysis(ctx, sp);
  const repayCash = amountOf(sp.cash);
  const o = portfolioOptimization(ds, scope, settings, { repayCash });
  const cur = ds.currency;
  const VERDICT = { keep: { cls: "good", en: "Keep", ro: "Păstrează" }, improve: { cls: "warn", en: "Improve", ro: "Îmbunătățește" }, review: { cls: "bad", en: "Review", ro: "Reanalizează" } } as const;
  const OPP = { let_vacant: say("Let empty space", "Închiriază spațiul liber"), reversion: say("Rent to market at renewal", "Chirie la nivelul pieței la reînnoire"), costs: say("Costs to the portfolio median", "Costuri la mediana portofoliului"), refinance: say("Refinance", "Refinanțează") };
  const review = o.reviews.filter((r) => r.verdict !== "keep").length;
  const uplift = o.opportunities.slice(0, 15).reduce((a, x) => a + (x.valueUplift ?? 0), 0);
  return (
    <>
      <AnalysisHead tab="optimize" locale={L} title={say("Portfolio optimisation", "Optimizarea portofoliului")} properties={ds.properties} propertyId={property?.id ?? null}
        lede={say(
          `Fixed rules, each explained. ${review ? `${review} propert${review === 1 ? "y" : "ies"} to improve or review.` : "Every property earns its keep after risks."} Debt costs ${pct(o.costOfDebt, L, 2)} on average. The top improvements below would add about ${money(uplift, cur, L)} of value at each property's yield.`,
          `Reguli fixe, fiecare explicată. ${review ? `${review} proprietăți de îmbunătățit sau reanalizat.` : "Fiecare proprietate își justifică locul după riscuri."} Datoria costă în medie ${pct(o.costOfDebt, L, 2)}. Îmbunătățirile de mai jos ar adăuga circa ${money(uplift, cur, L)} valoare, la randamentul fiecărei proprietăți.`,
        )} />
      <section className="risk-section">
        <h2>{say("Properties after their risks", "Proprietăți după riscuri")}</h2>
        <div className="card scroll">
          <table className="tbl">
            <thead><tr>
              <th>{say("Property", "Proprietate")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("NOI yield", "Randament NOI")}</th>
              <th className="num">{say("After expected losses", "După pierderi așteptate")}</th><th className="num">{say("Cash on equity", "Numerar / capital")}</th>
              <th className="num">{say("Empty", "Liber")}</th><th>{say("Verdict", "Verdict")}</th><th>{say("Why", "De ce")}</th>
            </tr></thead>
            <tbody>
              {o.reviews.map((r) => (
                <tr key={r.id}>
                  <td><Link className="link" href={`/properties/${r.id}`}>{r.name}</Link><div className="muted small">{typeLabel(L, r.type)}, {pct(r.shareOfValue, L, 0)} {say("of value", "din valoare")}</div></td>
                  <td className="num">{money(r.value, cur, L)}</td>
                  <td className="num">{pct(r.yield, L, 2)}</td>
                  <td className="num"><b>{pct(r.riskAdjustedYield, L, 2)}</b></td>
                  <td className="num">{pct(r.cashOnEquity, L, 1)}</td>
                  <td className="num">{pct(r.vacancyShare, L, 0)}</td>
                  <td><span className={`badge ${VERDICT[r.verdict].cls}`}>{VERDICT[r.verdict][L]}</span></td>
                  <td className="small">{r.reasons.map((x, i) => <div key={i}>{x[L]}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{say(
            "NOI yield = NOI of the last 12 months / value. After expected losses = (NOI - the expected rent loss from the Risks tab) / value. Review: it yields less than the debt costs while carrying debt, or its loan to value is over your limit. Improve: more than 1.5 points under the portfolio median, or more than 15% empty. A verdict is a prompt to look, not advice to sell.",
            "Randament NOI = NOI din ultimele 12 luni / valoare. După pierderi așteptate = (NOI - pierderea de chirie așteptată din tabul Riscuri) / valoare. Reanalizează: are randament sub costul datoriei și are datorie, sau LTV peste limita ta. Îmbunătățește: cu peste 1,5 puncte sub mediana portofoliului sau peste 15% liber. Verdictul este un semnal de analiză, nu un sfat de vânzare.",
          )}</p>
        </div>
      </section>

      <section className="risk-section">
        <h2>{say("If one property were sold", "Dacă s-ar vinde o proprietate")}</h2>
        <div className="card scroll">
          <table className="tbl">
            <thead><tr>
              <th>{say("Sell", "Vinde")}</th><th className="num">{say("Proceeds after 2% costs", "Încasări după costuri de 2%")}</th><th className="num">{say("Debt repaid", "Datorie rambursată")}</th>
              <th className="num">{say("Cash freed", "Numerar eliberat")}</th><th className="num">{say("LTV after", "LTV după")}</th><th className="num">{say("ICR after", "ICR după")}</th><th className="num">{say("Largest tenant after", "Cel mai mare chiriaș după")}</th>
            </tr></thead>
            <tbody>
              <tr className="base-row"><td>{say("Today", "Azi")}</td><td className="num">–</td><td className="num">–</td><td className="num">–</td><td className="num">{pct(o.today.ltv, L, 1)}</td><td className="num">{ratio(o.today.icr, L)}</td><td className="num">{pct(o.today.topTenant, L, 0)}</td></tr>
              {o.sales.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td><td className="num">{money(s.proceeds, cur, L)}</td><td className="num">{money(s.debtRepaid, cur, L)}</td><td className="num">{money(s.cashFree, cur, L)}</td>
                  <td className="num">{pct(s.after.ltv, L, 1)}{s.after.ltv != null && o.today.ltv != null && Math.abs(s.after.ltv - o.today.ltv) > 0.0005 && <span className={`small ${s.after.ltv > o.today.ltv ? "neg" : "pos"}`}> {s.after.ltv > o.today.ltv ? "+" : ""}{num((s.after.ltv - o.today.ltv) * 100, L, 1)}</span>}</td><td className="num">{ratio(s.after.icr, L)}</td><td className="num">{pct(s.after.topTenant, L, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{say("LTV and ICR count only the buildings that secure loans, as everywhere in Nerva, so selling one without a loan changes neither. The sale repays the property's share of each loan it secures, by value. Lenders often ask for more on a partial release; check the loan agreement.", "LTV și ICR iau în calcul doar clădirile care garantează credite, ca peste tot în Nerva, deci vânzarea uneia fără credit nu le schimbă. Vânzarea rambursează partea proprietății din fiecare credit pe care îl garantează, după valoare. Băncile cer adesea mai mult la o eliberare parțială; verifică contractul de credit.")}</p>
        </div>
      </section>

      <div className="grid g2">
        <section className="card" style={{ alignSelf: "start" }}>
          <h2 className="sub-h">{say("Use spare cash to repay debt", "Folosește numerarul disponibil pentru datorie")}</h2>
          <form method="get" className="bar" style={{ marginBottom: 10 }}>
            {property && <input type="hidden" name="property" value={property.id} />}
            <input type="text" inputMode="decimal" name="cash" defaultValue={repayCash || ""} placeholder={say(`Amount, ${cur}`, `Suma, ${cur}`)} aria-label={say("Cash to repay debt", "Numerar pentru datorie")} />
            <button className="btn" type="submit">{say("Show the best use", "Arată cea mai bună folosire")}</button>
          </form>
          {repayCash > 0 && (o.repayment.steps.length === 0 ? <p className="muted">{say("No debt to repay.", "Nicio datorie de rambursat.")}</p> : (
            <>
              <table className="tbl">
                <thead><tr><th>{say("Loan", "Credit")}</th><th>{say("Why", "De ce")}</th><th className="num">{say("Repay", "Rambursează")}</th><th className="num">{say("Interest saved a year", "Dobândă economisită pe an")}</th></tr></thead>
                <tbody>
                  {o.repayment.steps.map((s) => (
                    <tr key={s.loanId}><td><Link className="link" href={`/debt/${s.loanId}`}>{s.name}</Link></td><td className="small">{s.why === "cure" ? say("brings LTV back within the covenant", "readuce LTV în covenantă") : say("dearest debt first", "întâi datoria cea mai scumpă")}</td><td className="num">{money(s.amount, cur, L)}</td><td className="num">{money(s.interestSaved, cur, L)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="small">{say(`After: LTV ${pct(o.repayment.after.ltv, L, 1)}, ICR ${ratio(o.repayment.after.icr, L)}, ${money(o.repayment.interestSaved, cur, L)} a year less interest.`, `După: LTV ${pct(o.repayment.after.ltv, L, 1)}, ICR ${ratio(o.repayment.after.icr, L)}, cu ${money(o.repayment.interestSaved, cur, L)} mai puțină dobândă pe an.`)}{o.repayment.unused > 0 ? say(` ${money(o.repayment.unused, cur, L)} left over.`, ` Rămân ${money(o.repayment.unused, cur, L)}.`) : ""}</p>
              <p className="muted small">{say("Check early repayment fees and hedge break costs in the loan agreement first.", "Verifică întâi comisioanele de rambursare anticipată și costurile de închidere a acoperirii în contract.")}</p>
            </>
          ))}
        </section>
        <section className="card scroll">
          <h2 className="sub-h">{say("What would add the most value", "Ce ar adăuga cea mai multă valoare")}</h2>
          {o.opportunities.length === 0 ? <p className="muted">{say("Nothing found. Market rents per unit make this list possible.", "Nimic găsit. Chiriile de piață pe unitate fac posibilă această listă.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Action", "Acțiune")}</th><th>{say("Where", "Unde")}</th><th className="num">{say("A year", "Pe an")}</th><th className="num">{say("Value added", "Valoare adăugată")}</th></tr></thead>
              <tbody>
                {o.opportunities.slice(0, 15).map((x, i) => (
                  <tr key={`${x.kind}-${x.unitId ?? x.propertyId}-${i}`}>
                    <td>{OPP[x.kind]}</td>
                    <td><Link className="link" href={x.unitId ? `/properties/${x.propertyId}?unit=${x.unitId}#plan` : `/properties/${x.propertyId}`}>{x.propertyName}</Link>{x.label ? <div className="muted small">{x.label}</div> : null}</td>
                    <td className="num">{money(x.yearly, cur, L)}</td>
                    <td className="num"><b>{x.valueUplift != null ? money(x.valueUplift, cur, L) : "–"}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted small">{say(`Value added = the yearly gain / the property's yield. Costs are measured as a share of rent against the portfolio median${o.medianCostRatio != null ? ` (${pct(o.medianCostRatio, L, 0)})` : ""}.`, `Valoare adăugată = câștigul anual / randamentul proprietății. Costurile se măsoară ca pondere din chirie față de mediana portofoliului${o.medianCostRatio != null ? ` (${pct(o.medianCostRatio, L, 0)})` : ""}.`)}</p>
        </section>
      </div>
    </>
  );
}
