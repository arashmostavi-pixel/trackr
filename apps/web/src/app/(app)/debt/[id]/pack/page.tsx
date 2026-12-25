import { addMonths, computeDashboard, daysBetween, today } from "@trackr/domain";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoSelect, PrintButton } from "@/components/client-bits";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { loadLoans } from "@/lib/debt";
import { date, money, monthLabel, num, pct } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";

/**
 * What a bank asks for on one loan, as a document to print or save as PDF: the balance, its
 * conditions tested, the buildings pledged, who rents them and what is due. Only the buildings that
 * secure this loan are in it. Private persons are never named.
 */
export default async function LoanPackPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const L = ctx.locale;
  const say = sayer(L);
  const hide = (await searchParams).names === "hide";
  const asOf = today();
  const [[loan], ds] = await Promise.all([loadLoans(ctx, id), getDataset(ctx.orgId, ctx.userId, asOf)]);
  if (!loan) notFound();
  const ids = new Set(loan.properties.map((p) => p.id));
  const dash = computeDashboard(ds, ids);
  const k = dash.portfolio;
  const cur = ds.currency;
  const full = (v: number | null | undefined) => money(v, cur, L, { compact: false });
  const own = (v: number | null | undefined) => money(v, loan.currency, L, { compact: false });
  const props = ds.properties.filter((p) => ids.has(p.id));
  const kpis = new Map(dash.properties.map((p) => [p.id, p.kpis]));
  const code = new Map(ds.units.map((u) => [u.id, u.code]));
  const leases = ds.leases.filter((l) => ids.has(l.propertyId))
    .sort((a, b) => a.propertyId.localeCompare(b.propertyId) || (code.get(a.unitId) ?? "").localeCompare(code.get(b.unitId) ?? "", L, { numeric: true }));
  const alias = new Map<string, string>();
  for (const l of leases) if (!alias.has(l.tenantId)) alias.set(l.tenantId, say(`Tenant ${alias.size + 1}`, `Chiriaș ${alias.size + 1}`));
  const nameOf = (l: (typeof leases)[number]) => (hide ? alias.get(l.tenantId)! : l.tenantKind === "natural_person" ? say("Private person", "Persoană fizică") : l.tenantName);
  const late = new Map<string, number>();
  for (const c of ds.openCharges) if (ids.has(c.propertyId) && daysBetween(c.dueDate, asOf) > 0) late.set(`${c.leaseId}`, (late.get(c.leaseId) ?? 0) + c.gross - c.paid);
  const lateTotal = [...late.values()].reduce((a, b) => a + b, 0);
  const rentYear = leases.reduce((a, l) => a + l.contractedRent * 12, 0);
  const value = props.reduce((a, p) => a + (p.value ?? 0), 0);
  const horizon = addMonths(asOf, 12);
  const due = loan.schedule.filter((s) => s.date > asOf && s.date <= horizon);
  // Rent that can end in each year of the loan's remaining term.
  const endOf = (l: (typeof leases)[number]) => (l.breakDate && l.breakDate < l.end && l.breakDate >= asOf ? l.breakDate : l.end);
  const lastYear = Math.min(Number(loan.maturity.slice(0, 4)), Number(asOf.slice(0, 4)) + 9);
  const years = Array.from({ length: Math.max(1, lastYear - Number(asOf.slice(0, 4)) + 1) }, (_, i) => String(Number(asOf.slice(0, 4)) + i))
    .map((y) => ({ y, rent: leases.filter((l) => endOf(l).slice(0, 4) === y).reduce((a, l) => a + l.contractedRent * 12, 0) }));
  const cond: Record<string, string> = { ltv: say("Loan to value (LTV)", "Credit / valoare (LTV)"), dscr: say("Debt service cover (DSCR)", "Acoperirea serviciului datoriei (DSCR)"), icr: say("Interest cover (ICR)", "Acoperirea dobânzii (ICR)") };
  const fmt = (kind: string, v: number | null) => (v == null ? "–" : kind === "ltv" ? pct(v, L, 1) : `${num(v, L, 2)}x`);
  let n = 0;
  const H = ({ children }: { children: React.ReactNode }) => <h2><span className="n">{++n}</span>{children}</h2>;
  const missing = [
    props.length === 0 && say("no building is linked to this loan", "nicio clădire nu este legată de credit"),
    loan.schedule.length === 0 && say("there is no repayment schedule", "lipsește graficul de rambursare"),
    props.some((p) => p.valueIsFallback || p.value == null) && say(`no valuation for ${props.filter((p) => p.valueIsFallback || p.value == null).map((p) => p.name).join(", ")}`, `lipsește evaluarea pentru ${props.filter((p) => p.valueIsFallback || p.value == null).map((p) => p.name).join(", ")}`),
    loan.conditions.length === 0 && say("no bank condition is recorded", "nu este înregistrată nicio condiție a băncii"),
  ].filter(Boolean);

  return (
    <div className="report">
      <div className="crumbs noprint"><Link href="/debt">{say("Loans", "Credite")}</Link> / <Link href={`/debt/${id}`}>{loan.name}</Link> /</div>
      <div className="top noprint">
        <h1>{say("Bank pack", "Dosar pentru bancă")}</h1>
        <div className="grow" />
        <form method="get" className="bar">
          <AutoSelect name="names" label={say("Tenant names", "Numele chiriașilor")} defaultValue={hide ? "hide" : "show"} options={[{ value: "show", label: say("Show company names", "Arată numele firmelor") }, { value: "hide", label: say("Hide all names", "Ascunde toate numele") }]} />
        </form>
        <PrintButton label={say("Print or save as PDF", "Tipărește sau salvează PDF")} primary />
      </div>
      {missing.length > 0 && <div className="notice warn noprint">{say("Before you send it:", "Înainte să îl trimiți:")} {missing.join("; ")}.</div>}

      <article className="paper">
        <header className="rep-cover">
          <div className="rep-org">{ctx.orgName}</div>
          <h1>{loan.name} <span>{say("Information for", "Informare pentru")} {loan.lender}</span></h1>
          <div className="rep-meta">{say("Position on", "Situația la")} {date(asOf, L)}</div>
        </header>

        <section className="rep-sec">
          <H>{say("The loan", "Creditul")}</H>
          <table className="rep-t pack"><tbody>
            <tr><td>{say("Amount borrowed", "Suma împrumutată")}</td><td className="num">{own(loan.facility)}</td></tr>
            <tr><td>{say("Left to pay", "Rest de plată")}</td><td className="num"><b>{own(loan.balance)}</b></td></tr>
            <tr><td>{say("Interest rate", "Dobânda")}</td><td className="num">{loan.ratePct == null ? "–" : pct(loan.ratePct / 100, L, 2)}, {loan.rateType === "fixed" ? say("fixed", "fixă") : `${loan.referenceRate ?? ""} + ${loan.marginPct == null ? "–" : pct(loan.marginPct / 100, L, 2)}`}</td></tr>
            <tr><td>{say("Next payment", "Următoarea rată")}</td><td className="num">{loan.next ? `${own(loan.next.amount)}, ${date(loan.next.date, L)}` : "–"}</td></tr>
            <tr><td>{say("Payments in the next 12 months", "Rate în următoarele 12 luni")}</td><td className="num">{own(loan.next12)}</td></tr>
            <tr><td>{say("Final date", "Scadență finală")}</td><td className="num">{date(loan.maturity, L)}</td></tr>
          </tbody></table>
        </section>

        {loan.conditions.length > 0 && (
          <section className="rep-sec">
            <H>{say("Bank conditions", "Condițiile băncii")}</H>
            <table className="rep-t pack">
              <thead><tr><th>{say("Condition", "Condiție")}</th><th className="num">{say("Limit", "Limită")}</th><th className="num">{say("Today", "Azi")}</th><th className="num">{say("Can fall by", "Poate scădea cu")}</th><th>{say("Result", "Rezultat")}</th></tr></thead>
              <tbody>
                {loan.conditions.map((c) => (
                  <tr key={c.covenantId}><td>{cond[c.kind] ?? c.kind}</td><td className="num">{c.operator === "max" ? "≤" : "≥"} {fmt(c.kind, c.threshold)}</td><td className="num"><b>{fmt(c.kind, c.actual)}</b></td>
                    <td className="num">{c.cushion == null || c.cushion < 0 ? "–" : `${full(c.cushion)} ${c.kind === "ltv" ? say("of value", "din valoare") : say("of NOI", "din NOI")}`}</td>
                    <td>{c.headroom == null ? say("Cannot be measured", "Nu se poate măsura") : c.headroom >= 0 ? say("Met", "Respectată") : say("Not met", "Nerespectată")}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">{say("LTV: balance over the value of the buildings below. DSCR and ICR: net operating income of the last 12 months over the payments, or the interest, of the same months.", "LTV: soldul raportat la valoarea clădirilor de mai jos. DSCR și ICR: venitul operațional net din ultimele 12 luni raportat la ratele, respectiv dobânda, din aceleași luni.")}</p>
          </section>
        )}

        {props.length > 0 && (
          <section className="rep-sec">
            <H>{say("Buildings pledged", "Clădiri aduse în garanție")}</H>
            <table className="rep-t pack">
              <thead><tr><th>{say("Property", "Proprietate")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("Space let", "Închiriat")}</th><th className="num">{say("Rent a year", "Chirie pe an")}</th><th className="num">{say("NOI, 12 months", "NOI, 12 luni")}</th><th>{say("Insured until", "Asigurată până la")}</th></tr></thead>
              <tbody>
                {props.map((p) => {
                  const x = kpis.get(p.id)!;
                  return <tr key={p.id}><td>{p.name}<div className="muted small">{[typeLabel(L, p.type), p.city].filter(Boolean).join(", ")}</div></td>
                    <td className="num">{full(p.value)}<div className="muted small">{p.valueIsFallback ? say("cost, not valued", "cost, neevaluată") : date(p.valueDate, L)}</div></td>
                    <td className="num">{pct(x.occPhysical, L, 1)}</td><td className="num">{full(leases.filter((l) => l.propertyId === p.id).reduce((a, l) => a + l.contractedRent * 12, 0))}</td><td className="num">{full(x.noiTtm)}</td><td>{date(p.risk?.insuranceEndsOn, L)}</td></tr>;
                })}
              </tbody>
              {props.length > 1 && <tfoot><tr><th>Total</th><td className="num">{full(value)}</td><td className="num">{pct(k.occPhysical, L, 1)}</td><td className="num">{full(rentYear)}</td><td className="num">{full(k.noiTtm)}</td><td /></tr></tfoot>}
            </table>
          </section>
        )}

        {leases.length > 0 && (
          <section className="rep-sec">
            <H>{say("Who rents and until when", "Cine închiriază și până când")}</H>
            <table className="rep-t pack">
              <thead><tr><th>{say("Unit", "Spațiu")}</th><th>{say("Tenant", "Chiriaș")}</th><th className="num">{say("Area", "Suprafață")}</th><th className="num">{say("Rent a year", "Chirie pe an")}</th><th>{say("Break", "Reziliere")}</th><th>{say("Ends", "Se încheie")}</th>{ds.tracksPayments && <th className="num">{say("Overdue", "Restant")}</th>}</tr></thead>
              {props.map((p) => {
                const mine = leases.filter((l) => l.propertyId === p.id);
                const shown = new Set<string>();
                return mine.length === 0 ? null : (
                  <tbody key={p.id}>
                    {props.length > 1 && <tr><th colSpan={ds.tracksPayments ? 7 : 6}>{p.name}</th></tr>}
                    {mine.map((l) => {
                      // Arrears belong to the lease: shown once when it covers several units.
                      const first = !shown.has(l.leaseId);
                      shown.add(l.leaseId);
                      const o = first ? late.get(l.leaseId) ?? 0 : 0;
                      return <tr key={`${l.leaseId}${l.unitId}`}><td>{code.get(l.unitId)}</td><td>{nameOf(l)}</td><td className="num">{num(l.area, L)} {say("sqm", "mp")}</td><td className="num">{full(l.contractedRent * 12)}</td><td>{l.breakDate && l.breakDate >= asOf ? date(l.breakDate, L) : "–"}</td><td>{date(l.end, L)}</td>{ds.tracksPayments && <td className="num">{o > 0.5 ? full(o) : "–"}</td>}</tr>;
                    })}
                  </tbody>
                );
              })}
              <tfoot><tr><th colSpan={2}>Total</th><td className="num">{num(leases.reduce((a, l) => a + l.area, 0), L)} {say("sqm", "mp")}</td><td className="num">{full(rentYear)}</td><td colSpan={2}>{k.waultBreak == null ? "" : say(`${num(k.waultBreak, L, 1)} years on average`, `${num(k.waultBreak, L, 1)} ani în medie`)}</td>{ds.tracksPayments && <td className="num">{full(lateTotal)}</td>}</tr></tfoot>
            </table>
            <h3>{say("Rent that can end, by year", "Chiria care se poate încheia, pe ani")}</h3>
            <table className="rep-t pack"><thead><tr>{years.map((y) => <th key={y.y} className="num">{y.y}</th>)}</tr></thead><tbody><tr>{years.map((y) => <td key={y.y} className="num">{y.rent > 0.5 ? pct(y.rent / rentYear, L, 0) : "–"}</td>)}</tr></tbody></table>
            <p className="muted small">{say("Share of today's agreed rent, on the earlier of break and end date.", "Pondere din chiria convenită azi, la prima dintre reziliere și data de sfârșit.")}</p>
          </section>
        )}

        {due.length > 0 && (
          <section className="rep-sec">
            <H>{say("Payments, next 12 months", "Rate, următoarele 12 luni")}</H>
            <table className="rep-t pack">
              <thead><tr><th>{say("Date", "Data")}</th><th className="num">{say("Principal", "Principal")}</th><th className="num">{say("Interest", "Dobândă")}</th><th className="num">{say("Payment", "Rată")}</th><th className="num">{say("Left after", "Sold după")}</th></tr></thead>
              <tbody>{due.map((s) => <tr key={s.date}><td>{date(s.date, L)}</td><td className="num">{own(s.principal)}</td><td className="num">{own(s.interest)}</td><td className="num">{own(s.principal + s.interest)}</td><td className="num">{own(s.balance)}</td></tr>)}</tbody>
            </table>
          </section>
        )}

        {props.length > 0 && (
          <section className="rep-sec">
            <H>{say("Income and costs, last 12 months", "Venituri și costuri, ultimele 12 luni")}</H>
            <table className="rep-t pack">
              <thead><tr><th>{say("Month", "Luna")}</th><th className="num">{say("Rent", "Chirie")}</th><th className="num">{say("Service charges and other", "Taxe de servicii și altele")}</th><th className="num">{say("Costs", "Costuri")}</th><th className="num">NOI</th></tr></thead>
              <tbody>{dash.pnl.slice(-12).map((p) => <tr key={p.month}><td>{monthLabel(`${p.month}-01`, L)}</td><td className="num">{full(p.rent)}</td><td className="num">{full(p.serviceCharge + p.otherIncome)}</td><td className="num">{full(-p.opex)}</td><td className="num">{full(p.noi)}</td></tr>)}</tbody>
              <tfoot><tr><th>Total</th>{[(p: (typeof dash.pnl)[number]) => p.rent, (p: (typeof dash.pnl)[number]) => p.serviceCharge + p.otherIncome, (p: (typeof dash.pnl)[number]) => -p.opex, (p: (typeof dash.pnl)[number]) => p.noi].map((g, i) => <td key={i} className="num">{full(dash.pnl.slice(-12).reduce((a, p) => a + g(p), 0))}</td>)}</tr></tfoot>
            </table>
          </section>
        )}
      </article>
    </div>
  );
}
