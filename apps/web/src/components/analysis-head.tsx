import Link from "next/link";
import { AutoSelect } from "@/components/client-bits";
import type { Locale } from "@/lib/i18n";
import { sayer } from "@/lib/i18n";

export type AnalysisTab = "overview" | "stress" | "scenarios" | "factors" | "liquidity" | "attribution" | "debt" | "optimize" | "figures" | "ask";

/** Title, the analysis sections and the choice of portfolio or one property. */
export function AnalysisHead({ tab, locale, title, lede, properties, propertyId, keep, actions }: {
  tab: AnalysisTab; locale: Locale; title: string; lede: string;
  properties: { id: string; name: string }[]; propertyId: string | null;
  /** Other query values to keep when the scope changes. */
  keep?: Record<string, string>;
  actions?: React.ReactNode;
}) {
  const say = sayer(locale);
  const q = propertyId ? `?property=${propertyId}` : "";
  const tabs: { key: AnalysisTab; href: string; label: string }[] = [
    { key: "overview", href: "/analysis", label: say("Overview", "Pe scurt") },
    { key: "figures", href: "/analysis/figures", label: say("All figures", "Toate cifrele") },
    { key: "stress", href: "/analysis/stress", label: say("Stress test", "Test de stres") },
    { key: "scenarios", href: "/analysis/scenarios", label: say("Scenarios", "Scenarii") },
    { key: "factors", href: "/analysis/factors", label: say("Risk factors", "Factori de risc") },
    { key: "liquidity", href: "/analysis/liquidity", label: say("Liquidity", "Lichiditate") },
    { key: "attribution", href: "/analysis/attribution", label: say("Performance", "Performanță") },
    { key: "debt", href: "/analysis/debt", label: say("Debt", "Datorie") },
    { key: "optimize", href: "/analysis/optimize", label: say("Optimisation", "Optimizare") },
    { key: "ask", href: "/analysis/ask", label: say("Ask Nerva", "Întreabă Nerva") },
  ];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p>{lede}</p>
        </div>
        <div className="bar">
          {tab !== "ask" && (
            <form className="bar" method="get">
              {Object.entries(keep ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <AutoSelect name="property" defaultValue={propertyId ?? ""} label={say("Portfolio or property", "Portofoliu sau proprietate")}
                options={[{ value: "", label: say("Whole portfolio", "Tot portofoliul") }, ...properties.map((p) => ({ value: p.id, label: p.name }))]} />
              <noscript><button className="btn" type="submit">{say("Show", "Arată")}</button></noscript>
            </form>
          )}
          {actions}
        </div>
      </div>
      <nav className="tabs" aria-label={say("Analysis", "Analiză")}>
        {tabs.map((t) => <Link key={t.key} href={`${t.href}${t.key === "ask" ? "" : q}`} className={[t.key === tab && "on", t.key === "ask" && "ask-tab"].filter(Boolean).join(" ") || undefined} aria-current={t.key === tab ? "page" : undefined}>{t.label}</Link>)}
      </nav>
    </>
  );
}
