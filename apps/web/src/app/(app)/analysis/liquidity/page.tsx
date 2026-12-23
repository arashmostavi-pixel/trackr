import { liquidityForecast } from "@trackr/domain";
import { AnalysisHead } from "@/components/analysis-head";
import { Chart } from "@/components/chart";
import { bankCash, liquiditySettings, loadAnalysis, pctParam } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { date, money, monthLabel, num, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { saveLiquidityAction } from "../actions";

/** Cash month by month: what comes in, what goes out, and when cash runs short. */
export default async function LiquidityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope, settings } = await loadAnalysis(ctx, sp);
  const stored = await liquiditySettings(ctx);
  const bank = await bankCash(ctx);
  // Until someone types an amount, the forecast starts from what the bank accounts show.
  const fromBank = !stored.openingOn && !stored.openingCash && bank.accounts > 0;
  const ls = fromBank ? { ...stored, openingCash: bank.cash } : stored;
  const months = [12, 24, 36].includes(Number(sp.months)) ? Number(sp.months) : 24;
  const refinance = sp.refi !== "no";
  const collectionStress = pctParam(sp, "cs", 0, 100);
  const rateRise = pctParam(sp, "rr", -5, 15);
  const r = liquidityForecast(ds, scope, { openingCash: ls.openingCash, minimumCash: ls.minimumCash, months, refinance, collectionStress, rateRise }, settings);
  const cur = ds.currency;
  const tag = L === "ro" ? "ro-RO" : "en-GB";
  const self = `/analysis/liquidity?${new URLSearchParams({ ...(property ? { property: property.id } : {}), months: String(months), refi: refinance ? "yes" : "no", ...(sp.cs ? { cs: String(sp.cs) } : {}), ...(sp.rr ? { rr: String(sp.rr) } : {}) }).toString()}`;
  const low = r.lowest;
  return (
    <>
      <AnalysisHead tab="liquidity" locale={L} title={say("Liquidity forecast", "Prognoza de lichiditate")} properties={ds.properties} propertyId={property?.id ?? null}
        keep={{ months: String(months), refi: refinance ? "yes" : "no" }}
        lede={say(
          `Cash for the next ${months} months, starting from ${money(ls.openingCash, cur, L, { compact: false })}${fromBank ? ` in ${bank.accounts} bank account${bank.accounts === 1 ? "" : "s"}${bank.on ? ` (${date(bank.on, L)})` : ""}` : ls.openingOn ? ` (entered ${date(ls.openingOn, L)})` : ""}. ${r.firstBelowMinimum ? `Cash falls below your minimum in ${monthLabel(r.firstBelowMinimum, L)}.` : "Cash stays above your minimum."} Lowest point: ${money(low.cash, cur, L)} in ${monthLabel(low.month, L)}.`,
          `Numerarul pentru următoarele ${months} luni, pornind de la ${money(ls.openingCash, cur, L, { compact: false })}${fromBank ? ` din ${bank.accounts} ${bank.accounts === 1 ? "cont bancar" : "conturi bancare"}${bank.on ? ` (${date(bank.on, L)})` : ""}` : ls.openingOn ? ` (introdus ${date(ls.openingOn, L)})` : ""}. ${r.firstBelowMinimum ? `Numerarul scade sub minimul tău în ${monthLabel(r.firstBelowMinimum, L)}.` : "Numerarul rămâne peste minimul tău."} Cel mai jos: ${money(low.cash, cur, L)} în ${monthLabel(low.month, L)}.`,
        )} />
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <form action={saveLiquidityAction} className="card">
          <h2 className="sub-h">{say("Cash today", "Numerar azi")}</h2>
          <input type="hidden" name="back" value={self} />
          <fieldset disabled={!ctx.canWrite} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="form-grid">
              <label className="field"><span>{say(`Cash in the bank today (${cur})`, `Numerar în bancă azi (${cur})`)}</span><input type="text" inputMode="decimal" name="openingCash" defaultValue={stored.openingCash || ""} placeholder={bank.accounts > 0 ? String(bank.cash) : "0"} />{bank.accounts > 0 && <small className="muted">{say(`Bank accounts show ${money(bank.cash, cur, L, { compact: false })}. Leave empty to use that.`, `Conturile bancare arată ${money(bank.cash, cur, L, { compact: false })}. Lasă gol pentru a folosi această sumă.`)}</small>}</label>
              <label className="field"><span>{say(`Minimum to keep (${cur})`, `Minimul de păstrat (${cur})`)}</span><input type="text" inputMode="decimal" name="minimumCash" defaultValue={ls.minimumCash || ""} placeholder="0" /></label>
            </div>
            {ctx.canWrite && <div className="bar"><button className="btn primary" type="submit">{say("Save cash", "Salvează numerarul")}</button></div>}
          </fieldset>
        </form>
        <form method="get" className="card">
          <h2 className="sub-h">{say("Assumptions", "Ipoteze")}</h2>
          {property && <input type="hidden" name="property" value={property.id} />}
          <div className="form-grid">
            <label className="field"><span>{say("Months", "Luni")}</span><select name="months" defaultValue={String(months)}><option value="12">12</option><option value="24">24</option><option value="36">36</option></select></label>
            <label className="field"><span>{say("Loans ending", "Credite la scadență")}</span><select name="refi" defaultValue={refinance ? "yes" : "no"}><option value="yes">{say("Refinanced up to the refinancing test", "Refinanțate până la testul de refinanțare")}</option><option value="no">{say("Repaid from cash", "Rambursate din numerar")}</option></select></label>
            <label className="field"><span>{say("Collect less, %", "Încasări mai mici, %")}</span><input type="text" inputMode="decimal" name="cs" defaultValue={sp.cs ? String(sp.cs) : ""} placeholder="0" /></label>
            <label className="field"><span>{say("Floating rates up, points", "Dobânzi variabile în sus, puncte")}</span><input type="text" inputMode="decimal" name="rr" defaultValue={sp.rr ? String(sp.rr) : ""} placeholder="0" /></label>
          </div>
          <div className="bar"><button className="btn" type="submit">{say("Update the forecast", "Actualizează prognoza")}</button></div>
        </form>
      </div>
      <div className="kpis c3" style={{ marginBottom: 16 }}>
        <div className="kpi"><span className="lab">{say("Lowest cash", "Numerar minim")}</span><span className={`val${low.cash < ls.minimumCash ? " neg" : ""}`}>{money(low.cash, cur, L)}</span><span className="sub">{monthLabel(low.month, L)}</span></div>
        <div className="kpi"><span className="lab">{say("Net cash, next 12 months", "Numerar net, 12 luni")}</span><span className={`val${r.netYear < 0 ? " neg" : ""}`}>{money(r.netYear, cur, L)}</span><span className="sub">{say(`collected ${pct(r.collectionRate, L, 1)} of rent billed`, `încasat ${pct(r.collectionRate, L, 1)} din chiria facturată`)}</span></div>
        <div className="kpi"><span className="lab">{say("Loans ending in the period", "Credite scadente în perioadă")}</span><span className="val">{money(r.balloons, cur, L)}</span><span className="sub">{r.balloons ? say(`${money(r.refinanced, cur, L)} refinanced`, `${money(r.refinanced, cur, L)} refinanțat`) : ""}</span></div>
        <div className="kpi"><span className="lab">{say("Debt service covered by cash", "Serviciul datoriei acoperit de numerar")}</span><span className="val">{r.cashCover == null ? "–" : say(`${num(r.cashCover, L, 1)} months`, `${num(r.cashCover, L, 1)} luni`)}</span><span className="sub" /></div>
        <div className="kpi"><span className="lab">{say("Runway", "Autonomie")}</span><span className="val">{r.runway == null ? say("Cash grows", "Numerarul crește") : say(`${num(r.runway, L, 0)} months`, `${num(r.runway, L, 0)} luni`)}</span><span className="sub" /></div>
        <div className="kpi"><span className="lab">{say("First month under the minimum", "Prima lună sub minim")}</span><span className={`val${r.firstBelowMinimum ? " neg" : ""}`}>{r.firstBelowMinimum ? monthLabel(r.firstBelowMinimum, L) : say("None", "Niciuna")}</span><span className="sub" /></div>
      </div>
      <section className="card" style={{ marginBottom: 16 }}>
        <h2 className="sub-h">{say("Cash at the end of each month", "Numerar la sfârșitul fiecărei luni")}</h2>
        <Chart locale={tag} currency={cur} height={280} spec={{ kind: "cashline", months: r.months.map((x) => monthLabel(x.month, L)), cash: r.months.map((x) => Math.round(x.cash)), net: r.months.map((x) => Math.round(x.net)), minimum: ls.minimumCash || null, labels: { cash: say("Cash", "Numerar"), net: say("Net in the month", "Net în lună"), minimum: say("Minimum", "Minim") } }} />
      </section>
      <div className="card scroll">
        <table className="tbl">
          <thead><tr>
            <th>{say("Month", "Luna")}</th><th className="num">{say("Rent and service charge", "Chirie și servicii")}</th><th className="num">{say("Collected", "Încasat")}</th>
            <th className="num">{say("Costs", "Costuri")}</th><th className="num">{say("Capital works", "Investiții")}</th><th className="num">{say("Interest", "Dobândă")}</th>
            <th className="num">{say("Repayments", "Rambursări")}</th><th className="num">{say("Loans ending", "Scadențe")}</th><th className="num">{say("Refinanced", "Refinanțat")}</th>
            <th className="num">{say("Net", "Net")}</th><th className="num">{say("Cash", "Numerar")}</th>
          </tr></thead>
          <tbody>
            {r.months.map((x) => (
              <tr key={x.month}>
                <td className="nowrap">{monthLabel(x.month, L)}</td>
                <td className="num">{money(x.rent + x.serviceCharge, cur, L)}</td>
                <td className="num">{money(x.collected, cur, L)}</td>
                <td className="num">{money(x.opex, cur, L)}</td>
                <td className="num">{x.capex ? money(x.capex, cur, L) : "–"}</td>
                <td className="num">{x.interest ? money(x.interest, cur, L) : "–"}</td>
                <td className="num">{x.principal ? money(x.principal, cur, L) : "–"}</td>
                <td className="num">{x.balloon ? <b>{money(x.balloon, cur, L)}</b> : "–"}</td>
                <td className="num">{x.refinanced ? money(x.refinanced, cur, L) : "–"}</td>
                <td className={`num ${x.net < 0 ? "neg" : ""}`}>{money(x.net, cur, L)}</td>
                <td className={`num ${x.cash < ls.minimumCash ? "neg" : ""}`}><b>{money(x.cash, cur, L)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">{say(
          "Rent is expected rent: each lease to its end, then the tenant stays with the chance in your leasing assumptions (moved by the renewal stage), or the space is re-let at market rent after the usual empty and rent-free months. Collected is that times the share of billed rent collected in the last 12 months. Costs are the budget, else the last 12 months' average; capital works are the CAPEX plan; debt is the repayment schedule. VAT is left out: it passes through.",
          "Chiria este chiria așteptată: fiecare contract până la final, apoi chiriașul rămâne cu șansa din ipotezele de închiriere (ajustată de stadiul reînnoirii), sau spațiul se reînchiriază la chiria de piață după lunile obișnuite libere și gratuite. Încasat înseamnă aceasta înmulțită cu ponderea chiriei facturate încasate în ultimele 12 luni. Costurile sunt bugetul, altfel media ultimelor 12 luni; investițiile sunt planul CAPEX; datoria este graficul de rambursare. TVA-ul nu este inclus: doar trece prin conturi.",
        )}</p>
      </div>
    </>
  );
}
