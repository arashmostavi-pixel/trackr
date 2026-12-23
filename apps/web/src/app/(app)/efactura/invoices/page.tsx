import { today } from "@trackr/domain";
import { workingDaysBetween } from "@trackr/domain/efactura";
import Link from "next/link";
import { ConfirmButton, SelectAll } from "@/components/client-bits";
import { EfacturaHead, EfacturaNotices } from "@/components/efactura-head";
import { TenantLink } from "@/components/tenant-link";
import { Pager } from "@/components/pager";
import { requireCtx } from "@/lib/context";
import { efacturaState, listInvoices, PAY_LABEL, STATUS_LABEL } from "@/lib/efactura";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { cancelDraftAction, issueAction, refreshAction, sendAction } from "../actions";

const PER_PAGE = 50;
const FILTERS = ["", "draft", "issued", "rejected", "sent", "accepted", "cancelled"] as const;

/** Every invoice Nerva has drafted or issued, with what to do next, selectable in bulk. */
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const status = FILTERS.find((f) => f && f === sp.status) ?? null;
  const st = await efacturaState(ctx);
  const unpaid = sp.status === "unpaid";
  const found = await listInvoices(ctx, { status, unpaid });
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(sp.page)) || 1));
  const rows = found.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const now = today();
  const connected = !!st.connection?.hasTokens && st.connection.status !== "paused";
  const count = (k: keyof typeof st.issued) => st.issued[k];
  return (
    <>
      <EfacturaHead
        tab="invoices" locale={L} title={say("Issued invoices", "Facturi emise")} environment={st.settings.environment} connected={connected}
        counts={{ invoices: st.issued.issued + st.issued.rejected, received: st.received.new }}
        lede={say(
          "A draft is checked against the Romanian rules before it gets a number. Issuing numbers it and starts the 5-working-day clock; sending uploads it to SPV; ANAF accepts or rejects it within minutes.",
          "O ciornă este verificată după regulile naționale înainte de a primi număr. Emiterea o numerotează și pornește termenul de 5 zile lucrătoare; trimiterea o încarcă în SPV; ANAF o acceptă sau o respinge în câteva minute.",
        )}
        actions={connected && ctx.canWrite ? <form action={refreshAction}><input type="hidden" name="back" value="/efactura/invoices" /><button className="btn" type="submit">{say("Check statuses", "Verifică stările")}</button></form> : null}
      />
      <EfacturaNotices sp={sp} locale={L} />
      <div className="kind-seg noprint" role="group" aria-label={say("Status", "Stare")}>
        {FILTERS.map((f) => (
          <Link key={f || "all"} href={f ? `/efactura/invoices?status=${f}` : "/efactura/invoices"} className={!unpaid && (status ?? "") === f ? "on" : undefined}>
            {f ? STATUS_LABEL[f]![L] : say("All open", "Toate deschise")}{f && f !== "cancelled" && count(f as keyof typeof st.issued) ? ` ${count(f as keyof typeof st.issued)}` : ""}
          </Link>
        ))}
        <Link href="/efactura/invoices?status=unpaid" className={unpaid ? "on" : undefined}>{say("To be paid", "De încasat")}</Link>
      </div>
      {ctx.canWrite && count("draft") > 0 && (status === "draft" || !status) && !unpaid && (
        <form action={issueAction} className="bar ef-all noprint">
          <input type="hidden" name="every" value="drafts" />
          <ConfirmButton className="btn primary" label={count("draft") === 1 ? say("Issue the draft", "Emite ciorna") : say(`Issue all ${count("draft")} drafts`, `Emite toate cele ${count("draft")} ciorne`)} message={say("Issued invoices get a number and can only be corrected with a storno. From today their charges are late against the due date on the invoice, also for older months. Issue them?", "Facturile emise primesc număr și se corectează doar prin storno. De azi, sumele lor sunt restante față de scadența din factură, și pentru lunile mai vechi. Le emiți?")} />
          <span className="muted small">{say("A draft that fails a check stays a draft and is named here.", "O ciornă care nu trece verificarea rămâne ciornă și apare aici.")}</span>
        </form>
      )}
      {rows.length === 0 ? (
        <div className="notice">{say("No invoices here. Prepare a month's invoices from the e-Factura overview.", "Nicio factură aici. Pregătiți facturile unei luni din pagina e-Factura.")} <Link className="link" href="/efactura">{say("Open the overview", "Deschide pagina")}</Link></div>
      ) : (
        <form className="sheet">
          <table className="tbl cards dense ef-list">
            <thead>
              <tr>
                <th>{ctx.canWrite && <SelectAll label={say("Select all", "Selectează tot")} />}</th>
                <th>{say("Invoice", "Factura")}</th><th>{say("Tenant", "Chiriaș")}</th><th>{say("Company", "Companie")}</th>
                <th>{say("Date", "Data")}</th><th>{say("Status", "Stare")}</th><th>{say("Payment", "Încasare")}</th><th>{say("To ANAF by", "La ANAF până la")}</th><th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const label = STATUS_LABEL[r.status]!;
                const left = r.deadline && ["issued", "rejected"].includes(r.status) ? workingDaysBetween(now, r.deadline) : null;
                const errs = Array.isArray(r.errors) ? (r.errors as string[]) : [];
                return (
                  <tr key={r.id}>
                    <td>{ctx.canWrite && ["draft", "issued", "rejected"].includes(r.status) && <input type="checkbox" name="id" value={r.id} aria-label={say("Select", "Selectează")} />}</td>
                    <td data-label={say("Invoice", "Factura")}>
                      <Link href={`/efactura/invoices/${r.id}`}>{r.number ?? say("Draft", "Ciornă")}</Link>
                      {r.kind === "storno" && <span className="badge"> storno</span>}
                      {r.b2c && <span className="muted small"> B2C</span>}
                    </td>
                    <td data-label={say("Tenant", "Chiriaș")}><TenantLink id={r.tenant_id} name={r.tenant} /></td>
                    <td data-label={say("Company", "Companie")} data-opt="" className="small">{r.entity}</td>
                    <td data-label={say("Date", "Data")} className="nowrap">{date(r.issue_date, L)}</td>
                    <td data-label={say("Status", "Stare")}>
                      <span className={`badge ${label.tone}`}>{label[L]}</span>
                      {r.environment === "test" && r.status !== "draft" && <span className="muted small"> test</span>}
                      {errs[0] && <div className="muted small ef-err" title={errs.join("\n")}>{errs[0].slice(0, 80)}</div>}
                    </td>
                    <td data-label={say("Payment", "Încasare")}>{r.pay ? <><span className={`badge ${PAY_LABEL[r.pay].tone}`}>{PAY_LABEL[r.pay][L]}</span>{r.pay !== "paid" && r.due_date && <div className="muted small nowrap">{say("due", "scadentă")} {date(r.due_date, L)}</div>}</> : <span className="muted">–</span>}</td>
                    <td data-label={say("To ANAF by", "La ANAF până la")} className={`by nowrap${left != null && left <= 1 ? " neg" : ""}`}>{left != null ? <>{date(r.deadline, L)} <span className="muted small">({left < 0 ? say("late", "depășit") : say(`${left} days`, `${left} zile`)})</span></> : "–"}</td>
                    <td data-label="Total" className="num">{money(Number(r.total), r.currency, L)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {ctx.canWrite && (
            <div className="bar ef-bulk noprint">
              <span className="muted small">{say("With the selected:", "Cu cele selectate:")}</span>
              <button className="btn" type="submit" formAction={issueAction}>{say("Issue drafts", "Emite ciornele")}</button>
              <button className="btn primary" type="submit" formAction={sendAction} disabled={!connected} title={connected ? undefined : say("Connect SPV first", "Conectați întâi SPV")}>{say("Send to ANAF", "Trimite la ANAF")}</button>
              <button className="btn" type="submit" formAction={cancelDraftAction}>{say("Cancel drafts", "Anulează ciornele")}</button>
            </div>
          )}
        </form>
      )}
      {pages > 1 && <Pager page={page} pages={pages} locale={L} href={(p) => `/efactura/invoices?${new URLSearchParams({ ...(unpaid ? { status: "unpaid" } : status ? { status } : {}), page: String(p) })}`} />}
    </>
  );
}
