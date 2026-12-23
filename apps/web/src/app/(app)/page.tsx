import { dataChecks, dataCompleteness, expiryMatrix, riskMatrix, today } from "@trackr/domain";
import { GettingStarted } from "@/components/getting-started";
import { PeriodBar } from "@/components/period-bar";
import { PortfolioView } from "@/components/portfolio-view";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset, getRuleConfigs } from "@/lib/data";
import { date } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { loadTodo } from "@/lib/todo";
import { VisitMark } from "@/components/visit-mark";
import { changesSince } from "@/lib/changes";
import { sayer } from "@/lib/i18n";
import Link from "next/link";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const period = readPeriod(await searchParams);
  const [ds, dash, prev, configs] = await Promise.all([
    getDataset(ctx.orgId, ctx.userId, period.asOf),
    getDashboard(ctx.orgId, ctx.userId, period.asOf),
    period.compareDate ? getDashboard(ctx.orgId, ctx.userId, period.compareDate) : null,
    getRuleConfigs(ctx.orgId, ctx.userId),
  ]);
  const { groups } = await loadTodo(ctx, ds, dash, configs);
  const checks = dataChecks(ds);
  const isToday = period.asOf === today();
  const ch = isToday && ds.properties.length > 0 ? await changesSince(ctx) : null;
  const say = sayer(ctx.locale);
  const qs = `asOf=${period.asOf}&compare=${period.compare}`;

  return (
    <>
      <div className="top">
        <h1>{t("overview.title")}</h1>
        <div className="grow" />
        <PeriodBar period={period} locale={ctx.locale} action="/" excelHref={`/api/export/portfolio?${qs}`} org={ctx.orgName} sheet={t("overview.title")} />
      </div>
      <div className="print-only muted">
        {ctx.orgName} · {t("period.asOf")} {date(period.asOf, ctx.locale)}
      </div>
      <GettingStarted ctx={ctx} />
      <VisitMark />
      <PortfolioView
        part="home"
        asOf={isToday ? null : period.asOf}
        changes={ch && ch.list.length > 0 ? (
          <section className="changes" aria-label={say("What changed", "Ce s-a schimbat")}>
            <h2>{ch.first ? say("In the last 7 days", "În ultimele 7 zile") : say(`Since your last visit, ${ch.since}`, `De la ultima vizită, ${ch.since}`)}</h2>
            <ul>{ch.list.map((c) => <li key={c.key} className={c.tone}><Link href={c.href}>{c.text}</Link></li>)}</ul>
          </section>
        ) : null}
        dash={dash}
        tracksPayments={ds.tracksPayments}
        prev={prev}
        compareLabel={period.compareDate ? `vs ${date(period.compareDate, ctx.locale)}` : ""}
        locale={ctx.locale}
        propertyHref={(id) => `/properties/${id}?${qs}`}
        insightsHref={`/insights?asOf=${period.asOf}`}
        brief={{
          when: `${t("period.asOf")} ${date(period.asOf, ctx.locale)}`,
          groups,
          checks: ctx.canWrite ? { list: checks, ...dataCompleteness(ds, checks) } : undefined,
        }}
        risk={riskMatrix(ds, dash)}
        expiries={expiryMatrix(ds, dash)}
      />
    </>
  );
}
