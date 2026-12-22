import { readBankSettings } from "@trackr/domain/bank";
import { listFeeds } from "@trackr/domain/bank-feed";
import Link from "next/link";
import { Suspense } from "react";
import { BankFeeds } from "@/components/bank-feeds";
import { BankInbox } from "@/components/bank-inbox";
import { SheetBlock } from "@/components/sheet-block";
import { formatIban, listAccounts, readInbox } from "@/lib/bank";
import { inOrg, requireCtx } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { addAccountAction, saveBankSettingsAction } from "./actions";

/** Every account in one place: what the bank brought, matched to rent and supplier invoices. */
export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const { accounts, inbox, feeds, settings } = await inOrg(ctx, async (tx) => ({
    accounts: await listAccounts(tx), inbox: await readInbox(tx, ctx.orgId, L), feeds: await listFeeds(tx), settings: await readBankSettings(tx),
  }));
  const hasLines = accounts.some((a) => a.last);
  // Connections come first only while they need something: none yet, just connected, failing or about to end.
  const feedsFirst = !hasLines || typeof sp.connected === "string" || feeds.some((f) => f.status === "error" || f.lastError || f.daysLeft <= 14 || !f.lastTryAt);
  const connections = (
    <Suspense fallback={<div className="bk-feeds"><div className="bk-feed muted small">{say("Loading connections…", "Se încarcă conexiunile…")}</div></div>}>
      <BankFeeds feeds={feeds} locale={L} canAdmin={ctx.canAdmin} canWrite={ctx.canWrite} />
    </Suspense>
  );
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>{say("Bank", "Bancă")}</h1>
          <p>{say("Money in is matched to rent, money out to supplier invoices. You confirm; collections, invoices and costs update.", "Încasările se potrivesc cu chiriile, plățile cu facturile furnizorilor. Tu confirmi; încasările, facturile și costurile se actualizează.")}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={say("Bank", "Bancă")} locale={L} />
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {typeof sp.connected === "string" && <div className="notice ok" role="status">{say("Bank connected. The first update brings up to a year of transactions.", "Bancă conectată. Prima actualizare aduce tranzacții din ultimul an.")}</div>}
      {sp.disconnected && <div className="notice ok" role="status">{say("Bank disconnected. Its transactions stay in Trackr.", "Bancă deconectată. Tranzacțiile rămân în Trackr.")}</div>}
      {sp.saved && <div className="notice ok" role="status">{say("Saved.", "Salvat.")}{Number(sp.booked) > 0 ? ` ${say(`${sp.booked} certain matches were booked.`, `${sp.booked} potriviri certe au fost înregistrate.`)}` : ""}</div>}

      {accounts.length > 0 && (
        <div className="bk-accounts">
          {accounts.map((a) => (
            <Link key={a.id} href={`/bank/${a.id}`} className="bk-account">
              <span className="bk-account-h"><b>{a.name ?? a.bank ?? say("Account", "Cont")}</b>{a.live && <span className="badge good">{say("Live", "Live")}</span>}</span>
              <span className="bk-iban">{formatIban(a.iban)}</span>
              <span className="bk-bal">{a.balance != null ? money(a.balance, a.currency, L, { compact: false, digits: 2 }) : a.last ? `+${money(a.inflow, a.currency, L)}` : say("Upload a statement", "Încarcă un extras")}</span>
              <span className="muted small">{a.balance != null ? say("balance", "sold") : a.last ? say("received this month", "încasat luna aceasta") : ""}{a.last ? ` · ${say("latest line", "ultima linie")} ${date(a.last, L)}` : ""}</span>
            </Link>
          ))}
        </div>
      )}

      {feedsFirst && connections}

      {hasLines && <BankInbox {...inbox} locale={L} canWrite={ctx.canWrite} showAccount={accounts.length > 1} costLines={COST_LINES.map(([key, en, ro]) => ({ key, label: L === "ro" ? ro : en }))} />}

      {!feedsFirst && <div style={{ marginTop: 18 }}>{connections}</div>}

      {ctx.canAdmin && hasLines && (
        <form action={saveBankSettingsAction} className="bk-setting">
          <label className="check"><input type="checkbox" name="autoConfirm" defaultChecked={settings.autoConfirm} /> <span><b>{say("Book certain matches without asking", "Înregistrează potrivirile certe fără să întrebe")}</b><small>{say("Only when an invoice number, a known account or a tax ID proves who it is and the amount is exact. Each one can be undone from the account's transactions.", "Doar când un număr de factură, un cont cunoscut sau un CUI dovedește cine este, iar suma este exactă. Fiecare poate fi anulată din tranzacțiile contului.")}</small></span></label>
          <button className="btn sm" type="submit">{say("Save", "Salvează")}</button>
        </form>
      )}

      {ctx.canWrite && (
        <details className="more" open={accounts.length === 0} style={{ marginTop: 14 }}>
          <summary>{say("Add an account by IBAN and upload statements", "Adaugă un cont după IBAN și încarcă extrase")}</summary>
          <form action={addAccountAction} className="card" style={{ maxWidth: 720, marginTop: 6 }}>
            <div className="form-grid">
              <label className="field"><span>IBAN</span><input type="text" name="iban" required placeholder="RO49 AAAA 1B31 0075 9384 0000" /></label>
              <label className="field"><span>{say("Name (optional)", "Denumire (opțional)")}</span><input type="text" name="name" placeholder={say("For example Rent account BT", "De exemplu Cont chirii BT")} /></label>
              <label className="field"><span>{say("Currency", "Valuta")}</span><select name="currency" defaultValue="RON"><option>RON</option><option>EUR</option></select></label>
            </div>
            <button className="btn primary" type="submit">{say("Add account", "Adaugă contul")}</button>
          </form>
        </details>
      )}
    </>
  );
}
