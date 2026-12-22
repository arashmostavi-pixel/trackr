import Link from "next/link";
import { notFound } from "next/navigation";
import { BankInbox } from "@/components/bank-inbox";
import { ConfirmButton } from "@/components/client-bits";
import { SheetBlock } from "@/components/sheet-block";
import { TenantLink } from "@/components/tenant-link";
import { formatIban, listAccounts, listLines, readInbox } from "@/lib/bank";
import { inOrg, requireCtx } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { uploadAction } from "../../import/actions";
import { deleteAccountAction, renameAccountAction, undoLineAction } from "../actions";

/** One account: what still needs a decision, and every line with what became of it. */
export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) notFound();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const tab = sp.tab === "all" ? "all" : "check";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const { account, inbox, lines } = await inOrg(ctx, async (tx) => ({ account: (await listAccounts(tx, id))[0], inbox: await readInbox(tx, ctx.orgId, L, id), lines: tab === "all" ? await listLines(tx, id, q) : [] }));
  if (!account) notFound();
  const waiting = inbox.items.filter((i) => ["ready", "look", "ask"].includes(i.group)).length;
  return (
    <>
      <div className="crumbs"><Link href="/bank">{say("Bank", "Bancă")}</Link></div>
      <div className="page-head">
        <div className="grow">
          <h1>{account.name ?? account.bank ?? say("Account", "Cont")}</h1>
          <p><span className="bk-iban">{formatIban(account.iban)}</span> · {account.bank ? `${account.bank} · ` : ""}{account.balance != null ? `${say("balance", "sold")} ${money(account.balance, account.currency, L, { compact: false, digits: 2 })}` : account.currency}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={account.name ?? account.bank ?? "IBAN"} locale={L} />
        {ctx.canWrite && !account.live && (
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

      <nav className="tabs">
        <Link href={`/bank/${id}`} className={tab === "check" ? "on" : undefined}>{say("To check", "De verificat")} ({waiting})</Link>
        <Link href={`/bank/${id}?tab=all`} className={tab === "all" ? "on" : undefined}>{say("All transactions", "Toate tranzacțiile")}</Link>
      </nav>

      {tab === "check" && (account.last ? (
        <BankInbox {...inbox} locale={L} canWrite={ctx.canWrite} showAccount={false} costLines={COST_LINES.map(([key, en, ro]) => ({ key, label: L === "ro" ? ro : en }))} />
      ) : (
        <div className="empty">
          <h3>{say("Upload your first statement", "Încarcă primul extras")}</h3>
          <p>{say("In internet banking, export the account statement as Excel or CSV and upload it above. Uploading the same file again creates no duplicates.", "Din internet banking, exportă extrasul de cont ca Excel sau CSV și încarcă-l mai sus. Reîncărcarea aceluiași fișier nu creează dubluri.")}</p>
        </div>
      ))}

      {tab === "all" && (
        <>
          <form className="bar" style={{ marginBottom: 10 }}><input type="hidden" name="tab" value="all" /><input type="search" name="q" defaultValue={q} placeholder={say("Search name, details or amount", "Caută nume, detalii sau sumă")} aria-label={say("Search", "Caută")} style={{ width: 280 }} /><button className="btn" type="submit">{say("Search", "Caută")}</button></form>
          <div className="card scroll">
            {lines.length === 0 ? <p className="muted">{say("No transactions.", "Nicio tranzacție.")}</p> : (
              <table className="tbl">
                <thead><tr><th>{say("Date", "Data")}</th><th>{say("From / to", "De la / către")}</th><th>{say("Details", "Detalii")}</th><th className="num">{say("Amount", "Sumă")}</th><th>{say("Status", "Stare")}</th><th /></tr></thead>
                <tbody>
                  {lines.map((t) => (
                    <tr key={t.id}>
                      <td className="nowrap">{date(t.booked_on, L)}</td>
                      <td>{t.who ?? "–"}</td>
                      <td className="muted small" style={{ maxWidth: 320 }}>{t.details}</td>
                      <td className={`num ${t.amount < 0 ? "neg" : "pos"}`}>{money(t.amount, t.currency, L, { compact: false, digits: 2 })}</td>
                      <td>
                        {t.tenant ? <span className="badge good">{say("Rent", "Chirie")}: <TenantLink id={t.tenant_id} name={t.tenant} /></span> : t.bill ? <span className="badge good">{say("Paid", "Plătit")}: {t.bill}</span> : t.ignored ? <span className="badge">{say("Set aside", "Pus deoparte")}</span> : <span className="muted small">{t.amount > 0 ? say("To check", "De verificat") : say("Money out", "Plată")}</span>}
                        {t.automatic && <span className="muted small"> {say("automatic", "automat")}</span>}
                      </td>
                      <td>{ctx.canWrite && (t.tenant || t.bill || t.ignored) && <form action={undoLineAction}><input type="hidden" name="txId" value={t.id} /><button className="btn sm" type="submit">{say("Undo", "Anulează")}</button></form>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {lines.length === 500 && <p className="muted small">{say("The latest 500 are shown. Search to find older ones.", "Se afișează ultimele 500. Caută pentru cele mai vechi.")}</p>}
        </>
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
