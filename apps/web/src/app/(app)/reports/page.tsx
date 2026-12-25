import { addMonths, monthEnd, reportMonth, today } from "@trackr/domain";
import Link from "next/link";
import { Briefing, DataChecks, groupHref, groupTitle, Headline, URGENCY_LABEL } from "@/components/brief";
import { ConfirmButton, PrintButton } from "@/components/client-bits";
import { headlineItems } from "@/components/headline-items";
import { STAGES } from "@/components/risk-view";
import { TenantLink } from "@/components/tenant-link";
import { buildReport, changesSince, closedMonths, driftOf, readClosed } from "@/lib/closing";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money, monthLabel, num, pct } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";
import { briefing } from "@/lib/story";
import { closeMonthAction, reopenMonthAction } from "./actions";

const DRIFT = {
  noi: { en: "Net operating income, month", ro: "Venit operațional net, luna" }, collected: { en: "Collected on the month's charges", ro: "Încasat din sumele lunii" }, arrears: { en: "Overdue rent", ro: "Restanțe" },
  occupancy: { en: "Space let", ro: "Suprafață închiriată" }, value: { en: "Property value", ro: "Valoarea proprietăților" }, debt: { en: "Debt", ro: "Datorii" },
};
const KIND: Record<string, { en: string; ro: string }> = {
  payment: { en: "payments", ro: "plăți" }, expense: { en: "costs", ro: "costuri" }, charge: { en: "charges", ro: "sume de plată" }, valuation: { en: "valuations", ro: "evaluări" }, lease_version: { en: "lease terms", ro: "condiții de contract" },
};

/**
 * The monthly portfolio report, laid out as a document to print or save as PDF and send to a
 * board, a lender or an investor. The structure follows the usual monthly asset-management
 * pack: summary, NOI against budget, leasing, collections, debt, outlook, data notes. Every
 * figure comes from the same functions as the screens.
 */
export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const say = sayer(ctx.locale);
  const locale = ctx.locale;
  const sp = await searchParams;
  const now = today();
  const months = Array.from({ length: 12 }, (_, i) => reportMonth(addMonths(now, -i)));
  const picked = typeof sp.month === "string" && months.includes(sp.month) ? sp.month : months[0]!;
  // Every report is closed at the end of its month: it reads the records as they stood when the
  // next day began, so the last day counts in full and the same report never changes with the date it is opened.
  const asOf = `${addMonths(`${picked}-01`, 1).slice(0, 7)}-01`;
  const closed = monthEnd(`${picked}-01`);
  // A closed month prints the figures kept on the day it was closed, whatever was entered since.
  const [kept, live, shut] = await Promise.all([readClosed(ctx, picked), buildReport(ctx, picked), inOrg(ctx, closedMonths)]);
  const data = kept?.data ?? live;
  const drift = kept ? driftOf(kept.data, live) : [];
  const since = kept && drift.length > 0 ? await changesSince(ctx, kept) : {};
  const { dash, prev, groups, checks, loans, covenants, report: r } = data;
  const cur = dash.currency;
  const propertyName = new Map(data.propertyNames);
  const M = (v: number | null | undefined) => money(v, cur, locale);
  const full = (v: number | null | undefined) => money(v, cur, locale, { compact: false });
  const monthName = new Intl.DateTimeFormat(locale === "ro" ? "ro-RO" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${r.month}-01T00:00:00Z`));
  const ytdLabel = `${monthLabel(`${r.ytdMonths[0]}-01`, locale)} – ${monthLabel(`${r.month}-01`, locale)}`;

  const varPct = (a: number, b: number | null) => (b ? (a - b) / Math.abs(b) : null);
  const Var = ({ a, b }: { a: number; b: number | null }) => {
    const v = varPct(a, b);
    if (v == null) return <td className="num muted">–</td>;
    return <td className={`num ${v >= 0 ? "pos" : "neg"}`}>{v > 0 ? "+" : ""}{pct(v, locale, 1)}</td>;
  };

  // Variance commentary: the three largest gaps to the year-to-date budget, in words.
  const gaps = r.properties
    .filter((p) => p.ytd.budget != null)
    .map((p) => ({ p, d: p.ytd.noi - (p.ytd.budget ?? 0) }))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
    .slice(0, 3)
    .filter((x) => Math.abs(x.d) >= 1);
  const noBudget = r.properties.filter((p) => p.ytd.budget == null);

  const cfQuarters = [0, 1, 2, 3].map((q) => {
    const rows = dash.cashFlow.slice(q * 3, q * 3 + 3);
    const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((a, x) => a + f(x), 0);
    return {
      label: rows.length ? `${monthLabel(`${rows[0]!.month}-01`, locale)} – ${monthLabel(`${rows[rows.length - 1]!.month}-01`, locale)}` : "",
      rent: sum((x) => x.rent), sc: sum((x) => x.serviceCharge), opex: sum((x) => x.opex), debt: sum((x) => x.debtService), capex: sum((x) => x.capex), net: sum((x) => x.net),
    };
  });
  const collRate = (c: { billed: number; collected: number }) => (c.billed > 0 ? c.collected / c.billed : null);
  const maxQ = Math.max(...r.expiries.map((q) => q.pct), 0.0001);
  const k = dash.portfolio;

  if (data.propertyNames.length === 0)
    return (
      <>
        <div className="top"><h1>{say("Monthly report", "Raport lunar")}</h1></div>
        <div className="notice">{say("Import a rent roll first: the report is built from your properties, leases and costs.", "Importă întâi situația chiriilor: raportul se construiește din proprietăți, contracte și costuri.")}</div>
      </>
    );

  return (
    <div className="report">
      <div className="top noprint">
        <div>
          <h1>{say("Monthly report", "Raport lunar")}</h1>
        </div>
        <div className="grow" />
        <form className="titleblock" method="get" action="/reports">
          <label className="tb-cell" htmlFor="month">
            <span className="tb-lab">{say("Month", "Luna")}</span>
            <select id="month" name="month" defaultValue={picked}>
              {months.map((m) => <option key={m} value={m}>{monthLabel(`${m}-01`, locale)}{shut.has(m) ? ` (${say("closed", "închisă")})` : ""}</option>)}
            </select>
          </label>
          <div className="tb-cell tb-acts">
            <button className="btn" type="submit">{say("Show", "Arată")}</button>
            <a className="btn" href={`/api/export/portfolio?asOf=${asOf}&compare=yoy`}>Excel</a>
            <PrintButton label={say("Print or save as PDF", "Tipărește sau salvează PDF")} primary />
          </div>
        </form>
      </div>

      {sp.closed && <div className="notice ok noprint" role="status">{say(`${monthName} is closed. Its report stays as it is now.`, `${monthName} este închisă. Raportul rămâne așa cum este acum.`)}</div>}
      {sp.reopened && <div className="notice ok noprint" role="status">{say(`${monthName} is open again. Its report follows the records.`, `${monthName} este din nou deschisă. Raportul urmează înregistrările.`)}</div>}
      {typeof sp.error === "string" && <div className="notice err noprint" role="alert">{sp.error}</div>}
      <section className="rep-lock noprint">
        {kept ? (
          <>
            <div>
              <b>{say("This month is closed", "Luna este închisă")}</b>
              {drift.length === 0 ? <p>{say("The report shows the figures kept on closing. Today's records would give the same ones.", "Raportul arată cifrele păstrate la închidere. Înregistrările de azi ar da aceleași cifre.")}</p> : (
                <>
                  <p>{say("The report keeps the figures from closing. Entries made since then would change these:", "Raportul păstrează cifrele de la închidere. Ce s-a înregistrat de atunci ar schimba:")}</p>
                  <table className="tbl"><thead><tr><th>{say("Figure", "Cifra")}</th><th className="num">{say("In the report", "În raport")}</th><th className="num">{say("From today's records", "Din înregistrările de azi")}</th></tr></thead><tbody>
                    {drift.map((d) => {
                      const f = (v: number | null) => (v == null ? "–" : d.key === "occupancy" ? pct(v, locale, 1) : full(v));
                      return <tr key={d.key}><td>{DRIFT[d.key][locale]}</td><td className="num">{f(d.was)}</td><td className="num">{f(d.now)}</td></tr>;
                    })}
                  </tbody></table>
                  {Object.keys(since).length > 0 && <p className="muted small">{say("Added or changed since, dated in this month or before:", "Adăugate sau modificate de atunci, cu dată în această lună sau înainte:")} {Object.entries(since).map(([k, n]) => `${KIND[k]?.[locale] ?? k} ${n}`).join(", ")}.</p>}
                </>
              )}
            </div>
            {ctx.canAdmin && <form action={reopenMonthAction}><input type="hidden" name="month" value={picked} /><ConfirmButton className="btn" label={say("Reopen month", "Redeschide luna")} message={say("Reopen this month? The kept figures are dropped and the report follows today's records.", "Redeschizi luna? Cifrele păstrate se pierd, iar raportul urmează înregistrările de azi.")} /></form>}
          </>
        ) : (
          <>
            <div><b>{say("This month is open", "Luna este deschisă")}</b><p>{say("Payments or costs entered later with a date in this month will change the report. Close the month to keep it as it is.", "Plățile sau costurile introduse mai târziu cu dată în această lună vor schimba raportul. Închide luna ca să rămână așa cum este.")}</p></div>
            {ctx.canWrite && <form action={closeMonthAction}><input type="hidden" name="month" value={picked} /><button className="btn" type="submit">{say("Close month", "Închide luna")}</button></form>}
          </>
        )}
      </section>

      <article className="paper">
        <header className="rep-cover">
          <div className="rep-org">{ctx.orgName}</div>
          <h1>{say("Portfolio report", "Raport de portofoliu")} <span>{monthName}</span></h1>
          <div className="rep-meta">
            {say("Figures at the close of", "Cifre la închiderea zilei de")} {date(closed, locale)} · {say("Year to date", "De la începutul anului")} {ytdLabel} · {cur} · {kept ? say("Month closed", "Lună închisă") : say("Prepared", "Întocmit")} {date(kept ? kept.closedAt.toISOString() : now, locale)}{kept?.closedBy ? `, ${kept.closedBy}` : ""}
          </div>
        </header>

        <section className="rep-sec">
          <h2><span className="n">1</span>{say("Summary", "Rezumat")}</h2>
          <Headline items={headlineItems({ dash, prev, locale, tracksPayments: data.tracksPayments, links: false })} compareLabel={say(`vs ${date(addMonths(closed, -12), locale)}`, `față de ${date(addMonths(closed, -12), locale)}`)} />
          <Briefing title={say("The month in brief", "Luna pe scurt")} when="" sentences={briefing(dash, prev, groups, locale)} />
          <h3>{say("Most pressing decisions", "Cele mai presante decizii")}</h3>
          <table className="rep-t">
            <thead><tr><th>{say("When", "Când")}</th><th>{say("Item", "Subiect")}</th><th>{say("Property", "Proprietate")}</th><th className="num">{say("Money", "Bani")}</th></tr></thead>
            <tbody>
              {groups.filter((g) => g.urgency !== "later").slice(0, 6).map((g) => (
                <tr key={g.key}>
                  <td><span className={`urg ${g.urgency}`}>{URGENCY_LABEL[g.urgency][locale]}</span></td>
                  <td><Link href={groupHref(g)}>{groupTitle(g, locale)}</Link><div className="muted small">{g.reason[locale]}</div></td>
                  <td>{g.propertyId ? propertyName.get(g.propertyId) : say("Portfolio", "Portofoliu")}</td>
                  <td className="num nowrap">{g.impactPerYear != null ? <>{M(g.impactPerYear)}<div className="muted small">{g.impactKind === "owed" ? say("owed", "restant") : g.impactKind === "at_stake" ? say("at stake", "în joc") : say("a year", "pe an")}</div></> : "–"}</td>
                </tr>
              ))}
              {groups.filter((g) => g.urgency !== "later").length === 0 && <tr><td colSpan={4} className="muted">{say("Nothing needs a decision this quarter.", "Nimic nu cere o decizie în acest trimestru.")}</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="rep-sec">
          <h2><span className="n">2</span>{say("Net operating income against budget", "Venitul operațional net față de buget")}</h2>
          <table className="rep-t wide">
            <thead>
              <tr className="grp"><th /><th colSpan={3}>{monthLabel(`${r.month}-01`, locale)}</th><th colSpan={3}>{say("Year to date", "De la începutul anului")}</th><th colSpan={2}>{say("Last 12 months", "Ultimele 12 luni")}</th></tr>
              <tr>
                <th>{say("Property", "Proprietate")}</th>
                <th className="num">{say("Actual", "Realizat")}</th><th className="num">{say("Budget", "Buget")}</th><th className="num">{say("Var.", "Abatere")}</th>
                <th className="num">{say("Actual", "Realizat")}</th><th className="num">{say("Budget", "Buget")}</th><th className="num">{say("Var.", "Abatere")}</th>
                <th className="num">NOI</th><th className="num">{say("vs last year", "față de anul trecut")}</th>
              </tr>
            </thead>
            <tbody>
              {r.properties.map((p) => (
                <tr key={p.id}>
                  <td><Link href={`/properties/${p.id}`}>{p.name}</Link><div className="muted small">{typeLabel(locale, p.type)}</div></td>
                  <td className="num">{full(p.month.noi)}</td><td className="num muted">{p.month.budget == null ? "–" : full(p.month.budget)}</td><Var a={p.month.noi} b={p.month.budget} />
                  <td className="num">{full(p.ytd.noi)}</td><td className="num muted">{p.ytd.budget == null ? "–" : full(p.ytd.budget)}</td><Var a={p.ytd.noi} b={p.ytd.budget} />
                  <td className="num">{M(p.ttm.noi)}</td><Var a={p.ttm.noi} b={p.ttm.prior || null} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{say("Portfolio", "Portofoliu")}</th>
                <td className="num">{full(r.portfolio.month.noi)}</td><td className="num">{r.portfolio.month.budget == null ? "–" : full(r.portfolio.month.budget)}</td><Var a={r.portfolio.month.noi} b={r.portfolio.month.budget} />
                <td className="num">{full(r.portfolio.ytd.noi)}</td><td className="num">{r.portfolio.ytd.budget == null ? "–" : full(r.portfolio.ytd.budget)}</td><Var a={r.portfolio.ytd.noi} b={r.portfolio.ytd.budget} />
                <td className="num">{M(r.portfolio.ttm.noi)}</td><Var a={r.portfolio.ttm.noi} b={r.portfolio.ttm.prior || null} />
              </tr>
            </tfoot>
          </table>
          {(gaps.length > 0 || noBudget.length > 0) && (
            <ul className="rep-notes">
              {gaps.map(({ p, d }) => (
                <li key={p.id}>
                  <b>{p.name}</b>{" "}
                  {d < 0
                    ? say(`is ${full(-d)} below its year-to-date budget (${pct(varPct(p.ytd.noi, p.ytd.budget), locale, 1)}).`, `este cu ${full(-d)} sub bugetul de la începutul anului (${pct(varPct(p.ytd.noi, p.ytd.budget), locale, 1)}).`)
                    : say(`is ${full(d)} above its year-to-date budget (+${pct(varPct(p.ytd.noi, p.ytd.budget), locale, 1)}).`, `este cu ${full(d)} peste bugetul de la începutul anului (+${pct(varPct(p.ytd.noi, p.ytd.budget), locale, 1)}).`)}
                </li>
              ))}
              {noBudget.length > 0 && <li className="muted">{say(`No budget for ${noBudget.map((p) => p.name).join(", ")}.`, `Fără buget pentru ${noBudget.map((p) => p.name).join(", ")}.`)}</li>}
            </ul>
          )}
        </section>

        <section className="rep-sec">
          <h2><span className="n">3</span>{say("Occupancy and leasing", "Ocupare și închiriere")}</h2>
          <table className="rep-t">
            <thead><tr><th>{say("Property", "Proprietate")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("Let", "Închiriat")}</th><th className="num">{say("Years left", "Ani rămași")}</th><th className="num">{say("Overdue", "Restanțe")}</th></tr></thead>
            <tbody>
              {r.properties.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td><td className="num">{M(p.value)}</td><td className="num">{pct(p.occupancy, locale, 1)}</td>
                  <td className="num">{p.waultBreak == null ? "–" : num(p.waultBreak, locale, 1)}</td><td className="num">{p.arrears > 0.5 ? full(p.arrears) : "–"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th>{say("Portfolio", "Portofoliu")}</th><td className="num">{M(k.gav)}</td><td className="num">{pct(k.occPhysical, locale, 1)}</td><td className="num">{k.waultBreak == null ? "–" : num(k.waultBreak, locale, 1)}</td><td className="num">{full(k.arrears.total)}</td></tr></tfoot>
          </table>
          <p className="muted small">{say("Years left: rent-weighted years to the earlier of break and expiry (WAULT to break).", "Ani rămași: anii până la prima dintre reziliere și expirare, ponderați cu chiria (WAULT până la reziliere).")}</p>

          <h3>{say("Rent that can end, by quarter", "Chiria care se poate încheia, pe trimestre")}</h3>
          <div className="qbars" role="img" aria-label={say("Share of rent ending each quarter", "Ponderea chiriei care se încheie în fiecare trimestru")}>
            {r.expiries.map((q) => (
              <div key={q.label} className="qbar">
                <div className="qv">{q.rent > 0.5 ? pct(q.pct, locale, 0) : "–"}</div>
                <div className="qcol"><span style={{ height: `${(q.pct / maxQ) * 100}%` }} /></div>
                <div className="ql">{q.label}</div>
                <div className="qm">{q.rent > 0.5 ? M(q.rent) : ""}</div>
              </div>
            ))}
          </div>

          <h3>{say("Leases ending or with a break in the next six months", "Contracte care se încheie sau au reziliere în următoarele șase luni")}</h3>
          <table className="rep-t">
            <thead><tr><th>{say("Date", "Data")}</th><th>{say("Tenant", "Chiriaș")}</th><th>{say("Property", "Proprietate")}</th><th className="num">{say("Area", "Suprafață")}</th><th className="num">{say("Rent a year", "Chirie pe an")}</th><th>{say("Renewal", "Reînnoire")}</th></tr></thead>
            <tbody>
              {r.upcoming.slice(0, 12).map((u) => (
                <tr key={u.leaseId}>
                  <td>{date(u.date, locale)}{u.isBreak && <span className="muted small"> {say("break", "reziliere")}</span>}</td>
                  <td><TenantLink id={u.tenantId} name={u.tenantName} /></td>
                  <td>{propertyName.get(u.propertyId)}</td>
                  <td className="num">{num(u.area, locale)} {locale === "ro" ? "mp" : "sqm"}</td>
                  <td className="num">{full(u.rentAnnual)}</td>
                  <td className="muted">{STAGES.find((x) => x.key === (u.renewalStage ?? "none"))?.[locale] ?? u.renewalStage}</td>
                </tr>
              ))}
              {r.upcoming.length === 0 && <tr><td colSpan={6} className="muted">{say("None.", "Niciunul.")}</td></tr>}
            </tbody>
          </table>
          {r.upcoming.length > 12 && <p className="muted small">{say(`And ${r.upcoming.length - 12} more; the full list is under To decide.`, `Și încă ${r.upcoming.length - 12}; lista completă este la De decis.`)}</p>}
        </section>

        {data.tracksPayments && (
          <section className="rep-sec">
            <h2><span className="n">4</span>{say("Collections", "Încasări")}</h2>
            <div className="rep-pair">
              <table className="rep-t">
                <thead><tr><th /><th className="num">{say("Billed", "Facturat")}</th><th className="num">{say("Collected", "Încasat")}</th><th className="num">{say("Rate", "Rată")}</th></tr></thead>
                <tbody>
                  <tr><td>{monthLabel(`${r.month}-01`, locale)}</td><td className="num">{full(r.collections.month.billed)}</td><td className="num">{full(r.collections.month.collected)}</td><td className="num">{pct(collRate(r.collections.month), locale, 1)}</td></tr>
                  <tr><td>{say("Last 12 months", "Ultimele 12 luni")}</td><td className="num">{full(r.collections.ttm.billed)}</td><td className="num">{full(r.collections.ttm.collected)}</td><td className="num">{pct(collRate(r.collections.ttm), locale, 1)}</td></tr>
                </tbody>
              </table>
              <table className="rep-t">
                <thead><tr><th>{say("Days late", "Zile întârziere")}</th><th className="num">{say("Owed", "Datorat")}</th><th className="num">{say("Share", "Pondere")}</th></tr></thead>
                <tbody>
                  {[["0–30", k.arrears.d0_30], ["31–60", k.arrears.d31_60], ["61–90", k.arrears.d61_90], ["90+", k.arrears.d90plus]].map(([l, v]) => (
                    <tr key={l as string}><td>{l}</td><td className="num">{full(v as number)}</td><td className="num">{k.arrears.total > 0 ? pct((v as number) / k.arrears.total, locale, 0) : "–"}</td></tr>
                  ))}
                </tbody>
                <tfoot><tr><th>Total</th><td className="num">{full(k.arrears.total)}</td><td /></tr></tfoot>
              </table>
            </div>
            {r.debtors.length > 0 && (
              <>
                <h3>{say("Largest amounts owed", "Cele mai mari sume datorate")}</h3>
                <table className="rep-t">
                  <thead><tr><th>{say("Tenant", "Chiriaș")}</th><th>{say("Property", "Proprietate")}</th><th className="num">{say("Owed", "Datorat")}</th><th className="num">{say("Over 60 days", "Peste 60 de zile")}</th></tr></thead>
                  <tbody>
                    {r.debtors.map((d) => (
                      <tr key={d.tenantId}><td><TenantLink id={d.tenantId} name={d.tenantName} /></td><td>{propertyName.get(d.propertyId)}</td><td className="num">{full(d.arrears)}</td><td className={`num ${d.over60 > 0.5 ? "neg" : "muted"}`}>{d.over60 > 0.5 ? full(d.over60) : "–"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        )}

        {loans.length > 0 && (
          <section className="rep-sec">
            <h2><span className="n">{data.tracksPayments ? 5 : 4}</span>{say("Debt and covenants", "Credite și covenante")}</h2>
            <table className="rep-t">
              <thead><tr><th>{say("Loan", "Credit")}</th><th>{say("Lender", "Creditor")}</th><th className="num">{say("Balance", "Sold")}</th><th className="num">{say("Rate", "Dobândă")}</th><th className="num">{say("Ends", "Scadență")}</th></tr></thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id}><td><Link href={`/debt/${l.id}`}>{l.name}</Link></td><td>{l.lender}</td><td className="num">{full(l.balance)}</td><td className="num">{l.rate == null ? "–" : pct(l.rate, locale, 2)}</td><td className="num">{date(l.maturity, locale)}</td></tr>
                ))}
              </tbody>
              <tfoot><tr><th colSpan={2}>Total · LTV {pct(k.ltv, locale, 1)}</th><td className="num">{full(k.debt)}</td><td /><td /></tr></tfoot>
            </table>
            {covenants.length > 0 && (
              <table className="rep-t">
                <thead><tr><th>{say("Loan", "Credit")}</th><th>{say("Test", "Test")}</th><th className="num">{say("Actual", "Realizat")}</th><th className="num">{say("Limit", "Limită")}</th><th className="num">{say("Headroom", "Marjă")}</th><th className="num">{say("Cushion", "Rezervă")}</th></tr></thead>
                <tbody>
                  {covenants.map((c) => {
                    const isPct = c.kind === "ltv";
                    const f = (v: number | null) => (v == null ? "–" : isPct ? pct(v, locale, 1) : `${num(v, locale, 2)}x`);
                    return (
                      <tr key={c.covenantId}>
                        <td>{c.loanName}</td><td>{c.kind.toUpperCase()} {c.operator === "max" ? "≤" : "≥"}</td>
                        <td className="num">{f(c.actual)}</td><td className="num">{f(c.threshold)}</td>
                        <td className={`num ${c.headroom != null && c.headroom < 0.15 ? "neg" : ""}`}>{c.headroom == null ? "–" : pct(c.headroom, locale, 1)}</td>
                        <td className="num">{c.cushion == null ? "–" : M(c.cushion)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <p className="muted small">{say("Cushion: the fall in value (LTV) or in NOI (DSCR, ICR) that would breach the test.", "Rezervă: scăderea valorii (LTV) sau a NOI (DSCR, ICR) care ar încălca testul.")}</p>
          </section>
        )}

        <section className="rep-sec">
          <h2><span className="n">{2 + 2 + (data.tracksPayments ? 1 : 0) + (loans.length > 0 ? 1 : 0)}</span>{say("Next 12 months", "Următoarele 12 luni")}</h2>
          <p className="muted small">{say("Contracted rent only: a lease stops at its end date and no renewal is assumed. Costs from the budget, or the last 12 months' average.", "Doar chiria contractată: un contract se oprește la data de încheiere, fără reînnoire presupusă. Costuri din buget sau media ultimelor 12 luni.")}</p>
          <table className="rep-t">
            <thead><tr><th>{say("Quarter", "Trimestru")}</th><th className="num">{say("Rent", "Chirie")}</th><th className="num">{say("Service charges", "Taxe de servicii")}</th><th className="num">OPEX</th><th className="num">{say("Loan payments", "Plăți credite")}</th><th className="num">CAPEX</th><th className="num">{say("Net", "Net")}</th></tr></thead>
            <tbody>
              {cfQuarters.map((q) => (
                <tr key={q.label}><td>{q.label}</td><td className="num">{full(q.rent)}</td><td className="num">{full(q.sc)}</td><td className="num">{full(-q.opex)}</td><td className="num">{q.debt ? full(-q.debt) : "–"}</td><td className="num">{q.capex ? full(-q.capex) : "–"}</td><td className={`num ${q.net < 0 ? "neg" : ""}`}><b>{full(q.net)}</b></td></tr>
              ))}
            </tbody>
          </table>

          <h3>{say("Notes on the data", "Note despre date")}</h3>
          <DataChecks checks={checks} clean={data.clean} total={data.total} locale={locale} propertyName={propertyName} links={false} limit={20} open />
          <p className="muted small rep-foot">
            {say(
              "Every figure is computed by fixed, documented rules from the data in Nerva; a definition of each one is available on request.",
              "Fiecare cifră este calculată cu reguli fixe, documentate, din datele din Nerva; definiția fiecăreia este disponibilă la cerere.",
            )}
          </p>
        </section>
      </article>
    </div>
  );
}
