import { today } from "@trackr/domain";
import { SheetBlock } from "@/components/sheet-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Chart } from "@/components/chart";
import { ConfirmButton } from "@/components/client-bits";
import { HealthLabel } from "@/components/health";
import { inOrg, requireCtx } from "@/lib/context";
import { loadLoans } from "@/lib/debt";
import { ACCEPT, listFiles, sizeLabel } from "@/lib/files";
import { date, money, num, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { addCovenantAction, deleteCovenantAction, deleteFileAction, deleteLoanAction, rebuildScheduleAction, uploadLoanFileAction } from "../actions";

export default async function LoanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const say = sayer(ctx.locale);
  const [[loan], files] = await Promise.all([loadLoans(ctx, id), inOrg(ctx, (tx) => listFiles(tx, "loan", id))]);
  if (!loan) notFound();
  const asOf = today();
  const m = (v: number | null | undefined) => money(v, loan.currency, ctx.locale);
  const exact = (v: number) => money(v, loan.currency, ctx.locale, { compact: false });
  const paid = loan.facility - loan.balance;
  const byYear = new Map<string, number>();
  for (const l of loan.schedule.filter((x) => x.date > asOf)) byYear.set(l.date.slice(0, 4), (byYear.get(l.date.slice(0, 4)) ?? 0) + l.principal);
  const kindLabel: Record<string, string> = { contract: say("Contract", "Contract"), amendment: say("Addendum", "Act adițional"), schedule: say("Bank schedule", "Grafic bancă"), statement: say("Statement", "Extras"), other: say("Other", "Altul") };
  const condLabel: Record<string, string> = { ltv: say("Loan to value (LTV)", "Credit / valoare (LTV)"), dscr: say("Debt service cover (DSCR)", "Acoperirea serviciului datoriei (DSCR)"), icr: say("Interest cover (ICR)", "Acoperirea dobânzii (ICR)"), other: say("Other", "Altă condiție") };
  const condExplain: Record<string, string> = {
    ltv: say("What is still owed, as a share of the buildings' value. The bank wants it to stay at or below the limit.", "Cât mai este de plată, ca procent din valoarea clădirilor. Banca vrea să rămână sub limită."),
    dscr: say("Yearly net rent divided by yearly loan payments. The bank wants it to stay at or above the limit.", "Venitul net anual împărțit la ratele anuale. Banca vrea să rămână peste limită."),
    icr: say("Yearly net rent divided by yearly interest. The bank wants it to stay at or above the limit.", "Venitul net anual împărțit la dobânda anuală. Banca vrea să rămână peste limită."),
  };
  const fmtCond = (kind: string, v: number | null) => (v == null ? "–" : kind === "ltv" ? pct(v, ctx.locale) : `${num(v, ctx.locale, 2)}x`);
  const back = `/debt/${id}`;

  return (
    <>
      <div className="crumbs"><Link href="/debt">{say("Loans", "Credite")}</Link></div>
      <div className="page-head">
        <div className="grow">
          <h1>{loan.name}</h1>
          <p>{loan.lender}{loan.properties.length ? ` · ${say("secured on", "garantat cu")} ${loan.properties.map((p) => p.name).join(", ")}` : ""}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={loan.name} locale={ctx.locale} />
        <Link className="btn" href={`/debt/${id}/pack`}>{say("Bank pack", "Dosar pentru bancă")}</Link>
        {ctx.canWrite && (
          <div className="bar">
            <Link className="btn" href={`/debt/${id}/edit`}>{say("Edit", "Editează")}</Link>
            <form action={deleteLoanAction}><input type="hidden" name="id" value={id} /><ConfirmButton label={say("Delete", "Șterge")} message={say("Delete this loan, its schedule and conditions?", "Ștergi creditul, graficul și condițiile?")} className="btn danger" /></form>
          </div>
        )}
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {sp.saved && <div className="notice ok" role="status">{say("Loan saved.", "Credit salvat.")}</div>}
      {typeof sp.built === "string" && <div className="notice ok" role="status">{say(`Schedule built: ${sp.built} payments.`, `Grafic construit: ${sp.built} rate.`)}</div>}
      {sp.uploaded && <div className="notice ok" role="status">{say("File uploaded.", "Fișier încărcat.")}</div>}

      <div className="grid g23">
        <div className="card">
          <header><h3>{say("Where it stands", "Situația")}</h3><span className="sub">{say("Today", "Azi")}, {date(asOf, ctx.locale)}</span></header>
          <div className="big">{m(loan.balance)}</div>
          <div className="muted">{say("left to pay of", "rest de plată din")} {m(loan.facility)} · {loan.facility > 0 ? pct(paid / loan.facility, ctx.locale, 0) : "–"} {say("repaid", "rambursat")}</div>
          <div className="barlist" style={{ margin: "10px 0 16px" }}><div className="row"><div className="track"><i style={{ width: `${loan.facility > 0 ? Math.min(100, (paid / loan.facility) * 100) : 0}%`, background: "var(--good)" }} /></div></div></div>
          <dl className="facts">
            <div><dt>{say("Next payment", "Următoarea rată")}</dt><dd>{loan.next ? `${exact(loan.next.amount)} · ${date(loan.next.date, ctx.locale)}` : "–"}</dd></div>
            <div><dt>{say("Due in 12 months", "De plată în 12 luni")}</dt><dd>{m(loan.next12)}</dd></div>
            <div><dt>{say("Interest rate today", "Dobânda azi")}</dt><dd>{loan.ratePct == null ? "–" : pct(loan.ratePct / 100, ctx.locale, 2)} <span className="muted small">{loan.rateType === "fixed" ? say("fixed", "fixă") : `${loan.referenceRate ?? ""} ${loan.baseRatePct ?? "?"}% + ${loan.marginPct ?? "?"}%`}</span></dd></div>
            <div><dt>{say("Final repayment", "Ultima rată")}</dt><dd>{date(loan.maturity, ctx.locale)}</dd></div>
            {loan.rateType === "floating" && (
              <div><dt>{say("Interest-rate hedge", "Acoperirea dobânzii")}</dt><dd>{loan.hedgeKind == null ? <span className="muted">{say("Not recorded", "Neînregistrată")}</span> : loan.hedgeKind === "none" ? say("None", "Niciuna") : <>{loan.hedgeKind === "swap" ? "Swap" : "Cap"}, {pct((loan.hedgedPct ?? 0) / 100, ctx.locale, 0)} <span className="muted small">{say("until", "până la")} {date(loan.hedgeEndsOn, ctx.locale)}</span>{loan.hedgeEndsOn != null && loan.hedgeEndsOn < loan.maturity && <span className="urgent warn">{say("ends before the loan", "se termină înaintea creditului")}</span>}</>}</dd></div>
            )}
            <div><dt>{say("Signed", "Semnat")}</dt><dd>{date(loan.signedOn, ctx.locale)}</dd></div>
            <div><dt>{say("Repaid", "Rambursare")}</dt><dd>{{ annuity: say("Equal payments", "Rate egale"), linear: say("Equal principal", "Principal egal"), bullet: say("All at the end", "La final"), custom: say("Bank's schedule", "Graficul băncii") }[loan.amortisation] ?? loan.amortisation} · {{ 1: say("monthly", "lunar"), 3: say("quarterly", "trimestrial"), 6: say("6-monthly", "semestrial"), 12: say("yearly", "anual") }[loan.frequency] ?? ""}</dd></div>
          </dl>
          {loan.notes && <p className="muted" style={{ marginBottom: 0 }}>{loan.notes}</p>}
        </div>

        <div className="card" id="conditions">
          <header><h3>{say("Bank conditions", "Condițiile băncii")}</h3><HealthLabel h={loan.health} locale={ctx.locale} none={loan.conditions.length === 0} /></header>
          {loan.conditions.length === 0 && <p className="muted">{say("The contract usually sets limits the owner must keep, such as a maximum LTV. Add them so Nerva warns you before one is broken.", "Contractul stabilește de obicei limite de respectat, precum un LTV maxim. Adaugă-le ca Nerva să te avertizeze din timp.")}</p>}
          {loan.conditions.map((c) => (
            <div key={c.covenantId} className="finding" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
              <div>
                <div className="title">{condLabel[c.kind] ?? c.kind}</div>
                <div className="why">{condExplain[c.kind]}</div>
                <div className="what">{say("Limit", "Limită")} {c.operator === "max" ? "≤" : "≥"} {fmtCond(c.kind, c.threshold)} · {say("now", "acum")} <b>{fmtCond(c.kind, c.actual)}</b></div>
                {c.actual == null && <div className="muted small">{c.kind === "ltv" ? say("To measure it, choose Edit, link the buildings used as security and add their valuation.", "Pentru calcul, alege Editează, leagă clădirile aduse în garanție și adaugă evaluarea lor.") : say("Needs the buildings used as security and a repayment schedule.", "Necesită clădirile aduse în garanție și graficul de rambursare.")}</div>}
              </div>
              <div className="stack-v">
                <HealthLabel h={c.health} locale={ctx.locale} />
                {ctx.canWrite && <form action={deleteCovenantAction} style={{ marginTop: 6 }}><input type="hidden" name="id" value={id} /><input type="hidden" name="covenantId" value={c.covenantId} /><button className="btn sm" type="submit">{say("Remove", "Elimină")}</button></form>}
              </div>
            </div>
          ))}
          {ctx.canWrite && (
            <form action={addCovenantAction} className="bar" style={{ marginTop: 10 }}>
              <input type="hidden" name="id" value={id} />
              <select name="kind" aria-label={say("Condition", "Condiție")}>
                <option value="ltv">{say("Max LTV %", "LTV maxim %")}</option>
                <option value="dscr">{say("Min DSCR (x)", "DSCR minim (x)")}</option>
                <option value="icr">{say("Min ICR (x)", "ICR minim (x)")}</option>
              </select>
              <input type="text" name="threshold" inputMode="decimal" placeholder="65 / 1,20" style={{ width: 90 }} aria-label={say("Limit", "Limită")} />
              <button className="btn" type="submit">{say("Add", "Adaugă")}</button>
            </form>
          )}
        </div>
      </div>

      <h2 id="documents">{say("Documents", "Documente")}</h2>
      <div className="card">
        {files.length === 0 && <div className="notice warn">{say("The signed contract is not uploaded yet. Keep it here so anyone in the team can open it.", "Contractul semnat nu este încă încărcat. Păstrează-l aici ca oricine din echipă să îl poată deschide.")}</div>}
        <div className="files">
          {files.map((f) => (
            <div key={f.id} className="file">
              <span className="ic">{f.fileName.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
              <div style={{ minWidth: 0 }}>
                <a className="link" href={`/api/files/${f.id}`} target="_blank" rel="noopener">{f.fileName}</a>
                <div className="muted small">{kindLabel[f.kind] ?? f.kind} · {sizeLabel(f.sizeBytes)} · {date(f.createdAt.toISOString(), ctx.locale)}{f.note ? ` · ${f.note}` : ""}</div>
              </div>
              <div className="bar">
                <a className="btn sm" href={`/api/files/${f.id}`} download>{say("Download", "Descarcă")}</a>
                {ctx.canWrite && <form action={deleteFileAction}><input type="hidden" name="fileId" value={f.id} /><input type="hidden" name="back" value={`${back}#documents`} /><ConfirmButton label={say("Delete", "Șterge")} message={say("Delete this file?", "Ștergi fișierul?")} /></form>}
              </div>
            </div>
          ))}
        </div>
        {ctx.canWrite && (
          <form action={uploadLoanFileAction} className="drop" style={{ marginTop: files.length ? 10 : 0 }}>
            <input type="hidden" name="id" value={id} />
            <input type="file" name="file" accept={ACCEPT} required aria-label={say("File", "Fișier")} />
            <select name="kind" defaultValue={files.length ? "amendment" : "contract"} aria-label={say("Type", "Tip")}>
              {Object.entries(kindLabel).filter(([k]) => k !== "statement").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input type="text" name="note" placeholder={say("Note (optional)", "Notă (opțional)")} />
            <button className="btn primary" type="submit">{say("Upload", "Încarcă")}</button>
            <span className="muted small">{say("PDF, Word, Excel or a scan, up to 15 MB", "PDF, Word, Excel sau scanare, până la 15 MB")}</span>
          </form>
        )}
      </div>

      <h2>{say("Repayment schedule", "Graficul de rambursare")}</h2>
      {loan.schedule.length === 0 ? (
        <div className="empty">
          <h3>{say("No schedule yet", "Niciun grafic încă")}</h3>
          <p>{say("Build one from the loan's terms. For exact figures, import the Excel schedule the bank sent you.", "Construiește-l din datele creditului. Pentru cifre exacte, importă graficul Excel primit de la bancă.")}</p>
          {ctx.canWrite && (
            <div className="bar">
              {loan.amortisation !== "custom" && <form action={rebuildScheduleAction}><input type="hidden" name="id" value={id} /><button className="btn primary" type="submit">{say("Build from terms", "Construiește din date")}</button></form>}
              <Link className="btn" href="/import">{say("Import bank schedule", "Importă graficul băncii")}</Link>
            </div>
          )}
        </div>
      ) : (
        <div className="grid g23">
          <div className="card scroll">
            <table className="tbl">
              <thead><tr><th>{say("Date", "Data")}</th><th className="num">{say("Principal", "Principal")}</th><th className="num">{say("Interest", "Dobândă")}</th><th className="num">{say("Payment", "Rată")}</th><th className="num">{say("Left after", "Sold după")}</th></tr></thead>
              <tbody>
                {loan.schedule.map((l) => (
                  <tr key={l.date} className={loan.next?.date === l.date ? "sel" : undefined} style={l.date <= asOf ? { opacity: 0.55 } : undefined}>
                    <td>{date(l.date, ctx.locale)}{loan.next?.date === l.date && <> <span className="badge info">{say("next", "următoarea")}</span></>}</td>
                    <td className="num">{exact(l.principal)}</td>
                    <td className="num">{exact(l.interest)}</td>
                    <td className="num">{exact(l.principal + l.interest)}</td>
                    <td className="num">{exact(l.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <div className="card">
              <header><h3>{say("Principal repaid per year", "Principal rambursat pe an")}</h3></header>
              <Chart spec={{ kind: "ladder", years: [...byYear.keys()], principal: [...byYear.values()], label: say("Principal", "Principal") }} locale={ctx.locale === "ro" ? "ro-RO" : "en-GB"} currency={loan.currency} height={220} />
            </div>
            {ctx.canWrite && loan.amortisation !== "custom" && (
              <form action={rebuildScheduleAction} className="card" style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={id} />
                <p className="muted small" style={{ marginTop: 0 }}>{say("Built from the terms with interest = balance × rate × months ÷ 12. The bank's own figures differ by a few units; import its schedule for exact amounts. Rebuild after a rate change.", "Calculat din date cu dobânda = sold × rată × luni ÷ 12. Cifrele băncii diferă puțin; importă graficul băncii pentru sume exacte. Reconstruiește după o schimbare de dobândă.")}</p>
                <ConfirmButton className="btn" label={say("Rebuild from terms", "Reconstruiește din date")} message={say("Replace the planned payments with a schedule built from the current terms?", "Înlocuiești ratele planificate cu un grafic calculat din datele actuale?")} />
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
