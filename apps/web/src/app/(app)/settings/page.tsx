import { schema } from "@trackr/db";
import { desc, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { ConfirmButton } from "@/components/client-bits";
import { TwoFactorPanel } from "@/components/two-factor-panel";
import { inOrg, requireCtx } from "@/lib/context";
import { date } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { anonymiseTenantAction, createShareLinkAction, revokeShareLinkAction } from "./actions";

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
    members: await tx.select({ id: schema.appUser.id, name: schema.appUser.name }).from(schema.appUser),
  }));
  const propertyName = new Map(data.properties.map((p) => [p.id, p.name]));
  const memberName = new Map(data.members.map((m) => [m.id, m.name]));
  const now = Date.now();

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
