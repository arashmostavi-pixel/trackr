import { Suspense } from "react";
import { NavProgress, ScrollCalm } from "@/components/smooth";
import { INTRO_DECIDE, Intro } from "@/components/intro";
import { createHash } from "node:crypto";
import { Coach } from "@/components/coach";
import { CommandSearch } from "@/components/command-search";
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
  const assets = say("Portfolio", "Portofoliu");
  const decide = say("Decide", "Decizii");
  const money = say("Money", "Bani");
  const records = say("Records", "Evidență");
  const items: NavItem[] = [
    { href: "/", label: t("nav.overview"), icon: "overview", group: assets },
    { href: "/properties", label: t("nav.properties"), icon: "properties", group: assets },
    { href: "/tenants", label: say("Tenants", "Chiriași"), icon: "tenants", group: assets },
    { href: "/development", label: say("Development", "Dezvoltare"), icon: "development", group: assets },
    { href: "/insights", label: t("nav.insights"), icon: "insights", group: decide },
    { href: "/risk", label: say("Risks", "Riscuri"), icon: "risk", group: decide },
    { href: "/analysis", label: say("Analysis", "Analiză"), icon: "analysis", group: decide },
    { href: "/reports", label: say("Monthly report", "Raport lunar"), icon: "report", group: decide },
    ...(ctx.canWrite ? [{ href: "/collections", label: t("nav.collections"), icon: "collections", group: money }] : []),
    { href: "/debt", label: say("Loans", "Credite"), icon: "debt", group: money },
    { href: "/bank", label: say("Bank accounts", "Conturi bancare"), icon: "bank", group: money },
    ...(ctx.canWrite ? [{ href: "/efactura", label: "e-Factura", icon: "invoice", group: money }] : []),
    ...(ctx.canWrite ? [{ href: "/import", label: t("nav.import"), icon: "import", group: records }, { href: "/data", label: t("nav.data"), icon: "data", group: records }] : []),
    { href: "/settings", label: t("nav.settings"), icon: "settings", group: ctx.canWrite ? records : money },
  ];
  const v = (await cookies()).get("trackr_theme")?.value;
  const theme = v === "light" || v === "dark" ? v : "system";
  const other = ctx.locale === "ro" ? "en" : "ro";
  return (
    <div className="shell" lang={ctx.locale}>
      {/* decides before the first paint whether the opening plays (once per tab) */}
      <script dangerouslySetInnerHTML={{ __html: INTRO_DECIDE }} />
      <Intro
        title="Trackr" org={ctx.orgName}
        when={`${say("Portfolio at", "Portofoliu la")} ${new Intl.DateTimeFormat(ctx.locale === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Bucharest" }).format(new Date())}`}
      />
      <aside className="side">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M3 20h16M5 20V9h12v11M5 14.5h12M11 9v11M7 9V5h8v4" />
          </svg>
          Trackr
        </div>
        <CommandSearch
          pages={items.map((i) => ({ label: i.label, href: i.href }))}
          labels={{
            open: say("Search", "Caută"),
            placeholder: say("Property, tenant, loan, account or page", "Proprietate, chiriaș, credit, cont sau pagină"),
            empty: say("Nothing found. Try fewer letters.", "Nimic găsit. Încearcă mai puține litere."),
            loading: say("Loading…", "Se încarcă…"),
            hint: say("Arrow keys to move, Enter to open, Esc to close", "Săgeți pentru a te muta, Enter pentru a deschide, Esc pentru a închide"),
            kinds: { page: say("Page", "Pagină"), property: say("Property", "Proprietate"), tenant: say("Tenant", "Chiriaș"), loan: say("Loan", "Credit"), account: say("Bank account", "Cont bancar"), project: say("Project", "Proiect") },
          }}
        />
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
      <main className="main">
        {/* A new page rises in as it is inserted (CSS only, no snapshot of the old page, so no wait). Saves and filters keep the same page and do not animate. */}
        <div className="page-frame">{children}</div>
      </main>
      <ScrollCalm />
      <Suspense fallback={null}><NavProgress /></Suspense>
      <Coach locale={ctx.locale} userKey={createHash("sha256").update(`${ctx.orgId}:${ctx.userId}`).digest("hex").slice(0, 16)} />
    </div>
  );
}
