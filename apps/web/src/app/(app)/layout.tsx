import { Suspense } from "react";
import { Feedback } from "@/components/feedback";
import { aiConfigured, aiSettings } from "@/lib/ai";
import { NavProgress, ScrollCalm } from "@/components/smooth";
import { INTRO_DECIDE, Intro } from "@/components/intro";
import { createHash } from "node:crypto";
import { Coach } from "@/components/coach";
import { CommandSearch } from "@/components/command-search";
import { type NavItem, NavLinks } from "@/components/nav-links";
import { Wordmark } from "@/components/logo";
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
    ...(ctx.canWrite ? [
      { href: "/month-end", label: say("Month-end", "Închiderea lunii"), icon: "month", group: money },
      { href: "/collections", label: t("nav.collections"), icon: "collections", group: money },
      { href: "/efactura", label: say("Invoices", "Facturi"), icon: "invoice", group: money },
      { href: "/costs", label: say("Costs", "Costuri"), icon: "costs", group: money },
    ] : []),
    { href: "/bank", label: say("Bank accounts", "Conturi bancare"), icon: "bank", group: money },
    { href: "/debt", label: say("Loans", "Credite"), icon: "debt", group: money },
    ...(ctx.canWrite ? [{ href: "/import", label: t("nav.import"), icon: "import", group: records }] : []),
    { href: "/settings", label: t("nav.settings"), icon: "settings", group: ctx.canWrite ? records : money },
  ];
  const ai = aiConfigured() && (await aiSettings(ctx)).enabled;
  const v = (await cookies()).get("trackr_theme")?.value;
  const theme = v === "light" || v === "dark" ? v : "system";
  const other = ctx.locale === "ro" ? "en" : "ro";
  return (
    <div className="shell" lang={ctx.locale}>
      {/* decides before the first paint whether the opening plays (once per tab) */}
      <script dangerouslySetInnerHTML={{ __html: INTRO_DECIDE }} />
      <Intro
        waiting={say("Loading your portfolio", "Se încarcă portofoliul")}
        org={ctx.orgName}
        when={`${say("Portfolio at", "Portofoliu la")} ${new Intl.DateTimeFormat(ctx.locale === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Bucharest" }).format(new Date())}`}
      />
      <aside className="side">
        <div className="brand">
          <Wordmark height={17} />
        </div>
        <CommandSearch
          pages={[
            ...items.map((i) => ({ label: i.label, href: i.href })),
            { label: say("All figures", "Toate cifrele"), href: "/analysis/figures" }, { label: say("Stress test", "Test de stres"), href: "/analysis/stress" }, { label: say("Scenarios", "Scenarii"), href: "/analysis/scenarios" },
            { label: say("Risk factors", "Factori de risc"), href: "/analysis/factors" }, { label: say("Liquidity, cash forecast", "Lichiditate, prognoza numerarului"), href: "/analysis/liquidity" }, { label: say("Performance", "Performanță"), href: "/analysis/attribution" },
            { label: say("Optimisation", "Optimizare"), href: "/analysis/optimize" }, { label: say("Rent reminders", "Notificări de plată"), href: "/tenants/reminders" }, { label: say("Risk targets", "Ținte de risc"), href: "/risk/settings" },
            ...(ctx.canWrite ? [
              { label: say("Record a cost", "Înregistrează un cost"), href: "/costs/new" }, { label: say("Add a loan", "Adaugă un credit"), href: "/debt/new" }, { label: say("Import a rent roll", "Importă situația chiriilor"), href: "/import" },
              { label: say("Prepare invoices", "Pregătește facturi"), href: "/efactura" }, { label: say("Supplier invoices", "Facturi de la furnizori"), href: "/efactura/received" }, { label: say("All records", "Toate înregistrările"), href: "/data" },
            ] : []),
          ]}
          labels={{
            open: say("Search", "Caută"),
            placeholder: say("Property, unit, tenant, invoice, loan or page", "Proprietate, spațiu, chiriaș, factură, credit sau pagină"),
            empty: say("Nothing found. Try fewer letters.", "Nimic găsit. Încearcă mai puține litere."),
            loading: say("Loading…", "Se încarcă…"),
            hint: say("Arrow keys to move, Enter to open, Esc to close", "Săgeți pentru a te muta, Enter pentru a deschide, Esc pentru a închide"),
            kinds: { page: say("Page", "Pagină"), property: say("Property", "Proprietate"), tenant: say("Tenant", "Chiriaș"), loan: say("Loan", "Credit"), account: say("Bank account", "Cont bancar"), project: say("Project", "Proiect"), unit: say("Unit", "Spațiu"), invoice: say("Invoice", "Factură"), lease: say("Lease", "Contract") },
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
      <main className={`main${ai ? " has-coach" : ""}`}>
        {/* A new page rises in as it is inserted (CSS only, no snapshot of the old page, so no wait). Saves and filters keep the same page and do not animate. */}
        <div className="page-frame">{children}</div>
      </main>
      <ScrollCalm />
      <Suspense fallback={null}><NavProgress /></Suspense>
      <Suspense fallback={null}><Feedback close={say("Close", "Închide")} asOfNote={say("This page shows today, not the date you were looking at.", "Această pagină arată ziua de azi, nu data pe care o urmăreai.")} /></Suspense>
      {ai && <Coach locale={ctx.locale} userKey={createHash("sha256").update(`${ctx.orgId}:${ctx.userId}`).digest("hex").slice(0, 16)} />}
    </div>
  );
}
