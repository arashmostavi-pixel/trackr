import { DEFAULT_RISK_SETTINGS, LEASING_GROUPS, RISK_TAB_INDICATORS, thresholdOf } from "@trackr/domain";
import Link from "next/link";
import { resetRiskSettingsAction, saveRiskSettingsAction } from "../actions";
import { familyTitle, gradeLabel } from "@/components/risk-view";
import { requireCtx } from "@/lib/context";
import { sayer } from "@/lib/i18n";
import { getRiskSettings } from "@/lib/risk-store";

const FAMILIES = ["leverage", "refinancing", "rates", "income", "asset", "physical"] as const;
const show = (v: number | null | undefined, format: string) => (v == null || !Number.isFinite(v) ? "" : format === "pct" ? String(+(v * 100).toFixed(2)) : String(+v.toFixed(2)));

/**
 * The organization's targets, lender limits and leasing assumptions. Lender limits come from loan
 * agreements; targets are the owner's own comfort levels and never show as a breach.
 */
export default async function RiskSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const say = sayer(ctx.locale);
  const L = ctx.locale;
  const s = await getRiskSettings(ctx);
  const d = DEFAULT_RISK_SETTINGS;
  const can = ctx.canAdmin;
  const unit = (format: string) => (format === "pct" ? "%" : format === "ratio" ? "x" : format === "years" ? say("years", "ani") : format === "months" ? say("months", "luni") : "");
  const groupName: Record<string, string> = {
    office: say("Offices", "Birouri"), retail: say("Retail", "Comercial"), industrial: say("Industrial and logistics", "Industrial și logistică"),
    residential: say("Residential", "Rezidențial"), other: say("Other", "Altele"),
  };
  return (
    <>
      <div className="crumbs"><Link href="/risk">{say("Risks", "Riscuri")}</Link> / {say("Targets and assumptions", "Ținte și ipoteze")}</div>
      <div className="page-head">
        <div>
          <h1>{say("Targets and assumptions", "Ținte și ipoteze")}</h1>
          <p>{say(
            "Lender limits come from your loan agreements: going over one is a breach and shows in red. Targets are your own comfort levels: past a target, an item is marked for review, never as a breach. The leasing assumptions set the expected loss and the renewal plan. Trackr's defaults follow common valuation practice; change them to your own experience.",
            "Limitele creditorilor vin din contractele de credit: depășirea uneia este o încălcare și apare în roșu. Țintele sunt pragurile tale de confort: peste o țintă, un punct este marcat de revăzut, niciodată ca încălcare. Ipotezele de închiriere stabilesc pierderea așteptată și planul de reînnoiri. Valorile implicite Trackr urmează practica obișnuită de evaluare; schimbă-le după experiența ta.",
          )}</p>
        </div>
      </div>
      {sp.saved && <div className="notice ok" role="status">{say("Saved. The Risks tab now uses these values.", "Salvat. Tabul Riscuri folosește acum aceste valori.")}</div>}
      {sp.reset && <div className="notice ok" role="status">{say("Back to Trackr's defaults.", "Revenit la valorile implicite Trackr.")}</div>}
      {!can && <div className="notice" role="note">{say("Only an owner or asset manager can change these.", "Doar un proprietar sau administrator de active le poate schimba.")}</div>}

      <form action={saveRiskSettingsAction}>
        <fieldset disabled={!can} style={{ border: 0, padding: 0, margin: 0 }}>
          <section className="risk-section">
            <h2>{say("Leasing assumptions", "Ipoteze de închiriere")}</h2>
            <p className="lede">{say(
              "What usually happens when a lease ends. Valuers use the same four figures. Typical letting fees are 4 to 6% of the new lease's value and new tenants commonly get 1 to 3 months rent-free.",
              "Ce se întâmplă de obicei la finalul unui contract. Evaluatorii folosesc aceleași patru cifre. Comisioanele obișnuite sunt 4–6% din valoarea noului contract, iar chiriașii noi primesc de regulă 1–3 luni gratuite.",
            )}</p>
            <div className="card scroll">
              <table className="tbl">
                <thead><tr>
                  <th>{say("Space type", "Tip de spațiu")}</th>
                  <th className="num">{say("Chance the tenant stays, %", "Șansa de a rămâne, %")}</th>
                  <th className="num">{say("Months empty if it leaves", "Luni libere la plecare")}</th>
                  <th className="num">{say("Rent-free months for a new tenant", "Luni gratuite pentru chiriaș nou")}</th>
                  <th className="num">{say("Letting cost, % of a year's rent", "Cost de închiriere, % din chiria pe un an")}</th>
                </tr></thead>
                <tbody>
                  {LEASING_GROUPS.map((g) => (
                    <tr key={g}>
                      <td>{groupName[g]}</td>
                      <td className="num"><input type="text" className="num-in" name={`l_${g}_renewal`} inputMode="decimal" defaultValue={show(s.leasing[g].renewal, "pct")} placeholder={show(d.leasing[g].renewal, "pct")} aria-label={`${groupName[g]}: ${say("chance the tenant stays", "șansa de a rămâne")}`} /></td>
                      <td className="num"><input type="text" className="num-in" name={`l_${g}_downtime`} inputMode="decimal" defaultValue={show(s.leasing[g].downtime, "n")} aria-label={`${groupName[g]}: ${say("months empty", "luni libere")}`} /></td>
                      <td className="num"><input type="text" className="num-in" name={`l_${g}_freeRent`} inputMode="decimal" defaultValue={show(s.leasing[g].freeRent, "n")} aria-label={`${groupName[g]}: ${say("rent-free months", "luni gratuite")}`} /></td>
                      <td className="num"><input type="text" className="num-in" name={`l_${g}_lettingCost`} inputMode="decimal" defaultValue={show(s.leasing[g].lettingCost, "pct")} aria-label={`${groupName[g]}: ${say("letting cost", "cost de închiriere")}`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="risk-section">
            <h2>{say("Tenant default rates", "Rate de neplată ale chiriașilor")}</h2>
            <p className="lede">{say(
              "The chance a tenant stops paying within a year, by credit grade. Defaults follow long-run rating-agency default studies. Natural persons use the rate for tenants with no grade.",
              "Șansa ca un chiriaș să nu mai plătească într-un an, pe note de credit. Valorile implicite urmează studiile de neplată pe termen lung ale agențiilor de rating. Persoanele fizice folosesc rata pentru chiriașii fără notă.",
            )}</p>
            <div className="card">
              <div className="form-grid">
                {(["g1", "g2", "g3", "g4", "g5", "unrated"] as const).map((k) => (
                  <label key={k} className="field">
                    <span>{k === "unrated" ? say("No grade, %", "Fără notă, %") : `${gradeLabel(Number(k.slice(1)), L)}, %`}</span>
                    <input type="text" name={`pd_${k}`} inputMode="decimal" defaultValue={show(s.pd[k], "pct")} />
                  </label>
                ))}
                <label className="field">
                  <span>{say("Months of rent lost when a tenant fails", "Luni de chirie pierdute la neplată")}</span>
                  <input type="text" name="recoveryMonths" inputMode="decimal" defaultValue={s.recoveryMonths} />
                </label>
              </div>
            </div>
          </section>

          <section className="risk-section">
            <h2>{say("Lead times", "Termene")}</h2>
            <p className="lede">{say(
              "When an item enters the action plan. Renewal talks for commercial leases usually start 9 to 18 months before the end; lenders expect refinancing to start about a year before a loan ends.",
              "Când intră un punct în planul de acțiune. Discuțiile de reînnoire pentru contracte comerciale încep de obicei cu 9–18 luni înainte de final; creditorii se așteaptă ca refinanțarea să înceapă cu circa un an înainte de scadență.",
            )}</p>
            <div className="card">
              <div className="form-grid">
                <label className="field"><span>{say("Commercial renewal talks, months before the end", "Reînnoire comercială, luni înainte")}</span><input type="text" name="talkCommercial" inputMode="numeric" defaultValue={s.talkMonths.commercial} /></label>
                <label className="field"><span>{say("Residential renewals, months before the end", "Reînnoire rezidențială, luni înainte")}</span><input type="text" name="talkResidential" inputMode="numeric" defaultValue={s.talkMonths.residential} /></label>
                <label className="field"><span>{say("Refinancing, months before a loan ends", "Refinanțare, luni înainte de scadență")}</span><input type="text" name="refiLeadMonths" inputMode="numeric" defaultValue={s.refiLeadMonths} /></label>
              </div>
            </div>
          </section>

          <section className="risk-section">
            <h2>{say("Targets and lender limits", "Ținte și limite ale creditorilor")}</h2>
            <p className="lede">{say(
              "For a lender limit, give the level where it gets close and the level where it is over. For a target, give your comfort level. Percentages as percentages.",
              "Pentru o limită a creditorului, dă nivelul de la care e aproape și nivelul peste care e depășită. Pentru o țintă, dă pragul tău de confort. Procentele ca procente.",
            )}</p>
            {FAMILIES.map((f) => {
              const list = RISK_TAB_INDICATORS.filter((i) => i.family === f);
              if (!list.length) return null;
              return (
                <div key={f} className="card" style={{ marginBottom: 12 }}>
                  <h3 className="sub-h">{familyTitle(f, L)}</h3>
                  <table className="tbl">
                    <thead><tr><th>{say("Signal", "Indicator")}</th><th>{say("Kind", "Tip")}</th><th className="num">{say("Target, or close from", "Țintă, sau aproape de la")}</th><th className="num">{say("Over the limit at", "Peste limită la")}</th><th>{say("Better when", "Mai bine când")}</th></tr></thead>
                    <tbody>
                      {list.map((i) => {
                        const t = thresholdOf(i, s);
                        return (
                          <tr key={i.key}>
                            <td>{i.name[L]}</td>
                            <td>{i.kind === "limit" ? say("Lender limit", "Limită") : say("Your target", "Țintă")}</td>
                            <td className="num"><input type="text" className="num-in" name={`t_${i.key}`} inputMode="decimal" defaultValue={show(t.warn, i.format)} aria-label={`${i.name[L]}: ${say("target", "țintă")}`} /> <span className="muted small">{unit(i.format)}</span></td>
                            <td className="num">{i.kind === "limit" && i.key !== "covenantHeadroom" ? <><input type="text" className="num-in" name={`b_${i.key}`} inputMode="decimal" defaultValue={show(t.bad, i.format)} aria-label={`${i.name[L]}: ${say("limit", "limită")}`} /> <span className="muted small">{unit(i.format)}</span></> : <span className="muted small">–</span>}</td>
                            <td className="muted small">{i.worse === "above" ? say("lower", "mai mic") : say("higher", "mai mare")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </section>

          {can && <div className="bar"><button className="btn primary" type="submit">{say("Save targets and assumptions", "Salvează țintele și ipotezele")}</button></div>}
        </fieldset>
      </form>
      {can && (
        <form action={resetRiskSettingsAction} style={{ marginTop: 12 }}>
          <button className="btn" type="submit">{say("Reset to Trackr's defaults", "Revino la valorile implicite Trackr")}</button>
        </form>
      )}
    </>
  );
}
