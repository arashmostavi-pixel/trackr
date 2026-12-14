import { type Dashboard, type ExpiryRow, type Finding, METRIC, type RiskRow, RULES } from "@trackr/domain";
import Link from "next/link";
import { TenantLink } from "@/components/tenant-link";
import { describeFinding, findingHref } from "@/lib/findings";
import { money, monthLabel, num, pct } from "@/lib/format";
import { type Locale, sectorLabel, tr, typeLabel } from "@/lib/i18n";
import { Chart } from "./chart";
import { ExpiryHeatmap, RiskHeatmap } from "./heatmaps";
import { Kpi, Tip } from "./kpi";

export interface PortfolioViewProps {
  dash: Dashboard;
  /** False until the organization records payments; the collection figures are then hidden. */
  tracksPayments?: boolean;
  prev: Dashboard | null;
  compareLabel: string;
  locale: Locale;
  /** Builds the link to a property, or null to render plain text (shared read-only views). */
  propertyHref: ((id: string) => string) | null;
  maskTenants?: boolean;
  findings?: Finding[];
  insightsHref?: string | null;
  /** The two heatmaps; left out of shared views. */
  risk?: RiskRow[];
  expiries?: ExpiryRow[];
}

export function PortfolioView({ dash, tracksPayments = true, prev, compareLabel, locale, propertyHref, maskTenants, findings, insightsHref, risk, expiries }: PortfolioViewProps) {
  const t = tr(locale);
  const cur = dash.currency;
  const k = dash.portfolio;
  const p = prev?.portfolio;
  const cmp = (f: (x: Dashboard["portfolio"]) => number | null) => (p ? f(p) : undefined);
  const base = { locale, currency: cur, compareLabel };
  const tag = locale === "ro" ? "ro-RO" : "en-GB";
  const months = dash.pnl.map((x) => monthLabel(x.month, locale));
  const budgetVar = k.noiBudgetTtm ? (k.noiTtm - k.noiBudgetTtm) / Math.abs(k.noiBudgetTtm) : null;
  const priorVar = k.noiPriorTtm ? (k.noiTtm - k.noiPriorTtm) / Math.abs(k.noiPriorTtm) : null;
  const signed = (v: number | null) => (v == null ? "–" : `${v > 0 ? "+" : ""}${num(v * 100, locale, 1)}%`);
  const toneOf = (v: number | null) => (v == null ? "flat" : v >= 0 ? "good" : "bad") as "good" | "bad" | "flat";
  const out = (v: number) => (Math.abs(v) < 0.5 ? "–" : num(-v, locale));
  const propertyNames = new Map(dash.properties.map((x) => [x.id, x.name]));
  const tenantName = (label: string, i: number) => (maskTenants ? `${t("col.tenant")} ${i + 1}` : label);
  const aging = [
    { key: "0–30", v: k.arrears.d0_30, c: "var(--a-1)" },
    { key: "31–60", v: k.arrears.d31_60, c: "var(--a-2)" },
    { key: "61–90", v: k.arrears.d61_90, c: "var(--a-3)" },
    { key: "90+", v: k.arrears.d90plus, c: "var(--a-4)" },
  ];
  const cfTotal = dash.cashFlow.reduce(
    (a, c) => ({ rent: a.rent + c.rent, sc: a.sc + c.serviceCharge, opex: a.opex + c.opex, debt: a.debt + c.debtService, capex: a.capex + c.capex, net: a.net + c.net }),
    { rent: 0, sc: 0, opex: 0, debt: 0, capex: 0, net: 0 },
  );

  if (dash.properties.length === 0) return <div className="notice">{t("overview.empty")}</div>;

  return (
    <>
      <nav className="tabs noprint" aria-label={locale === "ro" ? "Secțiunile paginii" : "Sections of this page"}>
        {risk && risk.length > 0 && <a href="#risk">{locale === "ro" ? "Riscuri" : "Risk"}</a>}
        <a href="#value">{t("overview.value")}</a>
        <a href="#leasing">{t("overview.occupancy")}</a>
        <a href="#collections">{t("overview.collection")}</a>
        <a href="#costs">{t("overview.costs")}</a>
        <a href="#covenants">{t("overview.debt")}</a>
        <a href="#properties">{t("overview.properties")}</a>
      </nav>
      <div className="lead">
        <div className="lead-main">
        <section className="sheet">
          <table className="schedule">
            <caption>{locale === "ro" ? "Portofoliul pe scurt" : "Portfolio at a glance"}</caption>
            <tbody>
              <Kpi {...base} variant="row" metricKey="gav" value={k.gav} previous={cmp((x) => x.gav)} notes={k.gavHasFallback ? [{ label: t("label.fallbackValue"), value: "" }] : undefined} />
              <Kpi {...base} variant="row" metricKey="passingRent" value={k.passingRent} previous={cmp((x) => x.passingRent)} notes={[{ label: "ERV", value: money(k.erv, cur, locale) }]} />
              <Kpi {...base} variant="row" metricKey="occPhysical" value={k.occPhysical} previous={cmp((x) => x.occPhysical)} notes={[{ label: `${num(k.letGla, locale)} / ${num(k.lettableGla, locale)} mp`, value: "" }]} />
              <Kpi {...base} variant="row" metricKey="arrears" value={k.arrears.total} previous={cmp((x) => x.arrears.total)} />
            </tbody>
          </table>
        </section>
        <section className="card">
          <header>
            <h3>{t("overview.noiTrend")}</h3>
          </header>
          <Chart
            locale={tag} currency={cur} height={250}
            spec={{
              kind: "pnl", months, noi: dash.pnl.map((x) => Math.round(x.noi)), budget: dash.pnl.map((x) => (x.budgetNoi == null ? null : Math.round(x.budgetNoi))),
              rent: dash.pnl.map((x) => Math.round(x.rent + x.serviceCharge + x.otherIncome)), opex: dash.pnl.map((x) => Math.round(x.opex)),
              labels: { noi: t("label.noi"), budget: `${t("label.noi")} ${t("label.budget").toLowerCase()}`, rent: `${t("label.rent")} + ${t("label.serviceCharge").toLowerCase()}`, opex: t("label.opex") },
            }}
          />
        </section>
        </div>
        <section className="sheet attention" aria-labelledby="attn-h">
          <h3 id="attn-h">{locale === "ro" ? "De rezolvat" : "Needs attention"}</h3>
          {(!findings || findings.length === 0) && <p className="muted" style={{ margin: 0 }}>{locale === "ro" ? "Nimic urgent acum." : "Nothing urgent right now."}</p>}
          {findings?.slice(0, 4).map((f) => {
            const rule = RULES.find((r) => r.key === f.ruleKey);
            return (
              <div className="finding" key={`${f.ruleKey}-${f.entityId}`}>
                <div>
                  <div className="title">
                    <span className={`badge ${f.impactClass}`}>{t(f.impactClass === "risk" ? "insights.risks" : "insights.opportunities")}</span>{" "}
                    {rule?.title[locale]}
                  </div>
                  <div className="what">
                    {f.propertyId ? `${[propertyNames.get(f.propertyId), !maskTenants && f.subject !== propertyNames.get(f.propertyId) ? f.subject : null].filter(Boolean).join(", ")}. ` : ""}
                    {describeFinding(f, locale, cur)}
                  </div>
                </div>
                {f.impactPerYear != null && (
                  <div className="impact">
                    {money(f.impactPerYear, cur, locale)}
                    <small>{t("label.perYear")}</small>
                  </div>
                )}
                {insightsHref && (
                  <div className="acts noprint">
                    <Link className="link small" href={findingHref(f)}>{t("insights.view")}</Link>
                  </div>
                )}
              </div>
            );
          })}
          {insightsHref && findings && findings.length > 0 && (
            <p className="noprint" style={{ margin: "10px 0 0" }}>
              <Link className="link" href={insightsHref}>{t("overview.allInsights")} ({findings.length})</Link>
            </p>
          )}
        </section>
      </div>

      {risk && risk.length > 0 && (
        <>
          <h2 id="risk">{locale === "ro" ? "Riscuri pe proprietăți" : "Risk by property"}</h2>
          <RiskHeatmap rows={risk} locale={locale} propertyHref={propertyHref} />
        </>
      )}

      <h2 id="value">{t("overview.value")}</h2>
      <div className="kpis">
        <Kpi
          {...base} metricKey="noiTtm" value={k.noiTtm}
          notes={[
            { label: t("label.vsBudget"), value: signed(budgetVar), tone: toneOf(budgetVar) },
            { label: t("label.vsPrior"), value: signed(priorVar), tone: toneOf(priorVar) },
          ]}
        />
        <Kpi {...base} metricKey="netYield" value={k.netYield} previous={cmp((x) => x.netYield)} />
        <Kpi {...base} metricKey="grossYield" value={k.grossYield} previous={cmp((x) => x.grossYield)} />
        <Kpi {...base} metricKey="yieldOnCost" value={k.yieldOnCost} previous={cmp((x) => x.yieldOnCost)} />
      </div>

      <h2 id="leasing">{t("overview.occupancy")}</h2>
      <div className="kpis">
        <Kpi {...base} metricKey="occEconomic" value={k.occEconomic} previous={cmp((x) => x.occEconomic)} />
        <Kpi {...base} metricKey="vacancyCostMonth" value={k.vacancyCostMonth} previous={cmp((x) => x.vacancyCostMonth)} notes={[{ label: `${k.vacantUnits} / ${k.units}`, value: t("status.vacant").toLowerCase() }]} />
        <Kpi {...base} metricKey="underRented" value={k.underRented} unit={t("label.perYear")} notes={[{ label: METRIC.overRented!.name[locale], value: money(k.overRented, cur, locale) }]} />
        <Kpi {...base} metricKey="waultExpiry" value={k.waultExpiry} previous={cmp((x) => x.waultExpiry)} unit={t("label.years")} />
        <Kpi {...base} metricKey="waultBreak" value={k.waultBreak} previous={cmp((x) => x.waultBreak)} unit={t("label.years")} />
      </div>

      <div style={{ marginTop: 12 }}>
        <section className="card">
          <header>
            <h3>{t("overview.expiry")}</h3>
            <span className="sub">{t("overview.expiry.sub")}</span>
          </header>
          <Chart
            locale={tag} currency={cur} height={220}
            spec={{ kind: "expiry", labels: dash.expiryProfile.map((e) => e.label), expiry: dash.expiryProfile.map((e) => e.expiryPct), brk: dash.expiryProfile.map((e) => e.breakPct), names: { expiry: t("label.toExpiry"), brk: t("label.toBreak") } }}
          />
        </section>
      </div>
      {expiries && expiries.length > 0 && (
        <div style={{ marginTop: 12 }} id="expiries">
          <h3 className="sub-h">{locale === "ro" ? "Expirări pe proprietăți și ani" : "Lease endings by property and year"}</h3>
          <ExpiryHeatmap rows={expiries} locale={locale} currency={cur} propertyHref={propertyHref} />
        </div>
      )}

      <h2 id="collections">{t("overview.collection")}</h2>
      {!tracksPayments && <div className="notice warn">{t("overview.noPayments")}</div>}
      <div className="grid g3">
        <div className="kpis c1">
          <Kpi {...base} metricKey="collectionRate" value={k.collectionRate} previous={cmp((x) => x.collectionRate)} />
          <Kpi {...base} metricKey="dso" value={k.dso} previous={cmp((x) => x.dso)} unit={t("label.days")} />
          <Kpi {...base} metricKey="top10Concentration" value={k.top10Concentration} previous={cmp((x) => x.top10Concentration)} />
        </div>
        <section className="card">
          <header>
            <h3>
              {t("overview.arrears")} <Tip text={METRIC.arrears!.definition[locale]} />
            </h3>
            <span className="sub">{money(k.arrears.total, cur, locale, { compact: false })}</span>
          </header>
          <div className="aging" aria-hidden>
            {aging.map((a) => (
              <i key={a.key} style={{ width: `${k.arrears.total > 0 ? (a.v / k.arrears.total) * 100 : 0}%`, background: a.c }} />
            ))}
          </div>
          <table className="tbl">
            <tbody>
              {aging.map((a) => (
                <tr key={a.key}>
                  <td>
                    <span className="dot" style={{ background: a.c }} />
                    {a.key} {t("label.days")}
                  </td>
                  <td className="num">{money(a.v, cur, locale, { compact: false })}</td>
                  <td className="num muted">{k.arrears.total > 0 ? pct(a.v / k.arrears.total, locale, 0) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <header>
            <h3>{t("overview.tenants")}</h3>
            <span className="sub">{pct(k.top10Concentration, locale)}</span>
          </header>
          <div className="barlist">
            {dash.topTenants.map((x, i) => (
              <div className="row" key={x.key}>
                <span className="name">{propertyHref && !maskTenants ? <TenantLink id={x.key} name={x.label} /> : tenantName(x.label, i)}</span>
                <span className="num">{pct(x.pct, locale)}</span>
                <div className="track">
                  <i style={{ width: `${Math.min(100, (x.pct / (dash.topTenants[0]?.pct || 1)) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <h2 id="costs">{t("overview.costs")}</h2>
      <div className="grid g23">
        <div className="kpis">
          <Kpi {...base} metricKey="opexPerSqm" value={k.opexPerSqm} previous={cmp((x) => x.opexPerSqm)} unit={t("label.perYear")} />
          <Kpi {...base} metricKey="opexRatio" value={k.opexRatio} previous={cmp((x) => x.opexRatio)} />
          <Kpi {...base} metricKey="scRecovery" value={k.scRecovery} previous={cmp((x) => x.scRecovery)} />
        </div>
        <section className="card">
          <header>
            <h3>{t("overview.sectors")}</h3>
          </header>
          <div className="barlist">
            {dash.sectors.slice(0, 8).map((s) => (
              <div className="row" key={s.key}>
                <span className="name">{sectorLabel(locale, s.key)}</span>
                <span className="num">{pct(s.pct, locale)}</span>
                <div className="track"><i style={{ width: `${Math.max(1, s.pct * 100)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <h2 id="covenants">{t("overview.debt")}</h2>
      {dash.covenants.length === 0 && k.debt === 0 ? (
        <div className="notice muted">{t("label.none")}</div>
      ) : (
        <>
          <div className="kpis c3">
            <Kpi {...base} metricKey="ltv" value={k.ltv} previous={cmp((x) => x.ltv)} notes={[{ label: t("label.loan"), value: money(k.debt, cur, locale) }]} />
            <Kpi {...base} metricKey="dscr" value={k.dscr} previous={cmp((x) => x.dscr)} />
            <Kpi {...base} metricKey="icr" value={k.icr} previous={cmp((x) => x.icr)} />
          </div>
          <div className="grid g23" style={{ marginTop: 12 }}>
            <section className="card">
              <header>
                <h3>
                  {t("overview.covenants")} <Tip text={METRIC.covenantHeadroom!.definition[locale]} />
                </h3>
              </header>
              <div className="scroll">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{t("label.loan")}</th>
                      <th>Covenant</th>
                      <th className="num">{t("label.actual")}</th>
                      <th className="num">{t("label.threshold")}</th>
                      <th className="num">{t("label.headroom")}</th>
                      <th className="num">{t("label.cushion")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dash.covenants.map((c) => {
                      const f = (v: number | null) => (c.kind === "ltv" ? pct(v, locale) : v == null ? "–" : `${num(v, locale, 2)}x`);
                      const tone = c.headroom == null ? "" : c.headroom < 0 ? "neg" : c.headroom < 0.15 ? "warn" : "pos";
                      return (
                        <tr key={c.covenantId}>
                          <td>{c.loanName}</td>
                          <td>
                            {c.kind.toUpperCase()} {c.operator === "max" ? "≤" : "≥"}
                          </td>
                          <td className="num">{f(c.actual)}</td>
                          <td className="num">{f(c.threshold)}</td>
                          <td className={`num ${tone === "warn" ? "" : tone}`} style={tone === "warn" ? { color: "var(--warn)", fontWeight: 650 } : { fontWeight: 650 }}>
                            {pct(c.headroom, locale)}
                            {tone === "neg" && <span className="urgent">{locale === "ro" ? "încălcat" : "breached"}</span>}
                            {tone === "warn" && <span className="urgent warn">{locale === "ro" ? "aproape de limită" : "close to limit"}</span>}
                          </td>
                          <td className="num">{money(c.cushion, cur, locale)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="card">
              <header>
                <h3>{t("overview.maturity")}</h3>
              </header>
              <Chart locale={tag} currency={cur} height={190} spec={{ kind: "ladder", years: dash.maturityLadder.map((x) => x.year), principal: dash.maturityLadder.map((x) => Math.round(x.principal)), label: t("label.loan") }} />
            </section>
          </div>
        </>
      )}

      <h2>
        {t("overview.cashflow")} <Tip text={METRIC.forwardCashFlow!.definition[locale]} />
      </h2>
      <section className="card">
        <header>
          <span className="sub">{t("overview.cashflow.sub")}</span>
          <span className="sub">
            {t("label.net")}: <b style={{ color: "var(--ink)" }}>{money(cfTotal.net, cur, locale)}</b>
          </span>
        </header>
        <Chart
          locale={tag} currency={cur} height={230}
          spec={{
            kind: "cashflow", months: dash.cashFlow.map((c) => monthLabel(c.month, locale)), inflow: dash.cashFlow.map((c) => Math.round(c.rent + c.serviceCharge)),
            opex: dash.cashFlow.map((c) => Math.round(c.opex)), debt: dash.cashFlow.map((c) => Math.round(c.debtService)), capex: dash.cashFlow.map((c) => Math.round(c.capex)),
            net: dash.cashFlow.map((c) => Math.round(c.net)),
            labels: { inflow: `${t("label.rent")} + ${t("label.serviceCharge").toLowerCase()}`, opex: t("label.opex"), debt: t("label.debtService"), capex: t("label.capex"), net: t("label.net") },
          }}
        />
        <div className="scroll">
          <table className="tbl" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>{t("label.month")}</th>
                <th className="num">{t("label.rent")}</th>
                <th className="num">{t("label.serviceCharge")}</th>
                <th className="num">{t("label.opex")}</th>
                <th className="num">{t("label.debtService")}</th>
                <th className="num">{t("label.capex")}</th>
                <th className="num">{t("label.net")}</th>
              </tr>
            </thead>
            <tbody>
              {dash.cashFlow.map((c) => (
                <tr key={c.month}>
                  <td>{monthLabel(c.month, locale)}</td>
                  <td className="num">{num(c.rent, locale)}</td>
                  <td className="num">{num(c.serviceCharge, locale)}</td>
                  <td className="num">{out(c.opex)}</td>
                  <td className="num">{out(c.debtService)}</td>
                  <td className="num">{out(c.capex)}</td>
                  <td className={`num ${c.net < 0 ? "neg" : ""}`}>{num(c.net, locale)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{t("label.total")}</td>
                <td className="num">{num(cfTotal.rent, locale)}</td>
                <td className="num">{num(cfTotal.sc, locale)}</td>
                <td className="num">{out(cfTotal.opex)}</td>
                <td className="num">{out(cfTotal.debt)}</td>
                <td className="num">{out(cfTotal.capex)}</td>
                <td className="num">{num(cfTotal.net, locale)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <h2 id="properties">{t("overview.properties")}</h2>
      <section className="card">
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>{t("col.property")}</th>
                <th>{t("col.type")}</th>
                <th className="num">{t("col.value")}</th>
                <th className="num">{t("col.occupancy")}</th>
                <th className="num">{t("col.passingRent")}</th>
                <th className="num">{t("col.noi")}</th>
                <th className="num">{t("col.netYield")}</th>
                <th className="num">{t("col.wault")}</th>
                <th className="num">{t("col.arrears")}</th>
              </tr>
            </thead>
            <tbody>
              {dash.properties.map((x) => (
                <tr key={x.id}>
                  <td>
                    {propertyHref ? (
                      <Link className="link" href={propertyHref(x.id)}>
                        {x.name}
                      </Link>
                    ) : (
                      x.name
                    )}
                  </td>
                  <td className="muted">{typeLabel(locale, x.type)}</td>
                  <td className="num">{money(x.kpis.gav, cur, locale)}</td>
                  <td className="num">{pct(x.kpis.occPhysical, locale)}</td>
                  <td className="num">{money(x.kpis.passingRent || null, cur, locale)}</td>
                  <td className="num">{money(x.kpis.noiTtm || null, cur, locale)}</td>
                  <td className="num">{pct(x.kpis.netYield, locale, 2)}</td>
                  <td className="num">{x.kpis.waultExpiry == null ? "–" : num(x.kpis.waultExpiry, locale, 1)}</td>
                  {(() => {
                    const lvl = risk?.find((r) => r.id === x.id)?.cells.find((c) => c.key === "arrears")?.level;
                    return (
                      <td className={`num ${lvl === "bad" ? "neg" : ""}`}>
                        {money(x.kpis.arrears.total || null, cur, locale, { compact: false })}
                        {lvl === "bad" && <span className="urgent">{locale === "ro" ? "acționează" : "act now"}</span>}
                        {lvl === "warn" && <span className="urgent warn">{locale === "ro" ? "atenție" : "watch"}</span>}
                      </td>
                    );
                  })()}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{t("label.portfolio")}</td>
                <td />
                <td className="num">{money(k.gav, cur, locale)}</td>
                <td className="num">{pct(k.occPhysical, locale)}</td>
                <td className="num">{money(k.passingRent, cur, locale)}</td>
                <td className="num">{money(k.noiTtm, cur, locale)}</td>
                <td className="num">{pct(k.netYield, locale, 2)}</td>
                <td className="num">{k.waultExpiry == null ? "–" : num(k.waultExpiry, locale, 1)}</td>
                <td className="num">{money(k.arrears.total, cur, locale, { compact: false })}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </>
  );
}
