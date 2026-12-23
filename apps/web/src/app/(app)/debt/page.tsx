import { addMonths, debtService, loanBalance, today } from "@trackr/domain";
import { SheetBlock } from "@/components/sheet-block";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { HealthLabel } from "@/components/health";
import { loadLoans } from "@/lib/debt";
import { date, money, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";

/** All loans on one page: what is owed, what is due next and whether the bank's conditions are met. */
export default async function DebtPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  const asOf = today();
  const [loans, ds] = await Promise.all([loadLoans(ctx), getDataset(ctx.orgId, ctx.userId, asOf)]);
  const owed = ds.loans.reduce((a, l) => a + loanBalance(l, asOf), 0);
  const due12 = ds.loans.reduce((a, l) => { const s = debtService(l, asOf, addMonths(asOf, 12)); return a + s.principal + s.interest; }, 0);
  const value = ds.properties.filter((p) => ds.loans.some((l) => l.propertyIds.includes(p.id)) && p.value != null).reduce((a, p) => a + p.value!, 0);
  const needsAttention = loans.filter((l) => l.health === "bad" || l.health === "warn").length;
  const nextDue = loans.map((l) => l.next ? { ...l.next, loan: l } : null).filter((x) => x != null).sort((a, b) => a.date.localeCompare(b.date))[0];
  // Two loans can fall due on the same day: the bank account has to cover both.
  const sameDay = nextDue ? loans.filter((l) => l.next?.date === nextDue.date && l.currency === nextDue.loan.currency) : [];

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>{say("Loans", "Credite")}</h1>
          <p>{say("Every bank loan in one place: how much is left to pay, the next payment, and whether the bank's conditions are met. Keep the signed contract with each loan.", "Toate creditele într-un singur loc: cât mai este de plată, următoarea rată și dacă sunt respectate condițiile băncii. Păstrează contractul semnat la fiecare credit.")}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={say("Loans", "Credite")} locale={ctx.locale} />
        {ctx.canWrite && <Link className="btn primary" href="/debt/new">+ {say("Add a loan", "Adaugă un credit")}</Link>}
      </div>
      {sp.deleted && <div className="notice ok" role="status">{say("Loan removed.", "Credit șters.")}</div>}

      {loans.length === 0 ? (
        <div className="empty">
          <h3>{say("No loans yet", "Niciun credit încă")}</h3>
          <p>{say("Add your first loan with the amount, rate and final date from the contract, then upload the signed contract. Nerva builds the repayment schedule.", "Adaugă primul credit cu suma, dobânda și data finală din contract, apoi încarcă contractul semnat. Nerva construiește graficul de rambursare.")}</p>
          {ctx.canWrite && (
            <div className="bar">
              <Link className="btn primary" href="/debt/new">+ {say("Add a loan", "Adaugă un credit")}</Link>
              <Link className="btn" href="/import">{say("Import from Excel", "Importă din Excel")}</Link>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="kpis" style={{ marginBottom: 14 }}>
            <div className="kpi"><div className="lab">{say("Left to pay", "Rest de plată")}</div><div className="val">{money(owed, ctx.currency, ctx.locale)}</div><div className="sub">{say(`${loans.length} loans`, `${loans.length} credite`)}</div></div>
            <div className="kpi"><div className="lab">{say("Due in the next 12 months", "De plătit în următoarele 12 luni")}</div><div className="val">{money(due12, ctx.currency, ctx.locale)}</div><div className="sub">{say("Principal and interest", "Principal și dobândă")}</div></div>
            <div className="kpi"><div className="lab">{say("Next payment", "Următoarea rată")}</div><div className="val">{nextDue ? money(sameDay.reduce((a, l) => a + l.next!.amount, 0), nextDue.loan.currency, ctx.locale) : "–"}</div><div className="sub">{nextDue ? `${date(nextDue.date, ctx.locale)} · ${nextDue.loan.name}` : say("No schedule yet", "Fără grafic")}</div></div>
            <div className="kpi"><div className="lab">{say("Debt to property value", "Datorie / valoarea proprietăților")}</div><div className="val">{value > 0 ? pct(owed / value, ctx.locale) : "–"}</div><div className="sub">{say("Of the buildings used as security", "Din clădirile aduse în garanție")}</div></div>
            <div className="kpi"><div className="lab">{say("Need attention", "Necesită atenție")}</div><div className="val">{needsAttention}</div><div className="sub">{say("Loans close to or past a bank limit", "Credite aproape sau peste o limită a băncii")}</div></div>
          </div>
          <div className="card scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{say("Loan", "Credit")}</th>
                  <th className="num">{say("Left to pay", "Rest de plată")}</th>
                  <th className="num">{say("Rate", "Dobândă")}</th>
                  <th>{say("Next payment", "Următoarea rată")}</th>
                  <th>{say("Final date", "Scadență finală")}</th>
                  <th>{say("Bank conditions", "Condițiile băncii")}</th>
                  <th>{say("Contract", "Contract")}</th>
                </tr>
              </thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id}>
                    <td><Link className="link" href={`/debt/${l.id}`}><b>{l.name}</b></Link><div className="muted small">{l.lender}{l.properties.length ? ` · ${l.properties.map((p) => p.name).join(", ")}` : ""}</div></td>
                    <td className="num">{money(l.balance, l.currency, ctx.locale)}<div className="muted small">{say("of", "din")} {money(l.facility, l.currency, ctx.locale)}</div></td>
                    <td className="num">{l.ratePct == null ? "–" : pct(l.ratePct / 100, ctx.locale, 2)}<div className="muted small">{l.rateType === "fixed" ? say("fixed", "fixă") : (l.referenceRate ?? say("variable", "variabilă"))}</div></td>
                    <td>{l.next ? <>{money(l.next.amount, l.currency, ctx.locale, { compact: false })}<div className="muted small">{date(l.next.date, ctx.locale)}</div></> : <span className="muted">{say("No schedule", "Fără grafic")}</span>}</td>
                    <td>{date(l.maturity, ctx.locale)}</td>
                    <td><HealthLabel h={l.health} locale={ctx.locale} none={l.conditions.length === 0} /></td>
                    <td>{l.files > 0 ? <span className="badge good"><Icon name="file" size={11} /> {l.files}</span> : <span className="badge warn">{say("Missing", "Lipsă")}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
