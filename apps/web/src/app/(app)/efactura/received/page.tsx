import type { ParsedInvoice, Suggestion } from "@trackr/domain/efactura";
import Link from "next/link";
import { EfacturaHead, EfacturaNotices } from "@/components/efactura-head";
import { requireCtx } from "@/lib/context";
import { COST_LINES, efacturaState, listReceived } from "@/lib/efactura";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { bookAction, deleteRuleAction, ignoreAction, refreshAction } from "../actions";

const TABS = ["new", "booked", "ignored", "rules"] as const;

/**
 * Invoices suppliers sent to the organization's companies, as ANAF delivers them. Each one comes
 * with a proposal (property and cost type) and its reason; booking it makes it a property cost,
 * and remembering the choice books that supplier's next invoices the same way.
 */
export default async function ReceivedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const tab = TABS.find((t) => t === sp.tab) ?? "new";
  const st = await efacturaState(ctx);
  const { rows, props, rules } = await listReceived(ctx, tab === "rules" ? "new" : tab);
  const connected = !!st.connection?.hasTokens && st.connection.status !== "paused";
  const propName = new Map(props.map((p) => [p.id, p.name]));
  const lineName = (k: string) => COST_LINES.find(([x]) => x === k)?.[L === "ro" ? 2 : 1] ?? k;
  return (
    <>
      <EfacturaHead
        tab="received" locale={L} title={say("Supplier invoices", "Facturi primite")} environment={st.settings.environment} connected={connected}
        counts={{ invoices: st.issued.issued + st.issued.rejected, received: st.received.new }}
        lede={say(
          "ANAF keeps received invoices for 60 days; Trackr fetches them every hour and keeps the signed copy for good. Book each one to a property and a cost type once, and the same supplier's next invoices follow.",
          "ANAF păstrează facturile primite 60 de zile; Trackr le preia în fiecare oră și păstrează definitiv copia semnată. Înregistrați fiecare factură o dată pe o proprietate și un tip de cost, iar următoarele facturi ale aceluiași furnizor urmează la fel.",
        )}
        actions={connected && ctx.canWrite ? <form action={refreshAction}><input type="hidden" name="back" value="/efactura/received" /><button className="btn" type="submit">{say("Fetch from SPV now", "Preia acum din SPV")}</button></form> : null}
      />
      <EfacturaNotices sp={sp} locale={L} />
      <div className="kind-seg noprint" role="group">
        {TABS.map((t) => (
          <Link key={t} href={`/efactura/received?tab=${t}`} className={tab === t ? "on" : undefined}>
            {{ new: say("To book", "De înregistrat"), booked: say("Booked", "Înregistrate"), ignored: say("Set aside", "Puse deoparte"), rules: say("Supplier rules", "Reguli pe furnizori") }[t]}
            {t === "new" && st.received.new ? ` ${st.received.new}` : t === "rules" && rules.length ? ` ${rules.length}` : ""}
          </Link>
        ))}
      </div>

      {tab === "rules" ? (
        rules.length === 0 ? <div className="notice">{say("No rules yet. Tick 'Remember for this supplier' when you book an invoice.", "Nicio regulă încă. Bifați „Ține minte pentru acest furnizor” când înregistrați o factură.")}</div> : (
          <table className="tbl cards">
            <thead><tr><th>{say("Supplier", "Furnizor")}</th><th>{say("Property", "Proprietate")}</th><th>{say("Cost type", "Tip de cost")}</th><th>{say("Books itself", "Se înregistrează singur")}</th><th className="num">{say("Used", "Folosită")}</th><th /></tr></thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td>{r.supplierName ?? r.supplierCui}<div className="muted small">CUI {r.supplierCui}</div></td>
                  <td data-label={say("Property", "Proprietate")}>{r.propertyId ? propName.get(r.propertyId) : "–"}</td>
                  <td data-label={say("Cost type", "Tip de cost")}>{lineName(r.costLine)}{r.recoverable && <span className="muted small"> · {say("recoverable", "refacturabil")}</span>}</td>
                  <td data-label={say("Books itself", "Se înregistrează singur")}>{r.autoBook ? say("Yes", "Da") : say("No, asks", "Nu, întreabă")}</td>
                  <td data-label={say("Used", "Folosită")} className="num">{r.used}</td>
                  <td>{ctx.canWrite && <form action={deleteRuleAction}><input type="hidden" name="id" value={r.id} /><button className="btn sm" type="submit">{say("Remove", "Șterge")}</button></form>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : rows.length === 0 ? (
        <div className="notice">{tab === "new" ? (connected ? say("Nothing to book.", "Nimic de înregistrat.") : say("Supplier invoices appear here once SPV is connected.", "Facturile furnizorilor apar aici după conectarea SPV.")) : say("None.", "Niciuna.")}</div>
      ) : (
        <div className="groups">
          {rows.map((r) => {
            const p = r.parsed as ParsedInvoice | null;
            const s = r.suggestion as Suggestion | null;
            const cur = r.currency ?? "RON";
            return (
              <article key={r.id} className="group ef-rec">
                <header>
                  <div className="g-head">
                    {s && tab === "new" && <span className={`urg ${s.basis === "rule" ? "later" : s.basis === "address" ? "soon" : "now"}`}>{s.basis === "rule" ? say("Known supplier", "Furnizor cunoscut") : s.basis === "address" ? say("Address matched", "Adresă potrivită") : say("Needs a choice", "Necesită alegere")}</span>}
                    {r.paidOn && <span className="badge good">{say(`Paid ${date(r.paidOn, L)}`, `Plătită ${date(r.paidOn, L)}`)}</span>}
                    {r.environment === "test" && <span className="badge">test</span>}
                  </div>
                  <h3>{r.supplierName ?? r.supplierCui ?? say("Unknown supplier", "Furnizor necunoscut")}</h3>
                  <div className="g-sub">{say("Invoice", "Factura")} {r.number ?? "–"} · {date(r.issueDate, L)}{r.dueDate ? ` · ${say("due", "scadentă")} ${date(r.dueDate, L)}` : ""} · CUI {r.supplierCui ?? "–"}</div>
                  <div className="g-v">{r.total ? money(Number(r.total), cur, L, { compact: false, digits: 2 }) : "–"}<small>{r.vat ? `${say("of which VAT", "din care TVA")} ${money(Number(r.vat), cur, L, { compact: false, digits: 2 })}` : ""}</small></div>
                </header>
                {p && p.lines.length > 0 && (
                  <ul className="g-items">
                    {p.lines.slice(0, 4).map((l, i) => (
                      <li key={i}><div className="gi-main"><div className="gi-t">{l.description}</div>{l.detail && <div className="gi-d">{l.detail}</div>}</div><div className="gi-v">{money(l.net, cur, L, { compact: false, digits: 2 })}</div><div /></li>
                    ))}
                    {p.lines.length > 4 && <li className="muted small">{say(`and ${p.lines.length - 4} more lines`, `și încă ${p.lines.length - 4} linii`)}</li>}
                  </ul>
                )}
                {!p && <p className="neg small">{say("Trackr could not read this file; open the XML.", "Trackr nu a putut citi fișierul; deschideți XML-ul.")}</p>}
                {tab === "new" && ctx.canWrite ? (
                  <form action={bookAction} className="ef-book">
                    <input type="hidden" name="id" value={r.id} />
                    <label className="field"><span>{say("Property", "Proprietate")}</span>
                      <select name="propertyId" defaultValue={s?.propertyId ?? ""} required>
                        <option value="" disabled>{say("Choose", "Alegeți")}</option>
                        {props.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </label>
                    <label className="field"><span>{say("Cost type", "Tip de cost")}</span>
                      <select name="costLine" defaultValue={s?.costLine ?? "other_opex"}>{COST_LINES.map(([k, en, ro]) => <option key={k} value={k}>{L === "ro" ? ro : en}</option>)}</select>
                    </label>
                    <label className="field check"><input type="checkbox" name="recoverable" defaultChecked={s?.recoverable ?? false} /> <span>{say("Recoverable from tenants", "Refacturabil chiriașilor")}</span></label>
                    <label className="field check"><input type="checkbox" name="remember" defaultChecked /> <span>{say("Remember for this supplier", "Ține minte pentru acest furnizor")}</span></label>
                    <label className="field check"><input type="checkbox" name="autoBook" defaultChecked={s?.autoBook ?? false} /> <span>{say("Book its next invoices without asking", "Înregistrează următoarele facturi fără să întrebe")}</span></label>
                    <div className="bar">
                      <button className="btn primary" type="submit">{say("Book as a cost", "Înregistrează ca și cost")}</button>
                      <button className="btn" type="submit" formAction={ignoreAction} formNoValidate>{say("Set aside", "Pune deoparte")}</button>
                    </div>
                    {s && <p className="muted small">{s.why[L]}</p>}
                  </form>
                ) : (
                  <footer className="bar">
                    {r.status === "booked" && <span className="muted small">{say("Booked to", "Înregistrată pe")} {r.propertyId ? <Link className="link" href={`/properties/${r.propertyId}`}>{propName.get(r.propertyId)}</Link> : "–"}</span>}
                    {r.status === "ignored" && ctx.canWrite && <form action={ignoreAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="to" value="new" /><button className="btn sm" type="submit">{say("Put back to book", "Înapoi la înregistrat")}</button></form>}
                  </footer>
                )}
                <div className="bar ef-files">
                  {r.xmlBlobId && <a className="link small" href={`/api/efactura/received/${r.id}/xml`}>XML</a>}
                  {r.xmlBlobId && <a className="link small" href={`/api/efactura/received/${r.id}/pdf`} target="_blank" rel="noreferrer">PDF</a>}
                  {r.signedBlobId && <a className="link small" href={`/api/efactura/received/${r.id}/zip`}>{say("Signed copy", "Copia semnată")}</a>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
