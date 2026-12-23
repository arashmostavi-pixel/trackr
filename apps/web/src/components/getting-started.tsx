import { sql } from "drizzle-orm";
import Link from "next/link";
import { cookies } from "next/headers";
import { hideSetupAction } from "@/lib/actions";
import { type Ctx, inOrg } from "@/lib/context";
import { sayer } from "@/lib/i18n";

/** A short checklist for a new organization. It disappears once every step is done. */
export async function GettingStarted({ ctx }: { ctx: Ctx }) {
  if (!ctx.canWrite) return null;
  const say = sayer(ctx.locale);
  const [c] = await inOrg(ctx, async (tx) =>
    (await tx.execute<{ properties: number; leases: number; loans: number; contracts: number; accounts: number; lines: number; members: number }>(sql`
      select (select count(*) from property where deleted_at is null)::int as properties,
             (select count(*) from lease where deleted_at is null)::int as leases,
             (select count(*) from loan where deleted_at is null)::int as loans,
             (select count(*) from attachment where entity_type = 'loan' and deleted_at is null)::int as contracts,
             (select count(*) from bank_account where deleted_at is null)::int as accounts,
             (select count(*) from bank_transaction where deleted_at is null)::int as lines,
             (select count(*) from membership where deleted_at is null)::int as members`)).rows,
  );
  if (!c) return null;
  const steps = [
    { done: c.properties > 0 && c.leases > 0, what: say("Import a rent roll. It creates the building, units, tenants and leases", "Importă situația chiriilor. Creează clădirea, spațiile, chiriașii și contractele"), href: "/import", cta: say("Import", "Importă") },
    { done: c.loans > 0, what: say("Add your bank loans", "Adaugă creditele bancare"), href: "/debt/new", cta: say("Add loan", "Adaugă credit") },
    { done: c.contracts > 0, what: say("Upload the signed loan contracts", "Încarcă contractele de credit semnate"), href: "/debt", cta: say("Open loans", "Deschide creditele") },
    { done: c.accounts > 0 && c.lines > 0, what: say("Add the rent bank account and upload a statement", "Adaugă contul de chirii și încarcă un extras"), href: "/bank", cta: say("Bank accounts", "Conturi bancare") },
    { done: c.members > 1, what: say("Invite a colleague", "Invită un coleg"), href: "/settings", cta: say("Invite", "Invită") },
  ];
  if (steps.every((s) => s.done)) return null;
  if ((await cookies()).get("trackr_setup")?.value === `hidden-${ctx.orgId.slice(0, 8)}`) return null;
  const left = steps.filter((s) => !s.done).length;
  return (
    <details className="card setup noprint" style={{ margin: "0 0 14px" }} open={steps.every((s) => !s.done)}>
      <summary><b>{say("Finish setting up", "Finalizează configurarea")}</b> <span className="muted">{say(`${left} of ${steps.length} steps left`, `${left} din ${steps.length} pași rămași`)}</span></summary>
      <ol className="steps">
        {steps.map((s) => (
          <li key={s.what} className={s.done ? "done" : undefined}>
            <span className="what">{s.what}</span>
            {!s.done ? <Link className="btn sm" href={s.href}>{s.cta}</Link> : <span />}
          </li>
        ))}
      </ol>
      {steps[0]!.done && <form action={hideSetupAction}><button className="btn sm" type="submit">{say("Hide this list", "Ascunde lista")}</button></form>}
    </details>
  );
}
