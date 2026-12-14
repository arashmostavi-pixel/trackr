import { compareScenarios, NO_SHOCK, SCENARIO_PRESETS } from "@trackr/domain";
import Link from "next/link";
import { AnalysisHead } from "@/components/analysis-head";
import { ratio, shockText } from "@/components/analysis-bits";
import { Chart } from "@/components/chart";
import { ConfirmButton } from "@/components/client-bits";
import { loadAnalysis, savedScenarios } from "@/lib/analysis";
import { requireCtx } from "@/lib/context";
import { money, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { deleteScenarioAction } from "../actions";

/** Today next to every preset and saved scenario, figure by figure. */
export default async function ScenariosPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const { ds, property, scope } = await loadAnalysis(ctx, sp);
  const saved = await savedScenarios(ctx);
  const list = [{ key: "today", name: { en: "Today", ro: "Azi" }, shock: NO_SHOCK, saved: false }, ...SCENARIO_PRESETS.map((p) => ({ ...p, saved: false })), ...saved];
  const results = compareScenarios(ds, scope, list.map((x) => ({ key: x.key, shock: x.shock })));
  const cur = ds.currency;
  const by = new Map(results.map((r) => [r.key, r.result]));
  const today = by.get("today")!.base;
  const pq = property ? `&property=${property.id}` : "";
  const rows: { label: string; get: (k: string) => string; worse?: (k: string) => boolean }[] = [
    { label: say("NOI, 12 months", "NOI, 12 luni"), get: (k) => money(by.get(k)!.stressed.noi, cur, L) },
    { label: say("Value", "Valoare"), get: (k) => money(by.get(k)!.stressed.value, cur, L) },
    { label: say("Equity", "Capital propriu"), get: (k) => money(by.get(k)!.stressed.equity, cur, L) },
    { label: say("Equity change", "Schimbarea capitalului"), get: (k) => (today.equity > 0 ? pct((by.get(k)!.stressed.equity - today.equity) / today.equity, L, 0) : "–"), worse: (k) => by.get(k)!.stressed.equity < today.equity * 0.75 },
    { label: "LTV", get: (k) => pct(by.get(k)!.stressed.ltv, L, 1), worse: (k) => (by.get(k)!.stressed.ltv ?? 0) > 0.7 },
    { label: "ICR", get: (k) => ratio(by.get(k)!.stressed.icr, L), worse: (k) => { const v = by.get(k)!.stressed.icr; return v != null && v < 1.5; } },
    { label: "DSCR", get: (k) => ratio(by.get(k)!.stressed.dscr, L), worse: (k) => { const v = by.get(k)!.stressed.dscr; return v != null && v < 1.1; } },
    { label: say("Debt yield", "Randamentul datoriei"), get: (k) => pct(by.get(k)!.stressed.debtYield, L, 1) },
    { label: say("Covenants broken", "Covenante încălcate"), get: (k) => String(by.get(k)!.stressed.breaches), worse: (k) => by.get(k)!.stressed.breaches > 0 },
    { label: say("Equity to cure LTV", "Capital pentru LTV"), get: (k) => money(by.get(k)!.stressed.equityToCure, cur, L), worse: (k) => by.get(k)!.stressed.equityToCure > 0 },
  ];
  const worst = [...results].filter((r) => r.key !== "today").sort((a, b) => a.result.stressed.equity - b.result.stressed.equity)[0];
  const worstName = list.find((x) => x.key === worst?.key)?.name[L];
  return (
    <>
      <AnalysisHead tab="scenarios" locale={L} title={say("Scenarios side by side", "Scenarii comparate")} properties={ds.properties} propertyId={property?.id ?? null}
        lede={say(
          `Each scenario applied to ${property ? property.name : "the portfolio"} today. ${worst && worstName ? `The hardest is ${worstName}: equity ${pct((worst.result.stressed.equity - today.equity) / (today.equity || 1), L, 0)}, ${worst.result.stressed.breaches} covenant${worst.result.stressed.breaches === 1 ? "" : "s"} broken.` : ""} Save your own scenarios from the stress test.`,
          `Fiecare scenariu aplicat azi pentru ${property ? property.name : "portofoliu"}. ${worst && worstName ? `Cel mai dur este ${worstName}: capital propriu ${pct((worst.result.stressed.equity - today.equity) / (today.equity || 1), L, 0)}, ${worst.result.stressed.breaches} covenante încălcate.` : ""} Salvează scenariile tale din testul de stres.`,
        )}
        actions={<Link className="btn" href={`/analysis/stress?s=custom${pq}`}>{say("New scenario", "Scenariu nou")}</Link>} />
      {sp.saved && <div className="notice ok" role="status">{say("Scenario saved.", "Scenariul a fost salvat.")}</div>}
      {sp.deleted && <div className="notice ok" role="status">{say("Scenario deleted.", "Scenariul a fost șters.")}</div>}
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      <section className="card" style={{ marginBottom: 16 }}>
        <h2 className="sub-h">{say("Value and equity in each scenario", "Valoare și capital propriu în fiecare scenariu")}</h2>
        <Chart locale={L === "ro" ? "ro-RO" : "en-GB"} currency={cur} height={260} spec={{ kind: "bars", labels: list.map((x) => x.name[L]), series: [
          { name: say("Value", "Valoare"), values: list.map((x) => Math.round(by.get(x.key)!.stressed.value)) },
          { name: say("Debt", "Datorie"), values: list.map((x) => Math.round(by.get(x.key)!.stressed.debt)) },
          { name: say("Equity", "Capital propriu"), values: list.map((x) => Math.round(by.get(x.key)!.stressed.equity)) },
        ] }} />
      </section>
      <div className="card scroll">
        <table className="tbl compare">
          <thead>
            <tr>
              <th />
              {list.map((x) => <th key={x.key} className="num"><Link className="link" href={x.key === "today" ? `/analysis/stress?s=custom${pq}` : `/analysis/stress?s=${x.key}${pq}`}>{x.name[L]}</Link></th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                {list.map((x) => <td key={x.key} className="num">{r.worse?.(x.key) ? <span className="neg">{r.get(x.key)}</span> : r.get(x.key)}</td>)}
              </tr>
            ))}
            <tr>
              <td className="muted small">{say("What changes", "Ce se schimbă")}</td>
              {list.map((x) => <td key={x.key} className="small muted" style={{ minWidth: 150 }}>{shockText(x.shock, L)}</td>)}
            </tr>
          </tbody>
        </table>
        <p className="muted small">{say("Red: LTV over 70%, ICR under 1.5x, DSCR under 1.1x, a covenant broken, or a quarter of equity lost. The presets are Trackr's, not a supervisor's.", "Roșu: LTV peste 70%, ICR sub 1,5x, DSCR sub 1,1x, o covenantă încălcată sau un sfert din capital pierdut. Scenariile predefinite sunt ale Trackr, nu ale unui supraveghetor.")}</p>
      </div>
      {saved.length > 0 && ctx.canWrite && (
        <section className="risk-section">
          <h2>{say("Your scenarios", "Scenariile tale")}</h2>
          <div className="card">
            <table className="tbl">
              <tbody>
                {saved.map((x) => (
                  <tr key={x.key}>
                    <td><b>{x.name[L]}</b><div className="muted small">{shockText(x.shock, L)}</div></td>
                    <td className="num"><form action={deleteScenarioAction}><input type="hidden" name="key" value={x.key} /><ConfirmButton label={say("Delete", "Șterge")} message={say(`Delete the scenario ${x.name.en}?`, `Ștergi scenariul ${x.name.ro}?`)} /></form></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
