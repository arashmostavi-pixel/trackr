import { addMonths, monthEnd, today } from "@trackr/domain";
import { invoiceableCharges } from "@trackr/domain/efactura-jobs";
import { missingCharges } from "@trackr/importer";
import { sql } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoSelect, ConfirmButton } from "@/components/client-bits";
import { readInbox } from "@/lib/bank";
import { closedMonths } from "@/lib/closing";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money, monthName } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { closeMonthAction } from "../reports/actions";
import { prepareChargesAction } from "../efactura/actions";

/**
 * The accountant's month on one page, in the order the work is done: charges, invoices, bank,
 * late payers, costs, report. Every line says how much is left and opens the place to do it.
 */
export default async function MonthEndPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const now = today();
  // In the first ten days the month being closed is the last one.
  const usual = Number(now.slice(8)) <= 10 ? addMonths(`${now.slice(0, 7)}-01`, -1).slice(0, 7) : now.slice(0, 7);
  const month = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : usual;
  const first = `${month}-01`;
  const name = monthName(month, L);
  const d = await inOrg(ctx, async (tx) => {
    const missing = await missingCharges(tx, month);
    const uninvoiced = await invoiceableCharges(tx, month);
    const [c] = (await tx.execute<{ charges: number; drafts: number; not_sent: number; rejected: number; late: number; late_sum: number; lines: number; last_line: string | null; costs: number; no_costs: number; new_bills: number; invoicing: boolean; [k: string]: unknown }>(sql`
      with mine as (
        -- An invoice belongs to the month of its charges; one without charges, to the month of its date.
        select i.status from einvoice i where i.deleted_at is null and ${month} = coalesce(
          (select to_char(min(c.period_from), 'YYYY-MM') from charge c where c.id = any(i.charge_ids)), to_char(i.issue_date, 'YYYY-MM')))
      select (select count(*)::int from charge where deleted_at is null and status = 'open' and to_char(period_from, 'YYYY-MM') = ${month}) as charges,
             (select count(*)::int from mine where status = 'draft') as drafts,
             (select count(*)::int from mine where status = 'issued') as not_sent,
             (select count(*)::int from mine where status = 'rejected') as rejected,
             (select count(distinct l.tenant_id)::int from charge c join lease l on l.id = c.lease_id left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by 1) pa on pa.charge_id = c.id
               where c.deleted_at is null and c.status = 'open' and c.due_date < ${now}::date and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005) as late,
             (select coalesce(sum(app.convert(c.net_amount + c.vat_amount - coalesce(pa.paid, 0), c.currency, ${ctx.currency}, ${now}::date)), 0)::float8 from charge c left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by 1) pa on pa.charge_id = c.id
               where c.deleted_at is null and c.status = 'open' and c.due_date < ${now}::date and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005) as late_sum,
             (select count(*)::int from bank_transaction where deleted_at is null and to_char(booked_on, 'YYYY-MM') = ${month}) as lines,
             (select max(booked_on)::text from bank_transaction where deleted_at is null) as last_line,
             (select count(*)::int from expense where deleted_at is null and service_from <= ${monthEnd(first)}::date and service_to >= ${first}::date) as costs,
             (select count(*)::int from property p where p.deleted_at is null and p.type not in ('land', 'development') and not exists (
               select 1 from expense e where e.property_id = p.id and e.deleted_at is null and e.service_from <= ${monthEnd(first)}::date and e.service_to >= ${first}::date and e.service_to - e.service_from < 45)) as no_costs,
             (select count(*)::int from einvoice_received where deleted_at is null and status = 'new') as new_bills,
             exists(select 1 from einvoice where deleted_at is null) as invoicing`)).rows;
    const inbox = await readInbox(tx, ctx.orgId, L);
    return { missing, uninvoiced, c: c!, inbox, shut: (await closedMonths(tx)).get(month) ?? null };
  });
  const open = d.inbox.items.filter((i) => i.group === "ready" || i.group === "look" || i.group === "ask").length;
  const leases = new Set(d.uninvoiced.map((x) => x.leaseId)).size;
  const M = (v: number, cur = ctx.currency) => money(v, cur, L, { compact: false });

  const left = () => (d.shut ? 0 : steps.filter((s) => !s.done && s.key !== "report").length);
  type Step = { key: string; done: boolean; title: string; text: string; act: React.ReactNode };
  const steps: Step[] = [
    {
      key: "charges", done: d.missing.charges === 0 && d.c.charges > 0, title: say("Rent and service charges", "Chirii și servicii"),
      text: d.missing.charges > 0 ? say(`${d.missing.charges} charges from ${d.missing.leases} ${d.missing.leases === 1 ? "lease" : "leases"} are not prepared yet: ${d.missing.totals.map((t) => M(t.amount, t.currency)).join(" + ")} with VAT.`, `${d.missing.charges} sume din ${d.missing.leases} ${d.missing.leases === 1 ? "contract" : "contracte"} nu sunt pregătite încă: ${d.missing.totals.map((t) => M(t.amount, t.currency)).join(" + ")} cu TVA.`)
        : d.c.charges > 0 ? say(`${d.c.charges} charges for ${name}. No active lease is missing one.`, `${d.c.charges} sume pentru ${name}. Niciun contract activ nu lipsește.`) : say(`No lease calls for a charge in ${name}.`, `Niciun contract nu cere o sumă în ${name}.`),
      act: d.missing.charges > 0 ? <form action={prepareChargesAction}><input type="hidden" name="month" value={month} /><input type="hidden" name="back" value="/month-end" /><button className="btn primary" type="submit">{say("Prepare charges", "Pregătește sumele")}</button></form> : <Link className="btn" href="/collections?show=all">{say("See unpaid", "Vezi neplătitele")}</Link>,
    },
    {
      key: "invoices", done: d.c.charges > 0 && d.missing.charges === 0 && leases === 0 && d.c.drafts === 0 && d.c.not_sent === 0 && d.c.rejected === 0, title: say("Invoices to tenants", "Facturi către chiriași"),
      text: [leases > 0 && say(`${leases} ${leases === 1 ? "lease" : "leases"} to invoice`, `${leases} ${leases === 1 ? "contract" : "contracte"} de facturat`), d.c.drafts > 0 && say(`${d.c.drafts} ${d.c.drafts === 1 ? "draft" : "drafts"} to issue`, `${d.c.drafts} ${d.c.drafts === 1 ? "ciornă" : "ciorne"} de emis`), d.c.not_sent > 0 && say(`${d.c.not_sent} issued, not at ANAF yet`, `${d.c.not_sent} emise, netrimise la ANAF`), d.c.rejected > 0 && say(`${d.c.rejected} rejected by ANAF`, `${d.c.rejected} respinse de ANAF`)].filter(Boolean).join(", ") || (d.c.charges === 0 ? say("Nothing to invoice yet.", "Încă nimic de facturat.") : say("Everything is issued and with ANAF.", "Totul este emis și trimis la ANAF.")),
      act: <Link className="btn" href={d.c.drafts > 0 && leases === 0 ? "/efactura/invoices?status=draft" : `/efactura?month=${month}`}>{leases > 0 ? say("Prepare invoices", "Pregătește facturile") : say("Open invoices", "Deschide facturile")}</Link>,
    },
    {
      key: "bank", done: open === 0 && d.c.lines > 0, title: say("Bank payments", "Plăți din bancă"),
      text: open > 0 ? say(`${open} ${open === 1 ? "payment waits" : "payments wait"} for a decision.`, `${open} ${open === 1 ? "plată așteaptă" : "plăți așteaptă"} o decizie.`) : d.c.lines > 0 ? say(`All ${d.c.lines} lines of ${name} are dealt with.`, `Toate cele ${d.c.lines} linii din ${name} sunt rezolvate.`) : say(`No bank lines for ${name} yet. Upload the statement.`, `Încă nu există linii bancare pentru ${name}. Încarcă extrasul.`),
      act: <Link className="btn" href="/bank">{open > 0 ? say("Match payments", "Potrivește plățile") : say("Open bank", "Deschide banca")}</Link>,
    },
    {
      key: "late", done: d.c.late === 0, title: say("Late payers", "Restanțieri"),
      text: d.c.late > 0 ? say(`${d.c.late} ${d.c.late === 1 ? "tenant owes" : "tenants owe"} ${M(d.c.late_sum)}.`, `${d.c.late} ${d.c.late === 1 ? "chiriaș datorează" : "chiriași datorează"} ${M(d.c.late_sum)}.`) : say("Nobody is late.", "Nimeni nu are restanțe."),
      act: <Link className="btn" href="/collections">{say("Chase", "Urmărește")}</Link>,
    },
    {
      key: "costs", done: d.c.no_costs === 0 && d.c.new_bills === 0, title: say("Costs", "Costuri"),
      text: [d.c.new_bills > 0 && say(`${d.c.new_bills} supplier invoices to book`, `${d.c.new_bills} facturi de la furnizori de înregistrat`), d.c.no_costs > 0 && say(`${d.c.no_costs} ${d.c.no_costs === 1 ? "property has" : "properties have"} no cost for ${name}`, `${d.c.no_costs} ${d.c.no_costs === 1 ? "proprietate nu are" : "proprietăți nu au"} costuri pentru ${name}`)].filter(Boolean).join(", ") || say(`${d.c.costs} ${d.c.costs === 1 ? "cost" : "costs"} recorded; every property has at least one.`, `${d.c.costs} costuri înregistrate; fiecare proprietate are cel puțin unul.`),
      act: <><Link className="btn" href={`/costs?month=${month}`}>{say("See costs", "Vezi costurile")}</Link><Link className="btn" href="/costs/new">{say("Record a cost", "Înregistrează un cost")}</Link></>,
    },
  ];
  steps.push({
      key: "report", done: !!d.shut, title: d.shut ? say("Month closed", "Lună închisă") : say("Report and closing", "Raport și închidere"),
      text: d.shut ? say(`Closed on ${date(d.shut.closedAt.toISOString(), L)}${d.shut.closedBy ? ` by ${d.shut.closedBy}` : ""}. The report keeps its figures.`, `Închisă la ${date(d.shut.closedAt.toISOString(), L)}${d.shut.closedBy ? ` de ${d.shut.closedBy}` : ""}. Raportul își păstrează cifrele.`) : monthEnd(first) < now ? say(`The report for ${name} is ready. Close the month and later entries no longer change it.`, `Raportul pentru ${name} este gata. Închide luna, iar ce se înregistrează ulterior nu îl mai schimbă.`) : say(`Available after ${name} ends.`, `Disponibil după încheierea lunii ${name}.`),
      act: monthEnd(first) < now ? <><Link className="btn" href={`/reports?month=${month}`}>{say("Open report", "Deschide raportul")}</Link>{!d.shut && <form action={closeMonthAction}><input type="hidden" name="month" value={month} /><input type="hidden" name="back" value="/month-end" />{left() > 0 ? <ConfirmButton className="btn" label={say("Close month", "Închide luna")} message={say(`${left()} of 5 steps are still open. Close the month anyway?`, `${left()} din 5 pași sunt încă deschiși. Închizi luna oricum?`)} /> : <button className="btn primary" type="submit">{say("Close month", "Închide luna")}</button>}</form>}</> : null,
    });
  const months = Array.from({ length: 13 }, (_, i) => addMonths(`${now.slice(0, 7)}-01`, 1 - i).slice(0, 7));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{say("Month-end", "Închiderea lunii")}</h1>
          <p>{d.shut ? say(`${name} is closed.`, `${name} este închisă.`) : left() === 0 ? say(`Nothing is left to do for ${name}.`, `Nu mai e nimic de făcut pentru ${name}.`) : say(`${left()} of 5 steps left for ${name}.`, `${left()} din 5 pași rămași pentru ${name}.`)}</p>
        </div>
        <form method="get"><AutoSelect name="month" label={say("Month", "Luna")} defaultValue={month} options={months.map((m) => ({ value: m, label: monthName(m, L) }))} /></form>
      </div>
      {sp.closed && <div className="notice ok" role="status">{say(`${name} is closed. Its report stays as it is now.`, `${name} este închisă. Raportul rămâne așa cum este acum.`)}</div>}
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {typeof sp.charged === "string" && <div className="notice ok" role="status">{say(`${sp.charged} charges prepared.`, `${sp.charged} sume pregătite.`)}</div>}
      <ol className="month-steps">
        {steps.map((s) => (
          <li key={s.key} className={s.done ? "done" : undefined}>
            <span className="ms-mark" aria-label={s.done ? say("Done", "Gata") : say("To do", "De făcut")} role="img" />
            <div><h2>{s.title}</h2><p>{s.text}</p></div>
            <div className="bar">{s.act}</div>
          </li>
        ))}
      </ol>
    </>
  );
}
