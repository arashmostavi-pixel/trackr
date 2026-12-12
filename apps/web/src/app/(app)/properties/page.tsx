import { riskMatrix } from "@trackr/domain";
import Link from "next/link";
import { PeriodBar } from "@/components/period-bar";
import { PropertyMap } from "@/components/property-map";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { money, num, pct } from "@/lib/format";
import { sayer, tr, typeLabel } from "@/lib/i18n";
import { mapLabels, MapLegendText, mapPoints } from "@/lib/map-points";
import { loadPlaces, mapStyleUrl } from "@/lib/places";

export default async function PropertiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const say = sayer(ctx.locale);
  const period = readPeriod(await searchParams);
  const [ds, dash, places] = await Promise.all([getDataset(ctx.orgId, ctx.userId, period.asOf), getDashboard(ctx.orgId, ctx.userId, period.asOf), loadPlaces(ctx)]);
  const cur = dash.currency;
  const qs = `asOf=${period.asOf}&compare=${period.compare}`;
  const href = (id: string) => `/properties/${id}?${qs}`;
  const risk = riskMatrix(ds, dash);
  const points = mapPoints(places, dash, risk, ctx.locale, href);
  const placeById = new Map(places.map((p) => [p.id, p]));
  const unplaced = dash.properties.filter((p) => !placeById.get(p.id)?.place);
  const legend = MapLegendText(ctx.locale);
  const state = (id: string) => {
    const r = risk.find((x) => x.id === id);
    return !r ? null : r.bad > 0 ? "bad" : r.warn > 0 ? "warn" : "good";
  };
  return (
    <>
      <div className="top">
        <h1>{t("nav.properties")}</h1>
        <div className="grow" />
        <PeriodBar period={period} locale={ctx.locale} action="/properties" excelHref={`/api/export/portfolio?${qs}`} org={ctx.orgName} sheet={t("nav.properties")} />
      </div>
      {dash.properties.length === 0 ? (
        <div className="notice">{t("overview.empty")}</div>
      ) : (
        <>
          <section className="card map-sheet" style={{ marginTop: 14 }}>
            <PropertyMap points={points} height={400} streets={mapStyleUrl()} labels={mapLabels(ctx.locale)} />
            <div className="legend" style={{ marginTop: 10 }}>
              <span><span className="map-pin good key" />{legend.good}</span>
              <span><span className="map-pin warn key">!</span>{legend.warn}</span>
              <span><span className="map-pin bad key">!</span>{legend.bad}</span>
              <span><span className="map-pin none key" />{legend.none}</span>
              {points.some((p) => p.approximate) && <span><span className="map-pin none approx key" />{legend.approx}</span>}
            </div>
            {unplaced.length > 0 && (
              <p className="muted small" style={{ margin: "8px 0 0" }}>
                {say("Not on the map yet:", "Încă nu sunt pe hartă:")}{" "}
                {unplaced.map((p, i) => (
                  <span key={p.id}>{i > 0 && ", "}{ctx.canWrite ? <Link className="link" href={`/properties/${p.id}/edit#location`}>{p.name}</Link> : p.name}</span>
                ))}
              </p>
            )}
          </section>

          <div className="bar" style={{ marginTop: 22, justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>{say("All properties", "Toate proprietățile")}</h2>
            {ctx.canWrite && <Link className="btn noprint" href="/data/property/new">{t("action.new")}</Link>}
          </div>
          <section className="card" style={{ marginTop: 10 }}>
            <div className="scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{say("Property", "Proprietate")}</th>
                    <th className="num">{t("col.value")}</th>
                    <th className="num">{t("col.occupancy")}</th>
                    <th className="num">{say("Rent a year", "Chirie pe an")}</th>
                    <th className="num">{t("col.netYield")}</th>
                    <th className="num">{t("col.wault")}</th>
                    <th className="num">{t("col.arrears")}</th>
                    <th>{say("State", "Stare")}</th>
                  </tr>
                </thead>
                <tbody>
                  {dash.properties.map((p) => {
                    const pl = placeById.get(p.id);
                    const s = state(p.id);
                    const rental = s != null;
                    return (
                      <tr key={p.id}>
                        <td>
                          <Link href={href(p.id)} className="prop-cell">
                            {pl?.coverId ? <img src={`/api/files/${pl.coverId}`} alt="" loading="lazy" /> : <span className="ph" aria-hidden="true" />}
                            <span><b>{p.name}</b><small>{[typeLabel(ctx.locale, p.type), pl?.city].filter(Boolean).join(", ")}</small></span>
                          </Link>
                        </td>
                        <td className="num">{money(p.kpis.gav, cur, ctx.locale)}</td>
                        <td className="num">{rental ? pct(p.kpis.occPhysical, ctx.locale) : "–"}</td>
                        <td className="num">{rental ? money(p.kpis.passingRent || null, cur, ctx.locale) : "–"}</td>
                        <td className="num">{rental ? pct(p.kpis.netYield, ctx.locale, 2) : "–"}</td>
                        <td className="num">{p.kpis.waultExpiry == null ? "–" : num(p.kpis.waultExpiry, ctx.locale, 1)}</td>
                        <td className={`num ${p.kpis.arrears.total > 0 ? "neg" : ""}`}>{money(p.kpis.arrears.total || null, cur, ctx.locale, { compact: false })}</td>
                        <td>{s ? <span className={`badge ${s}`}>{legend[s]}</span> : <span className="muted">–</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
