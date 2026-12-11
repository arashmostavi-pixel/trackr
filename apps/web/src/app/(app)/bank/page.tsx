import { sql } from "drizzle-orm";
import { SheetBlock } from "@/components/sheet-block";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { formatIban } from "@/lib/bank";
import { addAccountAction } from "./actions";

/** Bank accounts: upload statements, then match money received to rent with one click. */
export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  const accounts = await inOrg(ctx, async (tx) =>
    (await tx.execute<{ id: string; name: string | null; iban: string; bank: string | null; currency: string; lines: number; last: string | null; inflow: number; waiting: number }>(sql`
      select a.id, a.name, a.iban, a.bank, a.currency,
             count(b.id)::int as lines, max(b.booked_on)::text as last,
             coalesce(sum(b.amount) filter (where b.amount > 0 and b.booked_on >= date_trunc('month', now())), 0)::float8 as inflow,
             count(b.id) filter (where b.amount > 0 and not b.ignored and not exists (select 1 from payment p where p.bank_transaction_id = b.id and p.deleted_at is null))::int as waiting
      from bank_account a left join bank_transaction b on b.bank_account_id = a.id and b.deleted_at is null
      where a.deleted_at is null group by a.id order by a.name nulls last, a.iban`)).rows,
  );

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>{say("Bank accounts", "Conturi bancare")}</h1>
          <p>{say("Upload the statement from internet banking. Trackr reads who paid and suggests which rent each payment covers; you confirm with one click and collections update by themselves.", "Încarcă extrasul din internet banking. Trackr vede cine a plătit și propune ce chirie acoperă fiecare plată; confirmi cu un clic și încasările se actualizează singure.")}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={say("Bank accounts", "Conturi bancare")} locale={ctx.locale} />
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}

      <div className="preview" style={{ marginBottom: 14 }}>
        <Icon name="bank" size={22} />
        <div><b>{say("Coming next: automatic bank connection", "În curând: conectare automată la bancă")}</b><div className="small">{say("With your approval (open banking, PSD2), statements will arrive every morning without uploading files. Until then, upload the statement exported from internet banking (Excel or CSV).", "Cu acordul tău (open banking, PSD2), extrasele vor veni în fiecare dimineață fără să încarci fișiere. Până atunci, încarcă extrasul exportat din internet banking (Excel sau CSV).")}</div></div>
      </div>

      {accounts.length === 0 ? (
        <div className="empty">
          <h3>{say("No bank accounts yet", "Niciun cont bancar încă")}</h3>
          <p>{say("Add the account where tenants pay rent. You only need its IBAN.", "Adaugă contul în care chiriașii plătesc chiria. Ai nevoie doar de IBAN.")}</p>
        </div>
      ) : (
        <div className="grid g3" style={{ marginBottom: 14 }}>
          {accounts.map((a) => (
            <Link key={a.id} href={`/bank/${a.id}`} className="card" style={{ display: "block" }}>
              <header><h3>{a.name ?? a.bank ?? say("Account", "Cont")}</h3><span className="badge">{a.currency}</span></header>
              <div className="muted small" style={{ fontFamily: "var(--mono)" }}>{formatIban(a.iban)}</div>
              <div className="muted small">{a.bank ?? ""}</div>
              <dl className="facts" style={{ marginTop: 12 }}>
                <div><dt>{say("In this month", "Încasat luna aceasta")}</dt><dd>{money(a.inflow, a.currency, ctx.locale)}</dd></div>
                <div><dt>{say("To check", "De verificat")}</dt><dd>{a.waiting > 0 ? <span className="badge warn">{a.waiting}</span> : <span className="badge good">0</span>}</dd></div>
                <div><dt>{say("Latest line", "Ultima tranzacție")}</dt><dd>{a.last ? date(a.last, ctx.locale) : say("No statement yet", "Fără extras")}</dd></div>
              </dl>
            </Link>
          ))}
        </div>
      )}

      {ctx.canWrite && (
        <form action={addAccountAction} className="card" style={{ maxWidth: 720 }}>
          <header><h3>{say("Add a bank account", "Adaugă un cont bancar")}</h3></header>
          <div className="form-grid">
            <label className="field"><span>IBAN</span><input type="text" name="iban" required placeholder="RO49 AAAA 1B31 0075 9384 0000" /></label>
            <label className="field"><span>{say("Name (optional)", "Denumire (opțional)")}</span><input type="text" name="name" placeholder={say("e.g. Rent account BT", "ex. Cont chirii BT")} /></label>
            <label className="field"><span>{say("Currency", "Valuta")}</span><select name="currency" defaultValue="RON"><option>RON</option><option>EUR</option></select></label>
          </div>
          <p className="muted small" style={{ marginTop: 0 }}>{say("The bank is recognised from the IBAN. Only the account details are stored, never card data or passwords.", "Banca este recunoscută din IBAN. Se păstrează doar datele contului, niciodată date de card sau parole.")}</p>
          <button className="btn primary" type="submit">{say("Add account", "Adaugă contul")}</button>
        </form>
      )}
    </>
  );
}
