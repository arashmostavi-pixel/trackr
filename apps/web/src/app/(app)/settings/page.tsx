import Link from "next/link";
import { schema } from "@trackr/db";
import { desc, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { ConfirmButton } from "@/components/client-bits";
import { ENTITIES } from "@/lib/entities";
import { PasswordPanel } from "@/components/password-panel";
import { TwoFactorPanel } from "@/components/two-factor-panel";
import { inOrg, requireCtx } from "@/lib/context";
import { date } from "@/lib/format";
import { sayer, tr } from "@/lib/i18n";
import { anonymiseTenantAction, createShareLinkAction, revokeShareLinkAction } from "./actions";
import { addMemberAction, changeMemberAction, saveOrganizationAction } from "./member-actions";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  const roleName = (r: string) =>
    ({
      owner: say("Owner", "Proprietar"),
      asset_manager: say("Asset manager", "Administrator de active"),
      property_manager: say("Property manager", "Administrator de proprietăți"),
      accountant: say("Accountant", "Contabil"),
      viewer: say("Viewer", "Vizualizare"),
    })[r] ?? r;
  const flash = (await cookies()).get("trackr_flash_share")?.value;
  const h = await headers();
  const origin = process.env.BETTER_AUTH_URL ?? process.env.RENDER_EXTERNAL_URL ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;

  const data = await inOrg(ctx, async (tx) => ({
    links: ctx.canAdmin ? await tx.select().from(schema.shareLink).where(isNull(schema.shareLink.deletedAt)).orderBy(desc(schema.shareLink.createdAt)).limit(50) : [],
    properties: await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property).where(isNull(schema.property.deletedAt)).orderBy(schema.property.name),
    people: ctx.canAdmin ? await tx.select({ id: schema.tenant.id, name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.kind, "natural_person")).orderBy(schema.tenant.name).limit(500) : [],
    audit: ctx.canAdmin
      ? await tx.select({ id: schema.auditLog.id, at: schema.auditLog.at, actorId: schema.auditLog.actorId, entityType: schema.auditLog.entityType, entityId: schema.auditLog.entityId, action: schema.auditLog.action }).from(schema.auditLog).orderBy(desc(schema.auditLog.at)).limit(60)
      : [],
    members: await tx.select({ id: schema.appUser.id, name: schema.appUser.name, email: schema.appUser.email, twoFactor: schema.appUser.twoFactorEnabled }).from(schema.appUser),
    memberships: await tx.select().from(schema.membership).where(isNull(schema.membership.deletedAt)).orderBy(schema.membership.createdAt),
  }));
  const propertyName = new Map(data.properties.map((p) => [p.id, p.name]));
  const memberName = new Map(data.members.map((m) => [m.id, m.name]));
  const now = Date.now();
  const userById = new Map(data.members.map((m) => [m.id, m]));
  const roles = schema.memberRole.enumValues.filter((r) => r !== "owner" || ctx.role === "owner");
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const ENTITY_EXTRA: Record<string, string> = { ai_question: say("Question", "Întrebare"), org_setting: say("Organization setting", "Setare organizație"), membership: say("Member", "Membru"), share_link: say("Share link", "Link de partajare"), organization: say("Organization", "Organizație"), app_user: say("User", "Utilizator"), insight_finding: say("Insight", "Recomandare"), insight_rule_config: say("Insight rule", "Regulă de recomandare") };
  const entityLabel = (k: string) => ENTITY_EXTRA[k] ?? ENTITIES.find((e) => e.key === k)?.label ?? k.replace(/_/g, " ");

  return (
    <>
      <div className="top"><h1>{t("settings.title")}</h1></div>

      <h2>{t("settings.security")}</h2>
      <section className="card">
        <header>
          <h3>{t("settings.twoFactor")}</h3>
          <span className={`badge ${ctx.twoFactorEnabled ? "let" : "expiring"}`}>{ctx.twoFactorEnabled ? say("On", "Activă") : say("Off", "Inactivă")}</span>
        </header>
        <p className="muted" style={{ marginTop: 0 }}>{t(ctx.twoFactorEnabled ? "settings.twoFactor.on" : "settings.twoFactor.off")}</p>
        <TwoFactorPanel enabled={ctx.twoFactorEnabled} locale={ctx.locale} />
        <p className="muted small" style={{ marginBottom: 0 }}>{ctx.email}, {roleName(ctx.role)}</p>
      </section>
      <section className="card" style={{ marginTop: 12 }}>
        <header><h3>{say("Password", "Parolă")}</h3></header>
        <PasswordPanel locale={ctx.locale} />
      </section>

      {ctx.canAdmin && (
        <>
          <h2>{say("Settings elsewhere", "Alte setări")}</h2>
          <section className="card settings-links">
            <Link className="link" href="/risk/settings">{say("Risk targets, lender limits and leasing assumptions", "Ținte de risc, limite ale creditorilor și ipoteze de închiriere")}</Link>
            <Link className="link" href="/insights/rules">{say("Insight rule thresholds", "Pragurile regulilor de recomandare")}</Link>
            <Link className="link" href="/tenants/reminders">{say("Rent reminders by email", "Notificări de plată prin email")}</Link>
            <Link className="link" href="/data">{say("All records, for corrections", "Toate înregistrările, pentru corecturi")}</Link>
            <Link className="link" href="/analysis/ask">{say("Ask Nerva (AI) for the organization", "Întreabă Nerva (AI) pentru organizație")}</Link>
          </section>

          <h2>{say("Organization", "Organizație")}</h2>
          <section className="card">
            {sp.orgSaved === "1" && <div className="notice ok" role="status">{say("Organization saved.", "Organizația a fost salvată.")}</div>}
            {sp.orgError === "vat" && <div className="notice err" role="alert">{say("Enter VAT as a percentage between 0 and 100.", "Introdu TVA ca procent între 0 și 100.")}</div>}
            <form className="bar" action={saveOrganizationAction}>
              <input type="text" name="name" defaultValue={ctx.orgName} maxLength={120} required aria-label={say("Organization name", "Numele organizației")} style={{ minWidth: 260 }} />
              <label htmlFor="orgLocale">{t("settings.language")}</label>
              <select id="orgLocale" name="locale" defaultValue={ctx.locale}>
                <option value="ro">Română</option>
                <option value="en">English</option>
              </select>
              <label htmlFor="orgVat">{ctx.locale === "ro" ? "TVA implicit chirii comerciale (%)" : "Default VAT on commercial rent (%)"}</label>
              <input id="orgVat" type="number" name="vat" min={0} max={100} step="0.01" defaultValue={ctx.commercialVatPct} style={{ width: 80 }} />
              <button className="btn" type="submit">{t("action.save")}</button>
            </form>
            <p className="muted small" style={{ marginBottom: 0 }}>
              {ctx.locale === "ro"
                ? "Se aplică facturilor lunare ale contractelor comerciale care nu au cotă proprie. Contractele rezidențiale au 0%. Cota unui contract se schimbă în Date, la Contracte, sau din coloana Cota TVA a situației chiriilor."
                : "Applies to the monthly charges of commercial leases that have no rate of their own. Residential leases have 0%. Change a lease's own rate in Data, under Leases, or with a VAT % column in the rent roll."}
            </p>
          </section>

          <h2 id="members">{say("Members", "Membri")}</h2>
          <section className="card">
            {str(sp.memberError) && <div className="notice err" role="alert">{str(sp.memberError)}</div>}
            {sp.memberAdded === "new" && <div className="notice ok" role="status">{say("Account created. Give the person the initial password and ask them to change it in Settings.", "Cont creat. Dă-i persoanei parola inițială și roag-o să o schimbe în Setări.")}</div>}
            {sp.memberAdded === "existing" && <div className="notice ok" role="status">{say("This person already had an account. They sign in with their existing password.", "Persoana avea deja un cont. Se autentifică cu parola existentă.")}</div>}
            {sp.memberSaved === "1" && <div className="notice ok" role="status">{say("Member saved.", "Membru salvat.")}</div>}
            <table className="tbl">
              <thead><tr><th>{say("Name", "Nume")}</th><th>Email</th><th>{say("Two-step sign-in", "Doi pași")}</th><th>{say("Role", "Rol")}</th><th /></tr></thead>
              <tbody>
                {data.memberships.map((m) => {
                  const u = userById.get(m.userId);
                  const self = m.userId === ctx.userId;
                  const locked = self || (m.role === "owner" && ctx.role !== "owner");
                  return (
                    <tr key={m.id}>
                      <td>{u?.name ?? "–"}{self && <span className="badge" style={{ marginLeft: 6 }}>{say("You", "Tu")}</span>}</td>
                      <td>{u?.email ?? "–"}</td>
                      <td>{u?.twoFactor ? say("On", "Activă") : <span className="muted">{say("Off", "Inactivă")}</span>}</td>
                      <td>
                        {locked ? (
                          roleName(m.role)
                        ) : (
                          <form className="bar" action={changeMemberAction}>
                            <input type="hidden" name="membershipId" value={m.id} />
                            <select name="role" defaultValue={m.role} aria-label={say("Role", "Rol")}>
                              {roles.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
                            </select>
                            <button className="btn sm" type="submit" name="intent" value="role">{t("action.save")}</button>
                          </form>
                        )}
                      </td>
                      <td className="num">
                        {!locked && (
                          <form action={changeMemberAction}>
                            <input type="hidden" name="membershipId" value={m.id} />
                            <input type="hidden" name="intent" value="remove" />
                            <ConfirmButton label={say("Remove", "Elimină")} message={say("Remove this person from the organization? They lose access at once.", "Elimini persoana din organizație? Pierde accesul imediat.")} />
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <h3 style={{ marginTop: 16 }}>{say("Add a member", "Adaugă un membru")}</h3>
            <form className="bar" action={addMemberAction} style={{ marginTop: 8 }}>
              <input type="text" name="name" placeholder={say("Name", "Nume")} aria-label={say("Name", "Nume")} maxLength={120} />
              <input type="email" name="email" placeholder="Email" aria-label="Email" required />
              <select name="role" defaultValue="viewer" aria-label={say("Role", "Rol")}>
                {roles.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
              </select>
              <input type="password" name="password" placeholder={say("Initial password, 12 characters or more", "Parolă inițială, minimum 12 caractere")} aria-label={say("Initial password", "Parolă inițială")} autoComplete="new-password" style={{ minWidth: 280 }} />
              <button className="btn primary" type="submit">{t("action.new")}</button>
            </form>
            <p className="muted small" style={{ marginBottom: 0 }}>
              {say(
                "Owners and asset managers run the organization. Property managers and accountants enter and import data. Viewers can only read; give this role to investors and banks. A password is needed only for a new account.",
                "Proprietarii și administratorii de active conduc organizația. Administratorii de proprietăți și contabilii introduc și importă date. Rolul Vizualizare doar citește; dă-l investitorilor și băncilor. Parola este necesară doar pentru un cont nou.",
              )}
            </p>
          </section>
        </>
      )}

      {ctx.canAdmin && (
        <>
          <h2 id="share">{t("settings.share")}</h2>
          <section className="card">
            <p className="muted" style={{ marginTop: 0 }}>{t("settings.share.intro")}</p>
            {flash && (
              <div className="notice ok" role="status">
                {say("Copy this link now. Nerva shows it only once.", "Copiază linkul acum. Nerva îl afișează o singură dată.")}
                <pre style={{ fontFamily: "var(--mono)", whiteSpace: "pre-wrap", wordBreak: "break-all", margin: "6px 0 0" }}>{`${origin}/share/${flash}`}</pre>
              </div>
            )}
            <form className="bar" action={createShareLinkAction} style={{ marginBottom: 12 }}>
              <input type="text" name="label" placeholder={say("Label, for example Bank review Q4", "Etichetă, de exemplu Analiză bancă T4")} maxLength={120} aria-label={say("Label", "Etichetă")} />
              <select name="propertyId" defaultValue="" aria-label={say("What the link shows", "Ce arată linkul")}>
                <option value="">{t("label.portfolio")}</option>
                {data.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <label className="check">
                <input type="number" name="days" defaultValue={30} min={1} max={365} style={{ width: 70 }} /> {t("label.days")}
              </label>
              <label className="check">
                <input type="checkbox" name="mask" defaultChecked /> {say("Hide tenant names", "Ascunde numele chiriașilor")}
              </label>
              <button className="btn primary" type="submit">{t("action.new")}</button>
            </form>
            <table className="tbl">
              <thead><tr><th>{say("Label", "Etichetă")}</th><th>{say("Shows", "Arată")}</th><th>{say("Tenant names", "Numele chiriașilor")}</th><th>{t("share.expires")}</th><th>{t("col.status")}</th><th /></tr></thead>
              <tbody>
                {data.links.map((l) => {
                  const state = l.revokedAt ? "revoked" : l.expiresAt.getTime() < now ? "expired" : "active";
                  return (
                    <tr key={l.id}>
                      <td>{l.label ?? "–"}</td>
                      <td>{l.scopeType === "property" ? propertyName.get(l.scopeId) ?? "–" : t("label.portfolio")}</td>
                      <td>{l.maskTenantNames ? say("Hidden", "Ascunse") : say("Shown", "Afișate")}</td>
                      <td>{date(l.expiresAt.toISOString(), ctx.locale)}</td>
                      <td><span className={`badge ${state === "active" ? "let" : "vacant"}`}>{{ active: say("Active", "Activ"), expired: say("Expired", "Expirat"), revoked: say("Revoked", "Revocat") }[state]}</span></td>
                      <td className="num">
                        {state === "active" && (
                          <form action={revokeShareLinkAction}>
                            <input type="hidden" name="id" value={l.id} />
                            <ConfirmButton label={say("Revoke", "Revocă")} message={say("Revoke this link? Anyone using it loses access at once.", "Revoci linkul? Cine îl folosește pierde accesul imediat.")} />
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <h2 id="privacy">{t("settings.privacy")}</h2>
          <section className="card">
            <p style={{ marginTop: 0 }}>
              <a className="btn" href="/api/export/organization">{t("settings.export")}</a>
            </p>
            <h3>{t("settings.anonymise")}</h3>
            <p className="muted">{t("settings.anonymise.intro")}</p>
            {sp.anonymised === "1" && <div className="notice ok" role="status">{say("The person's name and contact details were removed.", "Numele și datele de contact ale persoanei au fost șterse.")}</div>}
            <form className="bar" action={anonymiseTenantAction}>
              <select name="tenantId" required defaultValue="" aria-label={t("col.tenant")}>
                <option value="" disabled>–</option>
                {data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <ConfirmButton label={t("settings.anonymise")} message={say("Remove this person's name and contact details for good? This cannot be undone.", "Ștergi definitiv numele și datele de contact ale persoanei? Acțiunea nu poate fi anulată.")} className="btn danger" />
            </form>
          </section>

          <h2>{t("settings.audit")}</h2>
          <section className="card">
            <div className="scroll">
              <table className="tbl">
                <thead><tr><th>{say("When, UTC", "Când, UTC")}</th><th>{say("Who", "Cine")}</th><th>{say("Action", "Acțiune")}</th><th>{say("Record", "Înregistrare")}</th></tr></thead>
                <tbody>
                  {data.audit.map((a) => (
                    <tr key={a.id}>
                      <td className="muted">{a.at.toISOString().slice(0, 16).replace("T", " ")}</td>
                      <td>{a.actorId ? memberName.get(a.actorId) ?? a.actorId.slice(0, 8) : say("System", "Sistem")}</td>
                      <td>{{ insert: say("Added", "Adăugat"), update: say("Changed", "Modificat"), soft_delete: say("Deleted", "Șters"), ask: say("Asked Ask Nerva", "Întrebare la Întreabă Nerva"), anonymise: say("Anonymised", "Anonimizat") }[a.action as string] ?? a.action.replace(/_/g, " ")}</td>
                      <td className="muted">{entityLabel(a.entityType)} <span className="small">{a.entityId.slice(0, 8)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
