import { schema } from "@trackr/db";
import { type Finding, RULES, runInsights } from "@trackr/domain";
import Link from "next/link";
import { PrintButton } from "@/components/client-bits";
import { inOrg, readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset, getRuleConfigs } from "@/lib/data";
import { describeFinding, findingHref } from "@/lib/findings";
import { date, money } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { setFindingStatusAction } from "./actions";

export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const sp = await searchParams;
  const period = readPeriod(sp);
  const showDismissed = sp.dismissed === "1";
  const [ds, dash, configs, stored] = await Promise.all([
    getDataset(ctx.orgId, ctx.userId, period.asOf),
    getDashboard(ctx.orgId, ctx.userId, period.asOf),
    getRuleConfigs(ctx.orgId, ctx.userId),
    inOrg(ctx, (tx) => tx.select().from(schema.insightFinding)),
  ]);
  const cur = dash.currency;
  const statusOf = new Map(stored.map((s) => [`${s.ruleKey}|${s.entityType}|${s.entityId}`, s]));
  const all = runInsights(ds, configs, dash).map((f) => {
    const s = statusOf.get(`${f.ruleKey}|${f.entityType}|${f.entityId}`);
    return { f, status: s?.status === "resolved" ? "open" : (s?.status ?? "open"), firstSeen: s?.firstSeen ?? null };
  });
  const visible = all.filter((x) => showDismissed || x.status !== "dismissed");
  const dismissedCount = all.filter((x) => x.status === "dismissed").length;
  const propertyName = new Map(ds.properties.map((p) => [p.id, p.name]));
  const back = `/insights${showDismissed ? "?dismissed=1" : ""}`;

  const list = (cls: Finding["impactClass"]) => {
    const rows = visible.filter((x) => x.f.impactClass === cls);
    const total = rows.filter((x) => x.status !== "dismissed").reduce((a, x) => a + (x.f.impactPerYear ?? 0), 0);
    return (
      <section className="card">
        <header>
          <h3>
            {t(cls === "risk" ? "insights.risks" : "insights.opportunities")} · {rows.length}
          </h3>
          <span className="sub">
            {t(cls === "risk" ? "insights.risks.sub" : "insights.opportunities.sub")}: <b style={{ color: "var(--ink)" }}>{money(total, cur, ctx.locale)}</b>
          </span>
        </header>
        {rows.length === 0 && <p className="muted">{t("insights.none")}</p>}
        {rows.map(({ f, status, firstSeen }) => {
          const rule = RULES.find((r) => r.key === f.ruleKey)!;
          return (
            <div className={`finding ${status === "dismissed" ? "dim" : ""}`} key={`${f.ruleKey}-${f.entityType}-${f.entityId}`}>
              <div>
                <div className="title">
                  {rule.title[ctx.locale]} · {f.subject}
                  {status !== "open" && <span className="badge" style={{ marginLeft: 6 }}>{status}</span>}
                </div>
                <div className="what">
                  {f.propertyId && <b>{propertyName.get(f.propertyId)}: </b>}
                  {describeFinding(f, ctx.locale, cur)}
                </div>
                <div className="why">
                  {t("insights.why")}: {rule.why[ctx.locale]}
                  {firstSeen && ` · ${date(firstSeen, ctx.locale)}`}
                </div>
              </div>
              <div className="impact">
                {f.impactPerYear == null ? "–" : money(f.impactPerYear, cur, ctx.locale)}
                {f.impactPerYear != null && <small>{cls === "risk" && f.ruleKey === "payment_worsening" ? t("col.arrears").toLowerCase() : t("label.perYear")}</small>}
              </div>
              <div className="acts noprint">
                <Link className="btn sm" href={findingHref(f)}>
                  {t("insights.view")}
                </Link>
                {ctx.canWrite &&
                  (["acknowledged", "dismissed", "open"] as const)
                    .filter((s) => s !== status)
                    .map((s) => (
                      <form action={setFindingStatusAction} key={s}>
                        <input type="hidden" name="ruleKey" value={f.ruleKey} />
                        <input type="hidden" name="entityType" value={f.entityType} />
                        <input type="hidden" name="entityId" value={f.entityId} />
                        <input type="hidden" name="status" value={s} />
                        <input type="hidden" name="back" value={back} />
                        <button className="btn sm" type="submit">
                          {t(s === "acknowledged" ? "insights.acknowledge" : s === "dismissed" ? "insights.dismiss" : "insights.reopen")}
                        </button>
                      </form>
                    ))}
              </div>
            </div>
          );
        })}
      </section>
    );
  };

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs">
            <Link href="/">{t("nav.overview")}</Link> /
          </div>
          <h1>{t("insights.title")}</h1>
        </div>
        <div className="grow" />
        <div className="bar noprint">
          <Link className="btn" href={showDismissed ? "/insights" : "/insights?dismissed=1"}>
            {t("insights.showDismissed")} ({dismissedCount}) {showDismissed ? "✓" : ""}
          </Link>
          <Link className="btn" href="/insights/rules">
            {t("insights.rules")}
          </Link>
          <PrintButton label={t("action.print")} />
        </div>
      </div>
      <div className="grid g2" style={{ marginTop: 14, alignItems: "start" }}>
        {list("opportunity")}
        {list("risk")}
      </div>
    </>
  );
}
