import { today } from "@trackr/domain";
import { companyWarnings, type CompanyFacts, totalsOf, workingDaysBetween } from "@trackr/domain/efactura";
import { invoicePaid } from "@trackr/domain/bank";
import { documentFor } from "@trackr/domain/efactura-jobs";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EfacturaNotices } from "@/components/efactura-head";
import { TenantLink } from "@/components/tenant-link";
import { inOrg, requireCtx } from "@/lib/context";
import { efacturaState, payState, STATUS_LABEL } from "@/lib/efactura";
import { date, money, num } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { cancelDraftAction, issueAction, refreshAction, sendAction, stornoAction, updateDraftAction, validateAction } from "../../actions";

/** One invoice as ANAF will see it: parties, lines, VAT, the checks, and its way through SPV. */
export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [doc, share] = await inOrg(ctx, async (tx) => [await documentFor(tx, id), (await invoicePaid(tx, [id])).get(id)] as const);
  if (!doc) notFound();
  const st = await efacturaState(ctx);
  const { row, inv, issues } = doc;
  const connected = !!st.connection?.hasTokens && st.connection.status !== "paused";
  const t = totalsOf(inv);
  const cur = row.currency;
  const label = STATUS_LABEL[row.status]!;
  const errors = (row.anafErrors as string[]) ?? [];
  const left = row.deadline && ["issued", "rejected"].includes(row.status) ? workingDaysBetween(today(), row.deadline) : null;
  const facts = doc.tenant.anafProfile as CompanyFacts | null;
  const warnings = facts ? companyWarnings(facts) : [];
  const pay = payState({ kind: row.kind, number: row.number, status: row.status, dueDate: row.dueDate }, share);
  const steps = [
    { key: "draft", en: "Checked", ro: "Verificată", done: issues.length === 0 },
    { key: "issued", en: "Numbered", ro: "Numerotată", done: !!row.number },
    { key: "sent", en: "Sent to SPV", ro: "Trimisă în SPV", done: !!row.uploadId },
    { key: "accepted", en: "Accepted by ANAF", ro: "Acceptată de ANAF", done: row.status === "accepted" },
    ...(row.kind === "invoice" ? [{ key: "paid", en: pay === "part" ? "Part paid by tenant" : pay === "overdue" ? "Payment overdue" : "Paid by tenant", ro: pay === "part" ? "Încasată parțial" : pay === "overdue" ? "Plată restantă" : "Încasată de la chiriaș", done: pay === "paid" }] : []),
  ];
  const idField = <input type="hidden" name="id" value={row.id} />;
  const party = (title: string, p: typeof inv.seller, extra?: React.ReactNode) => (
    <div className="ef-party">
      <div className="muted small">{title}</div>
      <b>{p.name}</b>
      <div className="small">{p.cui ? `${p.vatRegistered ? "RO" : ""}${p.cui}` : say("Private person (13 zeros)", "Persoană fizică (13 zerouri)")}{p.legalInfo ? ` · ${p.legalInfo}` : ""}</div>
      <div className="small">{[p.address.street, p.address.city, p.address.county].filter(Boolean).join(", ") || <span className="neg">{say("No address", "Fără adresă")}</span>}</div>
      {extra}
    </div>
  );

  return (
    <>
      <div className="crumbs"><Link href="/efactura">e-Factura</Link> / <Link href="/efactura/invoices">{say("Issued invoices", "Facturi emise")}</Link> /</div>
      <div className="page-head">
        <div>
          <h1>{row.number ?? say("Draft invoice", "Ciornă de factură")}{row.kind === "storno" ? " · storno" : ""}</h1>
          <p>
            <span className={`badge ${label.tone}`}>{label[L]}</span>{" "}
            {row.environment === "test" && <span className="badge">{say("ANAF test environment", "Mediu de test ANAF")}</span>}{" "}
            {left != null && <span className={left <= 1 ? "neg" : "muted"}>{say(`Must reach ANAF by ${date(row.deadline, L)}`, `Trebuie să ajungă la ANAF până la ${date(row.deadline, L)}`)} ({left < 0 ? say("late", "depășit") : say(`${left} working days`, `${left} zile lucrătoare`)})</span>}
          </p>
        </div>
        <div className="grow" />
        <div className="bar">
          <a className="btn" href={`/api/efactura/issued/${row.id}/xml`}>XML</a>
          {row.number && <a className="btn" href={`/api/efactura/issued/${row.id}/pdf`} target="_blank" rel="noreferrer">PDF</a>}
          {row.signedBlobId && <a className="btn" href={`/api/efactura/issued/${row.id}/zip`}>{say("Signed copy (ZIP)", "Copia semnată (ZIP)")}</a>}
        </div>
      </div>
      <EfacturaNotices sp={sp} locale={L} />

      <ol className="ef-track" aria-label={say("Progress", "Progres")}>
        {steps.map((s) => <li key={s.key} className={s.done ? "done" : undefined}>{s[L]}</li>)}
      </ol>

      {issues.length > 0 && row.status === "draft" && (
        <div className="notice err" role="alert">
          <b>{say("Fix before issuing:", "De corectat înainte de emitere:")}</b>
          <ul>{issues.map((i) => <li key={i.rule + i.en}>{i[L]} <span className="muted small">{i.rule}</span></li>)}</ul>
          <Link className="link" href="/efactura/setup#companies">{say("Company details", "Datele companiei")}</Link> · <Link className="link" href={`/tenants/${row.tenantId}`}>{say("Tenant details", "Datele chiriașului")}</Link>
        </div>
      )}
      {errors.length > 0 && (
        <div className="notice err" role="alert">
          <b>{say("ANAF's answer:", "Răspunsul ANAF:")}</b>
          <ul>{errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}</ul>
          {row.status === "rejected" && <p className="small">{say("A rejected invoice does not count as sent. Fix the data, then send again: it keeps its number.", "O factură respinsă nu se consideră transmisă. Corectați datele, apoi retrimiteți: își păstrează numărul.")}</p>}
        </div>
      )}
      {warnings.map((w) => <div key={w.en} className={`notice ${w.level === "bad" ? "err" : ""}`} role="note">{say("Tenant", "Chiriaș")}: {w[L]}</div>)}

      <section className="card ef-doc">
        <div className="ef-parties">
          {party(say("Seller", "Furnizor"), inv.seller)}
          {party(say("Buyer", "Cumpărător"), inv.buyer, <div className="small"><TenantLink id={row.tenantId} name={say("Tenant page", "Pagina chiriașului")} /></div>)}
          <div className="ef-party">
            <div className="muted small">{say("Dates", "Date")}</div>
            <div>{say("Issued", "Emisă")} <b>{date(row.issueDate, L)}</b></div>
            <div>{say("Due", "Scadentă")} <b>{date(row.dueDate, L)}</b></div>
            {row.fxRate && <div className="small muted">{say("BNR rate", "Curs BNR")} {num(Number(row.fxRate), L, 4)} RON/EUR, {date(row.fxDate, L)}</div>}
            {row.uploadId && <div className="small muted">{say("Upload index", "Index încărcare")} {row.uploadId}</div>}
          </div>
        </div>
        <table className="tbl ef-lines">
          <thead><tr><th>#</th><th>{say("Description", "Descriere")}</th><th className="num">{say("Qty", "Cant.")}</th><th className="num">{say("Net", "Valoare")}</th><th className="num">{say("VAT", "TVA")}</th></tr></thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{l.description}{l.detail && <div className="muted small">{l.detail}</div>}</td>
                <td className="num">{l.quantity}</td>
                <td className="num">{money(l.net, cur, L, { compact: false, digits: 2 })}</td>
                <td className="num">{l.vatCategory === "S" ? `${l.vatPct}%` : say("exempt", "scutit")}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {t.breakdown.map((b) => (
              <tr key={b.category + b.pct} className="muted">
                <td /><td colSpan={2}>{b.category === "S" ? say(`VAT ${b.pct}% on ${money(b.taxable, cur, L, { compact: false, digits: 2 })}`, `TVA ${b.pct}% la ${money(b.taxable, cur, L, { compact: false, digits: 2 })}`) : `${say("Exempt", "Scutit")}: ${inv.exemptionReason ?? ""}`}</td>
                <td /><td className="num">{money(b.tax, cur, L, { compact: false, digits: 2 })}</td>
              </tr>
            ))}
            <tr><td /><th colSpan={2}>{say("Total to pay", "Total de plată")}</th><td /><td className="num"><b>{money(t.total, cur, L, { compact: false, digits: 2 })}</b></td></tr>
          </tfoot>
        </table>
        {(inv.notes ?? []).length > 0 && <p className="muted small">{(inv.notes ?? []).join(" · ")}</p>}
        {inv.payment && <p className="muted small">IBAN {inv.payment.iban}{inv.payment.bank ? `, ${inv.payment.bank}` : ""}</p>}
      </section>

      {ctx.canWrite && (
        <section className="card">
          <h2 className="sub-h">{say("Next step", "Pasul următor")}</h2>
          <div className="bar ef-actions">
            {row.status === "draft" && (
              <>
                <form action={updateDraftAction} className="bar">
                  {idField}
                  <label className="field"><span>{say("Invoice date", "Data facturii")}</span><input type="date" name="issueDate" defaultValue={row.issueDate} /></label>
                  <label className="field"><span>{say("Due date", "Scadența")}</span><input type="date" name="dueDate" defaultValue={row.dueDate ?? ""} /></label>
                  <button className="btn" type="submit">{say("Save dates", "Salvează datele")}</button>
                </form>
                <form action={issueAction}>{idField}<button className="btn primary" type="submit" disabled={issues.length > 0}>{say("Issue: give it a number", "Emite: atribuie număr")}</button></form>
                <form action={cancelDraftAction}>{idField}<button className="btn" type="submit">{say("Cancel the draft", "Anulează ciorna")}</button></form>
              </>
            )}
            {["draft", "issued", "rejected"].includes(row.status) && issues.length === 0 && (
              <form action={validateAction}>{idField}<button className="btn" type="submit">{say("Validate at ANAF", "Validează la ANAF")}</button></form>
            )}
            {["issued", "rejected"].includes(row.status) && (
              <form action={sendAction}>{idField}<button className="btn primary" type="submit" disabled={!connected}>{row.status === "rejected" ? say("Send again", "Retrimite") : say("Send to ANAF", "Trimite la ANAF")}</button></form>
            )}
            {row.status === "sent" && <form action={refreshAction}><input type="hidden" name="back" value={`/efactura/invoices/${row.id}`} /><button className="btn" type="submit">{say("Check status", "Verifică starea")}</button></form>}
            {["issued", "sent", "accepted"].includes(row.status) && row.kind === "invoice" && (
              <form action={stornoAction}>{idField}<button className="btn" type="submit">{say("Reverse with a storno", "Stornează")}</button></form>
            )}
          </div>
          {!connected && ["issued", "rejected"].includes(row.status) && <p className="muted small">{say("Sending needs the SPV connection.", "Trimiterea necesită conectarea la SPV.")} <Link className="link" href="/efactura/setup#connect">{say("Connect", "Conectează")}</Link></p>}
          <p className="muted small">{say(
            "An invoice accepted by ANAF cannot be deleted or edited. To correct it, reverse it with a storno and issue a new one.",
            "O factură acceptată de ANAF nu se poate șterge sau modifica. Pentru corectare, stornați-o și emiteți una nouă.",
          )}</p>
        </section>
      )}
    </>
  );
}
