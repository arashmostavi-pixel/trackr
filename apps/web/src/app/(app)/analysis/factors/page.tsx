import { riskFactors, type Exposure } from "@trackr/domain";
import { AnalysisHead } from "@/components/analysis-head";
import { Delta, ratio } from "@/components/analysis-bits";
import { Chart } from "@/components/chart";
import { gradeLabel } from "@/components/risk-view";
import { loadAnalysis } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { money, pct } from "@/lib/format";
import { type Locale, sayer, sectorLabel, typeLabel } from "@/lib/i18n";

function Shares({ title, items, locale, currency, hhi, label }: { title: string; items: Exposure[]; locale: Locale; currency: string; hhi?: number | null; label?: (k: string) => string }) {
  const say = sayer(locale);
  const top = items.slice(0, 6);
  const rest = items.slice(6);
  const shown = rest.length ? [...top, { key: "_rest", label: say(`${rest.length} others`, `alte ${rest.length}`), amount: rest.reduce((a, x) => a + x.amount, 0), pct: rest.reduce((a, x) => a + x.pct, 0) }] : top;
  return (
    <div className="card">
      <header><h3>{title}</h3>{hhi != null && <span className="sub" title={say("Herfindahl index: the sum of squared shares. 1 is everything in one place.", "Indicele Herfindahl: suma pătratelor ponderilor. 1 înseamnă totul într-un loc.")}>{say("concentration", "concentrare")} {hhi.toFixed(2)}</span>}</header>
      {items.length === 0 ? <p className="muted">{say("Nothing here.", "Nimic aici.")}</p> : (
        <div className="barlist">
          {shown.map((x) => (
            <div className="row" key={x.key}>
              <span className="name">{x.key === "_rest" ? x.label : label ? label(x.key) : x.label}</span>
              <span className="num">{pct(x.pct, locale, 0)} <span className="muted small">{money(x.amount, currency, locale)}</span></span>
              <div className="track"><i style={{ width: `${Math.min(100, x.pct * 100)}%` }} /></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Which assumptions move equity the most, and where rent, value and debt sit. */
export default async function FactorsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope, settings } = await loadAnalysis(ctx, sp);
  const f = riskFactors(ds, scope, settings);
  const cur = ds.currency;
  const top = f.rows[0];
  const rateKey = (k: string) => (k === "fixed" ? say("Fixed", "Fixă") : k === "hedged" ? say("Floating, hedged", "Variabilă, acoperită") : say("Floating, open", "Variabilă, neacoperită"));
  const gradeKey = (k: string) => (k === "person" ? say("Natural persons", "Persoane fizice") : k === "none" ? gradeLabel(null, L) : gradeLabel(Number(k), L));
  return (
    <>
      <AnalysisHead tab="factors" locale={L} title={say("Risk factors", "Factori de risc")} properties={ds.properties} propertyId={property?.id ?? null}
        lede={say(
          `Each factor moved on its own, by a standard step. ${top ? `${top.name.en.replace(/ ±.*| \+.*/, "")} moves equity the most: ${money(top.down.equity, cur, L)}${top.equityPct != null ? ` (${pct(top.equityPct, L, 0)})` : ""}.` : ""} ${f.leverageMultiple ? `With debt, a 1% fall in value takes ${f.leverageMultiple.toFixed(1)}% off equity.` : ""}`,
          `Fiecare factor mișcat separat, cu un pas standard. ${top ? `${top.name.ro.replace(/ ±.*| \+.*/, "")} mișcă cel mai mult capitalul propriu: ${money(top.down.equity, cur, L)}${top.equityPct != null ? ` (${pct(top.equityPct, L, 0)})` : ""}.` : ""} ${f.leverageMultiple ? `Cu datoria, o scădere de 1% a valorii scade capitalul propriu cu ${f.leverageMultiple.toFixed(1)}%.` : ""}`,
        )} />
      <section className="card" style={{ marginBottom: 16 }}>
        <h2 className="sub-h">{say("Change in equity, bad side and good side", "Schimbarea capitalului propriu, în rău și în bine")}</h2>
        <Chart locale={L === "ro" ? "ro-RO" : "en-GB"} currency={cur} height={Math.max(220, f.rows.length * 40 + 50)} spec={{
          kind: "tornado", labels: f.rows.map((r) => r.name[L]), down: f.rows.map((r) => Math.round(r.down.equity)), up: f.rows.map((r) => (r.up ? Math.round(r.up.equity) : null)),
          names: { down: say("Bad side", "În rău"), up: say("Good side", "În bine") },
        }} />
      </section>
      <div className="card scroll">
        <table className="tbl">
          <thead><tr>
            <th>{say("Factor", "Factor")}</th><th>{say("Move", "Pas")}</th>
            <th className="num">{say("NOI", "NOI")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("Equity", "Capital propriu")}</th>
            <th className="num">{say("Equity %", "Capital %")}</th><th className="num">{say("LTV after", "LTV după")}</th><th className="num">{say("ICR after", "ICR după")}</th>
          </tr></thead>
          <tbody>
            {f.rows.flatMap((r) => [
              <tr key={`${r.key}-d`}>
                <td rowSpan={r.up ? 2 : 1}><b>{r.name[L]}</b></td>
                <td>{r.downLabel}</td>
                <td className="num"><Delta v={r.down.noi} kind="money" currency={cur} locale={L} /></td>
                <td className="num"><Delta v={r.down.value} kind="money" currency={cur} locale={L} /></td>
                <td className="num"><Delta v={r.down.equity} kind="money" currency={cur} locale={L} /></td>
                <td className="num">{r.equityPct != null ? <Delta v={r.equityPct} kind="pct" locale={L} /> : "–"}</td>
                <td className="num">{pct(r.down.ltv, L, 1)}</td>
                <td className="num">{ratio(r.down.icr, L)}</td>
              </tr>,
              ...(r.up ? [
                <tr key={`${r.key}-u`}>
                  <td>{r.upLabel}</td>
                  <td className="num"><Delta v={r.up.noi} kind="money" currency={cur} locale={L} /></td>
                  <td className="num"><Delta v={r.up.value} kind="money" currency={cur} locale={L} /></td>
                  <td className="num"><Delta v={r.up.equity} kind="money" currency={cur} locale={L} /></td>
                  <td className="num">{f.base.equity > 0 ? <Delta v={r.up.equity / f.base.equity} kind="pct" locale={L} /> : "–"}</td>
                  <td className="num">{pct(r.up.ltv, L, 1)}</td>
                  <td className="num">{ratio(r.up.icr, L)}</td>
                </tr>,
              ] : []),
            ])}
          </tbody>
        </table>
        <p className="muted small">{say(
          `Today: NOI ${money(f.base.noi, cur, L)}, value ${money(f.base.value, cur, L)}, debt ${money(f.base.debt, cur, L)}, equity ${money(f.base.equity, cur, L)}. Values follow NOI at each property's yield. Expected tenant default losses at today's credit grades: ${money(f.creditLossYear, cur, L)} a year.`,
          `Azi: NOI ${money(f.base.noi, cur, L)}, valoare ${money(f.base.value, cur, L)}, datorie ${money(f.base.debt, cur, L)}, capital propriu ${money(f.base.equity, cur, L)}. Valorile urmează NOI la randamentul fiecărei proprietăți. Pierderi așteptate din neplata chiriașilor la notele de azi: ${money(f.creditLossYear, cur, L)} pe an.`,
        )}</p>
      </div>
      <section className="risk-section">
        <h2>{say("Where the exposure sits", "Unde se află expunerea")}</h2>
        <div className="grid g3">
          <Shares title={say("Rent by property type", "Chirie pe tip de proprietate")} items={f.exposures.rentByType} hhi={f.concentration.rentByType} locale={L} currency={cur} label={(k) => typeLabel(L, k)} />
          <Shares title={say("Rent by city", "Chirie pe oraș")} items={f.exposures.rentByCity} hhi={f.concentration.rentByCity} locale={L} currency={cur} />
          <Shares title={say("Rent by tenant sector", "Chirie pe domeniul chiriașilor")} items={f.exposures.rentBySector} hhi={f.concentration.rentBySector} locale={L} currency={cur} label={(k) => (k === "none" ? say("Not recorded", "Neînregistrat") : sectorLabel(L, k))} />
          <Shares title={say("Rent by credit grade", "Chirie pe nota de credit")} items={f.exposures.rentByGrade} locale={L} currency={cur} label={gradeKey} />
          <Shares title={say("Rent by currency", "Chirie pe monedă")} items={f.exposures.rentByCurrency} locale={L} currency={cur} />
          <Shares title={say("Value by city", "Valoare pe oraș")} items={f.exposures.valueByCity} hhi={f.concentration.valueByCity} locale={L} currency={cur} />
          <Shares title={say("Debt by lender", "Datorie pe creditor")} items={f.exposures.debtByLender} hhi={f.concentration.debtByLender} locale={L} currency={cur} />
          <Shares title={say("Debt by interest type", "Datorie pe tipul dobânzii")} items={f.exposures.debtByRate} locale={L} currency={cur} label={rateKey} />
          <Shares title={say("Debt by currency", "Datorie pe monedă")} items={f.exposures.debtByCurrency} locale={L} currency={cur} />
        </div>
      </section>
    </>
  );
}
