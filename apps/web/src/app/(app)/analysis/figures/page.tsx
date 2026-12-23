import { liquidityForecast } from "@trackr/domain";
import Link from "next/link";
import { PeriodBar } from "@/components/period-bar";
import { PortfolioView } from "@/components/portfolio-view";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { date } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { getRiskSettings } from "@/lib/risk-store";

/** Every portfolio figure with its definition: yields, leasing, collections, costs, loans and cash. */
export default async function FiguresPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const say = sayer(ctx.locale);
  const period = readPeriod(await searchParams);
  const [ds, dash, prev, settings] = await Promise.all([
    getDataset(ctx.orgId, ctx.userId, period.asOf), getDashboard(ctx.orgId, ctx.userId, period.asOf),
    period.compareDate ? getDashboard(ctx.orgId, ctx.userId, period.compareDate) : null, getRiskSettings(ctx),
  ]);
  const liq = ds.properties.length ? liquidityForecast(ds, undefined, { openingCash: 0, minimumCash: 0, months: 12, refinance: true, collectionStress: 0, rateRise: 0 }, settings) : null;
  const qs = `asOf=${period.asOf}&compare=${period.compare}`;
  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/analysis">{say("Analysis", "Analiză")}</Link> /</div>
          <h1>{say("All figures", "Toate cifrele")}</h1>
        </div>
        <div className="grow" />
        <PeriodBar period={period} locale={ctx.locale} action="/analysis/figures" excelHref={`/api/export/portfolio?${qs}`} />
      </div>
      <PortfolioView
        part="figures" dash={dash} tracksPayments={ds.tracksPayments} prev={prev} locale={ctx.locale}
        compareLabel={period.compareDate ? `vs ${date(period.compareDate, ctx.locale)}` : ""}
        propertyHref={(id) => `/properties/${id}?${qs}`} expectedCash={liq ? liq.months.reduce((a, m) => a + m.net, 0) : null}
      />
    </>
  );
}
