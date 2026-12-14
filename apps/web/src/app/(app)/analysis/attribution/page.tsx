import { addMonths, performanceAttribution } from "@trackr/domain";
import Link from "next/link";
import { AnalysisHead } from "@/components/analysis-head";
import { Delta } from "@/components/analysis-bits";
import { Chart } from "@/components/chart";
import { loadAnalysis } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { date, money, pct } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";

/** Where the last 12 months' return came from: income or value, which properties, which segments. */
export default async function AttributionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope, period } = await loadAnalysis(ctx, sp);
  const prev = await getDataset(ctx.orgId, ctx.userId, addMonths(period.asOf, -12));
  const a = performanceAttribution(ds, prev, scope);
  const cur = ds.currency;
  const tag = L === "ro" ? "ro-RO" : "en-GB";
  const t = a.total;
  const rb = a.rentBridge;
  const nb = a.noiBridge;
  return (
    <>
      <AnalysisHead tab="attribution" locale={L} title={say("Performance attribution", "Atribuirea performanței")} properties={ds.properties} propertyId={property?.id ?? null}
        lede={say(
          `${date(a.from, L)} to ${date(a.to, L)}. Total return ${pct(t.totalReturn, L, 1)}: ${pct(t.incomeReturn, L, 1)} from income and ${pct(t.capitalReturn, L, 1)} from value.${a.levered.returnOnEquity != null ? ` On the owner's money, after interest: ${pct(a.levered.returnOnEquity, L, 1)}.` : ""}`,
          `${date(a.from, L)} – ${date(a.to, L)}. Randament total ${pct(t.totalReturn, L, 1)}: ${pct(t.incomeReturn, L, 1)} din venit și ${pct(t.capitalReturn, L, 1)} din valoare.${a.levered.returnOnEquity != null ? ` Pe banii proprietarului, după dobândă: ${pct(a.levered.returnOnEquity, L, 1)}.` : ""}`,
        )} />
      <div className="kpis c3" style={{ marginBottom: 16 }}>
        <div className="kpi"><span className="lab">{say("Total return", "Randament total")}</span><span className="val">{pct(t.totalReturn, L, 1)}</span><span className="sub">{money(t.noi + t.gain, cur, L)}</span></div>
        <div className="kpi"><span className="lab">{say("Income return", "Randament din venit")}</span><span className="val">{pct(t.incomeReturn, L, 1)}</span><span className="sub">{say(`NOI ${money(t.noi, cur, L)}`, `NOI ${money(t.noi, cur, L)}`)}</span></div>
        <div className="kpi"><span className="lab">{say("Capital return", "Randament din valoare")}</span><span className="val">{pct(t.capitalReturn, L, 1)}</span><span className="sub">{say(`value ${money(t.valueStart, cur, L)} to ${money(t.valueEnd, cur, L)}`, `valoare ${money(t.valueStart, cur, L)} la ${money(t.valueEnd, cur, L)}`)}</span></div>
        <div className="kpi"><span className="lab">{say("Return on equity, after interest", "Randamentul capitalului, după dobândă")}</span><span className="val">{pct(a.levered.returnOnEquity, L, 1)}</span><span className="sub">{say(`interest ${money(a.levered.interest, cur, L)}`, `dobândă ${money(a.levered.interest, cur, L)}`)}</span></div>
        <div className="kpi"><span className="lab">{say("Capital spent", "Investiții")}</span><span className="val">{money(t.capex, cur, L)}</span><span className="sub" /></div>
        <div className="kpi"><span className="lab">{say("Contracted rent a year", "Chirie contractată pe an")}</span><span className="val">{money(rb.end, cur, L)}</span><span className="sub"><Delta v={rb.end - rb.start} kind="money" currency={cur} locale={L} /></span></div>
      </div>
      {a.missing.length > 0 && <div className="notice" role="note">{say(`Left out, no value at both dates: ${a.missing.join(", ")}.`, `Excluse, fără valoare la ambele date: ${a.missing.join(", ")}.`)}</div>}
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <section className="card">
          <h2 className="sub-h">{say("Contracted rent a year: what changed", "Chiria contractată pe an: ce s-a schimbat")}</h2>
          <Chart locale={tag} currency={cur} height={240} spec={{ kind: "waterfall", labels: [say("A year ago", "Acum un an"), say("Leases ended", "Contracte încheiate"), say("New lettings", "Închirieri noi"), say("Rent changes", "Schimbări de chirie"), say("Today", "Azi")], values: [rb.start, rb.ended, rb.added, rb.changed, rb.end].map(Math.round), totals: [true, false, false, false, true] }} />
        </section>
        <section className="card">
          <h2 className="sub-h">{say("NOI over 12 months: what changed", "NOI pe 12 luni: ce s-a schimbat")}</h2>
          <Chart locale={tag} currency={cur} height={240} spec={{ kind: "waterfall", labels: [say("Year before", "Anul anterior"), say("Rent", "Chirie"), say("Service charge", "Servicii"), say("Other income", "Alte venituri"), say("Costs", "Costuri"), say("Last 12 months", "Ultimele 12 luni")], values: [nb.start, nb.rent, nb.serviceCharge, nb.otherIncome, nb.opex, nb.end].map(Math.round), totals: [true, false, false, false, false, true] }} />
        </section>
      </div>
      <section className="risk-section">
        <h2>{say("Properties", "Proprietăți")}</h2>
        <div className="card scroll">
          <table className="tbl">
            <thead><tr>
              <th>{say("Property", "Proprietate")}</th><th className="num">{say("Value a year ago", "Valoare acum un an")}</th><th className="num">{say("Value today", "Valoare azi")}</th>
              <th className="num">{say("Capital spent", "Investiții")}</th><th className="num">NOI</th><th className="num">{say("Income", "Venit")}</th><th className="num">{say("Capital", "Valoare")}</th>
              <th className="num">{say("Total", "Total")}</th><th className="num">{say("Weight", "Pondere")}</th><th className="num">{say("Contribution", "Contribuție")}</th>
            </tr></thead>
            <tbody>
              {a.rows.map((r) => (
                <tr key={r.id}>
                  <td><Link className="link" href={`/properties/${r.id}`}>{r.name}</Link><div className="muted small">{typeLabel(L, r.type)}{r.valueIsFallback ? say(", value is cost", ", valoarea este costul") : ""}</div></td>
                  <td className="num">{money(r.valueStart, cur, L)}</td>
                  <td className="num">{money(r.valueEnd, cur, L)}</td>
                  <td className="num">{r.capex ? money(r.capex, cur, L) : "–"}</td>
                  <td className="num">{money(r.noi, cur, L)}</td>
                  <td className="num">{pct(r.incomeReturn, L, 1)}</td>
                  <td className="num"><Delta v={r.capitalReturn} kind="pct" locale={L} /></td>
                  <td className="num"><b>{pct(r.totalReturn, L, 1)}</b></td>
                  <td className="num">{pct(r.weight, L, 0)}</td>
                  <td className="num"><Delta v={r.contribution} kind="pts" locale={L} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{say(
            "Income return = NOI / (value a year ago + half the capital spent). Capital return = (value today - value a year ago - capital spent) / the same. A property's contribution is its weight times its total return, in percentage points of the portfolio return. Return on equity = (NOI - interest + value gain) / (value a year ago - debt a year ago + half the capital spent).",
            "Randament din venit = NOI / (valoarea de acum un an + jumătate din investiții). Randament din valoare = (valoarea de azi - valoarea de acum un an - investiții) / aceeași bază. Contribuția unei proprietăți este ponderea ei înmulțită cu randamentul total, în puncte procentuale din randamentul portofoliului. Randamentul capitalului = (NOI - dobândă + creșterea valorii) / (valoarea de acum un an - datoria de acum un an + jumătate din investiții).",
          )}</p>
        </div>
      </section>
      <div className="grid g2">
        {[{ title: say("By property type", "Pe tip de proprietate"), rows: a.byType, label: (k: string) => typeLabel(L, k) }, { title: say("By city", "Pe oraș"), rows: a.byCity, label: (k: string) => k }].map((g) => (
          <section className="card" key={g.title}>
            <h2 className="sub-h">{g.title}</h2>
            <table className="tbl">
              <thead><tr><th /><th className="num">{say("Weight", "Pondere")}</th><th className="num">{say("Total return", "Randament total")}</th><th className="num">{say("Contribution", "Contribuție")}</th><th className="num">{say("Against the average", "Față de medie")}</th></tr></thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.key}><td>{g.label(r.key)}</td><td className="num">{pct(r.weight, L, 0)}</td><td className="num">{pct(r.totalReturn, L, 1)}</td><td className="num">{r.contribution != null ? `${new Intl.NumberFormat(L === "ro" ? "ro-RO" : "en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(r.contribution * 100)} pt` : "–"}</td><td className="num"><Delta v={r.relative} kind="pts" locale={L} /></td></tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      <p className="muted small">{say("Against the average: weight x (segment return - portfolio return). Positive segments lifted the portfolio's return; there is no outside benchmark, so the portfolio itself is the reference.", "Față de medie: pondere x (randamentul segmentului - randamentul portofoliului). Segmentele pozitive au ridicat randamentul portofoliului; nu există un reper extern, deci portofoliul însuși este referința.")}</p>
    </>
  );
}
