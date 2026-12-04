import { type ParamSpec, RULES, resolveParams } from "@trackr/domain";
import Link from "next/link";
import { requireCtx } from "@/lib/context";
import { getRuleConfigs } from "@/lib/data";
import { tr } from "@/lib/i18n";
import { saveRuleAction } from "../actions";

export default async function RulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const configs = await getRuleConfigs(ctx.orgId, ctx.userId);
  const saved = (await searchParams).saved === "1";
  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs">
            <Link href="/insights">{t("insights.title")}</Link> /
          </div>
          <h1>{t("insights.rules")}</h1>
        </div>
      </div>
      {saved && <div className="notice ok">✓</div>}
      <div className="grid" style={{ marginTop: 14 }}>
        {RULES.map((rule) => {
          const cfg = configs.find((c) => c.ruleKey === rule.key);
          const params = resolveParams(rule, cfg?.params);
          return (
            <form className="card" key={rule.key} action={saveRuleAction}>
              <input type="hidden" name="ruleKey" value={rule.key} />
              <header>
                <h3>
                  {rule.title[ctx.locale]} <span className={`badge ${rule.impactClass}`}>{t(rule.impactClass === "risk" ? "insights.risks" : "insights.opportunities")}</span>
                </h3>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="checkbox" name="enabled" defaultChecked={cfg?.enabled ?? true} disabled={!ctx.canAdmin} /> {t("insights.enabled")}
                </label>
              </header>
              <p className="muted" style={{ marginTop: 0 }}>{rule.why[ctx.locale]}</p>
              <div className="bar">
                {(Object.entries(rule.params) as [string, ParamSpec][]).map(([name, spec]) => (
                  <label key={name} style={{ display: "flex", gap: 6, alignItems: "center", color: "var(--ink)" }}>
                    {spec.label[ctx.locale]}
                    <input type="number" name={`p_${name}`} defaultValue={params[name]} min={spec.min} max={spec.max} step="any" style={{ width: 90 }} disabled={!ctx.canAdmin} />
                    <span className="muted small">({spec.default})</span>
                  </label>
                ))}
                {ctx.canAdmin && (
                  <button className="btn" type="submit">
                    {t("action.save")}
                  </button>
                )}
              </div>
            </form>
          );
        })}
      </div>
    </>
  );
}
