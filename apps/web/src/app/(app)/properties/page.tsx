import { riskMatrix } from "@trackr/domain";
import Link from "next/link";
import { PeriodBar } from "@/components/period-bar";
import { PropertiesTable } from "@/components/properties-table";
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
  // Late rent is flagged by the same published rule as the risk table (over 30 days, share of a year's rent).
  const lateFlag = (id: string): { neg?: boolean; flag?: "bad" | "warn" } => {
    const lvl = risk.find((r) => r.id === id)?.cells.find((c) => c.key === "arrears")?.level;
    return lvl === "bad" ? { neg: true, flag: "bad" } : lvl === "warn" ? { flag: "warn" } : {};
  };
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
              <span><span className="map-pin warn key" />{legend.warn}</span>
              <span><span className="map-pin bad key" />{legend.bad}</span>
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

          <div className="bar split" style={{ marginTop: 22 }}>
            <h2 style={{ margin: 0 }}>{say("All properties", "Toate proprietățile")}</h2>
            {ctx.canWrite && <Link className="btn noprint" href="/data/property/new">{t("action.new")}</Link>}
          </div>
          <PropertiesTable
            rows={dash.properties.map((p) => {
              const pl = placeById.get(p.id);
              const s = state(p.id);
              const rental = s != null;
              const k = p.kpis;
              return {
                id: p.id, href: href(p.id), name: p.name, type: p.type, typeLabel: typeLabel(ctx.locale, p.type), city: pl?.city ?? "",
                photo: pl?.coverId ? `/api/files/${pl.coverId}` : null, state: s,
                cols: [
                  { text: money(k.gav, cur, ctx.locale), sort: k.gav },
                  { text: rental ? pct(k.occPhysical, ctx.locale) : "–", sort: rental ? k.occPhysical : null },
                  { text: rental ? money(k.passingRent || null, cur, ctx.locale) : "–", sort: rental ? k.passingRent : null },
                  { text: rental ? pct(k.netYield, ctx.locale, 2) : "–", sort: rental ? k.netYield : null },
                  { text: k.waultExpiry == null ? "–" : num(k.waultExpiry, ctx.locale, 1), sort: k.waultExpiry },
                  { text: money(k.arrears.total || null, cur, ctx.locale, { compact: false }), sort: k.arrears.total || null, ...lateFlag(p.id) },
                ],
              };
            })}
            labels={{
              property: say("Property", "Proprietate"), state: say("State", "Stare"),
              cols: [t("col.value"), t("col.occupancy"), say("Rent a year", "Chirie pe an"), t("col.netYield"), t("col.wault"), t("col.arrears")],
              filter: say("Filter by name or city", "Filtrează după nume sau oraș"), allTypes: say("All types", "Toate tipurile"), allCities: say("All cities", "Toate orașele"), allStates: say("Any state", "Orice stare"),
              states: { good: legend.good, warn: legend.warn, bad: legend.bad },
              count: say("{n} of {total} shown", "{n} din {total} afișate"),
              none: say("No property matches these filters.", "Nicio proprietate nu corespunde filtrelor."), clear: say("Clear filters", "Șterge filtrele"),
              sortBy: say("Sort by {col}", "Sortează după {col}"),
              high: say("act now", "acționează"),
              watch: say("watch", "atenție"),
            }}
          />
        </>
      )}
    </>
  );
}
