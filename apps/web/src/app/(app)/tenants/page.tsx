import { RowLink } from "@/components/row-link";
import Link from "next/link";
import { gradeLabel } from "@/components/risk-view";
import { requireCtx } from "@/lib/context";
import { date, money } from "@/lib/format";
import { sayer, sectorLabel } from "@/lib/i18n";
import { listTenants } from "@/lib/tenants";

/** Every tenant, largest rent first, with balance, contact and next lease end. */
export default async function TenantsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const rows = await listTenants(ctx, q || undefined);
  const active = rows.filter((r) => r.leases > 0);
  const owed = rows.reduce((a, r) => a + r.overdue, 0);
  const noEmail = active.filter((r) => !r.email).length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{say("Tenants", "Chiriași")}</h1>
          <p>{say(
            `${active.length} with an active lease, ${rows.length} in all. ${money(owed, ctx.currency, L)} overdue.${noEmail ? ` ${noEmail} active tenants have no email for reminders.` : ""}`,
            `${active.length} cu contract activ, ${rows.length} în total. ${money(owed, ctx.currency, L)} restanțe.${noEmail ? ` ${noEmail} chiriași activi nu au email pentru notificări.` : ""}`,
          )}</p>
        </div>
        <Link className="btn" href="/tenants/reminders">{say("Rent reminders", "Notificări de plată")}</Link>
        <form className="bar" role="search">
          <input type="text" name="q" defaultValue={q} placeholder={say("Name or tax ID", "Nume sau CUI")} aria-label={say("Search tenants", "Caută chiriași")} />
          <button className="btn" type="submit">{say("Search", "Caută")}</button>
        </form>
      </div>
      <div className="card scroll">
        {rows.length === 0 ? (
          <div className="empty">
            <p>{q ? say("No tenant matches that search.", "Niciun chiriaș nu se potrivește.") : say("No tenants yet. Import a rent roll to add them.", "Încă nu există chiriași. Importă o situație a chiriilor ca să-i adaugi.")}</p>
            {!q && ctx.canWrite && <Link className="btn primary" href="/import">{say("Import a rent roll", "Importă situația chiriilor")}</Link>}
          </div>
        ) : (
          <table className="tbl cards">
            <thead>
              <tr>
                <th>{say("Tenant", "Chiriaș")}</th>
                <th>{say("Properties", "Proprietăți")}</th>
                <th className="num">{say("Rent a month", "Chirie pe lună")}</th>
                <th className="num">{say("Balance", "Sold")}</th>
                <th className="num">{say("Overdue", "Restant")}</th>
                <th>{say("Next lease end", "Următoarea expirare")}</th>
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
                  <td className="num" data-label={say("Balance", "Sold")}>{r.balance > 0.005 ? money(r.balance, ctx.currency, L, { compact: false }) : "–"}</td>
                  <td className="num" data-label={say("Overdue", "Restant")}>{r.overdue > 0.005 ? <span className="neg">{money(r.overdue, ctx.currency, L, { compact: false })}</span> : "–"}</td>
                  <td className="nowrap" data-label={say("Next lease end", "Următoarea expirare")}>{r.next_end ? date(r.next_end, L) : "–"}</td>
                  <td data-label={say("Credit grade", "Notă de credit")}>{r.kind === "natural_person" ? <span className="muted small">–</span> : <span className={r.credit_grade && r.credit_grade >= 4 ? `badge ${r.credit_grade >= 5 ? "bad" : "warn"}` : "small"}>{gradeLabel(r.credit_grade, L)}</span>}</td>
                  <td className="small" data-label="Email">{r.email ?? <span className="muted">{say("none", "lipsă")}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
