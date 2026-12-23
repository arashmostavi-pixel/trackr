import { computeKpis, covenantViews, type Dataset, type Kpis, METRIC, pnlSeries, unitViews, type UnitView } from "@trackr/domain";
import Link from "next/link";
import { TenantLink } from "@/components/tenant-link";
import { date, money, monthLabel, num, pct } from "@/lib/format";
import { type Key, type Locale, tr } from "@/lib/i18n";
import { Chart } from "./chart";
import { Kpi } from "./kpi";
import { leaseNumber } from "@/lib/leasing";
import { STAGES } from "./risk-view";

export interface PropertyViewProps {
  ds: Dataset;
  prevDs: Dataset | null;
  propertyId: string;
  portfolio: Kpis;
  compareLabel: string;
  locale: Locale;
  /** Link for a unit on the stacking plan; null for shared read-only views. */
  unitHref: ((unitId: string) => string) | null;
  selectedUnit?: string;
  highlight?: { lease?: string; tenant?: string };
  maskTenants?: boolean;
  /** Off for property-scoped share links, which must not reveal portfolio figures. */
  showBenchmark?: boolean;
  /** Edit forms for the selected unit and its lease, for members who can edit. */
  unitTools?: React.ReactNode;
}

const isLand = (t: string) => t === "development" || t === "land";
const STATUSES: UnitView["status"][] = ["let", "expiring", "under_rented", "arrears", "vacant"];

export function PropertyView({ ds, prevDs, propertyId, portfolio, compareLabel, locale, unitHref, selectedUnit, highlight, maskTenants, showBenchmark = true, unitTools }: PropertyViewProps) {
  const t = tr(locale);
  const cur = ds.currency;
  const tag = locale === "ro" ? "ro-RO" : "en-GB";
  const ids = new Set([propertyId]);
  const property = ds.properties.find((p) => p.id === propertyId)!;
  const k = computeKpis(ds, ids);
  const before = prevDs?.properties.some((x) => x.id === propertyId) ? computeKpis(prevDs, ids) : null;
  // A building added since then has no history: comparing with an empty or half-filled record would invent a change.
  const p = before && (isLand(property.type) || (before.lettableGla >= k.lettableGla * 0.9 && before.passingRent > 0)) ? before : null;
  const units = unitViews(ds, ids);
  const pnl = pnlSeries(ds, ids);
  const covenants = covenantViews(ds, ids);
  const base = { locale, currency: cur, compareLabel };
  const cmp = (f: (x: Kpis) => number | null) => (p ? f(p) : undefined);
  const bench = (v: string) => (showBenchmark ? [{ label: t("label.portfolio"), value: v }] : undefined);
  const masked = new Map<string, string>();
  const tenant = (name: string) => {
    if (!maskTenants) return name;
    if (!masked.has(name)) masked.set(name, `${t("col.tenant")} ${masked.size + 1}`);
    return masked.get(name)!;
  };
  const isDev = property.type === "development" || property.type === "land";
  const budgetVar = k.noiBudgetTtm ? (k.noiTtm - k.noiBudgetTtm) / Math.abs(k.noiBudgetTtm) : null;

  const floors = new Map<string, { label: string; level: number; units: UnitView[] }>();
  for (const u of units) {
    const f = floors.get(u.floorId) ?? { label: u.floorLabel, level: u.floorLevel, units: [] };
    f.units.push(u);
    floors.set(u.floorId, f);
  }
  const floorList = [...floors.values()].sort((a, b) => b.level - a.level);
  const sel = units.find((u) => u.id === selectedUnit);
  const counts = new Map<string, number>();
  for (const u of units) counts.set(u.status, (counts.get(u.status) ?? 0) + 1);

  return (
    <>
      {isDev && <div className="notice">{t("property.development")}</div>}
      <div className="kpis kpis-head" style={{ marginTop: 12 }} id="figures">
        <Kpi {...base} emphasis metricKey="gav" value={k.gav} previous={cmp((x) => x.gav)} notes={property.valueDate ? [{ label: date(property.valueDate, locale), value: "" }] : property.valueIsFallback ? [{ label: t("label.fallbackValue"), value: "" }] : undefined} />
        {!isDev && (
          <>
            <Kpi {...base} emphasis metricKey="passingRent" value={k.passingRent} previous={cmp((x) => x.passingRent)} notes={[{ label: "ERV", value: money(k.erv, cur, locale) }]} />
            <Kpi {...base} emphasis metricKey="occPhysical" value={k.occPhysical} previous={cmp((x) => x.occPhysical)} notes={bench(pct(portfolio.occPhysical, locale))} />
            <Kpi {...base} emphasis metricKey="arrears" value={k.arrears.total} previous={cmp((x) => x.arrears.total)} notes={[{ label: "90+", value: money(k.arrears.d90plus, cur, locale, { compact: false }) }]} />
          </>
        )}
      </div>
      <div className="kpis" style={{ marginTop: 12 }}>
        {!isDev && (
          <>
            <Kpi
              {...base} metricKey="noiTtm" value={k.noiTtm} previous={cmp((x) => x.noiTtm)}
              notes={budgetVar == null ? undefined : [{ label: t("label.vsBudget"), value: `${budgetVar > 0 ? "+" : ""}${num(budgetVar * 100, locale, 1)}%`, tone: budgetVar >= 0 ? "good" : "bad" }]}
            />
            <Kpi {...base} metricKey="netYield" value={k.netYield} previous={cmp((x) => x.netYield)} notes={bench(pct(portfolio.netYield, locale))} />
            <Kpi {...base} metricKey="occEconomic" value={k.occEconomic} previous={cmp((x) => x.occEconomic)} notes={bench(pct(portfolio.occEconomic, locale))} />
            <Kpi {...base} metricKey="vacancyCostMonth" value={k.vacancyCostMonth} previous={cmp((x) => x.vacancyCostMonth)} />
            <Kpi {...base} metricKey="underRented" value={k.underRented} unit={t("label.perYear")} notes={[{ label: METRIC.overRented!.name[locale], value: money(k.overRented, cur, locale) }]} />
            <Kpi {...base} metricKey="waultExpiry" value={k.waultExpiry} previous={cmp((x) => x.waultExpiry)} unit={t("label.years")} notes={bench(num(portfolio.waultExpiry, locale, 1))} />
            <Kpi {...base} metricKey="waultBreak" value={k.waultBreak} previous={cmp((x) => x.waultBreak)} unit={t("label.years")} />
            <Kpi {...base} metricKey="collectionRate" value={k.collectionRate} previous={cmp((x) => x.collectionRate)} notes={bench(pct(portfolio.collectionRate, locale))} />
            <Kpi {...base} metricKey="opexPerSqm" value={k.opexPerSqm} previous={cmp((x) => x.opexPerSqm)} unit={t("label.perYear")} notes={bench(money(portfolio.opexPerSqm, cur, locale, { compact: false, digits: 1 }))} />
            <Kpi {...base} metricKey="opexRatio" value={k.opexRatio} previous={cmp((x) => x.opexRatio)} notes={bench(pct(portfolio.opexRatio, locale))} />
            <Kpi {...base} metricKey="scRecovery" value={k.scRecovery} previous={cmp((x) => x.scRecovery)} notes={bench(pct(portfolio.scRecovery, locale))} />
            <Kpi {...base} metricKey="yieldOnCost" value={k.yieldOnCost} previous={cmp((x) => x.yieldOnCost)} notes={bench(pct(portfolio.yieldOnCost, locale))} />
          </>
        )}
        {k.ltv != null && <Kpi {...base} metricKey="ltv" value={k.ltv} previous={cmp((x) => x.ltv)} notes={[{ label: t("label.loan"), value: money(k.debt, cur, locale) }]} />}
        {k.dscr != null && <Kpi {...base} metricKey="dscr" value={k.dscr} previous={cmp((x) => x.dscr)} />}
      </div>

      {units.length > 0 && (
        <>
          <h2 id="plan">{t("property.stacking")}</h2>
          <section className="card">
            <div className="legend" style={{ marginBottom: 10 }}>
              {STATUSES.map((s) => (
                <span key={s}>
                  <span className={`dot u ${s}`} style={{ borderRadius: 2 }} />
                  {t(`status.${s}` as Key)} <b>{counts.get(s) ?? 0}</b>
                </span>
              ))}
            </div>
            <div className="stack">
              {floorList.map((f) => (
                <div className="floor" key={`${f.level}-${f.label}`}>
                  <div className="flab">{f.label}</div>
                  <div className="units">
                    {f.units.map((u) => {
                      const title = `${u.code} · ${num(u.gla, locale)} ${locale === "ro" ? "mp" : "sqm"} · ${u.lease ? `${tenant(u.lease.tenantName)} · ${money(u.lease.passingRent, cur, locale, { compact: false })}${t("label.perMonth")} · ${date(u.lease.end, locale)}` : t("status.vacant")}`;
                      const inner = (
                        <>
                          <b>{u.code}</b>
                          <span>{u.lease ? tenant(u.lease.tenantName) : t("status.vacant")}</span>
                        </>
                      );
                      const cls = `u ${u.status}${u.id === selectedUnit ? " on" : ""}`;
                      return unitHref ? (
                        <Link key={u.id} href={unitHref(u.id)} className={cls} style={{ flexGrow: Math.max(1, u.gla) }} title={title} scroll={false}>
                          {inner}
                        </Link>
                      ) : (
                        <div key={u.id} className={cls} style={{ flexGrow: Math.max(1, u.gla) }} title={title}>
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {sel && (
            <section className="card" style={{ marginTop: 12 }} id="unit">
              <header>
                <h3>
                  {t("col.unit")} {sel.code} · {sel.floorLabel} <span className={`badge ${sel.status}`}>{t(`status.${sel.status}` as Key)}</span>
                </h3>
                <span className="sub">
                  {num(sel.gla, locale, 1)} {locale === "ro" ? "mp" : "sqm"} · {sel.useType}
                </span>
              </header>
              {sel.lease ? (
                <table className="tbl">
                  <tbody>
                    <tr>
                      <td className="muted">{t("col.tenant")}</td>
                      <td>{unitHref && !maskTenants ? <TenantLink id={sel.lease.tenantId} name={sel.lease.tenantName} /> : tenant(sel.lease.tenantName)}</td>
                      <td className="muted">{t("property.lease")}</td>
                      <td>
                        {[leaseNumber(sel.lease.reference), sel.lease.leaseType === "residential" ? (locale === "ro" ? "rezidențial" : "residential") : locale === "ro" ? "comercial" : "commercial"].filter(Boolean).join(", ")}
                      </td>
                    </tr>
                    <tr>
                      <td className="muted">{t("col.rentMonth")}</td>
                      <td>
                        {money(sel.lease.passingRent, cur, locale, { compact: false })}
                        {sel.lease.contractedRent !== sel.lease.passingRent && <span className="muted"> ({money(sel.lease.contractedRent, cur, locale, { compact: false })} contracted)</span>}
                      </td>
                      <td className="muted">{t("label.serviceCharge")}</td>
                      <td>{money(sel.lease.serviceCharge, cur, locale, { compact: false })}</td>
                    </tr>
                    <tr>
                      <td className="muted">{t("col.rentSqm")}</td>
                      <td>
                        {money(sel.rentPerSqm, cur, locale, { compact: false, digits: 2 })} <span className="muted">· ERV {money(sel.ervPerSqm, cur, locale, { compact: false, digits: 2 })}</span>{" "}
                        {sel.ervGapPct != null && <b className={sel.ervGapPct < -0.15 ? "neg" : ""}>{pct(sel.ervGapPct, locale, 0)}</b>}{sel.ervGapPct != null && sel.ervGapPct < -0.15 && <span className="urgent warn">{locale === "ro" ? "sub piață" : "below market"}</span>}
                      </td>
                      <td className="muted">{t("col.arrears")}</td>
                      <td className={sel.arrears > 0 ? "neg" : ""}>{money(sel.arrears, cur, locale, { compact: false })}{sel.arrears > 0 && <span className="urgent">{locale === "ro" ? "restant" : "overdue"}</span>}</td>
                    </tr>
                    <tr>
                      <td className="muted">{t("col.leaseEnd")}</td>
                      <td>
                        {date(sel.lease.start, locale)} → {date(sel.lease.end, locale)}
                        {sel.lease.breakDate && <span className="muted">, break {date(sel.lease.breakDate, locale)}</span>}
                      </td>
                      <td className="muted">{locale === "ro" ? "Reînnoire" : "Renewal"}</td>
                      <td>{STAGES.find((x) => x.key === (sel.lease!.renewalStage ?? "none"))?.[locale] ?? "–"}</td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  {t("status.vacant")}
                  {sel.vacantSince && ` · ${date(sel.vacantSince, locale)} (${num(sel.vacantDays, locale)} ${t("label.days")})`} · ERV {money((sel.ervPerSqm ?? 0) * sel.gla, cur, locale, { compact: false })}
                  {t("label.perMonth")}
                </p>
              )}
              {unitTools}
            </section>
          )}

          <h2 id="units">{t("property.units")}</h2>
          <section className="card">
            <div className="scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t("col.unit")}</th>
                    <th>{t("col.floor")}</th>
                    <th>{t("col.tenant")}</th>
                    <th className="num">{t("col.area")}</th>
                    <th className="num">{t("col.rentMonth")}</th>
                    <th className="num">{t("col.rentSqm")}</th>
                    <th className="num">{t("col.ervSqm")}</th>
                    <th className="num">{t("col.gap")}</th>
                    <th>{t("col.leaseEnd")}</th>
                    <th className="num">{t("col.arrears")}</th>
                    <th>{t("col.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {units.map((u) => {
                    const hit = u.id === selectedUnit || (!!highlight?.lease && u.lease?.leaseId === highlight.lease) || (!!highlight?.tenant && u.lease?.tenantId === highlight.tenant);
                    return (
                      <tr key={u.id} className={hit ? "sel" : undefined}>
                        <td>
                          {unitHref ? (
                            <Link className="link" href={unitHref(u.id)} scroll={false}>
                              {u.code}
                            </Link>
                          ) : (
                            u.code
                          )}
                        </td>
                        <td className="muted">{u.floorLabel}</td>
                        <td>{u.lease ? unitHref && !maskTenants ? <TenantLink id={u.lease.tenantId} name={u.lease.tenantName} /> : tenant(u.lease.tenantName) : <span className="muted">–</span>}</td>
                        <td className="num">{num(u.gla, locale, 1)}</td>
                        <td className="num">{u.lease ? money(u.lease.passingRent, cur, locale, { compact: false }) : "–"}</td>
                        <td className="num">{u.rentPerSqm == null ? "–" : num(u.rentPerSqm, locale, 2)}</td>
                        <td className="num">{u.ervPerSqm == null ? "–" : num(u.ervPerSqm, locale, 2)}</td>
                        <td className={`num ${u.ervGapPct != null && u.ervGapPct < -0.15 ? "neg" : ""}`}>{u.ervGapPct == null ? "–" : pct(u.ervGapPct, locale, 0)}{u.ervGapPct != null && u.ervGapPct < -0.15 && <span className="urgent warn">{locale === "ro" ? "mică" : "low"}</span>}</td>
                        <td>{u.lease ? date(u.lease.end, locale) : u.vacantSince ? <span className="muted">{num(u.vacantDays, locale)} {t("label.days")}</span> : "–"}</td>
                        <td className={`num ${u.arrears > 0 ? "neg" : ""}`}>{u.arrears > 0 ? <>{money(u.arrears, cur, locale, { compact: false })}<span className="urgent">{locale === "ro" ? "restant" : "overdue"}</span></> : "–"}</td>
                        <td>
                          <span className={`badge ${u.status}`}>{t(`status.${u.status}` as Key)}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {!isDev && (
        <>
          <h2 id="income">{t("property.pnl")}</h2>
          <section className="card">
            <Chart
              locale={tag} currency={cur} height={250}
              spec={{
                kind: "pnl", months: pnl.map((x) => monthLabel(x.month, locale)), noi: pnl.map((x) => Math.round(x.noi)), budget: pnl.map((x) => (x.budgetNoi == null ? null : Math.round(x.budgetNoi))),
                rent: pnl.map((x) => Math.round(x.rent + x.serviceCharge + x.otherIncome)), opex: pnl.map((x) => Math.round(x.opex)),
                labels: { noi: t("label.noi"), budget: `${t("label.noi")} ${t("label.budget").toLowerCase()}`, rent: `${t("label.rent")} + ${t("label.serviceCharge").toLowerCase()}`, opex: t("label.opex") },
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
                    <th className="num">{t("label.noi")}</th>
                    <th className="num">{t("label.budget")}</th>
                  </tr>
                </thead>
                <tbody>
                  {pnl.slice(-12).map((x) => (
                    <tr key={x.month}>
                      <td>{monthLabel(x.month, locale)}</td>
                      <td className="num">{num(x.rent, locale)}</td>
                      <td className="num">{num(x.serviceCharge, locale)}</td>
                      <td className="num">{num(-x.opex, locale)}</td>
                      <td className="num">{num(x.noi, locale)}</td>
                      <td className="num muted">{x.budgetNoi == null ? "–" : num(x.budgetNoi, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {covenants.length > 0 && (
        <>
          <h2 id="loans">{t("overview.covenants")}</h2>
          <section className="card">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t("label.loan")}</th>
                  <th>Covenant</th>
                  <th className="num">{t("label.actual")}</th>
                  <th className="num">{t("label.threshold")}</th>
                  <th className="num">{t("label.headroom")}</th>
                </tr>
              </thead>
              <tbody>
                {covenants.map((c) => {
                  const f = (v: number | null) => (c.kind === "ltv" ? pct(v, locale) : v == null ? "–" : `${num(v, locale, 2)}x`);
                  return (
                    <tr key={c.covenantId}>
                      <td>{c.loanName}</td>
                      <td>{c.kind.toUpperCase()}</td>
                      <td className="num">{f(c.actual)}</td>
                      <td className="num">{f(c.threshold)}</td>
                      <td className={`num ${c.headroom != null && c.headroom < 0 ? "neg" : ""}`}>{pct(c.headroom, locale)}{c.headroom != null && c.headroom < 0 && <span className="urgent">{locale === "ro" ? "încălcat" : "breached"}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
