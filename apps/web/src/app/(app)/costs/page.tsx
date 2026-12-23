import { addMonths, monthEnd, today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoSelect } from "@/components/client-bits";
import { Pager } from "@/components/pager";
import { RowLink } from "@/components/row-link";
import { inOrg, requireCtx } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";
import { date, money, monthLabel, monthName } from "@/lib/format";
import { sayer } from "@/lib/i18n";

const PAGE = 100;

/** Every cost, by the month it covers, and the properties that have none yet. */
export default async function CostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const now = today();
  const s1 = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const month = /^\d{4}-\d{2}$/.test(s1("month")) ? s1("month") : now.slice(0, 7);
  const property = /^[0-9a-f-]{36}$/i.test(s1("property")) ? s1("property") : null;
  const q = s1("q").trim().slice(0, 80);
  const unpaid = s1("show") === "unpaid";
  const page = Math.max(1, Math.min(500, Number(s1("page")) || 1));
  const first = `${month}-01`;
  const like = q ? `%${q.replace(/[%_]/g, "")}%` : null;
  const { rows, total, props, none } = await inOrg(ctx, async (tx) => {
    // Searching or listing what is unpaid looks at every month.
    const where = sql`e.deleted_at is null and (${property}::uuid is null or e.property_id = ${property}::uuid)
      ${like ? sql`and (s.name ilike ${like} or e.invoice_no ilike ${like})` : unpaid ? sql`and e.paid_on is null and e.due_date is not null` : sql`and e.service_from <= ${monthEnd(first)}::date and e.service_to >= ${first}::date`}`;
    const from = sql`from expense e join expense_category c on c.id = e.category_id join property p on p.id = e.property_id left join supplier s on s.id = e.supplier_id where ${where}`;
    const rows = (await tx.execute<{ id: string; property: string; supplier: string | null; line: string; nature: string; invoice_no: string | null; invoice_date: string; service_from: string; service_to: string; net: number; vat: number; currency: string; due_date: string | null; paid_on: string | null; files: number; [k: string]: unknown }>(sql`
      select e.id, p.name as property, s.name as supplier, c.pnl_line as line, e.nature::text, e.invoice_no, e.invoice_date::text, e.service_from::text, e.service_to::text, e.net_amount::float8 as net, e.vat_amount::float8 as vat,
             e.currency, e.due_date::text, e.paid_on::text, (select count(*)::int from attachment a where a.entity_type = 'expense' and a.entity_id = e.id and a.deleted_at is null) as files
      ${from} order by ${unpaid ? sql`e.due_date` : sql`e.invoice_date desc`}, e.created_at desc limit ${PAGE} offset ${(page - 1) * PAGE}`)).rows;
    const [total] = (await tx.execute<{ n: number; net: number; [k: string]: unknown }>(sql`select count(*)::int as n, coalesce(sum(app.convert(e.net_amount, e.currency, ${ctx.currency}, e.invoice_date)), 0)::float8 as net ${from}`)).rows;
    const props = (await tx.execute<{ id: string; name: string; [k: string]: unknown }>(sql`select id, name from property where deleted_at is null order by name`)).rows;
    const none = (await tx.execute<{ id: string; name: string; [k: string]: unknown }>(sql`
      select p.id, p.name from property p where p.deleted_at is null and p.type not in ('land', 'development')
        and not exists (select 1 from expense e where e.property_id = p.id and e.deleted_at is null and e.service_from <= ${monthEnd(first)}::date and e.service_to >= ${first}::date and e.service_to - e.service_from < 45) order by p.name`)).rows;
    return { rows, total: total!, props, none };
  });
  const line = new Map<string, string>(COST_LINES.map(([k, en, ro]) => [k, L === "ro" ? ro : en]));
  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ month, property, q, show: unpaid ? "unpaid" : null, ...patch })) if (v) p.set(k, v);
    return `/costs?${p}`;
  };
  const months = Array.from({ length: 25 }, (_, i) => addMonths(`${now.slice(0, 7)}-01`, 1 - i).slice(0, 7));
  if (!months.includes(month)) months.push(month);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{say("Costs", "Costuri")}</h1>
          <p>{say(`${total.n} ${total.n === 1 ? "cost" : "costs"}, ${money(total.net, ctx.currency, L, { compact: false })} without VAT.`, `${total.n} ${total.n === 1 ? "cost" : "costuri"}, ${money(total.net, ctx.currency, L, { compact: false })} fără TVA.`)}</p>
        </div>
        <Link className="btn" href="/import?template=expenses">{say("Import from Excel", "Importă din Excel")}</Link>
        <Link className="btn" href="/efactura/received">{say("Supplier invoices", "Facturi de la furnizori")}</Link>
        <Link className="btn primary" href={`/costs/new${property ? `?property=${property}` : ""}`}>{say("Record a cost", "Înregistrează un cost")}</Link>
      </div>
      {sp.saved && <div className="notice ok" role="status">{say("Cost saved.", "Costul a fost salvat.")}</div>}
      {sp.deleted && <div className="notice ok" role="status">{say("Cost deleted.", "Costul a fost șters.")}</div>}
      <div className="bar list-tools">
        <div className="kind-seg" role="group" aria-label={say("Which costs", "Ce costuri")}>
          <Link className={!unpaid ? "on" : undefined} href={href({ show: null, page: null })}>{say("By month", "Pe lună")}</Link>
          <Link className={unpaid ? "on" : undefined} href={href({ show: "unpaid", q: null, page: null })}>{say("To pay", "De plătit")}</Link>
        </div>
        <form method="get" className="bar" role="search">
          {unpaid ? <input type="hidden" name="show" value="unpaid" /> : <AutoSelect name="month" label={say("Month", "Luna")} defaultValue={month} options={months.map((m) => ({ value: m, label: monthName(m, L) }))} />}
          <AutoSelect name="property" label={say("Property", "Proprietate")} defaultValue={property ?? ""} options={[{ value: "", label: say("All properties", "Toate proprietățile") }, ...props.map((p) => ({ value: p.id, label: p.name }))]} />
          <input type="text" name="q" defaultValue={q} placeholder={say("Supplier or invoice number", "Furnizor sau număr factură")} aria-label={say("Search costs", "Caută costuri")} />
        </form>
      </div>
      {!q && !unpaid && !property && none.length > 0 && month <= now.slice(0, 7) && (
        <div className="notice">{say(`No cost recorded in ${monthName(month, L)} for`, `Niciun cost înregistrat în ${monthName(month, L)} pentru`)} {none.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link className="link" href={`/costs/new?property=${p.id}`}>{p.name}</Link></span>)}.</div>
      )}
      <div className="card scroll">
        {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>{q ? say("No cost matches that search.", "Niciun cost nu se potrivește.") : unpaid ? say("Nothing is waiting to be paid.", "Nimic de plătit.") : say("No costs in this month yet.", "Încă niciun cost în această lună.")}</p> : (
          <table className="tbl cards dense cost-list">
            <thead><tr><th>{say("Supplier", "Furnizor")}</th><th>{say("For", "Pentru")}</th><th>{say("Property", "Proprietate")}</th><th>{say("Invoice", "Factură")}</th><th>{say("Period", "Perioadă")}</th><th>{say("Paid", "Plătit")}</th><th className="num">{say("Without VAT", "Fără TVA")}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><RowLink className="link" href={`/costs/${r.id}`}>{r.supplier ?? say("No supplier", "Fără furnizor")}</RowLink>{r.files > 0 && <span className="muted small"> {say("file attached", "fișier atașat")}</span>}</td>
                <td data-label={say("For", "Pentru")}>{line.get(r.line) ?? r.line}{r.nature === "capex" && <span className="badge">{say("Investment", "Investiție")}</span>}</td>
                <td data-label={say("Property", "Proprietate")} className="muted">{r.property}</td>
                <td data-label={say("Invoice", "Factură")} data-opt="" className="nowrap">{r.invoice_no ?? "–"} <span className="muted small">{date(r.invoice_date, L)}</span></td>
                <td data-label={say("Period", "Perioadă")} data-opt="" className="nowrap">{r.service_from.slice(0, 7) === r.service_to.slice(0, 7) ? monthLabel(r.service_from, L) : `${monthLabel(r.service_from, L)} – ${monthLabel(r.service_to, L)}`}</td>
                <td data-label={say("Paid", "Plătit")} className="nowrap">{r.paid_on ? date(r.paid_on, L) : r.due_date ? <span className={r.due_date < now ? "warn-t" : "muted"}>{say(`due ${date(r.due_date, L)}`, `scadent ${date(r.due_date, L)}`)}</span> : "–"}</td>
                <td data-label={say("Without VAT", "Fără TVA")} className="num">{money(r.net, r.currency, L, { compact: false, digits: 2 })}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {total.n > PAGE && <Pager page={page} pages={Math.ceil(total.n / PAGE)} href={(p) => href({ page: String(p) })} locale={L} />}
    </>
  );
}
