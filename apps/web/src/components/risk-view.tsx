/**
 * Building blocks of the Risks tab. Server components: every figure is computed by
 * @trackr/domain and only formatted here. Every colour also carries a word.
 */
import {
  type LoanRisk,
  RISK_FAMILIES,
  RISK_TAB_INDICATORS,
  type RiskFamily,
  type RiskFormat,
  type RiskKey,
  type RiskLevel,
  type RiskProfile,
  type RiskTabRow,
  monthsText,
  type Share,
  type StressResult,
  type WatchItem,
  riskIndicator,
} from "@trackr/domain";
import Link from "next/link";
import { Tip } from "@/components/kpi";
import { date, money, num, pct } from "@/lib/format";
import { type Locale, sayer } from "@/lib/i18n";

export const LEVEL_WORD: Record<RiskLevel, { en: string; ro: string }> = {
  good: { en: "Fine", ro: "În regulă" },
  warn: { en: "Watch", ro: "Atenție" },
  bad: { en: "Act now", ro: "Acționează" },
  na: { en: "No data", ro: "Fără date" },
};

export function Level({ level, locale }: { level: RiskLevel; locale: Locale }) {
  return <span className={`badge ${level === "na" ? "" : level}`}>{LEVEL_WORD[level][locale]}</span>;
}

export function fmt(format: RiskFormat, v: number | null | undefined, locale: Locale) {
  if (v == null || !Number.isFinite(v)) return "–";
  const ro = locale === "ro";
  if (format === "pct") return pct(v, locale, Math.abs(v) > 0 && Math.abs(v) < 0.1 ? 1 : 0);
  if (format === "ratio") return `${num(v, locale, 2)}x`;
  if (format === "years") return `${num(v, locale, 1)} ${ro ? "ani" : "years"}`;
  return `${num(v, locale, v < 10 ? 1 : 0)} ${ro ? "luni" : "months"}`;
}

const famName = (k: RiskFamily, locale: Locale) => RISK_FAMILIES.find((f) => f.key === k)!.name[locale];

/** Six cards, one per risk family: its worst signal in words and the count of signals in each state. */
export function FamilyCards({ profile, locale }: { profile: RiskProfile; locale: Locale }) {
  const say = sayer(locale);
  return (
    <div className="grid g3 risk-fams">
      {RISK_FAMILIES.map((f) => {
        const st = profile.families.find((x) => x.key === f.key)!;
        const inds = RISK_TAB_INDICATORS.filter((i) => i.family === f.key);
        return (
          <a key={f.key} href={`#${f.key}`} className={`card risk-fam ${st.level}`}>
            <div className="bar split">
              <h3>{f.name[locale]}</h3>
              <Level level={st.level} locale={locale} />
            </div>
            <p className="muted small">{f.question[locale]}</p>
            {!profile.applies.debt && (f.key === "refinancing" || f.key === "rates") ? (
              <p className="small">{say("No loan is secured on these properties.", "Niciun credit nu este garantat cu aceste proprietăți.")}</p>
            ) : (
            <ul>
              {inds.map((i) => (
                <li key={i.key}>
                  <span className={`dot hm ${profile.levels[i.key]}`} aria-hidden="true" />
                  <span className="grow">{i.name[locale]}</span>
                  <b>{fmt(i.format, profile.values[i.key], locale)}</b>
                </li>
              ))}
            </ul>
            )}
            <p className="muted small">
              {st.bad + st.warn === 0 ? say("Nothing to act on.", "Nimic de rezolvat.") : say(`${st.bad} to act on, ${st.warn} to watch.`, `${st.bad} de rezolvat, ${st.warn} de urmărit.`)}
            </p>
          </a>
        );
      })}
    </div>
  );
}

/** The signals of one family as a ruled table: name with its rule, figure, state in words. */
export function IndicatorTable({ profile, family, locale, extra }: { profile: RiskProfile; family: RiskFamily; locale: Locale; extra?: React.ReactNode }) {
  const say = sayer(locale);
  return (
    <table className="tbl risk-ind">
      <thead>
        <tr><th>{say("Signal", "Indicator")}</th><th className="num">{say("Value", "Valoare")}</th><th>{say("State", "Stare")}</th></tr>
      </thead>
      <tbody>
        {RISK_TAB_INDICATORS.filter((i) => i.family === family).map((i) => (
          <tr key={i.key}>
            <td><span className="lab-tip">{i.name[locale]} <Tip text={i.rule[locale]} /></span></td>
            <td className="num"><b>{fmt(i.format, profile.values[i.key], locale)}</b></td>
            <td><Level level={profile.levels[i.key]} locale={locale} /></td>
          </tr>
        ))}
        {extra}
      </tbody>
    </table>
  );
}

/** Rows for chosen signals, to sit inside another table. */
export function IndicatorRows({ profile, keys, locale }: { profile: RiskProfile; keys: RiskKey[]; locale: Locale }) {
  return (
    <>
      {keys.map((k) => {
        const i = riskIndicator(k);
        return (
          <tr key={k}>
            <td><span className="lab-tip">{i.name[locale]} <Tip text={i.rule[locale]} /></span></td>
            <td className="num"><b>{fmt(i.format, profile.values[k], locale)}</b></td>
            <td><Level level={profile.levels[k]} locale={locale} /></td>
          </tr>
        );
      })}
    </>
  );
}

/** A plain row for figures that inform without a limit. */
export function InfoRow({ label, value, tip }: { label: string; value: string; tip?: string }) {
  return (
    <tr>
      <td><span className="lab-tip">{label} {tip && <Tip text={tip} />}</span></td>
      <td className="num"><b>{value}</b></td>
      <td />
    </tr>
  );
}

/** One row per property, one column per headline signal. Each cell prints its value and, when not fine, a word. */
export function RiskTabHeat({ rows, locale, href }: { rows: RiskTabRow[]; locale: Locale; href: (id: string) => string }) {
  const say = sayer(locale);
  const cols = RISK_TAB_INDICATORS.filter((i) => i.heat);
  if (!rows.length) return null;
  const SHORT: Record<RiskFamily, { en: string; ro: string }> = {
    leverage: { en: "Debt", ro: "Datorie" }, refinancing: { en: "Refinancing", ro: "Refinanțare" }, rates: { en: "Rates", ro: "Dobânzi" },
    income: { en: "Income", ro: "Venituri" }, asset: { en: "Asset", ro: "Activ" }, physical: { en: "Physical", ro: "Fizic" },
  };
  const groups = RISK_FAMILIES.map((f) => ({ f, n: cols.filter((c) => c.family === f.key).length })).filter((g) => g.n > 0);
  return (
    <section className="card">
      <div className="scroll">
        <table className="heat risk-heat">
          <thead>
            <tr className="fam-row">
              <th />
              {groups.map((g) => <th key={g.f.key} colSpan={g.n} scope="colgroup" title={g.f.name[locale]}>{SHORT[g.f.key][locale]}</th>)}
            </tr>
            <tr>
              <th scope="col">{say("Property", "Proprietate")}</th>
              {cols.map((c) => <th key={c.key} scope="col" title={c.rule[locale]}>{c.short[locale]}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row"><Link className="link" href={href(r.id)}>{r.name}</Link></th>
                {cols.map((c) => {
                  const lv = r.levels[c.key];
                  return (
                    <td key={c.key} className={`hm ${lv}`} title={c.rule[locale]}>
                      <span className="hm-v">{fmt(c.format, r.values[c.key], locale).replace(/ (years|ani|months|luni)$/, "")}</span>
                      {lv === "warn" || lv === "bad" ? <span className="hm-w">{LEVEL_WORD[lv][locale].toLowerCase()}</span> : <span className="sr">{LEVEL_WORD[lv][locale]}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        <span><span className="dot hm good" />{LEVEL_WORD.good[locale]}</span>
        <span><span className="dot hm warn" />{LEVEL_WORD.warn[locale]}</span>
        <span><span className="dot hm bad" />{LEVEL_WORD.bad[locale]}</span>
        <span><span className="dot hm na" />{LEVEL_WORD.na[locale]}</span>
        <span>{say("Lease length in years, valuation age in months.", "Durata contractelor în ani, vechimea evaluării în luni.")}</span>
      </div>
      <details className="more">
        <summary>{say("How the colours are decided", "Cum se aleg culorile")}</summary>
        <table className="tbl" style={{ marginTop: 6 }}>
          <tbody>
            {cols.map((c) => <tr key={c.key}><td className="nowrap"><b>{c.name[locale]}</b></td><td>{c.rule[locale]}</td></tr>)}
          </tbody>
        </table>
      </details>
    </section>
  );
}

/** Bars of shares, largest first. */
export function ShareBars({ items, locale, currency, label, max = 8, tone }: { items: Share[]; locale: Locale; currency: string; label?: (s: Share) => string; max?: number; tone?: (s: Share) => RiskLevel | null }) {
  const shown = items.slice(0, max);
  const rest = items.slice(max);
  const restPct = rest.reduce((a, s) => a + s.pct, 0);
  if (!shown.length) return <p className="muted small">–</p>;
  return (
    <div className="barlist">
      {shown.map((s) => {
        const t = tone?.(s) ?? null;
        return (
          <div key={s.key} className="row" title={money(s.value, currency, locale, { compact: false })}>
            <span className="name">{label ? label(s) : s.label}</span>
            <span className="num">{pct(s.pct, locale, s.pct < 0.1 ? 1 : 0)}</span>
            <span className="track"><i className={t ? `t-${t}` : undefined} style={{ width: `${Math.max(1, s.pct * 100)}%` }} /></span>
          </div>
        );
      })}
      {rest.length > 0 && <div className="row muted small"><span className="name">{locale === "ro" ? `Altele (${rest.length})` : `Others (${rest.length})`}</span><span className="num">{pct(restPct, locale, 0)}</span></div>}
    </div>
  );
}

const BINDING: Record<string, { en: string; ro: string }> = {
  ltv: { en: "value test", ro: "testul de valoare" },
  icr: { en: "interest cover test", ro: "testul de acoperire a dobânzii" },
  debtYield: { en: "debt yield test", ro: "testul randamentului datoriei" },
};

/** Each loan at maturity: what is still owed, against what a new loan would lend under the test. */
export function RefiTable({ loans, locale, currency }: { loans: LoanRisk[]; locale: Locale; currency: string }) {
  const say = sayer(locale);
  if (!loans.length) return <p className="muted">{say("No loans recorded.", "Niciun credit înregistrat.")}</p>;
  return (
    <div className="scroll">
      <table className="tbl">
        <thead>
          <tr>
            <th>{say("Loan", "Credit")}</th>
            <th>{say("Ends", "Scadență")}</th>
            <th className="num">{say("Owed today", "Sold azi")}</th>
            <th className="num">{say("Owed at the end", "Sold la final")}</th>
            <th className="num">{say("LTV at the end", "LTV la final")}</th>
            <th className="num">{say("Test rate", "Dobândă test")}</th>
            <th className="num">{say("Largest new loan", "Cel mai mare credit nou")}</th>
            <th className="num">{say("Equity needed", "Capital necesar")}</th>
            <th>{say("State", "Stare")}</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((l) => (
            <tr key={l.id}>
              <td><Link className="link" href={`/debt/${l.id}`}><b>{l.name}</b></Link><div className="muted small">{l.lender}</div></td>
              <td className="nowrap">{date(l.maturity, locale)}<div className="muted small">{monthsText(Math.round(l.monthsLeft))[locale]}</div></td>
              <td className="num">{money(l.balance, currency, locale)}</td>
              <td className="num">{money(l.atMaturity, currency, locale)}<div className="muted small">{l.balloon != null && l.balloon > 0.8 ? say("high balloon", "balon mare") : l.balloon != null ? say(`${pct(l.balloon, locale, 0)} of the loan`, `${pct(l.balloon, locale, 0)} din credit`) : ""}</div></td>
              <td className="num">{fmt("pct", l.exitLtv, locale)}</td>
              <td className="num">{l.testRate == null ? "–" : pct(l.testRate, locale, 2)}</td>
              <td className="num">{money(l.maxNewLoan, currency, locale)}<div className="muted small">{l.binding ? say(`set by the ${BINDING[l.binding]!.en}`, `stabilit de ${BINDING[l.binding]!.ro}`) : ""}</div></td>
              <td className="num"><b>{l.equityNeeded > 0 ? money(l.equityNeeded, currency, locale) : "–"}</b></td>
              <td><Level level={l.level} locale={locale} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Rates up 1, 2 and 3 points on the unhedged floating balance. */
export function RateShock({ profile, locale, currency }: { profile: RiskProfile; locale: Locale; currency: string }) {
  const say = sayer(locale);
  const ind = riskIndicator("icrPlus200");
  return (
    <table className="tbl">
      <thead>
        <tr><th>{say("Rates rise by", "Dobânzile cresc cu")}</th><th className="num">{say("Interest a year", "Dobândă pe an")}</th><th className="num">ICR</th><th className="num">DSCR</th></tr>
      </thead>
      <tbody>
        <tr><td>{say("Today", "Azi")}</td><td className="num">{money(profile.debt.interest, currency, locale)}</td><td className="num">{fmt("ratio", profile.values.icr, locale)}</td><td className="num">{fmt("ratio", profile.values.dscr, locale)}</td></tr>
        {profile.debt.rateShock.map((r) => {
          const lv = r.icr == null ? "na" : r.icr < ind.bad ? "bad" : r.icr < ind.warn ? "warn" : "good";
          return (
            <tr key={r.bp}>
              <td>{points(r.bp, locale)}</td>
              <td className="num">{money(r.interest, currency, locale)}</td>
              <td className="num">{fmt("ratio", r.icr, locale)} {lv !== "good" && lv !== "na" && <span className={`urgent ${lv === "warn" ? "warn" : ""}`}>{LEVEL_WORD[lv][locale].toLowerCase()}</span>}</td>
              <td className="num">{fmt("ratio", r.dscr, locale)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const GRADE: Record<string, { en: string; ro: string }> = {
  "1": { en: "1 Very strong", ro: "1 Foarte solid" },
  "2": { en: "2 Strong", ro: "2 Solid" },
  "3": { en: "3 Adequate", ro: "3 Adecvat" },
  "4": { en: "4 Weak", ro: "4 Slab" },
  "5": { en: "5 Distressed", ro: "5 În dificultate" },
  null: { en: "Not graded", ro: "Fără notă" },
};
export const gradeLabel = (g: number | null, locale: Locale) => GRADE[String(g)]![locale];

export function GradeBars({ profile, locale, currency }: { profile: RiskProfile; locale: Locale; currency: string }) {
  const items: Share[] = profile.income.grades.map((g) => ({ key: String(g.grade), label: gradeLabel(g.grade, locale), value: g.rent, pct: g.pct }));
  return <ShareBars items={items} locale={locale} currency={currency} max={6} tone={(s) => (s.key === "5" ? "bad" : s.key === "4" ? "warn" : s.key === "null" ? "na" : null)} />;
}

export function TenantTable({ profile, locale, currency, max = 10 }: { profile: RiskProfile; locale: Locale; currency: string; max?: number }) {
  const say = sayer(locale);
  const ts = profile.income.tenants.slice(0, max);
  if (!ts.length) return <p className="muted">{say("No tenants.", "Niciun chiriaș.")}</p>;
  const asOf = profile.asOf;
  return (
    <div className="scroll">
      <table className="tbl">
        <thead>
          <tr>
            <th>{say("Tenant", "Chiriaș")}</th>
            <th className="num">{say("Rent a year", "Chirie pe an")}</th>
            <th className="num">{say("Share", "Pondere")}</th>
            <th>{say("Credit grade", "Nota de credit")}</th>
            <th className="num">{say("Security held", "Garanții")}</th>
            <th>{say("Next end or break", "Următoarea expirare sau reziliere")}</th>
            <th className="num">{say("Unpaid", "Neplătit")}</th>
          </tr>
        </thead>
        <tbody>
          {ts.map((t) => {
            const months = t.rent > 0 ? t.security / (t.rent / 12) : 0;
            const soon = t.nextEvent != null && t.nextEvent <= addYear(asOf);
            return (
              <tr key={t.key}>
                <td><b>{t.label}</b></td>
                <td className="num">{money(t.rent, currency, locale)}</td>
                <td className="num">{pct(t.pct, locale, 1)}{t.pct >= 0.2 && <span className={`urgent ${t.pct >= 0.4 ? "" : "warn"}`}>{t.pct >= 0.4 ? say("act now", "acționează") : say("watch", "atenție")}</span>}</td>
                <td>{t.grade == null ? <span className="muted">{gradeLabel(null, locale)}</span> : <span className={`badge ${t.grade >= 5 ? "bad" : t.grade >= 4 ? "warn" : ""}`}>{gradeLabel(t.grade, locale)}</span>}</td>
                <td className="num">{t.security > 0 ? <>{money(t.security, currency, locale)}<div className="muted small">{say(`${num(months, locale, 1)} months`, `${num(months, locale, 1)} luni`)}</div></> : <span className="muted">{say("none", "niciuna")}</span>}</td>
                <td className="nowrap">{date(t.nextEvent, locale)}{soon && <span className="urgent warn">{say("within 12 months", "în 12 luni")}</span>}</td>
                <td className="num">{t.arrears > 0.5 ? money(t.arrears, currency, locale) : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function addYear(d: string) {
  return `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;
}

const SEISMIC: Record<string, { en: string; ro: string }> = {
  RsI: { en: "RsI, may collapse", ro: "RsI, se poate prăbuși" },
  RsII: { en: "RsII, major damage", ro: "RsII, avarii majore" },
  RsIII: { en: "RsIII, minor damage", ro: "RsIII, avarii minore" },
  RsIV: { en: "RsIV, expected to hold", ro: "RsIV, rezistă" },
  not_assessed: { en: "No survey", ro: "Fără expertiză" },
  unknown: { en: "Not recorded", ro: "Neînregistrat" },
};
export const seismicLabel = (k: string | null, locale: Locale) => (SEISMIC[k ?? "unknown"] ?? SEISMIC.unknown!)[locale];

export function SeismicBars({ items, locale, currency }: { items: Share[]; locale: Locale; currency: string }) {
  return <ShareBars items={items} locale={locale} currency={currency} label={(s) => seismicLabel(s.key, locale)} tone={(s) => (s.key === "RsI" ? "bad" : s.key === "RsII" ? "warn" : s.key === "unknown" ? "na" : null)} />;
}

export function EpcBars({ items, locale, currency }: { items: Share[]; locale: Locale; currency: string }) {
  const order = ["A+", "A", "B", "C", "D", "E", "F", "G", "unknown"];
  const sorted = [...items].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return <ShareBars items={sorted} locale={locale} currency={currency} max={9} label={(s) => (s.key === "unknown" ? (locale === "ro" ? "Neînregistrat" : "Not recorded") : locale === "ro" ? `Clasa ${s.key}` : `Class ${s.key}`)} tone={(s) => (s.key === "F" || s.key === "G" ? "bad" : s.key === "E" ? "warn" : s.key === "unknown" ? "na" : null)} />;
}

export function Coverage({ profile, locale }: { profile: RiskProfile; locale: Locale }) {
  const say = sayer(locale);
  return (
    <div className="barlist">
      {profile.coverage.map((c) => (
        <div key={c.key} className="row">
          <span className="name">{c.name[locale]}</span>
          <span className="num">{c.share == null ? say("not needed", "nu e cazul") : pct(c.share, locale, 0)}</span>
          <span className="track"><i className={c.share == null ? undefined : c.share < 0.5 ? "t-bad" : c.share < 0.9 ? "t-warn" : "t-good"} style={{ width: `${(c.share ?? 0) * 100}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

/** Base against stressed, side by side, with the change. */
export function StressTable({ r, locale, currency }: { r: StressResult; locale: Locale; currency: string }) {
  const say = sayer(locale);
  const rows: { label: string; f: (x: StressResult["base"]) => number | null; kind: "money" | "pct" | "ratio" | "count"; worse: "down" | "up" }[] = [
    { label: say("NOI over 12 months", "NOI pe 12 luni"), f: (x) => x.noi, kind: "money", worse: "down" },
    { label: say("Value", "Valoare"), f: (x) => x.value, kind: "money", worse: "down" },
    { label: say("Loan to value", "Credit raportat la valoare"), f: (x) => x.ltv, kind: "pct", worse: "up" },
    { label: say("Interest cover", "Acoperirea dobânzii"), f: (x) => x.icr, kind: "ratio", worse: "down" },
    { label: say("Debt service cover", "Acoperirea serviciului datoriei"), f: (x) => x.dscr, kind: "ratio", worse: "down" },
    { label: say("Debt yield", "Randamentul datoriei"), f: (x) => x.debtYield, kind: "pct", worse: "down" },
    { label: say("Bank limits breached", "Limite ale băncii depășite"), f: (x) => x.breaches, kind: "count", worse: "up" },
    { label: say("Equity to bring LTV back within limits", "Capital pentru a readuce LTV în limite"), f: (x) => x.equityToCure, kind: "money", worse: "up" },
  ];
  const show = (v: number | null, kind: string) => (v == null ? "–" : kind === "money" ? money(v, currency, locale) : kind === "pct" ? pct(v, locale, 1) : kind === "ratio" ? `${num(v, locale, 2)}x` : num(v, locale, 0));
  return (
    <table className="tbl">
      <thead><tr><th /><th className="num">{say("Today", "Azi")}</th><th className="num">{say("Under stress", "În scenariu")}</th><th className="num">{say("Change", "Variație")}</th></tr></thead>
      <tbody>
        {rows.map((row) => {
          const a = row.f(r.base);
          const b = row.f(r.stressed);
          const d = a != null && b != null ? b - a : null;
          const bad = d != null && Math.abs(d) > 1e-9 && (row.worse === "up" ? d > 0 : d < 0);
          return (
            <tr key={row.label}>
              <td>{row.label}</td>
              <td className="num">{show(a, row.kind)}</td>
              <td className="num"><b>{show(b, row.kind)}</b></td>
              <td className={`num ${bad ? "neg" : ""}`}>{d == null || Math.abs(d) < 1e-9 ? "–" : row.kind === "pct" ? `${d > 0 ? "+" : ""}${num(d * 100, locale, 1)} ${say("pts", "pp")}` : row.kind === "ratio" ? `${d > 0 ? "+" : ""}${num(d, locale, 2)}x` : row.kind === "count" ? `${d > 0 ? "+" : ""}${num(d, locale, 0)}` : `${d > 0 ? "+" : ""}${money(d, currency, locale)}`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const KIND: Record<WatchItem["kind"], { en: string; ro: string }> = {
  property: { en: "Property", ro: "Proprietate" },
  loan: { en: "Loan", ro: "Credit" },
  tenant: { en: "Tenant", ro: "Chiriaș" },
  unit: { en: "Unit", ro: "Unitate" },
};

export function Watchlist({ items, locale, currency, max = 12 }: { items: WatchItem[]; locale: Locale; currency: string; max?: number }) {
  const say = sayer(locale);
  if (!items.length) return <p className="muted">{say("Nothing needs attention.", "Nimic nu necesită atenție.")}</p>;
  const title = (w: WatchItem) => (w.id.startsWith("grade-") ? gradeLabel(Number(w.id.slice(6)), locale) : w.title);
  const href = (w: WatchItem) => (w.kind === "loan" ? `/debt/${w.id}` : w.kind === "unit" && w.propertyId ? `/risk/${w.propertyId}/${w.id}` : w.propertyId ? `/risk/${w.propertyId}${w.kind === "tenant" ? "#tenants" : ""}` : null);
  const list = (xs: WatchItem[]) => xs.map((w, i) => {
    const h = href(w);
    return (
      <li key={`${w.kind}-${w.id}-${i}`} className="watch">
        <Level level={w.level} locale={locale} />
        <div className="grow">
          <div><span className="muted small">{KIND[w.kind][locale]}</span> {h ? <Link className="link" href={h}><b>{title(w)}</b></Link> : <b>{title(w)}</b>}</div>
          <div>{w.text[locale]}{w.date && <> {say("Date:", "Data:")} {date(w.date, locale)}.</>}</div>
        </div>
        <span className="num muted small">{w.amount > 0 ? money(w.amount, currency, locale) : ""}</span>
      </li>
    );
  });
  return (
    <>
      <ul className="watchlist">{list(items.slice(0, max))}</ul>
      {items.length > max && (
        <details className="more">
          <summary>{say(`Show ${items.length - max} more`, `Arată încă ${items.length - max}`)}</summary>
          <ul className="watchlist">{list(items.slice(max))}</ul>
        </details>
      )}
    </>
  );
}

/** "0.5 percentage points", "1 percentage point", "2 puncte procentuale". */
export function points(bp: number, locale: Locale) {
  const n = bp / 100;
  const s = num(n, locale, Number.isInteger(n) ? 0 : 1);
  if (locale === "ro") return `${s} ${n === 1 ? "punct procentual" : "puncte procentuale"}`;
  return `${s} percentage point${n === 1 ? "" : "s"}`;
}

export function familyTitle(k: RiskFamily, locale: Locale) {
  return famName(k, locale);
}

export type { RiskKey };
