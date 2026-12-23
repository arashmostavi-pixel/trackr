import { schema } from "@trackr/db";
import { RowLink } from "@/components/row-link";
import { type FindingGroup, addDays, addMonths, groupFindings, impactKindOf, RULES, type Urgency, urgencyCounts } from "@trackr/domain";
import { asc, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { groupTitle, URGENCY_LABEL } from "@/components/brief";
import { PrintButton } from "@/components/client-bits";
import { STAGES } from "@/components/risk-view";
import { Fig } from "@/components/kpi";
import { inOrg, readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset, getRuleConfigs } from "@/lib/data";
import { describeFinding, findingHref, nextStep } from "@/lib/findings";
import { date, money } from "@/lib/format";
import { sayer, tr } from "@/lib/i18n";
import { findingKey, loadTodo, type TrackedFinding } from "@/lib/todo";
import { saveDecisionAction, setFindingStatusAction } from "./actions";

const BANDS: Urgency[] = ["now", "soon", "later"];
const VISIBLE_ITEMS = 3;

/**
 * The one list of decisions: leases, rents, costs, late payers, loans, insurance and surveys.
 * Each can be dealt with here: record what was done, who has it and when to look again.
 * Findings of one rule, property and deadline are one group; groups sit in three bands by deadline, and each band is sorted by money a year.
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
  const mine = one("mine") === "1";
  const members = await inOrg(ctx, (tx) => tx.select({ id: schema.appUser.id, name: schema.appUser.name }).from(schema.membership).innerJoin(schema.appUser, eq(schema.appUser.id, schema.membership.userId)).where(isNull(schema.membership.deletedAt)).orderBy(asc(schema.appUser.name)));
  const memberName = new Map(members.map((m) => [m.id, m.name]));
  const inScope = (x: TrackedFinding) => (!only || x.f.propertyId === only) && (!mine || x.ownerId === ctx.userId);
  const pool = all.filter((x) => (showDismissed ? x.status === "dismissed" : x.status !== "dismissed" && !x.waiting) && inScope(x));
  const waiting = showDismissed ? [] : all.filter((x) => x.waiting && inScope(x)).sort((a, b) => a.followUpOn!.localeCompare(b.followUpOn!));
  const groupsAll = groupFindings(pool.map((x) => x.f), ds.asOf);
  const counts = urgencyCounts(groupsAll);
  const groups = groupsAll.filter((g) => (!band || g.urgency === band) && (!kind || g.impactClass === kind));
  const dismissedCount = all.filter((x) => x.status === "dismissed").length;
  const propertyName = new Map(ds.properties.map((p) => [p.id, p.name]));
  const leaseOf = new Map(ds.leases.map((l) => [l.leaseId, l]));
  const kindWord = { per_year: say("a year", "pe an"), owed: say("owed", "restant"), at_stake: say("at stake", "în joc") };
  const inAMonth = addMonths(ds.asOf, 1);

  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const cur0 = { band: band ?? "", kind: kind ?? "", dismissed: showDismissed ? "1" : "", property: only ?? "", mine: mine ? "1" : "", ...patch };
    for (const [k, v] of Object.entries(cur0)) if (v) p.set(k, v);
    const s = p.toString();
    return `/insights${s ? `?${s}` : ""}`;
  };
  const back = qs({});

  const StatusForm = ({ items, to, label, primary }: { items: TrackedFinding[]; to: "acknowledged" | "dismissed" | "open"; label: string; primary?: boolean }) => (
    <form action={setFindingStatusAction}>
      {items.map((x) => <input key={findingKey(x.f)} type="hidden" name="entity" value={findingKey(x.f)} />)}
      <input type="hidden" name="status" value={to} />
      <input type="hidden" name="back" value={`${back}#g-${encodeURIComponent(items[0] ? items[0].f.ruleKey : "")}`} />
      <button className={`btn sm${primary ? " primary" : ""}`} type="submit">{label}</button>
    </form>
  );

  /** What can be done about a finding without leaving the list. */
  const Decide = ({ x }: { x: TrackedFinding }) => {
    const f = x.f;
    const lease = f.entityType === "lease" ? leaseOf.get(f.entityId) : null;
    const commercial = lease && lease.leaseType !== "residential";
    const tenantId = f.entityType === "tenant" ? f.entityId : lease?.tenantId;
    const links: { href: string; label: string }[] = [
      ...(lease ? [{ href: `/properties/${lease.propertyId}?unit=${lease.unitId}&edit=1#unit`, label: say("Extend or change the lease", "Prelungește sau modifică contractul") }] : []),
      ...(f.ruleKey === "long_vacant" && f.propertyId ? [{ href: `/properties/${f.propertyId}?unit=${f.entityId}&edit=1#unit`, label: say("Let this space", "Închiriază spațiul") }] : []),
      ...(f.ruleKey === "under_rented" && f.propertyId && f.entityType === "unit" ? [{ href: `/properties/${f.propertyId}?unit=${f.entityId}&edit=1#unit`, label: say("Change the rent", "Modifică chiria") }] : []),
      ...(impactKindOf(f.ruleKey) === "owed" ? [{ href: `/collections?tenant=${f.entityId}`, label: say("See what is late", "Vezi restanțele") }] : []),
      ...(f.ruleKey === "insurance_ending" || f.ruleKey === "seismic_survey" || f.ruleKey === "energy_class" ? [{ href: `/risk/${f.propertyId}`, label: say("Record the new details", "Înregistrează noile detalii") }] : []),
      ...(tenantId ? [{ href: `/tenants/${tenantId}`, label: say("Tenant page", "Pagina chiriașului") }] : []),
      ...(f.entityType === "loan" || f.entityType === "loan_covenant" ? [{ href: findingHref(f), label: say("Open the loan", "Deschide creditul") }] : []),
    ];
    const uid = findingKey(f);
    return (
      <details className="gi-act noprint">
        <summary className="btn sm">{say("Decide", "Decide")}</summary>
        <div className="gi-panel">
          <p className="gi-next">{nextStep(f, ctx.locale) ?? RULES.find((r) => r.key === f.ruleKey)?.why[ctx.locale]}</p>
          {ctx.canWrite && (
            <form action={saveDecisionAction}>
              <input type="hidden" name="entity" value={uid} />
              <input type="hidden" name="back" value={back} />
              <div className="gi-form">
                {commercial && <label className="field"><span>{say("Renewal", "Reînnoire")}</span><select name="stage" defaultValue={lease.renewalStage ?? "none"}>{STAGES.map((st) => <option key={st.key} value={st.key}>{st[ctx.locale]}</option>)}</select></label>}
                {commercial && (
                  <div className="gi-signed">
                    <label className="field"><span>{say("New end date", "Noua dată de sfârșit")}</span><input type="date" name="newEnd" min={lease.end} /></label>
                    <label className="field"><span>{say(`New monthly rent (${lease.contractCurrency}), if it changes`, `Chirie lunară nouă (${lease.contractCurrency}), dacă se schimbă`)}</span><input type="text" name="newRent" inputMode="decimal" /></label>
                    <label className="field"><span>{say("New terms start on", "Condițiile noi încep la")}</span><input type="date" name="newFrom" defaultValue={lease.breakDate ?? addDays(lease.end, 1)} /></label>
                    {lease.breakDate && <label className="field"><span>{say("Tenant can break on, empty if given up", "Poate rezilia la, gol dacă a renunțat")}</span><input type="date" name="newBreak" defaultValue={lease.breakDate} /></label>}
                    <p className="muted small">{say("The rent of today stays until the new terms start. Without a new end date the lease stays on this list as signed.", "Chiria de azi rămâne până încep condițiile noi. Fără o dată nouă de sfârșit, contractul rămâne pe listă ca semnat.")}</p>
                  </div>
                )}
                <label className="field"><span>{say("Look again on", "Revino la")}</span><input type="date" name="followUpOn" min={ds.asOf} defaultValue={x.followUpOn ?? ""} title={say(`For example ${date(inAMonth, ctx.locale)}`, `De exemplu ${date(inAMonth, ctx.locale)}`)} /></label>
                <label className="field"><span>{say("Who deals with it", "Cine se ocupă")}</span><select name="ownerId" defaultValue={x.ownerId ?? ctx.userId}><option value="">{say("Nobody yet", "Nimeni încă")}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
                <label className="field wide"><span>{tenantId ? say("Note, also kept in the tenant's history", "Notă, păstrată și în istoricul chiriașului") : say("Note", "Notă")}</span><input type="text" name="note" maxLength={2000} defaultValue={x.note ?? ""} placeholder={say("What was said or agreed", "Ce s-a discutat sau stabilit")} /></label>
              </div>
              <div className="bar">
                <button className="btn primary" type="submit">{say("Save", "Salvează")}</button>
                {links.map((l) => <RowLink key={l.label} className="btn" href={l.href}>{l.label}</RowLink>)}
              </div>
            </form>
          )}
          {!ctx.canWrite && <div className="bar">{links.map((l) => <RowLink key={l.label} className="btn" href={l.href}>{l.label}</RowLink>)}</div>}
        </div>
      </details>
    );
  };

  const Item = ({ x, showWhere, alone }: { x: TrackedFinding; showWhere?: boolean; alone?: boolean }) => (
    <li className={x.status === "acknowledged" ? "seen" : undefined}>
      <div className="gi-main">
        <div className="gi-t">
          <RowLink className="link" href={findingHref(x.f)}>{x.f.subject}</RowLink>
          {x.status === "acknowledged" && !x.waiting && <span className="badge" title={say("Someone has looked at this. It stays until it is solved", "Cineva s-a uitat. Rămâne până se rezolvă")}>{x.ownerId ? memberName.get(x.ownerId) ?? say("Seen", "Văzut") : say("Seen", "Văzut")}</span>}
          {x.waiting && <span className="badge accent">{say(`Back on ${date(x.followUpOn, ctx.locale)}`, `Revine pe ${date(x.followUpOn, ctx.locale)}`)}</span>}
        </div>
        <div className="gi-d">{showWhere && <>{RULES.find((r) => r.key === x.f.ruleKey)?.title[ctx.locale]}{x.f.propertyId ? `, ${propertyName.get(x.f.propertyId)}` : ""}. </>}{describeFinding(x.f, ctx.locale, cur)}</div>
        {x.note && <div className="gi-note">{x.note}</div>}
      </div>
      <div className="gi-v">{x.f.impactPerYear != null ? <><Fig text={money(x.f.impactPerYear, cur, ctx.locale)} />{(showWhere || alone) && <small>{kindWord[impactKindOf(x.f.ruleKey)]}</small>}</> : null}</div>
      <div className="gi-a noprint">
        {x.status !== "dismissed" && <Decide x={x} />}
        {ctx.canWrite && x.waiting && <StatusForm items={[x]} to="open" label={say("Bring back now", "Adu înapoi acum")} />}
        {ctx.canWrite && x.status !== "dismissed" && !x.waiting && <StatusForm items={[x]} to="dismissed" label={t("insights.dismiss")} />}
        {ctx.canWrite && x.status === "dismissed" && <StatusForm items={[x]} to="open" label={t("insights.reopen")} />}
      </div>
    </li>
  );

  const Group = ({ g }: { g: FindingGroup }) => {
    const items = g.findings.map((f) => tracked.get(findingKey(f))!).filter(Boolean);
    const open = items.filter((x) => x.status === "open");
    const unit = kindWord[g.impactKind];
    return (
      <article className="group" id={`g-${encodeURIComponent(g.key)}`}>
        <header>
          <h3>{groupTitle(g, ctx.locale)}</h3>
          <div className="g-sub">
            {g.propertyId ? <RowLink className="link" href={`/properties/${g.propertyId}`}>{propertyName.get(g.propertyId)}</RowLink> : say("Portfolio", "Portofoliu")}
            <span> · {g.reason[ctx.locale]}</span>
          </div>
          <div className="g-v">
            {g.impactPerYear != null && items.length > 1 ? <><Fig text={money(g.impactPerYear, cur, ctx.locale)} /><small>{unit}</small></> : null}
          </div>
        </header>
        <ul className="g-items">
          {items.slice(0, VISIBLE_ITEMS).map((x) => <Item key={findingKey(x.f)} x={x} alone={items.length === 1} />)}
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

      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {typeof sp.dismissed_n === "string" && (
        <form action={setFindingStatusAction} className="notice ok undo" role="status">
          <span>{say(sp.dismissed_n === "1" ? "Dismissed. It stays off the list until you bring it back." : `${sp.dismissed_n} items dismissed.`, sp.dismissed_n === "1" ? "Respins. Nu mai apare în listă până îl readuci." : `${sp.dismissed_n} subiecte respinse.`)}</span>
          {String(sp.undo ?? "").split(",").filter((k) => tracked.get(k)?.status === "dismissed").map((k) => <input key={k} type="hidden" name="entity" value={k} />)}
          <input type="hidden" name="status" value="open" /><input type="hidden" name="back" value={back} />
          {typeof sp.undo === "string" && <button className="btn sm" type="submit">{say("Undo", "Anulează")}</button>}
        </form>
      )}
      {typeof sp.decided === "string" && <div className="notice ok" role="status">{sp.decided === "terms" ? say("Saved. The lease has its new terms and the figures follow them.", "Salvat. Contractul are noile condiții, iar cifrele le urmează.") : sp.decided === "1" ? say("Saved.", "Salvat.") : say(`Saved. It comes back on ${date(sp.decided, ctx.locale)}.`, `Salvat. Revine pe ${date(sp.decided, ctx.locale)}.`)}</div>}
      <p className="page-lead">
        {showDismissed
          ? say("Items someone dismissed. Reopen one to put it back on the list.", "Subiecte respinse. Redeschide unul ca să revină în listă.")
          : say(
              `${pool.length} findings in ${groupsAll.length} decisions, sorted by deadline, then by money. Record what you did about each one, or a day to look at it again.`,
              `${pool.length} constatări în ${groupsAll.length} decizii, ordonate după termen, apoi după sumă. Notează ce ai făcut la fiecare sau o zi când să revii.`,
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
            <span className="b-s">{[counts[b].impact > 0 && `${money(counts[b].impact, cur, ctx.locale)} ${kindWord.per_year}`, counts[b].owed > 0 && `${money(counts[b].owed, cur, ctx.locale)} ${kindWord.owed}`].filter(Boolean).join(", ") || "–"}</span>
          </Link>
        ))}
      </nav>
      <div className="kind-seg noprint" role="group" aria-label={say("Type", "Tip")}>
        <Link href={qs({ kind: null })} className={!kind ? "on" : undefined}>{say("Risks and opportunities", "Riscuri și oportunități")}</Link>
        <Link href={qs({ kind: "risk" })} className={kind === "risk" ? "on" : undefined}>{t("insights.risks")}</Link>
        <Link href={qs({ kind: "opportunity" })} className={kind === "opportunity" ? "on" : undefined}>{t("insights.opportunities")}</Link>
        {members.length > 1 && <Link href={qs({ mine: mine ? null : "1" })} className={mine ? "on" : undefined}>{say("Mine", "Ale mele")}</Link>}
        {only && <Link href={qs({ property: null })} className="on" title={say("Show every property", "Arată toate proprietățile")}>{propertyName.get(only)} ×</Link>}
      </div>

      {groups.length === 0 && waiting.length === 0 && <div className="notice">{showDismissed ? say("Nothing dismissed.", "Nimic respins.") : t("insights.none")}</div>}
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
      {waiting.length > 0 && !band && (
        <section className="band-sec">
          <h2>{say("Waiting for a date", "În așteptarea unei date")} <span className="muted">{waiting.length}</span></h2>
          <article className="group"><ul className="g-items">{waiting.map((x) => <Item key={findingKey(x.f)} x={x} showWhere />)}</ul></article>
        </section>
      )}
    </>
  );
}
