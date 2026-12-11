import { type NavItem, NavLinks } from "@/components/nav-links";
import { ThemeToggle } from "@/components/theme-toggle";
import { cookies } from "next/headers";
import { setLocaleAction, signOutAction } from "@/lib/actions";
import { requireCtx } from "@/lib/context";
import { sayer, tr } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const say = sayer(ctx.locale);
  const money = say("Money", "Bani");
  const records = say("Records", "Evidență");
  const items: NavItem[] = [
    { href: "/", label: t("nav.overview"), icon: "overview" },
    { href: "/properties", label: t("nav.properties"), icon: "properties" },
    { href: "/development", label: say("Development", "Dezvoltare"), icon: "development" },
    { href: "/insights", label: t("nav.insights"), icon: "insights" },
    ...(ctx.canWrite ? [{ href: "/collections", label: t("nav.collections"), icon: "collections", group: money }] : []),
    { href: "/debt", label: say("Loans", "Credite"), icon: "debt", group: money },
    { href: "/bank", label: say("Bank accounts", "Conturi bancare"), icon: "bank", group: money },
    ...(ctx.canWrite ? [{ href: "/import", label: t("nav.import"), icon: "import", group: records }, { href: "/data", label: t("nav.data"), icon: "data", group: records }] : []),
    { href: "/settings", label: t("nav.settings"), icon: "settings", group: ctx.canWrite ? records : money },
  ];
  const v = (await cookies()).get("trackr_theme")?.value;
  const theme = v === "light" || v === "dark" ? v : "system";
  const other = ctx.locale === "ro" ? "en" : "ro";
  return (
    <div className="shell" lang={ctx.locale}>
      <aside className="side">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M3 20h16M5 20V9h12v11M5 14.5h12M11 9v11M7 9V5h8v4" />
          </svg>
          Trackr
        </div>
        <NavLinks items={items} />
        <div className="foot">
          <div className="org">{ctx.orgName}</div>
          <div>{ctx.userName}</div>
          <div className="row">
            <ThemeToggle initial={theme} labels={{ light: say("Light", "Luminos"), dark: say("Dark", "Întunecat"), system: say("Same as computer", "Ca pe calculator") }} />
            <form action={setLocaleAction}>
              <input type="hidden" name="locale" value={other} />
              <button type="submit" aria-label="Language" title={other === "ro" ? "Română" : "English"}>{other.toUpperCase()}</button>
            </form>
          </div>
          <form action={signOutAction} style={{ display: "block", marginTop: 8 }}>
            <button type="submit">{t("nav.signOut")}</button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
