import { runScenario, SCENARIO_PRESETS } from "@trackr/domain";
import Link from "next/link";
import { AnalysisHead } from "@/components/analysis-head";
import { Delta, ratio, ShockFields, shockText } from "@/components/analysis-bits";
import { TenantLink } from "@/components/tenant-link";
import { loadAnalysis, savedScenarios, shockFromParams, shockQuery } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { money, pct } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";
import { saveScenarioAction } from "../actions";

/** One scenario in full: the portfolio, each property and each loan, before and after. */
export default async function StressPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope } = await loadAnalysis(ctx, sp);
  const saved = await savedScenarios(ctx);
  const { key, shock, custom } = shockFromParams(sp, saved);
  const r = runScenario(ds, scope, shock);
  const cur = ds.currency;
  const pq = property ? `&property=${property.id}` : "";
  const b = r.base, s = r.stressed;
  const rows: { label: string; base: string; stressed: string; delta: React.ReactNode }[] = [
    { label: say("NOI, 12 months", "NOI, 12 luni"), base: money(b.noi, cur, L), stressed: money(s.noi, cur, L), delta: <Delta v={s.noi - b.noi} kind="money" currency={cur} locale={L} /> },
    { label: say("Value", "Valoare"), base: money(b.value, cur, L), stressed: money(s.value, cur, L), delta: <Delta v={s.value - b.value} kind="money" currency={cur} locale={L} /> },
    { label: say("Debt", "Datorie"), base: money(b.debt, cur, L), stressed: money(s.debt, cur, L), delta: <Delta v={s.debt - b.debt} kind="money" currency={cur} locale={L} better="down" /> },
    { label: say("Equity (value less debt)", "Capital propriu (valoare minus datorie)"), base: money(b.equity, cur, L), stressed: money(s.equity, cur, L), delta: <><Delta v={s.equity - b.equity} kind="money" currency={cur} locale={L} />{b.equity > 0 && <span className="muted small"> ({pct((s.equity - b.equity) / b.equity, L, 0)})</span>}</> },
    { label: say("Loan to value", "Credit / valoare (LTV)"), base: pct(b.ltv, L, 1), stressed: pct(s.ltv, L, 1), delta: <Delta v={s.ltv != null && b.ltv != null ? s.ltv - b.ltv : null} kind="pts" locale={L} better="down" /> },
    { label: say("Interest cover (ICR)", "Acoperirea dobânzii (ICR)"), base: ratio(b.icr, L), stressed: ratio(s.icr, L), delta: <Delta v={s.icr != null && b.icr != null ? s.icr - b.icr : null} kind="ratio" locale={L} /> },
    { label: say("Debt service cover (DSCR)", "Acoperirea serviciului datoriei (DSCR)"), base: ratio(b.dscr, L), stressed: ratio(s.dscr, L), delta: <Delta v={s.dscr != null && b.dscr != null ? s.dscr - b.dscr : null} kind="ratio" locale={L} /> },
    { label: say("Debt yield", "Randamentul datoriei"), base: pct(b.debtYield, L, 1), stressed: pct(s.debtYield, L, 1), delta: <Delta v={s.debtYield != null && b.debtYield != null ? s.debtYield - b.debtYield : null} kind="pts" locale={L} /> },
    { label: say("Loan covenants broken", "Covenante încălcate"), base: String(b.breaches), stressed: String(s.breaches), delta: <Delta v={s.breaches - b.breaches} kind="count" locale={L} better="down" /> },
    { label: say("Equity to bring LTV back within covenants", "Capital pentru a readuce LTV în covenante"), base: money(b.equityToCure, cur, L), stressed: money(s.equityToCure, cur, L), delta: <Delta v={s.equityToCure - b.equityToCure} kind="money" currency={cur} locale={L} better="down" /> },
  ];
  const presetName = SCENARIO_PRESETS.find((p) => p.key === key)?.name[L] ?? saved.find((x) => x.key === key)?.name[L] ?? say("Your scenario", "Scenariul tău");
  return (
    <>
      <AnalysisHead tab="stress" locale={L} title={say("Stress test", "Test de stres")} properties={ds.properties} propertyId={property?.id ?? null} keep={custom ? Object.fromEntries(new URLSearchParams(shockQuery(shock))) : { s: key }}
        lede={say(
          "What one bad scenario does to income, value, debt cover and equity, property by property and loan by loan. Values follow NOI at each property's valuation yield, then move with any yield shift. Loans are tested on their own security against their covenants.",
          "Ce face un scenariu nefavorabil veniturilor, valorii, acoperirii datoriei și capitalului propriu, pe proprietăți și pe credite. Valorile urmează NOI la randamentul de evaluare al fiecărei proprietăți, apoi se mișcă după schimbarea randamentului. Creditele sunt testate pe garanția proprie, față de covenante.",
        )} />
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="bar" style={{ flexWrap: "wrap", gap: 6 }}>
          {SCENARIO_PRESETS.map((p) => <Link key={p.key} className={`btn sm${p.key === key ? " primary" : ""}`} href={`/analysis/stress?s=${p.key}${pq}`}>{p.name[L]}</Link>)}
          {saved.map((p) => <Link key={p.key} className={`btn sm${p.key === key ? " primary" : ""}`} href={`/analysis/stress?s=${p.key}${pq}`}>{p.name[L]}</Link>)}
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}><b>{presetName}:</b> {shockText(shock, L)}.</p>
        <details className="more" open={custom}>
          <summary>{say("Set your own scenario", "Definește scenariul tău")}</summary>
          <form method="get">
            <input type="hidden" name="s" value="custom" />
            {property && <input type="hidden" name="property" value={property.id} />}
            <ShockFields s={shock} locale={L} />
            <div className="bar"><button className="btn primary" type="submit">{say("Run the scenario", "Rulează scenariul")}</button></div>
          </form>
          {ctx.canWrite && (
            <form action={saveScenarioAction} className="bar" style={{ marginTop: 10 }}>
              {Object.entries({ rent: shock.rent, vac: shock.vacancy, yld: shock.yieldShift, val: shock.value, rate: shock.rate, cost: shock.costs, fx: shock.fx }).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(+(v * 100).toFixed(2))} />)}
              <input type="hidden" name="top" value={shock.topTenants} />
              <input type="text" name="name" maxLength={80} placeholder={say("Name, for example Bank case 2027", "Nume, de exemplu Cazul băncii 2027")} aria-label={say("Scenario name", "Numele scenariului")} />
              <button className="btn" type="submit">{say("Save this scenario", "Salvează scenariul")}</button>
            </form>
          )}
        </details>
      </div>

      <div className="grid g2">
        <section className="card">
          <h2 className="sub-h">{property ? property.name : say("Portfolio", "Portofoliu")}</h2>
          <table className="tbl">
            <thead><tr><th /><th className="num">{say("Today", "Azi")}</th><th className="num">{say("In the scenario", "În scenariu")}</th><th className="num">{say("Change", "Schimbare")}</th></tr></thead>
            <tbody>{rows.map((x) => <tr key={x.label}><td>{x.label}</td><td className="num">{x.base}</td><td className="num"><b>{x.stressed}</b></td><td className="num">{x.delta}</td></tr>)}</tbody>
          </table>
          {r.lostTenants.length > 0 && <p className="small">{say("Tenants that stop paying:", "Chiriași care nu mai plătesc:")} {r.lostTenants.map((t, i) => <span key={t.key}>{i ? ", " : ""}<TenantLink id={t.key} name={t.label} /> ({money(t.rentAnnual, cur, L)} {say("a year", "pe an")})</span>)}.</p>}
          <p className="muted small">{say("LTV, ICR and DSCR are for the properties that secure loans. Interest rises only on floating debt not covered by a hedge in force.", "LTV, ICR și DSCR sunt pentru proprietățile care garantează credite. Dobânda crește doar pe datoria variabilă fără acoperire în vigoare.")}</p>
        </section>
        <section className="card scroll">
          <h2 className="sub-h">{say("Loans", "Credite")}</h2>
          {r.loans.length === 0 ? <p className="muted">{say("No loans in this scope.", "Niciun credit în această selecție.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Loan", "Credit")}</th><th className="num">LTV</th><th className="num">ICR</th><th className="num">DSCR</th><th className="num">{say("Broken", "Încălcate")}</th></tr></thead>
              <tbody>
                {r.loans.map((l) => (
                  <tr key={l.id}>
                    <td><Link className="link" href={`/debt/${l.id}`}>{l.name}</Link><div className="muted small">{l.lender}</div></td>
                    <td className="num">{pct(l.base.ltv, L, 0)} → <b>{pct(l.stressed.ltv, L, 0)}</b></td>
                    <td className="num">{ratio(l.base.icr, L)} → <b>{ratio(l.stressed.icr, L)}</b></td>
                    <td className="num">{ratio(l.base.dscr, L)} → <b>{ratio(l.stressed.dscr, L)}</b></td>
                    <td className="num">{l.stressed.breaches ? <span className="badge bad">{l.stressed.breaches}</span> : <span className="muted">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="risk-section">
        <h2>{say("Properties", "Proprietăți")}</h2>
        <div className="card scroll">
          <table className="tbl">
            <thead><tr>
              <th>{say("Property", "Proprietate")}</th><th className="num">{say("Yield used", "Randament folosit")}</th>
              <th className="num">{say("NOI today", "NOI azi")}</th><th className="num">{say("NOI in scenario", "NOI în scenariu")}</th>
              <th className="num">{say("Value today", "Valoare azi")}</th><th className="num">{say("Value in scenario", "Valoare în scenariu")}</th><th className="num">{say("Change", "Schimbare")}</th>
              <th className="num">{say("LTV today", "LTV azi")}</th><th className="num">{say("LTV in scenario", "LTV în scenariu")}</th>
            </tr></thead>
            <tbody>
              {r.properties.map((p) => (
                <tr key={p.id}>
                  <td><Link className="link" href={`/properties/${p.id}`}>{p.name}</Link><div className="muted small">{typeLabel(L, p.type)}{p.city ? `, ${p.city}` : ""}</div></td>
                  <td className="num">{pct(p.yield, L, 2)}</td>
                  <td className="num">{money(p.base.noi, cur, L)}</td>
                  <td className="num">{money(p.stressed.noi, cur, L)}</td>
                  <td className="num">{money(p.base.value, cur, L)}</td>
                  <td className="num"><b>{money(p.stressed.value, cur, L)}</b></td>
                  <td className="num"><Delta v={p.base.value > 0 ? (p.stressed.value - p.base.value) / p.base.value : null} kind="pct" locale={L} /></td>
                  <td className="num">{pct(p.base.ltv, L, 0)}</td>
                  <td className="num">{p.stressed.ltv != null && p.stressed.ltv > 0.7 ? <span className="neg"><b>{pct(p.stressed.ltv, L, 0)}</b></span> : pct(p.stressed.ltv, L, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{say("A property's debt is its share of each loan it secures, by value. Land and development projects keep their value unless you set a further value change.", "Datoria unei proprietăți este partea ei din fiecare credit pe care îl garantează, după valoare. Terenurile și proiectele în dezvoltare își păstrează valoarea dacă nu setezi o altă schimbare a valorii.")}</p>
        </div>
      </section>
    </>
  );
}
