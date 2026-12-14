import { today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { TickAll } from "@/components/client-bits";
import { TenantLink } from "@/components/tenant-link";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money, num } from "@/lib/format";
import { sayer, tr } from "@/lib/i18n";
import { markPaidAction } from "./actions";

interface Row {
  id: string;
  tenant: string;
  tenant_id: string;
  property: string;
  property_id: string;
  unit: string | null;
  type: string;
  period: string;
  due: string;
  gross: number;
  open: number;
  currency: string;
  [key: string]: unknown;
}

/** Unpaid charges, oldest first, with one-click "paid" for a row, a tenant or everything shown. */
export default async function CollectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  const propertyId = typeof sp.property === "string" && /^[0-9a-f-]{36}$/i.test(sp.property) ? sp.property : null;
  const now = today();

  const { rows, properties } = await inOrg(ctx, async (tx) => {
    const r = await tx.execute<Row>(sql`
      select c.id, t.name as tenant, t.id as tenant_id, p.name as property, p.id as property_id, u.code as unit, c.type::text as type,
             to_char(c.period_from, 'YYYY-MM') as period, c.due_date::text as due, c.currency,
             (c.net_amount + c.vat_amount)::float8 as gross,
             (c.net_amount + c.vat_amount - coalesce(pa.paid, 0))::float8 as open
      from charge c
      join lease l on l.id = c.lease_id
      join tenant t on t.id = l.tenant_id
      left join unit u on u.id = c.unit_id
      left join property p on p.id = u.property_id
      left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
      where c.deleted_at is null and c.status = 'open' and c.period_from <= ${now}::date
        and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005
        and (${propertyId}::uuid is null or p.id = ${propertyId}::uuid)
      order by c.due_date, t.name
      limit 1000`);
    const ps = await tx.execute<{ id: string; name: string }>(sql`select id, name from property where deleted_at is null order by name`);
    return { rows: r.rows, properties: ps.rows };
  });

  const total = rows.reduce((a, r) => a + r.open, 0);
  const overdue = rows.filter((r) => r.due < now).reduce((a, r) => a + r.open, 0);
  const back = `/collections${propertyId ? `?property=${propertyId}` : ""}`;
  const cur = rows[0]?.currency ?? ctx.currency;

  return (
    <>
      <div className="top">
        <div>
          <h1>{t("nav.collections")}</h1>
        </div>
        <div className="grow" />
        <form className="bar" method="get" action="/collections">
          <label htmlFor="property">{t("col.property")}</label>
          <select id="property" name="property" defaultValue={propertyId ?? ""}>
            <option value="">{t("label.portfolio")}</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn" type="submit">{t("period.apply")}</button>
        </form>
      </div>
      <p className="muted" style={{ maxWidth: 780 }}>
        {say(
          "Charges that are not fully paid. Tick the ones that were paid and record them. Trackr creates one payment per tenant on the date you give. The collection rate, arrears and payment insights on the dashboard use this list.",
          "Facturi care nu sunt plătite integral. Bifează-le pe cele plătite și înregistrează-le. Trackr creează o plată pentru fiecare chiriaș la data pe care o dai. Rata de încasare, restanțele și analizele de plată din panou folosesc această listă.",
        )}
      </p>
      {typeof sp.paid === "string" && <div className="notice ok" role="status">{say(`${sp.paid} charges recorded as paid.`, `${sp.paid} facturi înregistrate ca plătite.`)}</div>}
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}

      <div className="kpis c3">
        <div className="kpi"><div className="lab">{say("Unpaid charges", "Facturi neplătite")}</div><div className="val">{rows.length}{rows.length === 1000 && "+"}</div></div>
        <div className="kpi"><div className="lab">{say("Unpaid amount", "Sumă neplătită")}</div><div className="val">{money(total, cur, ctx.locale, { compact: false })}</div></div>
        <div className="kpi"><div className="lab">{say("Of which overdue", "Din care restantă")}</div><div className={`val ${overdue > 0 ? "neg" : ""}`}>{money(overdue, cur, ctx.locale, { compact: false })}</div></div>
      </div>

      {rows.length === 0 ? (
        <div className="notice ok" style={{ marginTop: 12 }}>{say("Every charge is paid.", "Toate facturile sunt plătite.")}</div>
      ) : (
        <form action={markPaidAction} className="card" style={{ marginTop: 12 }}>
          <input type="hidden" name="back" value={back} />
          <div className="bar" style={{ marginBottom: 10 }}>
            <label htmlFor="paidOn">{say("Paid on", "Plătit pe")}</label>
            <input id="paidOn" type="date" name="paidOn" defaultValue={now} max={now} required />
            <button className="btn primary" type="submit">{say("Record ticked charges as paid", "Înregistrează bifatele ca plătite")}</button>
            <TickAll name="chargeId" label={say("Tick all shown", "Bifează tot ce se vede")} />
          </div>
          <div className="scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th />
                  <th>{t("col.tenant")}</th>
                  <th>{t("col.property")}</th>
                  <th>{t("col.unit")}</th>
                  <th>{say("Charge", "Factură")}</th>
                  <th>{t("label.month")}</th>
                  <th>{say("Due", "Scadență")}</th>
                  <th className="num">{say("Amount", "Sumă")}</th>
                  <th className="num">{say("Unpaid", "Neplătit")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" name="chargeId" value={r.id} aria-label={`${r.tenant} ${r.period} ${r.type}`} /></td>
                    <td><TenantLink id={r.tenant_id} name={r.tenant} /></td>
                    <td className="muted">{r.property ?? "–"}</td>
                    <td className="muted">{r.unit ?? "–"}</td>
                    <td>{({ rent: say("Rent", "Chirie"), service_charge: say("Service charge", "Taxă de servicii"), utilities: say("Utilities", "Utilități"), parking: say("Parking", "Parcare"), penalty: say("Late fee", "Penalitate"), other: say("Other", "Altele") } as Record<string, string>)[r.type] ?? r.type}</td>
                    <td>{r.period}</td>
                    <td className={r.due < now ? "neg" : ""}>{date(r.due, ctx.locale)}{r.due < now && <span className="urgent">{say("overdue", "restant")}</span>}</td>
                    <td className="num">{num(r.gross, ctx.locale, 2)}</td>
                    <td className="num">{num(r.open, ctx.locale, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </form>
      )}
    </>
  );
}
