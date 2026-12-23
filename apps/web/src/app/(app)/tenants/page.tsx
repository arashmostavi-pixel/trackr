import { RowLink } from "@/components/row-link";
import Link from "next/link";
import { gradeLabel } from "@/components/risk-view";
import { requireCtx } from "@/lib/context";
import { date, money } from "@/lib/format";
import { sayer, sectorLabel } from "@/lib/i18n";
import { listTenants, type TenantListRow } from "@/lib/tenants";
import { Pager } from "@/components/pager";
import { addMonths, today } from "@trackr/domain";

const PAGE = 50;

/** Every tenant, largest rent first, with balance, contact and next lease end. */
export default async function TenantsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const found = await listTenants(ctx, q || undefined);
  const show = sp.show === "late" || sp.show === "ending" || sp.show === "past" ? sp.show : "";
  const SORT = { rent: (a: TenantListRow, b: TenantListRow) => b.rent_month - a.rent_month, name: (a: TenantListRow, b: TenantListRow) => a.name.localeCompare(b.name, L), late: (a: TenantListRow, b: TenantListRow) => b.overdue - a.overdue, end: (a: TenantListRow, b: TenantListRow) => (a.next_end ?? "9").localeCompare(b.next_end ?? "9") };
  const sort = typeof sp.sort === "string" && sp.sort in SORT ? (sp.sort as keyof typeof SORT) : show === "late" ? "late" : show === "ending" ? "end" : "rent";
  const inYear = addMonths(today(), 12);
  const all = found;
  const listed = found.filter((r) => (show === "late" ? r.overdue > 0.005 : show === "ending" ? r.leases > 0 && !!r.next_end && r.next_end <= inYear : show === "past" ? r.leases === 0 : q ? true : r.leases > 0 || r.balance > 0.005)).sort(SORT[sort]);
  const page = Math.max(1, Math.min(Math.ceil(listed.length / PAGE) || 1, Number(sp.page) || 1));
  const rows = listed.slice((page - 1) * PAGE, page * PAGE);
  const href = (patch: Record<string, string | null>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ q, show, sort: sp.sort ? sort : null, ...patch })) if (v) p.set(k, v); return `/tenants${p.size ? `?${p}` : ""}`; };
  const Th = ({ k, num, children }: { k: keyof typeof SORT; num?: boolean; children: React.ReactNode }) => <th className={num ? "num" : undefined} aria-sort={sort === k ? (k === "name" || k === "end" ? "ascending" : "descending") : undefined}><Link className="th-link" href={href({ sort: k, page: null })}>{children}{sort === k && <span aria-hidden> {k === "name" || k === "end" ? "↑" : "↓"}</span>}</Link></th>;
  const active = all.filter((r) => r.leases > 0);
  const owed = all.reduce((a, r) => a + r.overdue, 0);
  const noEmail = active.filter((r) => !r.email).length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{say("Tenants", "Chiriași")}</h1>
          <p>{say(
            `${active.length} with an active lease, ${all.length} in all. ${money(owed, ctx.currency, L)} overdue.${noEmail ? ` ${noEmail} active tenants have no email for reminders.` : ""}`,
            `${active.length} cu contract activ, ${all.length} în total. ${money(owed, ctx.currency, L)} restanțe.${noEmail ? ` ${noEmail} chiriași activi nu au email pentru notificări.` : ""}`,
          )}</p>
        </div>
        <Link className="btn" href="/tenants/reminders">{say("Rent reminders", "Notificări de plată")}</Link>
        <form className="bar" role="search">
          <input type="text" name="q" defaultValue={q} placeholder={say("Name or tax ID", "Nume sau CUI")} aria-label={say("Search tenants", "Caută chiriași")} />
          <button className="btn" type="submit">{say("Search", "Caută")}</button>
        </form>
      </div>
      <div className="kind-seg noprint" role="group" aria-label={say("Which tenants", "Ce chiriași")} style={{ marginBottom: 12 }}>
        {([["", say("Active", "Activi")], ["late", say("Late with rent", "Cu restanțe")], ["ending", say("Lease ends within a year", "Contract care expiră într-un an")], ["past", say("Former", "Foști")]] as const).map(([k, l]) => <Link key={k} href={href({ show: k || null, sort: null, page: null })} className={show === k ? "on" : undefined}>{l}</Link>)}
      </div>
      <div className="card scroll">
        {rows.length === 0 ? (
          <div className="empty">
            <p>{q || all.length > 0 ? say("No tenant matches.", "Niciun chiriaș nu se potrivește.") : say("No tenants yet. Import a rent roll to add them.", "Încă nu există chiriași. Importă o situație a chiriilor ca să-i adaugi.")}</p>
            {!q && all.length === 0 && ctx.canWrite && <Link className="btn primary" href="/import">{say("Import a rent roll", "Importă situația chiriilor")}</Link>}
          </div>
        ) : (
          <table className="tbl cards dense">
            <thead>
              <tr>
                <Th k="name">{say("Tenant", "Chiriaș")}</Th>
                <th>{say("Properties", "Proprietăți")}</th>
                <Th k="rent" num>{say("Rent a month", "Chirie pe lună")}</Th>
                <th className="num">{say("Balance", "Sold")}</th>
                <Th k="late" num>{say("Overdue", "Restant")}</Th>
                <Th k="end">{say("Next lease end", "Următoarea expirare")}</Th>
                <th>{say("Credit grade", "Notă de credit")}</th>
                <th>{say("Email", "Email")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <RowLink className="link" href={`/tenants/${r.id}`}><b>{r.name}</b></RowLink>
                    <div className="muted small">{r.kind === "natural_person" ? say("Person", "Persoană fizică") : r.sector ? sectorLabel(L, r.sector) : say("Company", "Companie")}{r.leases === 0 ? say(", no active lease", ", fără contract activ") : ""}</div>
                  </td>
                  <td className="small" data-label={say("Properties", "Proprietăți")}>{r.properties ?? "–"}</td>
                  <td className="num" data-label={say("Rent a month", "Chirie pe lună")}>{r.rent_month ? money(r.rent_month, r.currency ?? ctx.currency, L, { compact: false }) : "–"}</td>
                  <td className="num" data-label={say("Balance", "Sold")} data-opt="">{r.balance > 0.005 ? money(r.balance, ctx.currency, L, { compact: false }) : "–"}</td>
                  <td className="num" data-label={say("Overdue", "Restant")}>{r.overdue > 0.005 ? <span className="neg">{money(r.overdue, ctx.currency, L, { compact: false })}</span> : "–"}</td>
                  <td className="nowrap" data-label={say("Next lease end", "Următoarea expirare")}>{r.next_end ? date(r.next_end, L) : "–"}</td>
                  <td data-label={say("Credit grade", "Notă de credit")} data-opt="">{r.kind === "natural_person" ? <span className="muted small">–</span> : <span className={r.credit_grade && r.credit_grade >= 4 ? `badge ${r.credit_grade >= 5 ? "bad" : "warn"}` : "small"}>{gradeLabel(r.credit_grade, L)}</span>}</td>
                  <td className="small" data-label="Email" data-opt="">{r.email ?? <span className="muted">{say("none", "lipsă")}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {listed.length > PAGE && <Pager page={page} pages={Math.ceil(listed.length / PAGE)} href={(p) => href({ page: String(p) })} locale={L} />}
    </>
  );
}
