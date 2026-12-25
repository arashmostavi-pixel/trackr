import { schema } from "@trackr/db";
import { addDays, today } from "@trackr/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { STAGES } from "@/components/risk-view";
import { inOrg, requireCtx } from "@/lib/context";
import { ACCEPT, listFiles, sizeLabel } from "@/lib/files";
import { date, money, monthLabel, num } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { leaseNumber, openBreak } from "@/lib/leasing";
import { deleteFileAction } from "../../debt/actions";
import { changeTermsAction, saveLeaseAction, uploadLeaseFileAction } from "../actions";

type Row = { [key: string]: unknown };

/** One lease: its terms today, what changed over time, the signed papers and the latest charges. */
export default async function LeasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const now = today();
  const d = await inOrg(ctx, async (tx) => {
    const [l] = await tx.select().from(schema.lease).where(and(eq(schema.lease.id, id), isNull(schema.lease.deletedAt)));
    if (!l) return null;
    const [tenant] = await tx.select({ id: schema.tenant.id, name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.id, l.tenantId));
    const units = (await tx.execute<Row & { version_id: string; unit_id: string; code: string; property_id: string; property: string; area: number; from: string; to: string }>(sql`
      select lu.lease_version_id as version_id, u.id as unit_id, u.code, p.id as property_id, p.name as property, lu.area_sqm::float8 as area, lu.from_date::text as from, lu.to_date::text as to
      from lease_unit lu join lease_version v on v.id = lu.lease_version_id and v.deleted_at is null join unit u on u.id = lu.unit_id join property p on p.id = u.property_id
      where v.lease_id = ${id}::uuid and lu.deleted_at is null order by p.name, u.code`)).rows;
    const versions = (await tx.execute<Row & { id: string; no: number; from: string; end: string; reason: string; charge: number | null; charge_currency: string | null }>(sql`
      select v.id, v.version_no as no, v.effective_from::text as from, v.end_date::text as end, v.reason::text as reason, s.amount_per_month::float8 as charge, s.currency as charge_currency
      from lease_version v left join service_charge_term s on s.lease_version_id = v.id and s.deleted_at is null
      where v.lease_id = ${id}::uuid and v.deleted_at is null order by v.version_no`)).rows;
    const steps = (await tx.execute<Row & { version_id: string; from: string; to: string | null; amount: number; currency: string; kind: string }>(sql`
      select r.lease_version_id as version_id, r.from_date::text as from, r.to_date::text as to, r.amount_per_month::float8 as amount, r.currency, r.kind::text as kind
      from rent_step r join lease_version v on v.id = r.lease_version_id and v.deleted_at is null where v.lease_id = ${id}::uuid and r.deleted_at is null order by r.from_date`)).rows;
    const security = await tx.select().from(schema.leaseSecurity).where(and(eq(schema.leaseSecurity.leaseId, id), isNull(schema.leaseSecurity.deletedAt)));
    const [stage] = await tx.select({ stage: schema.leasingActivity.stage }).from(schema.leasingActivity).where(and(eq(schema.leasingActivity.leaseId, id), eq(schema.leasingActivity.kind, "renewal"), isNull(schema.leasingActivity.deletedAt)));
    const charges = (await tx.execute<Row & { period: string; due: string; amount: number; paid: number; currency: string }>(sql`
      select to_char(c.period_from, 'YYYY-MM-01') as period, max(c.due_date)::text as due, sum(c.net_amount + c.vat_amount)::float8 as amount, coalesce(sum(pa.paid), 0)::float8 as paid, c.currency
      from charge c left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by 1) pa on pa.charge_id = c.id
      where c.lease_id = ${id}::uuid and c.deleted_at is null and c.status = 'open' group by 1, c.currency order by 1 desc limit 12`)).rows;
    return { l, tenant: tenant!, units, versions, steps, security, stage: stage?.stage ?? "none", charges, files: await listFiles(tx, "lease", id), breakOn: await openBreak(tx, id) };
  });
  if (!d) notFound();
  const { l, tenant, versions, steps, security, charges, files, breakOn } = d;
  const ended = l.endDate < now;
  // The version in force today; before the lease starts, or after it ends, the nearest one.
  const current = versions.filter((v) => v.from <= now).at(-1) ?? versions[0];
  const stepOf = (vid: string | undefined, on: string) => steps.filter((s) => s.version_id === vid && s.from <= on && (!s.to || s.to >= on)).at(-1) ?? steps.filter((s) => s.version_id === vid && s.from > on)[0] ?? steps.filter((s) => s.version_id === vid).at(-1);
  const rent = stepOf(current?.id, ended ? l.endDate : now);
  const next = steps.filter((s) => s.from > now && (s.version_id === current?.id || versions.some((v) => v.id === s.version_id && v.from > now)))[0];
  const units = d.units.filter((u) => u.version_id === current?.id);
  const area = units.reduce((a, u) => a + u.area, 0);
  const M = (v: number, cur: string) => money(v, cur, L, { compact: false, digits: 2 });
  const no = leaseNumber(l.reference);
  const held = security[0];
  const reasons: Record<string, string> = { original: say("Signed", "Semnat"), extension: say("Extended", "Prelungit"), amendment: say("Changed", "Modificat"), renewal: say("Renewed", "Reînnoit"), termination: say("Ended early", "Încheiat anticipat") };
  const kinds: Record<string, string> = { contract: say("Contract", "Contract"), amendment: say("Addendum", "Act adițional"), other: say("Other", "Altul") };
  const secKind: Record<string, string> = { cash_deposit: say("cash deposit", "depozit în bani"), bank_guarantee: say("bank guarantee", "scrisoare de garanție bancară"), parent_guarantee: say("parent company guarantee", "garanția companiei-mamă") };
  const f = (label: string, input: React.ReactNode, hint?: string) => <label className="field"><span>{label}</span>{input}{hint && <small className="muted">{hint}</small>}</label>;

  return (
    <>
      <div className="crumbs"><Link href="/tenants">{say("Tenants", "Chiriași")}</Link> / <Link href={`/tenants/${tenant.id}`}>{tenant.name}</Link> /</div>
      <div className="page-head">
        <div>
          <h1>{no ? say(`Lease ${no}`, `Contract ${no}`) : say("Lease", "Contract")}</h1>
          <p>
            <Link className="link" href={`/tenants/${tenant.id}`}>{tenant.name}</Link>{units.length > 0 && ", "}
            {units.map((u, i) => <span key={u.unit_id}>{i > 0 && ", "}<Link className="link" href={`/properties/${u.property_id}?unit=${u.unit_id}#plan`}>{i === 0 || units[i - 1]!.property_id !== u.property_id ? `${u.property} ` : ""}{u.code}</Link></span>)}
          </p>
        </div>
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {sp.saved === "terms" && <div className="notice ok" role="status">{say("New terms recorded. The old ones stay in the history below.", "Condițiile noi sunt înregistrate. Cele vechi rămân în istoricul de mai jos.")}</div>}
      {sp.saved === "details" && <div className="notice ok" role="status">{say("Details saved.", "Detaliile au fost salvate.")}</div>}
      {sp.uploaded && <div className="notice ok" role="status">{say("File uploaded.", "Fișier încărcat.")}</div>}

      <div className="grid g23">
        <section className="card">
          <header><h3>{say("Terms today", "Condițiile de azi")}</h3><span className={`badge ${ended ? "" : "let"}`}>{ended ? say("Ended", "Încheiat") : l.startDate && l.startDate > now ? say("Not started", "Neînceput") : say("Active", "Activ")}</span></header>
          <div className="big">{rent ? M(rent.amount, rent.currency) : "–"}</div>
          <div className="muted">{say("rent a month", "chirie pe lună")}{rent && area > 0 && rent.amount > 0 ? `, ${M(rent.amount / area, rent.currency)} ${say("per sqm", "pe mp")}` : ""}{next && next.amount !== rent?.amount ? say(`, then ${M(next.amount, next.currency)} from ${date(next.from, L)}`, `, apoi ${M(next.amount, next.currency)} din ${date(next.from, L)}`) : ""}</div>
          <dl className="facts" style={{ marginTop: 16 }}>
            <div><dt>{say("Started", "Început")}</dt><dd>{date(l.startDate, L)}</dd></div>
            <div><dt>{say("Ends", "Se încheie")}</dt><dd>{date(l.endDate, L)}</dd></div>
            <div><dt>{say("Tenant can break on", "Chiriașul poate rezilia la")}</dt><dd>{breakOn ? date(breakOn, L) : say("No break", "Fără reziliere")}</dd></div>
            <div><dt>{say("Area", "Suprafață")}</dt><dd>{num(area, L, 1)} {say("sqm", "mp")}</dd></div>
            <div><dt>{say("Service charge a month", "Taxe servicii pe lună")}</dt><dd>{current?.charge != null ? M(current.charge, current.charge_currency ?? l.contractCurrency) : "–"}</dd></div>
            <div><dt>{say("Deposit or guarantee", "Garanție")}</dt><dd>{security.length ? security.map((s) => <div key={s.id}>{M(Number(s.amount), s.currency)} <span className="muted small">{secKind[s.kind]}{s.expiresOn ? `, ${say("until", "până la")} ${date(s.expiresOn, L)}` : ""}</span></div>) : say("None recorded", "Neînregistrată")}</dd></div>
            <div><dt>{say("Invoiced in", "Facturat în")}</dt><dd>{l.invoiceCurrency}, {say(`${l.paymentTermsDays} days to pay`, `${l.paymentTermsDays} zile de plată`)}</dd></div>
            <div><dt>{say("VAT", "TVA")}</dt><dd>{l.vatPct == null ? say("Default rate", "Cota implicită") : `${num(Number(l.vatPct), L, 0)}%`}</dd></div>
            {l.type === "commercial" && !ended && <div><dt>{say("Renewal", "Reînnoire")}</dt><dd>{STAGES.find((s) => s.key === d.stage)?.[L]}</dd></div>}
          </dl>
        </section>

        <section className="card">
          <header><h3>{say("Latest months", "Ultimele luni")}</h3><Link className="link small" href={`/tenants/${tenant.id}#account`}>{say("Full account", "Contul complet")}</Link></header>
          {charges.length === 0 ? <p className="muted">{say("Nothing charged yet.", "Nicio sumă încă.")}</p> : (
            <table className="tbl">
              <thead><tr><th>{say("Month", "Luna")}</th><th className="num">{say("Amount", "Sumă")}</th><th>{say("State", "Stare")}</th></tr></thead>
              <tbody>
                {charges.slice(0, 8).map((c) => {
                  const open = c.amount - c.paid;
                  return <tr key={`${c.period}${c.currency}`}><td className="nowrap">{monthLabel(c.period, L)}</td><td className="num">{M(c.amount, c.currency)}</td><td>{open <= 0.005 ? say("Paid", "Plătit") : c.due < now ? <span className="neg">{say(`${M(open, c.currency)} late`, `${M(open, c.currency)} restant`)}</span> : say(`Due ${date(c.due, L)}`, `Scadent ${date(c.due, L)}`)}</td></tr>;
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <h2 id="documents">{say("Documents", "Documente")}</h2>
      <div className="card">
        {files.length === 0 && <p className="muted" style={{ marginTop: 0 }}>{say("The signed lease is not here yet. Upload it so anyone in the team can open it.", "Contractul semnat nu este încă aici. Încarcă-l ca oricine din echipă să îl poată deschide.")}</p>}
        <div className="files">
          {files.map((x) => (
            <div key={x.id} className="file">
              <span className="ic">{x.fileName.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
              <div style={{ minWidth: 0 }}><a className="link" href={`/api/files/${x.id}`} target="_blank" rel="noopener">{x.fileName}</a><div className="muted small">{kinds[x.kind] ?? x.kind}, {sizeLabel(x.sizeBytes)}, {date(x.createdAt.toISOString(), L)}{x.note ? `, ${x.note}` : ""}</div></div>
              <div className="bar">
                <a className="btn sm" href={`/api/files/${x.id}`} download>{say("Download", "Descarcă")}</a>
                {ctx.canWrite && <form action={deleteFileAction}><input type="hidden" name="fileId" value={x.id} /><input type="hidden" name="back" value={`/leases/${id}#documents`} /><ConfirmButton label={say("Delete", "Șterge")} message={say("Delete this file?", "Ștergi fișierul?")} /></form>}
              </div>
            </div>
          ))}
        </div>
        {ctx.canWrite && (
          <form action={uploadLeaseFileAction} className="drop" style={{ marginTop: files.length ? 10 : 0 }}>
            <input type="hidden" name="leaseId" value={id} />
            <input type="file" name="file" accept={ACCEPT} required aria-label={say("File", "Fișier")} />
            <select name="kind" defaultValue={files.length ? "amendment" : "contract"} aria-label={say("Type", "Tip")}>{Object.entries(kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <input type="text" name="note" placeholder={say("Note (optional)", "Notă (opțional)")} maxLength={200} />
            <button className="btn" type="submit">{say("Upload", "Încarcă")}</button>
          </form>
        )}
      </div>

      {ctx.canWrite && (
        <div className="grid g2" style={{ marginTop: 20 }}>
          {!ended && (
            <form action={changeTermsAction} className="card" id="terms">
              <header><h3>{say("Extend or change the terms", "Prelungește sau modifică")}</h3></header>
              <input type="hidden" name="leaseId" value={id} /><input type="hidden" name="breakWas" value={breakOn ?? ""} />
              <div className="form-grid">
                {f(say("New end date", "Dată nouă de sfârșit"), <input type="date" name="end" />)}
                {f(`${say("New monthly rent", "Chirie lunară nouă")} (${rent?.currency ?? l.contractCurrency})`, <input type="text" name="rent" inputMode="decimal" placeholder={rent ? String(rent.amount) : ""} />)}
                {f(say("Applies from", "Se aplică de la"), <input type="date" name="from" defaultValue={now} />, say(`For a renewal, usually ${date(addDays(l.endDate, 1), L)}`, `La o reînnoire, de regulă ${date(addDays(l.endDate, 1), L)}`))}
                {f(say("Tenant can break on", "Chiriașul poate rezilia la"), <input type="date" name="breakOn" defaultValue={breakOn ?? ""} />, say("Clear it if the tenant gave up the break", "Golește dacă chiriașul a renunțat la reziliere"))}
              </div>
              <button className="btn primary" type="submit">{say("Record new terms", "Înregistrează condițiile")}</button>
            </form>
          )}
          <form action={saveLeaseAction} className="card" id="details">
            <header><h3>{say("Details", "Detalii")}</h3></header>
            <input type="hidden" name="leaseId" value={id} />
            <div className="form-grid">
              {f(say("Lease number", "Număr contract"), <input type="text" name="reference" defaultValue={no ?? ""} maxLength={120} />)}
              {f(say("Days to pay", "Zile de plată"), <input type="number" name="paymentTermsDays" min={0} max={365} required defaultValue={l.paymentTermsDays} />)}
              {f(say("Invoice currency", "Moneda facturii"), <select name="invoiceCurrency" defaultValue={l.invoiceCurrency}><option>RON</option><option>EUR</option></select>)}
              {f(say("VAT %", "TVA %"), <input type="text" name="vatPct" inputMode="decimal" defaultValue={l.vatPct ?? ""} />, say("Empty: the default rate", "Gol: cota implicită"))}
              {security.length <= 1 && (
                <>
                  {f(say("Deposit or guarantee", "Garanție"), <input type="text" name="deposit" inputMode="decimal" defaultValue={held?.amount ?? ""} />)}
                  {f(say("Currency", "Moneda"), <select name="depositCurrency" defaultValue={held?.currency ?? l.contractCurrency}><option>EUR</option><option>RON</option></select>)}
                  {f(say("Held as", "Sub formă de"), <select name="depositKind" defaultValue={held?.kind ?? "cash_deposit"}>{Object.entries(secKind).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
                  {f(say("Guarantee expires", "Garanția expiră"), <input type="date" name="depositExpires" defaultValue={held?.expiresOn ?? ""} />)}
                </>
              )}
              {l.type === "commercial" && f(say("Renewal", "Reînnoire"), <select name="stage" defaultValue={d.stage}>{STAGES.map((s) => <option key={s.key} value={s.key}>{s[L]}</option>)}</select>)}
            </div>
            <button className="btn" type="submit">{say("Save details", "Salvează detaliile")}</button>
          </form>
        </div>
      )}

      <h2 id="history">{say("How the terms changed", "Cum s-au schimbat condițiile")}</h2>
      <div className="card scroll">
        <table className="tbl">
          <thead><tr><th>{say("From", "De la")}</th><th>{say("What", "Ce")}</th><th>{say("Agreed end", "Sfârșit convenit")}</th><th>{say("Rent a month", "Chirie pe lună")}</th><th>{say("Units", "Spații")}</th></tr></thead>
          <tbody>
            {[...versions].reverse().map((v) => (
              <tr key={v.id} className={v.id === current?.id ? "sel" : undefined}>
                <td className="nowrap">{date(v.from, L)}</td><td>{reasons[v.reason] ?? v.reason}</td><td className="nowrap">{date(v.end, L)}</td>
                <td>{steps.filter((s) => s.version_id === v.id).map((s) => <div key={`${s.from}${s.kind}`} className="nowrap">{s.kind === "rent_free" ? say("Rent-free", "Fără chirie") : M(s.amount, s.currency)} <span className="muted small">{say("from", "din")} {date(s.from, L)}</span></div>)}</td>
                <td>{d.units.filter((u) => u.version_id === v.id).map((u) => u.code).join(", ") || "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
