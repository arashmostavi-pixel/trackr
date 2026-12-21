import { RowLink } from "@/components/row-link";
import { type FindingGroup, groupFindings, RULES, type Urgency, urgencyCounts } from "@trackr/domain";
import Link from "next/link";
import { groupTitle, URGENCY_LABEL } from "@/components/brief";
import { PrintButton } from "@/components/client-bits";
import { Fig } from "@/components/kpi";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset, getRuleConfigs } from "@/lib/data";
import { describeFinding, findingHref } from "@/lib/findings";
import { date, money } from "@/lib/format";
import { sayer, tr } from "@/lib/i18n";
import { findingKey, loadTodo, type TrackedFinding } from "@/lib/todo";
import { setFindingStatusAction } from "./actions";

const BANDS: Urgency[] = ["now", "soon", "later"];
const VISIBLE_ITEMS = 3;

/**
 * Recommendations as a to-do list. Findings of one rule on one property are one group (one
 * decision); groups sit in three bands by deadline, and each band is sorted by money a year.
 * Research on alert fatigue is consistent on this: fewer, ranked, bundled items get acted on;
 * a long flat list gets ignored.
 */
export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  const period = readPeriod(sp);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const band = BANDS.find((b) => b === one("band")) ?? null;
  const kind = one("kind") === "risk" || one("kind") === "opportunity" ? (one("kind") as "risk" | "opportunity") : null;
  const showDismissed = one("dismissed") === "1";
  const only = /^[0-9a-f-]{36}$/i.test(one("property")) ? one("property") : null;
  const [ds, dash, configs] = await Promise.all([
    getDataset(ctx.orgId, ctx.userId, period.asOf),
    getDashboard(ctx.orgId, ctx.userId, period.asOf),
    getRuleConfigs(ctx.orgId, ctx.userId),
  ]);
  const cur = dash.currency;
  const { all } = await loadTodo(ctx, ds, dash, configs);
  const tracked = new Map(all.map((x) => [findingKey(x.f), x]));
  const pool = all.filter((x) => (showDismissed ? x.status === "dismissed" : x.status !== "dismissed") && (!only || x.f.propertyId === only));
  const groupsAll = groupFindings(pool.map((x) => x.f), ds.asOf);
  const counts = urgencyCounts(groupsAll);
  const groups = groupsAll.filter((g) => (!band || g.urgency === band) && (!kind || g.impactClass === kind));
  const dismissedCount = all.filter((x) => x.status === "dismissed").length;
  const propertyName = new Map(ds.properties.map((p) => [p.id, p.name]));

  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const cur0 = { band: band ?? "", kind: kind ?? "", dismissed: showDismissed ? "1" : "", property: only ?? "", ...patch };
    for (const [k, v] of Object.entries(cur0)) if (v) p.set(k, v);
    const s = p.toString();
    return `/insights${s ? `?${s}` : ""}`;
  };
  const back = qs({});

  const StatusForm = ({ items, to, label, primary }: { items: TrackedFinding[]; to: "acknowledged" | "dismissed" | "open"; label: string; primary?: boolean }) => (
    <form action={setFindingStatusAction}>
      {items.map((x) => <input key={findingKey(x.f)} type="hidden" name="entity" value={findingKey(x.f)} />)}
      <input type="hidden" name="status" value={to} />
      <input type="hidden" name="back" value={`${back}#g-${encodeURIComponent(items[0] ? `${items[0].f.ruleKey}|${items[0].f.propertyId ?? "-"}` : "")}`} />
      <button className={`btn sm${primary ? " primary" : ""}`} type="submit">{label}</button>
    </form>
  );

  const Item = ({ x }: { x: TrackedFinding }) => (
    <li className={x.status === "acknowledged" ? "seen" : undefined}>
      <div className="gi-main">
        <div className="gi-t">
          {x.f.subject}
          {x.status === "acknowledged" && <span className="badge" title={say("Marked as seen; still open", "Marcat ca văzut; încă deschis")}>{say("Seen", "Văzut")}</span>}
        </div>
        <div className="gi-d">{describeFinding(x.f, ctx.locale, cur)}</div>
      </div>
      <div className="gi-v">{x.f.impactPerYear != null ? <Fig text={money(x.f.impactPerYear, cur, ctx.locale)} /> : "–"}</div>
      <div className="gi-a noprint">
        <RowLink className="btn sm" href={findingHref(x.f)}>{t("insights.view")}</RowLink>
        {ctx.canWrite && x.status === "open" && <StatusForm items={[x]} to="acknowledged" label={say("Seen", "Văzut")} />}
        {ctx.canWrite && x.status !== "dismissed" && <StatusForm items={[x]} to="dismissed" label={t("insights.dismiss")} />}
        {ctx.canWrite && x.status === "dismissed" && <StatusForm items={[x]} to="open" label={t("insights.reopen")} />}
      </div>
    </li>
  );

  const Group = ({ g }: { g: FindingGroup }) => {
    const rule = RULES.find((r) => r.key === g.ruleKey)!;
    const items = g.findings.map((f) => tracked.get(findingKey(f))!).filter(Boolean);
    const open = items.filter((x) => x.status === "open");
    const unit = g.ruleKey === "payment_worsening" ? say("owed", "restant") : say("a year", "pe an");
    return (
      <article className="group" id={`g-${encodeURIComponent(g.key)}`}>
        <header>
          <div className="g-head">
            <span className={`urg ${g.urgency}`}>{URGENCY_LABEL[g.urgency][ctx.locale]}</span>
            <span className={`badge ${g.impactClass}`}>{t(g.impactClass === "risk" ? "insights.risks" : "insights.opportunities")}</span>
          </div>
          <h3>{groupTitle(g, ctx.locale)}</h3>
          <div className="g-sub">
            {g.propertyId ? <RowLink className="link" href={`/properties/${g.propertyId}`}>{propertyName.get(g.propertyId)}</RowLink> : say("Portfolio", "Portofoliu")}
            <span> · {g.reason[ctx.locale]}</span>
          </div>
          <div className="g-v">
            {g.impactPerYear != null ? <><Fig text={money(g.impactPerYear, cur, ctx.locale)} /><small>{unit}</small></> : null}
          </div>
        </header>
        <p className="g-why">{rule.why[ctx.locale]}</p>
        <ul className="g-items">
          {items.slice(0, VISIBLE_ITEMS).map((x) => <Item key={findingKey(x.f)} x={x} />)}
        </ul>
        {items.length > VISIBLE_ITEMS && (
          <details className="g-more">
            <summary>{say(`Show ${items.length - VISIBLE_ITEMS} more`, `Arată încă ${items.length - VISIBLE_ITEMS}`)}</summary>
            <ul className="g-items">{items.slice(VISIBLE_ITEMS).map((x) => <Item key={findingKey(x.f)} x={x} />)}</ul>
          </details>
        )}
        {ctx.canWrite && items.length > 1 && !showDismissed && (
          <footer className="noprint">
            {open.length > 0 && <StatusForm items={open} to="acknowledged" label={say(`Mark all ${open.length} as seen`, `Marchează toate ${open.length} ca văzute`)} />}
            <StatusForm items={items} to="dismissed" label={say("Dismiss the group", "Respinge grupul")} />
          </footer>
        )}
      </article>
    );
  };

  const firstSeen = all.map((x) => x.firstSeen).filter(Boolean).sort()[0] ?? null;

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/">{t("nav.overview")}</Link> /</div>
          <h1>{t("insights.title")}</h1>
        </div>
        <div className="grow" />
        <div className="bar noprint">
          <Link className="btn" href={qs({ dismissed: showDismissed ? null : "1", band: null })}>
            {showDismissed ? say("Back to the open list", "Înapoi la lista deschisă") : `${t("insights.showDismissed")} (${dismissedCount})`}
          </Link>
          <Link className="btn" href="/insights/rules">{t("insights.rules")}</Link>
          <PrintButton label={t("action.print")} />
        </div>
      </div>

      <p className="page-lead">
        {showDismissed
          ? say("Items someone dismissed. Reopen one to put it back on the list.", "Subiecte respinse. Redeschide unul ca să revină în listă.")
          : say(
              `${pool.length} findings in ${groupsAll.length} decisions, grouped by rule and property and sorted by deadline, then by money a year.`,
              `${pool.length} constatări în ${groupsAll.length} decizii, grupate pe regulă și proprietate, ordonate după termen, apoi după suma pe an.`,
            )}
        {firstSeen && !showDismissed && <span className="muted"> {say(`Tracked since ${date(firstSeen, ctx.locale)}.`, `Urmărite din ${date(firstSeen, ctx.locale)}.`)}</span>}
      </p>

      <nav className="bands noprint" aria-label={say("Filter by deadline", "Filtrează după termen")}>
        <Link href={qs({ band: null })} className={!band ? "on" : undefined} aria-current={!band ? "true" : undefined}>
          <span className="b-l">{say("All", "Toate")}</span>
          <span className="b-n">{groupsAll.length}</span>
        </Link>
        {BANDS.map((b) => (
          <Link key={b} href={qs({ band: band === b ? null : b })} className={`${band === b ? "on" : ""} ${b}`} aria-current={band === b ? "true" : undefined}>
            <span className="b-l"><span className={`dot ${b}`} />{URGENCY_LABEL[b][ctx.locale]}</span>
            <span className="b-n">{counts[b].groups}</span>
            <span className="b-s">{counts[b].impact > 0 ? `${money(counts[b].impact, cur, ctx.locale)} ${say("a year", "pe an")}` : "–"}</span>
          </Link>
        ))}
      </nav>
      <div className="kind-seg noprint" role="group" aria-label={say("Type", "Tip")}>
        <Link href={qs({ kind: null })} className={!kind ? "on" : undefined}>{say("Risks and opportunities", "Riscuri și oportunități")}</Link>
        <Link href={qs({ kind: "risk" })} className={kind === "risk" ? "on" : undefined}>{t("insights.risks")}</Link>
        <Link href={qs({ kind: "opportunity" })} className={kind === "opportunity" ? "on" : undefined}>{t("insights.opportunities")}</Link>
        {only && <Link href={qs({ property: null })} className="on" title={say("Show every property", "Arată toate proprietățile")}>{propertyName.get(only)} ×</Link>}
      </div>

      {groups.length === 0 && <div className="notice">{showDismissed ? say("Nothing dismissed.", "Nimic respins.") : t("insights.none")}</div>}
      {BANDS.filter((b) => !band || b === band).map((b) => {
        const list = groups.filter((g) => g.urgency === b);
        if (list.length === 0) return null;
        return (
          <section key={b} className="band-sec">
            <h2>{URGENCY_LABEL[b][ctx.locale]} <span className="muted">{list.length}</span></h2>
            <div className="groups">{list.map((g) => <Group key={g.key} g={g} />)}</div>
          </section>
        );
      })}
    </>
  );
}
