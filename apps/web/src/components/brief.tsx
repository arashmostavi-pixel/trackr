import { type DataCheck, type Finding, type FindingGroup, RULES, type Urgency } from "@trackr/domain";
import Link from "next/link";
import { checkAction, checkHref, checkText } from "@/lib/data-checks";
import { describeFinding, findingHref } from "@/lib/findings";
import { money } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { Sentence } from "@/lib/story";
import { Fig } from "./kpi";

/** A small trend line drawn on the server, so it prints and needs no script. */
export function Sparkline({ values, budget, width = 132, height = 36, label }: { values: number[]; budget?: (number | null)[]; width?: number; height?: number; label: string }) {
  const all = [...values, ...(budget ?? []).filter((v): v is number => v != null)];
  if (values.length < 2 || all.length === 0) return null;
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (values.length - 1)) * (width - 4) + 2;
  const y = (v: number) => height - 3 - ((v - lo) / span) * (height - 6);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(values.length - 1).toFixed(1)} ${height} L${x(0).toFixed(1)} ${height} Z`;
  const plan = budget?.map((v, i) => (v == null ? null : `${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).filter(Boolean);
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <path d={area} className="spark-area" />
      {plan && plan.length > 1 && <path d={`M${plan.join(" L")}`} className="spark-plan" />}
      <path d={line} className="spark-line" pathLength={1} />
    </svg>
  );
}

/** A bar showing a share, with an optional limit tick (a covenant, a target). */
export function Meter({ value, limit, tone, label }: { value: number; limit?: number | null; tone?: "good" | "warn" | "bad"; label: string }) {
  const w = Math.max(0, Math.min(1, value));
  return (
    <div className={`meter ${tone ?? ""}`} role="img" aria-label={label}>
      <span style={{ width: `${(w * 100).toFixed(1)}%` }} />
      {limit != null && limit > 0 && limit < 1 && <i style={{ left: `${(limit * 100).toFixed(1)}%` }} />}
    </div>
  );
}

export interface HeadlineItem {
  key: string;
  label: string;
  value: string;
  /** `vs` replaces the page-wide comparison label, e.g. "vs budget". */
  delta?: { text: string; tone: "good" | "bad" | "flat"; vs?: string } | null;
  sub?: string | null;
  href?: string | null;
  visual?: React.ReactNode;
}

/** The headline figures: one row, each a link to the rows behind it. */
export function Headline({ items, compareLabel }: { items: HeadlineItem[]; compareLabel: string }) {
  return (
    <div className="headline">
      {items.map((i) => {
        const body = (
          <>
            <div className="hl-lab">{i.label}</div>
            <div className="hl-val"><Fig text={i.value} /></div>
            <div className="hl-sub">
              {i.delta && <span className={`chip ${i.delta.tone}`}>{i.delta.text}</span>}
              {i.delta && (i.delta.vs ?? compareLabel) && <span>{i.delta.vs ?? compareLabel}</span>}
              {!i.delta && i.sub && <span>{i.sub}</span>}
            </div>
            {i.delta && i.sub && <div className="hl-sub">{i.sub}</div>}
            <div className="hl-vis">{i.visual}</div>
          </>
        );
        return i.href ? (
          <Link key={i.key} href={i.href} className="hl">{body}</Link>
        ) : (
          <div key={i.key} className="hl">{body}</div>
        );
      })}
    </div>
  );
}

export function Briefing({ title, when, sentences, foot }: { title: string; when: string; sentences: Sentence[]; foot?: React.ReactNode }) {
  return (
    <section className="briefing" aria-labelledby="brief-h">
      <header>
        <h2 id="brief-h">{title}</h2>
        <span>{when}</span>
      </header>
      <dl className="brief-text">
        {sentences.map((s) => (
          <div key={s.topic}>
            <dt>{s.topic}</dt>
            <dd>{s.segs.map((seg, j) => (seg.b ? <b key={j} className={seg.tone}>{seg.t}</b> : <span key={j} className={seg.tone}>{seg.t}</span>))}</dd>
          </div>
        ))}
      </dl>
      {foot && <div className="brief-foot">{foot}</div>}
    </section>
  );
}

export const URGENCY_LABEL: Record<Urgency, { en: string; ro: string }> = {
  now: { en: "This month", ro: "Luna aceasta" },
  soon: { en: "This quarter", ro: "Acest trimestru" },
  later: { en: "No deadline", ro: "Fără termen" },
};

/** "5.04, 2.02, 4.01 and 2 more" */
function subjects(list: Finding[], locale: Locale, mask?: boolean) {
  const names = list.map((f) => (mask && f.entityType !== "unit" ? "" : f.subject.split(" · ")[0]!)).filter(Boolean);
  if (names.length <= 1) return null;
  const shown = names.slice(0, 3).join(", ");
  const more = names.length - 3;
  return more > 0 ? `${shown} ${locale === "ro" ? `și încă ${more}` : `and ${more} more`}` : shown;
}

export function groupTitle(g: FindingGroup, locale: Locale) {
  const rule = RULES.find((r) => r.key === g.ruleKey);
  const n = g.findings.length;
  return `${rule?.title[locale] ?? g.ruleKey}${n > 1 ? ` · ${n}` : ""}`;
}

export function groupHref(g: FindingGroup) {
  return g.findings.length === 1 ? findingHref(g.findings[0]!) : `/insights#g-${encodeURIComponent(g.key)}`;
}

/** The short to-do list: the most urgent groups, each one decision. */
export function TodoList({ groups, total, locale, currency, propertyName, href, mask }: {
  groups: FindingGroup[]; total: number; locale: Locale; currency: string; propertyName: Map<string, string>; href: string | null; mask?: boolean;
}) {
  const ro = locale === "ro";
  return (
    <section className="todo" aria-labelledby="todo-h">
      <header>
        <h2 id="todo-h">{ro ? "De decis" : "To decide"}</h2>
        {href && total > 0 && <Link className="link small" href={href}>{ro ? `Toate (${total})` : `All ${total}`}</Link>}
      </header>
      {groups.length === 0 && <p className="muted">{ro ? "Nimic de decis acum." : "Nothing to decide right now."}</p>}
      <ol>
        {groups.map((g) => {
          const f = g.findings[0]!;
          const list = subjects(g.findings, locale, mask);
          const body = (
            <>
              <span className={`urg ${g.urgency}`}>{URGENCY_LABEL[g.urgency][locale]}</span>
              <span className="todo-t">{groupTitle(g, locale)}</span>
              <span className="todo-p">
                {[g.propertyId ? propertyName.get(g.propertyId) : null, list ?? (mask ? null : g.findings.length === 1 && f.subject !== propertyName.get(f.propertyId ?? "") ? f.subject : null)].filter(Boolean).join(" · ")}
              </span>
              <span className="todo-d">{(g.findings.length === 1 ? describeFinding(f, locale, currency) : `${g.reason[locale]}.`).replace(/\.\.$/, ".")}</span>
              <span className="todo-v">
                {g.impactPerYear != null ? <><Fig text={money(g.impactPerYear, currency, locale)} /><small>{f.ruleKey === "payment_worsening" ? (ro ? "restant" : "owed") : ro ? "/ an" : "a year"}</small></> : null}
              </span>
            </>
          );
          return <li key={g.key}>{href ? <Link href={groupHref(g)}>{body}</Link> : <div>{body}</div>}</li>;
        })}
      </ol>
    </section>
  );
}

/** What the figures rest on: the open data checks, each with the page that fixes it. */
export function DataChecks({ checks, clean, total, locale, propertyName, links = true, limit = 6, open, title }: {
  checks: DataCheck[]; clean: number; total: number; locale: Locale; propertyName: Map<string, string>; links?: boolean; limit?: number; open?: boolean; title?: string;
}) {
  const ro = locale === "ro";
  if (checks.length === 0)
    return <p className="checks-ok">{ro ? `Datele sunt complete pentru toate cele ${total} proprietăți.` : `Data is complete for all ${total} properties.`}</p>;
  return (
    <details className="checks" open={open}>
      <summary>
        <span className="dot-gap" />
        {title ?? (
          <>
            {ro ? `Date complete pentru ${clean} din ${total} proprietăți` : `Data complete for ${clean} of ${total} properties`}
            <span className="muted"> · {ro ? `${checks.length} de completat` : `${checks.length} to fill in`}</span>
          </>
        )}
      </summary>
      <ul>
        {checks.slice(0, limit).map((c) => (
          <li key={`${c.key}-${c.propertyId}`}>
            <span>{propertyName.size > 0 && <b>{c.propertyId ? propertyName.get(c.propertyId) : ro ? "Portofoliu" : "Portfolio"}</b>} {checkText(c, locale)}</span>
            {links && <Link className="link small" href={checkHref(c)}>{checkAction(c, locale)}</Link>}
          </li>
        ))}
        {checks.length > limit && <li className="muted">{ro ? `și încă ${checks.length - limit}` : `and ${checks.length - limit} more`}</li>}
      </ul>
    </details>
  );
}
