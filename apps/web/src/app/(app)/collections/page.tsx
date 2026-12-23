import { today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoSelect, TickAll } from "@/components/client-bits";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money, monthLabel, num } from "@/lib/format";
import { sayer, tr } from "@/lib/i18n";
import { markPaidAction, recordAmountAction, savePromiseAction } from "./actions";

interface Row {
  id: string; tenant: string; tenant_id: string; property: string | null; property_id: string | null; unit: string | null; type: string; period: string; due: string;
  gross: number; open: number; base: number; currency: string; invoice: string | null; invoice_status: string | null; invoice_id: string | null;
  promised_on: string | null; promise_note: string | null; email: string | null; phone: string | null; last_email: string | null; last_note: string | null;
  [key: string]: unknown;
}
const DAY = 86_400_000;

/**
 * Who owes what, one line per tenant, the largest and oldest debts first. Opening a tenant shows
 * each unpaid charge and everything needed to chase it: contact, promise, statement, payment.
 */
export default async function CollectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const uuid = (k: string) => (typeof sp[k] === "string" && /^[0-9a-f-]{36}$/i.test(sp[k] as string) ? (sp[k] as string) : null);
  const propertyId = uuid("property"), tenantId = uuid("tenant"), openId = uuid("open") ?? tenantId;
  const show = sp.show === "all" ? "all" : "late";
  const now = today();

  const { rows, properties, invoicing } = await inOrg(ctx, async (tx) => {
    const r = await tx.execute<Row>(sql`
      select c.id, t.name as tenant, t.id as tenant_id, p.name as property, p.id as property_id, u.code as unit, c.type::text as type,
             to_char(c.period_from, 'YYYY-MM') as period, c.due_date::text as due, c.currency,
             (c.net_amount + c.vat_amount)::float8 as gross, (c.net_amount + c.vat_amount - coalesce(pa.paid, 0))::float8 as open,
             app.convert(c.net_amount + c.vat_amount - coalesce(pa.paid, 0), c.currency, ${ctx.currency}, ${now}::date)::float8 as base, i.number as invoice, i.status as invoice_status, i.id as invoice_id, t.promised_on::text, t.promise_note,
             ct.email, ct.phone, (select max(m.sent_at)::date::text from tenant_message m where m.tenant_id = t.id and m.status = 'sent' and m.deleted_at is null) as last_email,
             (select max(n.noted_on)::text from tenant_note n where n.tenant_id = t.id and n.deleted_at is null) as last_note
      from charge c
      join lease l on l.id = c.lease_id
      join tenant t on t.id = l.tenant_id
      left join unit u on u.id = c.unit_id
      left join property p on p.id = u.property_id
      left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
      left join lateral (select i.id, i.number, i.status from einvoice i where c.id = any(i.charge_ids) and i.kind = 'invoice' and i.deleted_at is null and i.status <> 'cancelled'
        and not exists (select 1 from einvoice st where st.corrects_id = i.id and st.number is not null and st.deleted_at is null and st.status <> 'cancelled') order by i.created_at desc limit 1) i on true
      left join lateral (select x.email, x.phone from contact x where x.tenant_id = t.id and x.deleted_at is null order by x.is_primary desc, x.created_at limit 1) ct on true
      where c.deleted_at is null and c.status = 'open' and c.period_from <= ${now}::date
        and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005
        and (${propertyId}::uuid is null or p.id = ${propertyId}::uuid) and (${tenantId}::uuid is null or t.id = ${tenantId}::uuid)
      order by c.due_date, c.type limit 5000`);
    const ps = await tx.execute<{ id: string; name: string }>(sql`select id, name from property where deleted_at is null order by name`);
    const inv = await tx.execute<{ has: boolean }>(sql`select exists(select 1 from einvoice where deleted_at is null) as has`);
    return { rows: r.rows, properties: ps.rows, invoicing: inv.rows[0]?.has ?? false };
  });

  const late = (r: Row) => Math.max(0, Math.round((Date.parse(now) - Date.parse(r.due)) / DAY));
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(r.tenant_id, [...(by.get(r.tenant_id) ?? []), r]);
  const sums = (rs: Row[], f: (r: Row) => boolean = () => true) => {
    const m = new Map<string, number>();
    for (const r of rs) if (f(r)) m.set(r.currency, (m.get(r.currency) ?? 0) + r.open);
    return m;
  };
  const say$ = (m: Map<string, number>) => [...m].map(([c, v]) => money(v, c, L, { compact: false })).join(" + ") || "–";
  /** One currency for ordering and for the age bars; the amounts shown stay in their own currency. */
  const base = (rs: Row[], lateOnly: boolean) => rs.reduce((a, r) => a + (late(r) > 0 === lateOnly ? r.base : 0), 0);
  const tenants = [...by].map(([id, rs]) => ({ id, rs, r0: rs[0]!, oldest: Math.max(...rs.map(late)), late: sums(rs, (r) => late(r) > 0), soon: sums(rs, (r) => late(r) === 0) }))
    .filter((x) => show === "all" || tenantId || x.late.size > 0)
    .sort((a, b) => base(b.rs, true) - base(a.rs, true) || base(b.rs, false) - base(a.rs, false));
  const allLate = sums(rows, (r) => late(r) > 0);
  const buckets: [string, (d: number) => boolean, string][] = [["1–30", (d) => d > 0 && d <= 30, "var(--a-1)"], ["31–60", (d) => d > 30 && d <= 60, "var(--a-2)"], ["61–90", (d) => d > 60 && d <= 90, "var(--a-3)"], ["90+", (d) => d > 90, "var(--a-4)"]];
  const q = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ property: propertyId, tenant: tenantId, show: show === "all" ? "all" : null, ...patch })) if (v) p.set(k, v);
    return `/collections${p.size ? `?${p}` : ""}`;
  };
  const back = q({});
  const TYPE: Record<string, string> = { rent: say("Rent", "Chirie"), service_charge: say("Service charge", "Servicii"), utilities: say("Utilities", "Utilități"), parking: say("Parking", "Parcare"), penalty: say("Late fee", "Penalitate"), other: say("Other", "Altele") };
  const noInvoice = invoicing ? sums(rows, (r) => late(r) > 0 && !r.invoice) : new Map<string, number>();
  const lateTenants = [...by.values()].filter((rs) => rs.some((r) => late(r) > 0)).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("nav.collections")}</h1>
          <p>{lateTenants === 0 ? say("No tenant is late.", "Niciun chiriaș nu are restanțe.") : say(`${lateTenants} ${lateTenants === 1 ? "tenant is" : "tenants are"} late with ${say$(allLate)}.`, `${lateTenants} ${lateTenants === 1 ? "chiriaș are" : "chiriași au"} restanțe de ${say$(allLate)}.`)}{noInvoice.size > 0 && <> {say(`Of this, ${say$(noInvoice)} has no invoice issued and is late against the date in the lease.`, `Din acestea, ${say$(noInvoice)} nu au factură emisă și sunt restante față de data din contract.`)}</>}</p>
        </div>
        <Link className="btn" href="/tenants/reminders">{say("Rent reminders", "Notificări de plată")}</Link>
        <Link className="btn" href="/bank">{say("Match bank payments", "Potrivește plățile din bancă")}</Link>
      </div>

      {typeof sp.paid === "string" && <div className="notice ok" role="status">{say(`${sp.paid} ${sp.paid === "1" ? "charge" : "charges"} recorded as paid.`, `${sp.paid} ${sp.paid === "1" ? "sumă înregistrată ca plătită" : "sume înregistrate ca plătite"}.`)}</div>}
      {typeof sp.received === "string" && <div className="notice ok" role="status">{say(`${sp.received} recorded, oldest charges first.`, `${sp.received} înregistrați, întâi pe sumele cele mai vechi.`)}</div>}
      {sp.promise && <div className="notice ok" role="status">{say("Saved. It is also in the tenant's history.", "Salvat. Apare și în istoricul chiriașului.")}</div>}
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}

      <div className="kpis c4">
        {buckets.map(([label, f, c]) => {
          const m = sums(rows, (r) => f(late(r)));
          return <div key={label} className="kpi"><div className="lab"><span className="dot" style={{ background: c }} /> {say(`${label} days late`, `${label} zile întârziere`)}</div><div className="val">{say$(m)}</div><div className="sub">{((n) => say(`${n} ${n === 1 ? "tenant" : "tenants"}`, `${n} ${n === 1 ? "chiriaș" : "chiriași"}`))(new Set(rows.filter((r) => f(late(r))).map((r) => r.tenant_id)).size)}</div></div>;
        })}
      </div>

      <div className="bar list-tools">
        <div className="kind-seg" role="group" aria-label={say("Which tenants", "Ce chiriași")}>
          <Link href={q({ show: null })} className={show === "late" ? "on" : undefined}>{say("Late", "Cu restanțe")}</Link>
          <Link href={q({ show: "all" })} className={show === "all" ? "on" : undefined}>{say("Everything unpaid", "Tot ce e neplătit")}</Link>
          {tenantId && <Link href={q({ tenant: null })} className="on">{rows[0]?.tenant ?? say("One tenant", "Un chiriaș")} ×</Link>}
        </div>
        <form method="get" action="/collections">
          {show === "all" && <input type="hidden" name="show" value="all" />}
          <AutoSelect name="property" label={t("col.property")} defaultValue={propertyId ?? ""} options={[{ value: "", label: say("All properties", "Toate proprietățile") }, ...properties.map((p) => ({ value: p.id, label: p.name }))]} />
        </form>
      </div>

      {tenants.length === 0 ? (
        <div className="notice ok">{show === "late" ? say("Nobody is late.", "Nimeni nu are restanțe.") : say("Everything is paid.", "Totul este plătit.")}</div>
      ) : (
        <div className="debtors" role="list">
          <div className="debtor-head" aria-hidden><span>{say("Tenant", "Chiriaș")}</span><span>{say("By age", "Pe vechime")}</span><span>{say("Last contact", "Ultimul contact")}</span><span className="num">{say("Late", "Restant")}</span></div>
          {tenants.map(({ id, rs, r0, oldest, late: lateSum, soon }) => {
            const contact = [r0.last_email && { on: r0.last_email, what: say("email", "email") }, r0.last_note && { on: r0.last_note, what: say("note", "notă") }].filter((x): x is { on: string; what: string } => !!x).sort((a, b) => b.on.localeCompare(a.on))[0];
            // A promise made before the oldest debt fell due was about an earlier one, already settled.
            const promised = r0.promised_on && r0.promised_on >= rs[0]!.due ? r0.promised_on : null;
            const broken = promised && promised < now;
            const barTotal = base(rs, true);
            const cur = rs[0]!.currency;
            return (
              <details key={id} id={`t-${id}`} className="debtor" role="listitem" open={openId === id}>
                <summary>
                  <span className="d-name"><b>{r0.tenant}</b><small>{[...new Set(rs.map((r) => r.property).filter(Boolean))].join(", ")}</small></span>
                  <span className="d-age">
                    {barTotal > 0 ? <><span className="aging-bar" aria-hidden>{buckets.map(([label, f, c]) => <i key={label} style={{ width: `${(rs.filter((r) => f(late(r))).reduce((a, r) => a + r.base, 0) / barTotal) * 100}%`, background: c }} />)}</span><small>{say(`oldest ${oldest} days`, `cea mai veche: ${oldest} zile`)}</small></> : <small>{say("not due yet", "încă nescadent")}</small>}
                  </span>
                  <span className="d-contact">
                    {promised ? <span className={broken ? "warn-t" : undefined}>{broken ? say(`Promised for ${date(promised, L)}, not paid`, `Promis pentru ${date(promised, L)}, neplătit`) : say(`Promised for ${date(promised, L)}`, `Promis pentru ${date(promised, L)}`)}</span>
                      : contact ? <span>{date(contact.on, L)}, {contact.what}</span> : <span className="muted">{say("None recorded", "Niciunul")}</span>}
                  </span>
                  <span className="d-sum num"><b>{lateSum.size ? say$(lateSum) : "–"}</b>{soon.size > 0 && <small>{say(`+ ${say$(soon)} not due yet`, `+ ${say$(soon)} nescadent`)}</small>}</span>
                </summary>
                <div className="d-body">
                  <form action={markPaidAction}>
                    <input type="hidden" name="back" value={back} /><input type="hidden" name="tenantId" value={id} />
                    <div className="scroll">
                      <table className="tbl cards dense charges">
                        <thead><tr><th style={{ width: 28 }}><span className="sr-only">{say("Pick", "Alege")}</span></th><th>{say("Charge", "Sumă datorată")}</th><th>{t("label.month")}</th><th>{say("Invoice", "Factură")}</th><th>{say("Due", "Scadență")}</th><th className="num">{say("Amount", "Sumă")}</th><th className="num">{say("Unpaid", "Neplătit")}</th></tr></thead>
                        <tbody>
                          {rs.map((r) => (
                            <tr key={r.id}>
                              <td><input type="checkbox" name="chargeId" value={r.id} aria-label={`${TYPE[r.type]} ${r.period}`} /></td>
                              <td>{TYPE[r.type] ?? r.type}{r.unit && <span className="muted small"> {r.property} {r.unit}</span>}</td>
                              <td className="nowrap" data-label={t("label.month")}>{monthLabel(r.period, L)}</td>
                              <td data-label={say("Invoice", "Factură")}>{r.invoice ? <Link className="link" href={`/efactura/invoices/${r.invoice_id}`}>{r.invoice}</Link> : r.invoice_status === "draft" ? <Link className="muted small" href={`/efactura/invoices/${r.invoice_id}`}>{say("draft, not issued", "ciornă, neemisă")}</Link> : <span className="muted small">{invoicing ? say("not invoiced", "nefacturat") : "–"}</span>}</td>
                              <td className="nowrap" data-label={say("Due", "Scadență")}>{date(r.due, L)}{late(r) > 0 && <span className={late(r) > 60 ? "neg small" : "muted small"}> {say(`${late(r)} days`, `${late(r)} zile`)}</span>}</td>
                              <td className="num" data-label={say("Amount", "Sumă")} data-opt="">{num(r.gross, L, 2)}</td>
                              <td className="num" data-label={say("Unpaid", "Neplătit")}><b>{num(r.open, L, 2)}</b> <span className="muted small">{r.currency}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="bar d-pay">
                      <TickAll name="chargeId" label={say("All", "Toate")} />
                      <label className="inline-f">{say("Paid on", "Plătite pe")} <input type="date" name="paidOn" defaultValue={now} max={now} required /></label>
                      <button className="btn primary" type="submit">{say("Record ticked as paid", "Înregistrează bifatele ca plătite")}</button>
                    </div>
                  </form>
                  <div className="grid g2 d-tools">
                    <form action={recordAmountAction}>
                      <h3 className="sub-h">{say("Received another amount", "Altă sumă primită")}</h3>
                      <input type="hidden" name="back" value={back} /><input type="hidden" name="tenantId" value={id} /><input type="hidden" name="currency" value={cur} />
                      <div className="gi-form">
                        <label className="field"><span>{say(`Amount in ${cur}`, `Suma în ${cur}`)}</span><input type="text" name="amount" inputMode="decimal" required /></label>
                        <label className="field"><span>{say("Received on", "Primită pe")}</span><input type="date" name="paidOn" defaultValue={now} max={now} required /></label>
                        <label className="field"><span>{say("Reference", "Referință")}</span><input type="text" name="reference" maxLength={200} /></label>
                      </div>
                      <div className="bar"><button className="btn" type="submit">{say("Record amount", "Înregistrează suma")}</button><span className="muted small">{say("Settles the oldest charges first.", "Stinge întâi sumele cele mai vechi.")}</span></div>
                    </form>
                    <form action={savePromiseAction}>
                      <h3 className="sub-h">{say("What was agreed", "Ce s-a stabilit")}</h3>
                      <input type="hidden" name="back" value={back} /><input type="hidden" name="tenantId" value={id} />
                      <div className="gi-form">
                        <label className="field"><span>{say("Promised to pay by", "A promis plata până la")}</span><input type="date" name="promisedOn" defaultValue={promised ?? ""} /></label>
                        <label className="field wide"><span>{say("Note", "Notă")}</span><input type="text" name="note" maxLength={2000} defaultValue={promised ? r0.promise_note ?? "" : ""} /></label>
                      </div>
                      <div className="bar">
                        <button className="btn" type="submit">{say("Save", "Salvează")}</button>
                        <Link className="btn" href={`/tenants/${id}#messages`}>{say("Send a statement", "Trimite situația")}</Link>
                        <Link className="btn" href={`/tenants/${id}`}>{say("Tenant page", "Pagina chiriașului")}</Link>
                        {r0.phone && <a className="link small" href={`tel:${r0.phone.replace(/\s/g, "")}`}>{r0.phone}</a>}
                      </div>
                    </form>
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      )}
    </>
  );
}
