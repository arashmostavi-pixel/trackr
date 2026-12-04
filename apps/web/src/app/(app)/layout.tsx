import { NavLinks } from "@/components/nav-links";
import { setLocaleAction, signOutAction } from "@/lib/actions";
import { requireCtx } from "@/lib/context";
import { tr } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const items = [
    { href: "/", label: t("nav.overview") },
    { href: "/properties", label: t("nav.properties") },
    { href: "/insights", label: t("nav.insights") },
    ...(ctx.canWrite ? [{ href: "/import", label: t("nav.import") }, { href: "/collections", label: t("nav.collections") }, { href: "/data", label: t("nav.data") }] : []),
    { href: "/settings", label: t("nav.settings") },
  ];
  const other = ctx.locale === "ro" ? "en" : "ro";
  return (
    <div className="shell" lang={ctx.locale}>
      <aside className="side">
        <div className="brand">
          <i aria-hidden /> Trackr
        </div>
        <NavLinks items={items} />
        <div className="foot">
          <div className="org">{ctx.orgName}</div>
          <div>{ctx.userName}</div>
          <div style={{ marginTop: 6, display: "flex", gap: 10 }}>
            <form action={setLocaleAction}>
              <input type="hidden" name="locale" value={other} />
              <button type="submit" aria-label="Language">{other.toUpperCase()}</button>
            </form>
            <form action={signOutAction}>
              <button type="submit">{t("nav.signOut")}</button>
            </form>
          </div>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
