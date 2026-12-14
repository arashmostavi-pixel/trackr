import Link from "next/link";
import { TenantLink } from "@/components/tenant-link";
import { SheetBlock } from "@/components/sheet-block";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { formatIban, loadMatching, SURE } from "@/lib/bank";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money, monthLabel } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { uploadAction } from "../../import/actions";
import { confirmMatchesAction, deleteAccountAction, ignoreTxAction, matchToTenantAction, rejectMatchAction, renameAccountAction, unmatchAction } from "../actions";

export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const say = sayer(ctx.locale);
  const m = await inOrg(ctx, (tx) => loadMatching(tx, id));
  if (!m) notFound();
  const { account, transactions, waiting, proposals, tenants, chargeInfo } = m;
  const tab = sp.tab === "all" ? "all" : "check";
  const byTx = new Map(proposals.map((p) => [p.txId, p]));
  const sure = proposals.filter((p) => p.confidence >= SURE);
  const money2 = (v: number, cur: string) => money(v, cur, ctx.locale, { compact: false, digits: 2 });
  const why = (how: string, fit: string) => {
    const who = { iban: say("paid from the same account as before", "a plătit din același cont ca înainte"), tax_id: say("tax ID in the details", "CUI-ul apare în detalii"), name: say("name matches the tenant", "numele se potrivește cu chiriașul") }[how];
    const amt = { exact: say("exact amount of one invoice", "suma exactă a unei facturi"), month: say("exact amount of a month's invoices", "suma exactă a facturilor unei luni"), oldest_first: say("covers the oldest invoices exactly", "acoperă exact cele mai vechi facturi"), partial: say("pays part of the rent", "plătește o parte din chirie"), overpaid: say("more than is owed", "mai mult decât datorează") }[fit];
    return `${who} · ${amt}`;
  };
  const period = (chargeId: string) => { const p = chargeInfo.get(chargeId)?.periodFrom; return p ? monthLabel(p.slice(0, 7), ctx.locale) : ""; };
  const back = (q = "") => `/bank/${id}${q}`;

  return (
    <>
      <div className="crumbs"><Link href="/bank">{say("Bank accounts", "Conturi bancare")}</Link></div>
      <div className="page-head">
        <div className="grow">
          <h1>{account.name ?? account.bank ?? say("Account", "Cont")}</h1>
          <p style={{ fontFamily: "var(--mono)" }}>{formatIban(account.iban)} · {account.currency}{account.bank ? ` · ${account.bank}` : ""}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={account.name ?? account.bank ?? "IBAN"} locale={ctx.locale} />
        {ctx.canWrite && (
          <form action={uploadAction} className="drop">
            <input type="hidden" name="template" value="bank_statement" />
            <input type="hidden" name="bankAccountId" value={id} />
            <input type="file" name="file" accept=".xlsx,.xls,.csv,.txt" required aria-label={say("Statement file", "Fișierul extrasului")} />
            <button className="btn primary" type="submit">{say("Upload statement", "Încarcă extrasul")}</button>
          </form>
        )}
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {sp.added && <div className="notice ok" role="status">{say("Account added. Now upload a statement exported from internet banking.", "Cont adăugat. Acum încarcă un extras exportat din internet banking.")}</div>}
      {typeof sp.matched === "string" && <div className="notice ok" role="status">{say(`${sp.matched} payments recorded against rent.`, `${sp.matched} plăți înregistrate pe chirii.`)}</div>}

      <nav className="tabs">
        <Link href={back()} className={tab === "check" ? "on" : undefined}>{say("To check", "De verificat")} ({waiting.length})</Link>
        <Link href={back("?tab=all")} className={tab === "all" ? "on" : undefined}>{say("All transactions", "Toate tranzacțiile")} ({transactions.length})</Link>
      </nav>

      {tab === "check" && (
        <>
          {transactions.length === 0 && (
            <div className="empty">
              <h3>{say("Upload your first statement", "Încarcă primul extras")}</h3>
              <p>{say("In internet banking, export the account statement as Excel or CSV. Upload it here with the button above. Uploading the same file again creates no duplicates.", "Din internet banking, exportă extrasul de cont ca Excel sau CSV. Încarcă-l aici cu butonul de sus. Reîncărcarea aceluiași fișier nu creează dubluri.")}</p>
            </div>
          )}
          {transactions.length > 0 && waiting.length === 0 && <div className="notice ok">{say("Everything received is matched or marked as not rent.", "Toate încasările sunt potrivite sau marcate ca nefiind chirie.")}</div>}
          {sure.length > 0 && ctx.canWrite && (
            <form action={confirmMatchesAction} className="preview" style={{ marginBottom: 12 }}>
              <input type="hidden" name="accountId" value={id} />
              <input type="hidden" name="all" value="sure" />
              <div style={{ flex: 1 }}><b>{say(`${sure.length} sure matches`, `${sure.length} potriviri sigure`)}</b><div className="small">{say("Same payer and the exact amount owed. Confirm them all at once.", "Același plătitor și exact suma datorată. Confirmă-le pe toate odată.")}</div></div>
              <button className="btn primary" type="submit">{say("Confirm all sure matches", "Confirmă toate potrivirile sigure")}</button>
            </form>
          )}
          {waiting.length > 0 && (
            <div className="card scroll">
              <table className="tbl">
                <thead><tr><th>{say("Date", "Data")}</th><th>{say("From", "De la")}</th><th className="num">{say("Received", "Încasat")}</th><th>{say("Suggested", "Propunere")}</th><th /></tr></thead>
                <tbody>
                  {waiting.map((t) => {
                    const p = byTx.get(t.id);
                    return (
                      <tr key={t.id}>
                        <td>{date(t.bookedOn, ctx.locale)}</td>
                        <td style={{ maxWidth: 300 }}><b>{t.counterpartyName ?? "–"}</b><div className="muted small">{t.reference}</div></td>
                        <td className="num">{money2(t.amount, t.currency)}</td>
                        <td style={{ minWidth: 240 }}>
                          {p ? (
                            <>
                              <span className={`badge ${p.confidence >= SURE ? "good" : "warn"}`}>{p.confidence >= SURE ? say("Sure", "Sigur") : say("Check", "Verifică")}</span> <b><TenantLink id={p.tenantId} name={p.tenantName} /></b>
                              <div className="small">{p.allocations.map((a) => `${period(a.chargeId)}: ${money2(a.amount, chargeInfo.get(a.chargeId)?.currency ?? "EUR")}`).join(" · ")}</div>
                              <div className="muted small">{why(p.how, p.fit)}</div>
                            </>
                          ) : (
                            <span className="muted">{say("No match found. Choose who paid, or mark it as not rent.", "Nicio potrivire. Alege cine a plătit sau marchează că nu e chirie.")}</span>
                          )}
                        </td>
                        <td>
                          {ctx.canWrite && (
                            <div className="bar nowrap end">
                              {p && (
                                <>
                                  <form action={confirmMatchesAction}><input type="hidden" name="accountId" value={id} /><input type="hidden" name="txId" value={t.id} /><button className="btn primary sm" type="submit">{say("Confirm", "Confirmă")}</button></form>
                                  <form action={rejectMatchAction}><input type="hidden" name="accountId" value={id} /><input type="hidden" name="txId" value={t.id} />{p.allocations.map((a) => <input key={a.chargeId} type="hidden" name="chargeId" value={a.chargeId} />)}<button className="btn sm" type="submit">{say("Not this", "Nu e asta")}</button></form>
                                </>
                              )}
                              {tenants.length > 0 && (
                                <form action={matchToTenantAction} className="bar nowrap">
                                  <input type="hidden" name="accountId" value={id} /><input type="hidden" name="txId" value={t.id} />
                                  <select name="tenantId" aria-label={say("Who paid", "Cine a plătit")} defaultValue="" required style={{ maxWidth: 130 }}>
                                    <option value="" disabled>{say("Who paid…", "Cine a plătit…")}</option>
                                    {tenants.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                                  </select>
                                  <button className="btn sm" type="submit">{say("Match", "Potrivește")}</button>
                                </form>
                              )}
                              <form action={ignoreTxAction}><input type="hidden" name="accountId" value={id} /><input type="hidden" name="txId" value={t.id} /><input type="hidden" name="ignored" value="1" /><button className="btn sm" type="submit" title={say("Own transfer, refund, interest…", "Transfer propriu, rambursare, dobândă…")}>{say("Not rent", "Nu e chirie")}</button></form>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "all" && (
        <div className="card scroll">
          {transactions.length === 0 ? <p className="muted">{say("No transactions yet.", "Nicio tranzacție încă.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Date", "Data")}</th><th>{say("From / to", "De la / către")}</th><th>{say("Details", "Detalii")}</th><th className="num">{say("Amount", "Sumă")}</th><th>{say("Status", "Stare")}</th><th /></tr></thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.id} style={t.ignored ? { opacity: 0.55 } : undefined}>
                    <td>{date(t.bookedOn, ctx.locale)}</td>
                    <td>{t.counterpartyName ?? "–"}</td>
                    <td className="muted small" style={{ maxWidth: 320 }}>{t.reference}</td>
                    <td className={`num ${t.amount < 0 ? "neg" : "pos"}`}>{money2(t.amount, t.currency)}</td>
                    <td>{t.paymentId ? <span className="badge good">{say("Rent", "Chirie")}: <TenantLink id={t.tenantId} name={t.tenantName ?? ""} /></span> : t.ignored ? <span className="badge">{say("Not rent", "Nu e chirie")}</span> : t.amount > 0 ? <span className="badge warn">{say("To check", "De verificat")}</span> : <span className="muted small">{say("Money out", "Plată")}</span>}</td>
                    <td>
                      {ctx.canWrite && t.paymentId && <form action={unmatchAction}><input type="hidden" name="accountId" value={id} /><input type="hidden" name="txId" value={t.id} /><ConfirmButton className="btn sm" label={say("Undo", "Anulează")} message={say("Remove the rent payment created from this line?", "Ștergi plata de chirie creată din această linie?")} /></form>}
                      {ctx.canWrite && t.ignored && <form action={ignoreTxAction}><input type="hidden" name="accountId" value={id} /><input type="hidden" name="txId" value={t.id} /><input type="hidden" name="ignored" value="0" /><input type="hidden" name="tab" value="all" /><button className="btn sm" type="submit">{say("Check again", "Verifică din nou")}</button></form>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {ctx.canWrite && (
        <details className="more" style={{ marginTop: 18 }}>
          <summary>{say("Account settings", "Setările contului")}</summary>
          <div className="card bar" style={{ marginTop: 6 }}>
            <form action={renameAccountAction} className="bar"><input type="hidden" name="id" value={id} /><input type="text" name="name" defaultValue={account.name ?? ""} placeholder={say("Name", "Denumire")} /><button className="btn" type="submit">{say("Rename", "Redenumește")}</button></form>
            <div className="grow" style={{ flex: 1 }} />
            <form action={deleteAccountAction}><input type="hidden" name="id" value={id} /><ConfirmButton className="btn danger" label={say("Remove account", "Elimină contul")} message={say("Remove this bank account? Payments already recorded stay.", "Elimini contul? Plățile deja înregistrate rămân.")} /></form>
          </div>
        </details>
      )}
    </>
  );
}
