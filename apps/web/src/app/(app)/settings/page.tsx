import { schema } from "@trackr/db";
import { desc, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { ConfirmButton } from "@/components/client-bits";
import { PasswordPanel } from "@/components/password-panel";
import { TwoFactorPanel } from "@/components/two-factor-panel";
import { inOrg, requireCtx } from "@/lib/context";
import { date } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { anonymiseTenantAction, createShareLinkAction, revokeShareLinkAction } from "./actions";
import { addMemberAction, changeMemberAction, saveOrganizationAction } from "./member-actions";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const sp = await searchParams;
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

  return (
    <>
      <div className="top"><h1>{t("settings.title")}</h1></div>

      <h2>{t("settings.security")}</h2>
      <section className="card">
        <header>
          <h3>{t("settings.twoFactor")}</h3>
          <span className={`badge ${ctx.twoFactorEnabled ? "let" : "expiring"}`}>{ctx.twoFactorEnabled ? "ON" : "OFF"}</span>
        </header>
        <p className="muted" style={{ marginTop: 0 }}>{t(ctx.twoFactorEnabled ? "settings.twoFactor.on" : "settings.twoFactor.off")}</p>
        <TwoFactorPanel enabled={ctx.twoFactorEnabled} />
        <p className="muted small" style={{ marginBottom: 0 }}>{ctx.email} · {ctx.role.replace(/_/g, " ")}</p>
      </section>
      <section className="card" style={{ marginTop: 12 }}>
        <header><h3>Password</h3></header>
        <PasswordPanel />
      </section>

      {ctx.canAdmin && (
        <>
          <h2>Organization</h2>
          <section className="card">
            {sp.orgSaved === "1" && <div className="notice ok" role="status">✓</div>}
            {sp.orgError === "vat" && <div className="notice err" role="alert">VAT must be a percentage between 0 and 100.</div>}
            <form className="bar" action={saveOrganizationAction}>
              <input type="text" name="name" defaultValue={ctx.orgName} maxLength={120} required aria-label="Organization name" style={{ minWidth: 260 }} />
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
                ? "Se aplică facturilor lunare generate pentru contractele comerciale fără cotă proprie. Rezidențialul are 0%. Cota unui contract se schimbă la Date → Contracte sau prin coloana „Cota TVA” din situația chiriilor."
                : "Applies to the monthly charges generated for commercial leases without their own rate. Residential is 0%. A lease's own rate is set under Data → Leases, or with a VAT % column in the rent roll."}
            </p>
          </section>

          <h2 id="members">Members</h2>
          <section className="card">
            {str(sp.memberError) && <div className="notice err" role="alert">{str(sp.memberError)}</div>}
            {sp.memberAdded === "new" && <div className="notice ok" role="status">Account created and added. Give them the initial password and ask them to change it under Settings.</div>}
            {sp.memberAdded === "existing" && <div className="notice ok" role="status">This person already had an account and was added with their existing password.</div>}
            {sp.memberSaved === "1" && <div className="notice ok" role="status">✓</div>}
            <table className="tbl">
              <thead><tr><th>Name</th><th>Email</th><th>Two-factor</th><th>Role</th><th /></tr></thead>
              <tbody>
                {data.memberships.map((m) => {
                  const u = userById.get(m.userId);
                  const self = m.userId === ctx.userId;
                  const locked = self || (m.role === "owner" && ctx.role !== "owner");
                  return (
                    <tr key={m.id}>
                      <td>{u?.name ?? "–"}{self && <span className="muted"> (you)</span>}</td>
                      <td>{u?.email ?? "–"}</td>
                      <td>{u?.twoFactor ? "on" : <span className="muted">off</span>}</td>
                      <td>
                        {locked ? (
                          m.role.replace(/_/g, " ")
                        ) : (
                          <form className="bar" action={changeMemberAction}>
                            <input type="hidden" name="membershipId" value={m.id} />
                            <select name="role" defaultValue={m.role} aria-label="Role">
                              {schema.memberRole.enumValues.filter((r) => r !== "owner" || ctx.role === "owner").map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}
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
                            <ConfirmButton label="Remove" message="Remove this person from the organization? They lose access immediately." />
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <h3 style={{ marginTop: 16 }}>Add a member</h3>
            <form className="bar" action={addMemberAction} style={{ marginTop: 8 }}>
              <input type="text" name="name" placeholder="Name" aria-label="Name" maxLength={120} />
              <input type="email" name="email" placeholder="Email" aria-label="Email" required />
              <select name="role" defaultValue="viewer" aria-label="Role">
                {roles.map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}
              </select>
              <input type="password" name="password" placeholder="Initial password (12+), new accounts only" aria-label="Initial password" autoComplete="new-password" style={{ minWidth: 280 }} />
              <button className="btn primary" type="submit">{t("action.new")}</button>
            </form>
            <p className="muted small" style={{ marginBottom: 0 }}>
              Owner and asset manager administer the organization. Property manager and accountant enter and import data. Viewer is read-only (investors, banks).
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
                Copy this link now. It is shown only once:
                <pre style={{ fontFamily: "var(--mono)", whiteSpace: "pre-wrap", wordBreak: "break-all", margin: "6px 0 0" }}>{`${origin}/share/${flash}`}</pre>
              </div>
            )}
            <form className="bar" action={createShareLinkAction} style={{ marginBottom: 12 }}>
              <input type="text" name="label" placeholder="Label, e.g. Bank Q4 review" maxLength={120} aria-label="Label" />
              <select name="propertyId" defaultValue="" aria-label="Scope">
                <option value="">{t("label.portfolio")}</option>
                {data.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="number" name="days" defaultValue={30} min={1} max={365} style={{ width: 70 }} /> {t("label.days")}
              </label>
              <label style={{ display: "flex", gap: 6, alignItems: "center", color: "var(--ink)" }}>
                <input type="checkbox" name="mask" defaultChecked /> Hide tenant names
              </label>
              <button className="btn primary" type="submit">{t("action.new")}</button>
            </form>
            <table className="tbl">
              <thead><tr><th>Label</th><th>Scope</th><th>Tenant names</th><th>{t("share.expires")}</th><th>{t("col.status")}</th><th /></tr></thead>
              <tbody>
                {data.links.map((l) => {
                  const state = l.revokedAt ? "revoked" : l.expiresAt.getTime() < now ? "expired" : "active";
                  return (
                    <tr key={l.id}>
                      <td>{l.label ?? "–"}</td>
                      <td>{l.scopeType === "property" ? propertyName.get(l.scopeId) ?? "–" : t("label.portfolio")}</td>
                      <td>{l.maskTenantNames ? "hidden" : "shown"}</td>
                      <td>{date(l.expiresAt.toISOString(), ctx.locale)}</td>
                      <td><span className={`badge ${state === "active" ? "let" : "vacant"}`}>{state}</span></td>
                      <td className="num">
                        {state === "active" && (
                          <form action={revokeShareLinkAction}>
                            <input type="hidden" name="id" value={l.id} />
                            <ConfirmButton label="Revoke" message="Revoke this link? Anyone using it loses access immediately." />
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
            {sp.anonymised === "1" && <div className="notice ok" role="status">✓</div>}
            <form className="bar" action={anonymiseTenantAction}>
              <select name="tenantId" required defaultValue="" aria-label={t("col.tenant")}>
                <option value="" disabled>–</option>
                {data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <ConfirmButton label={t("settings.anonymise")} message="Remove this person's name and contact details permanently? This cannot be undone." className="btn danger" />
            </form>
          </section>

          <h2>{t("settings.audit")}</h2>
          <section className="card">
            <div className="scroll">
              <table className="tbl">
                <thead><tr><th>When (UTC)</th><th>Who</th><th>Action</th><th>Record</th></tr></thead>
                <tbody>
                  {data.audit.map((a) => (
                    <tr key={a.id}>
                      <td className="muted">{a.at.toISOString().slice(0, 16).replace("T", " ")}</td>
                      <td>{a.actorId ? memberName.get(a.actorId) ?? a.actorId.slice(0, 8) : "system"}</td>
                      <td>{a.action.replace(/_/g, " ")}</td>
                      <td className="muted">{a.entityType} {a.entityId.slice(0, 8)}</td>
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
