import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { efacturaDeadline, workingDaysBetween } from "@trackr/domain/efactura";
import { deadlines, invoiceableCharges } from "@trackr/domain/efactura-jobs";
import { desc, eq, isNull, and, sql } from "drizzle-orm";
import Link from "next/link";
import { EfacturaHead, EfacturaNotices } from "@/components/efactura-head";
import { TenantLink } from "@/components/tenant-link";
import { inOrg, requireCtx } from "@/lib/context";
import { CALL_LABEL, efacturaState } from "@/lib/efactura";
import { date, money, monthName } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { missingCharges } from "@trackr/importer";
import { prepareAction, prepareChargesAction, refreshAction } from "./actions";

/**
 * The e-Factura desk: what must reach ANAF and by when, what ANAF refused, what suppliers sent,
 * and the month's invoicing in one step.
 */
export default async function EfacturaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const now = today();
  const month = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : now.slice(0, 7);
  const st = await efacturaState(ctx);
  const { due, toBook, log, charges, tenants, missing, existing } = await inOrg(ctx, async (tx) => {
    const due = await deadlines(tx, now);
    const toBook = await tx.select().from(schema.einvoiceReceived).where(and(eq(schema.einvoiceReceived.status, "new"), isNull(schema.einvoiceReceived.deletedAt))).orderBy(desc(schema.einvoiceReceived.receivedAt)).limit(6);
    const log = await tx.select().from(schema.anafLog).orderBy(desc(schema.anafLog.createdAt)).limit(10);
    const charges = await invoiceableCharges(tx, month);
    const tenants = new Map((await tx.select({ id: schema.tenant.id, name: schema.tenant.name }).from(schema.tenant)).map((t) => [t.id, t.name]));
    const missing = await missingCharges(tx, month);
    const [n] = (await tx.execute<{ n: number; [k: string]: unknown }>(sql`select count(*)::int as n from charge where deleted_at is null and status = 'open' and to_char(period_from, 'YYYY-MM') = ${month}`)).rows;
    return { due, toBook, log, charges, tenants, missing, existing: n!.n };
  });
  const connected = !!st.connection?.hasTokens && st.connection.status !== "paused";
  const ready = st.entities.filter((e) => e.gaps.length === 0).length;
  const leases = new Set(charges.map((c) => c.leaseId)).size;
  const byCur = new Map<string, number>();
  for (const c of charges) byCur.set(c.currency, (byCur.get(c.currency) ?? 0) + c.net + c.vat);
  const steps = [
    { done: st.entities.length > 0 && ready === st.entities.length, en: `Company details complete (${ready} of ${st.entities.length})`, ro: `Datele companiilor complete (${ready} din ${st.entities.length})`, href: "/efactura/setup#companies" },
    { done: st.env.configured, en: "Nerva's ANAF application set up on the server", ro: "Aplicația ANAF a Nerva configurată pe server", href: "/efactura/setup#connect" },
    { done: connected, en: "Connected to SPV with the qualified certificate", ro: "Conectat la SPV cu certificatul calificat", href: "/efactura/setup#connect" },
    { done: st.settings.environment === "prod", en: "Switched from ANAF's test environment to production", ro: "Trecut din mediul de test ANAF în producție", href: "/efactura/setup#settings" },
  ];
  const months = [-1, 0, 1].map((d) => {
    const dt = new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 + d, 1));
    return dt.toISOString().slice(0, 7);
  });

  return (
    <>
      <EfacturaHead
        tab="overview" locale={L} title={say("Invoices", "Facturi")} environment={st.settings.environment} connected={connected}
        counts={{ invoices: st.issued.issued + st.issued.rejected, received: st.received.new }}
        lede={say(
          "Invoices to tenants go to ANAF through SPV within 5 working days of their date. Invoices from suppliers arrive from SPV and are booked as property costs.",
          "Facturile către chiriași ajung la ANAF prin SPV în 5 zile lucrătoare de la data lor. Facturile furnizorilor sosesc din SPV și se înregistrează ca și costuri ale proprietăților.",
        )}
        actions={connected && ctx.canWrite ? (
          <form action={refreshAction}><input type="hidden" name="back" value="/efactura" /><button className="btn" type="submit">{say("Check with ANAF now", "Verifică acum la ANAF")}</button></form>
        ) : null}
      />
      <EfacturaNotices sp={sp} locale={L} />
      {typeof sp.charged === "string" && <div className="notice ok" role="status">{say(`${sp.charged} charges prepared. Invoice them below.`, `${sp.charged} sume pregătite. Le poți factura mai jos.`)}</div>}

      {steps.some((s) => !s.done) && (
        <section className="card ef-setup">
          <h2 className="sub-h">{say("Getting ready", "Pregătire")}</h2>
          <ol className="steps">
            {steps.map((s) => (
              <li key={s.en} className={s.done ? "done" : undefined}>
                <span>{s[L]}</span>
                {!s.done && <Link className="link small" href={s.href}>{say("Open", "Deschide")}</Link>}
              </li>
            ))}
          </ol>
          <p className="muted small">{say(
            "Until SPV is connected, Nerva already drafts and numbers invoices, checks them against the Romanian rules and ANAF's own validator, and checks tenants in ANAF's public register.",
            "Până la conectarea SPV, Nerva deja pregătește și numerotează facturi, le verifică după regulile naționale și cu validatorul ANAF și verifică chiriașii în registrul public ANAF.",
          )}</p>
        </section>
      )}

      <div className="headline ef-kpis">
        <Link className="hl" href="/efactura/invoices?status=issued">
          <div className="hl-lab">{say("Issued, not yet at ANAF", "Emise, netrimise la ANAF")}</div>
          <div className="hl-val">{st.issued.issued}</div>
          <div className="hl-sub">{due[0]?.deadline ? say(`First deadline ${date(due[0].deadline, L)}`, `Primul termen ${date(due[0].deadline, L)}`) : st.issued.issued > 0 ? say("Send them within 5 working days", "Trimite-le în 5 zile lucrătoare") : say("Nothing waiting", "Nimic în așteptare")}</div>
        </Link>
        <Link className="hl" href="/efactura/invoices?status=rejected">
          <div className="hl-lab">{say("Rejected by ANAF", "Respinse de ANAF")}</div>
          <div className={`hl-val ${st.issued.rejected ? "neg" : ""}`}>{st.issued.rejected}</div>
          <div className="hl-sub">{st.issued.rejected ? say("Fix and send again", "Corectați și retrimiteți") : say("None", "Niciuna")}</div>
        </Link>
        <Link className="hl" href="/efactura/invoices?status=sent">
          <div className="hl-lab">{say("Being processed", "În procesare")}</div>
          <div className="hl-val">{st.issued.sent}</div>
          <div className="hl-sub">{say(`${st.issued.accepted} accepted in total`, `${st.issued.accepted} acceptate în total`)}</div>
        </Link>
        <Link className="hl" href="/efactura/received">
          <div className="hl-lab">{say("Supplier invoices to book", "Facturi de la furnizori de înregistrat")}</div>
          <div className="hl-val">{st.received.new}</div>
          <div className="hl-sub">{say(`${st.received.booked} booked`, `${st.received.booked} înregistrate`)}</div>
        </Link>
      </div>

      <div className="grid g2">
        <section className="card">
          <h2 className="sub-h">{say("Invoice a month", "Facturează o lună")}</h2>
          <form className="ef-prepare" method="get">
            <label className="field"><span>{say("Month", "Luna")}</span>
              <select name="month" defaultValue={month}>{months.map((m) => <option key={m} value={m}>{monthName(`${m}-01`, L)}</option>)}</select>
            </label>
            <button className="btn" type="submit">{say("Show", "Arată")}</button>
          </form>
          <p>
            {charges.length === 0
              ? existing === 0
                ? say(`There are no charges for ${monthName(`${month}-01`, L)} yet.`, `Încă nu există sume de plată pentru ${monthName(`${month}-01`, L)}.`)
                : say(`Every charge starting in ${monthName(`${month}-01`, L)} is already on an invoice.`, `Toate sumele care încep în ${monthName(`${month}-01`, L)} sunt deja facturate.`)
              : say(`${charges.length} charges on ${leases} leases are not invoiced yet`, `${charges.length} sume din ${leases} contracte nu sunt încă facturate`)}
            {charges.length > 0 && <>: {[...byCur].map(([c, v]) => money(v, c, L)).join(" + ")} {say("with VAT", "cu TVA")}.</>}
          </p>
          {missing.charges > 0 && ctx.canWrite && (
            <form action={prepareChargesAction} className="ef-missing">
              <input type="hidden" name="month" value={month} />
              <p>{say(`${missing.leases} active leases have no charge for this month: ${missing.totals.map((x) => money(x.amount, x.currency, L, { compact: false })).join(" + ")} with VAT.`, `${missing.leases} contracte active nu au sume pentru această lună: ${missing.totals.map((x) => money(x.amount, x.currency, L, { compact: false })).join(" + ")} cu TVA.`)}</p>
              <button className={`btn${charges.length === 0 ? " primary" : ""}`} type="submit">{say(`Prepare charges for ${monthName(`${month}-01`, L)}`, `Pregătește sumele pentru ${monthName(`${month}-01`, L)}`)}</button>
            </form>
          )}
          {charges.length > 0 && ctx.canWrite && (
            <form action={prepareAction} className="ef-prepare">
              <input type="hidden" name="month" value={month} />
              <label className="field"><span>{say("Invoice date", "Data facturii")}</span><input type="date" name="issueDate" defaultValue={now} required /></label>
              <button className="btn primary" type="submit">{say(`Prepare ${leases} draft invoices`, `Pregătește ${leases} ciorne`)}</button>
            </form>
          )}
          <p className="muted small">{say(
            `Drafts are not numbered and not sent. Amounts agreed in EUR are converted at the BNR rate of the invoice date. An invoice dated today must reach ANAF by ${date(efacturaDeadline(now), L)}.`,
            `Ciornele nu sunt numerotate și nu se trimit. Sumele în EUR se convertesc la cursul BNR din data facturii. O factură cu data de azi trebuie să ajungă la ANAF până la ${date(efacturaDeadline(now), L)}.`,
          )}</p>
        </section>

        <section className="card">
          <h2 className="sub-h">{say("Deadlines at ANAF", "Termene la ANAF")}</h2>
          {due.length === 0 ? <p className="muted">{say("No issued invoice is close to its deadline.", "Nicio factură emisă nu este aproape de termen.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Invoice", "Factura")}</th><th>{say("Tenant", "Chiriaș")}</th><th>{say("Deadline", "Termen")}</th><th className="num">Total</th></tr></thead>
              <tbody>
                {due.slice(0, 10).map((d) => {
                  const left = d.deadline ? workingDaysBetween(now, d.deadline) : null;
                  return (
                    <tr key={d.id}>
                      <td><Link href={`/efactura/invoices/${d.id}`}>{d.number}</Link>{d.status === "rejected" && <span className="badge bad"> {say("rejected", "respinsă")}</span>}</td>
                      <td><TenantLink id={d.tenantId} name={tenants.get(d.tenantId) ?? ""} /></td>
                      <td className={left != null && left <= 1 ? "neg" : undefined}>{date(d.deadline, L)}<div className="muted small">{left == null ? "" : left < 0 ? say("Late", "Depășit") : left === 0 ? say("Today", "Azi") : say(`${left} working days left`, `${left} zile lucrătoare rămase`)}</div></td>
                      <td className="num">{money(Number(d.total), d.currency, L)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="muted small">{say("Working days exclude weekends and Romanian legal holidays. Late sending is fined under OUG 120/2021 art. 13².", "Zilele lucrătoare exclud weekendurile și sărbătorile legale. Transmiterea cu întârziere se amendează conform OUG 120/2021 art. 13².")}</p>
        </section>
      </div>

      <div className="grid g2">
        <section className="card">
          <h2 className="sub-h">{say("New from suppliers", "Noi de la furnizori")}</h2>
          {toBook.length === 0 ? <p className="muted">{connected ? say("Nothing to book.", "Nimic de înregistrat.") : say("Supplier invoices appear here once SPV is connected.", "Facturile furnizorilor apar aici după conectarea SPV.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Supplier", "Furnizor")}</th><th>{say("Invoice", "Factura")}</th><th className="num">Total</th></tr></thead>
              <tbody>
                {toBook.map((r) => (
                  <tr key={r.id}><td>{r.supplierName ?? r.supplierCui}</td><td>{r.number} <span className="muted small">{date(r.issueDate, L)}</span></td><td className="num">{r.total ? money(Number(r.total), r.currency ?? "RON", L) : "–"}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {toBook.length > 0 && <p><Link className="link" href="/efactura/received">{say("Book them", "Înregistrează-le")}</Link></p>}
        </section>
        <section className="card">
          <h2 className="sub-h">{say("Recent calls to ANAF", "Apeluri recente către ANAF")}</h2>
          {log.length === 0 ? <p className="muted">{say("None yet.", "Niciunul încă.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("When", "Când")}</th><th>{say("Call", "Apel")}</th><th>{say("Result", "Rezultat")}</th></tr></thead>
              <tbody>
                {log.map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap small">{new Intl.DateTimeFormat(L === "ro" ? "ro-RO" : "en-GB", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Bucharest" }).format(x.createdAt)}</td>
                    <td>{CALL_LABEL[x.endpoint]?.[L] ?? x.endpoint}{x.cif ? <span className="muted small"> {x.cif}</span> : null}</td>
                    <td><span className={`badge ${x.ok ? "good" : "bad"}`}>{x.ok ? "OK" : x.httpStatus ?? say("failed", "eșuat")}</span> {x.message && <span className="muted small">{x.message.slice(0, 90)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {st.connection?.lastSyncAt && <p className="muted small">{say("Last automatic check", "Ultima verificare automată")}: {new Date(st.connection.lastSyncAt).toLocaleString(L === "ro" ? "ro-RO" : "en-GB", { timeZone: "Europe/Bucharest" })}</p>}
        </section>
      </div>
    </>
  );
}
