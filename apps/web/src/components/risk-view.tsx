/**
 * Building blocks of the Risks tab. Server components: every figure is computed by
 * @trackr/domain and only formatted here. Every colour also carries a word.
 */
import { RowLink } from "@/components/row-link";
import {
  type LoanRisk,
  type PlanItem,
  type PlanStatus,
  type RiskTabIndicator,
  thresholdOf,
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
  riskIndicator,
} from "@trackr/domain";
import { TenantLink } from "@/components/tenant-link";
import { Tip } from "@/components/kpi";
import { date, money, num, pct } from "@/lib/format";
import { type Locale, sayer } from "@/lib/i18n";

/** Generic words, for places with no single signal behind them. */
export const LEVEL_WORD: Record<RiskLevel, { en: string; ro: string }> = {
  good: { en: "In line", ro: "În linie" },
  warn: { en: "Worth a look", ro: "De revăzut" },
  bad: { en: "Needs a decision", ro: "Necesită decizie" },
  na: { en: "No data", ro: "Fără date" },
};

/**
 * Words for one signal. A limit (set by a lender) is within, close to or over the limit.
 * A target (the owner's own comfort level) is on or past target; past target is a prompt to review.
 */
export function signalWord(i: Pick<RiskTabIndicator, "kind" | "worse">, level: RiskLevel, locale: Locale, short = false): string {
  const ro = locale === "ro";
  if (level === "na") return short ? (ro ? "fără date" : "no data") : ro ? "Fără date" : "No data";
  if (i.kind === "limit") {
    if (level === "good") return short ? (ro ? "în limită" : "within") : ro ? "În limită" : "Within limit";
    if (level === "warn") return short ? (ro ? "aproape" : "close") : ro ? "Aproape de limită" : "Close to limit";
    return short ? (ro ? "depășit" : "over") : ro ? "Peste limită" : "Over limit";
  }
  if (level === "good") return short ? (ro ? "în țintă" : "on target") : ro ? "În țintă" : "On target";
  if (level === "warn") return short ? (ro ? "de revăzut" : "review") : i.worse === "above" ? (ro ? "Peste țintă" : "Above target") : ro ? "Sub țintă" : "Below target";
  return short ? (ro ? "decizie" : "decide") : ro ? "Necesită decizie" : "Needs a decision";
}

export function Level({ level, locale, signal }: { level: RiskLevel; locale: Locale; signal?: Pick<RiskTabIndicator, "kind" | "worse"> }) {
  return <span className={`badge ${level === "na" ? "" : level}`}>{signal ? signalWord(signal, level, locale) : LEVEL_WORD[level][locale]}</span>;
}

/** "35% or less", "at least 1.50x", "close from 60%, over 70%". */
export function targetText(i: RiskTabIndicator, profile: RiskProfile, locale: Locale): string {
  const t = thresholdOf(i, profile.settings);
  const ro = locale === "ro";
  const v = (x: number) => fmt(i.format, x, locale);
  if (i.kind === "limit") {
    if (i.key === "covenantHeadroom") return ro ? "contractul de credit" : "the loan agreement";
    return ro ? `aproape de la ${v(t.warn)}, depășit ${i.worse === "above" ? "peste" : "sub"} ${v(t.bad!)}` : `close from ${v(t.warn)}, over ${i.worse === "above" ? "above" : "below"} ${v(t.bad!)}`;
  }
  if (t.warn <= 0.001 && i.format === "pct") return ro ? "zero" : "none";
  return i.worse === "above" ? (ro ? `sub ${v(t.warn)}` : `below ${v(t.warn)}`) : ro ? `cel puțin ${v(t.warn)}` : `at least ${v(t.warn)}`;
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
              <span className={`badge ${st.level === "na" ? "" : st.level}`}>{st.bad ? say(`${st.bad} to decide`, `${st.bad} de decis`) : st.warn ? say(`${st.warn} to review`, `${st.warn} de revăzut`) : st.level === "na" ? LEVEL_WORD.na[locale] : say("In line", "În linie")}</span>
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
        <tr><th>{say("Signal", "Indicator")}</th><th className="num">{say("Value", "Valoare")}</th><th>{say("Target or limit", "Țintă sau limită")}</th><th>{say("State", "Stare")}</th></tr>
      </thead>
      <tbody>
        {RISK_TAB_INDICATORS.filter((i) => i.family === family).map((i) => <SignalRow key={i.key} i={i} profile={profile} locale={locale} />)}
        {extra}
      </tbody>
    </table>
  );
}

/** Rows for chosen signals, to sit inside another table. */
export function IndicatorRows({ profile, keys, locale }: { profile: RiskProfile; keys: RiskKey[]; locale: Locale }) {
  return (
    <>
      {keys.map((k) => <SignalRow key={k} i={riskIndicator(k)} profile={profile} locale={locale} />)}
    </>
  );
}

function SignalRow({ i, profile, locale }: { i: RiskTabIndicator; profile: RiskProfile; locale: Locale }) {
  const lv = profile.levels[i.key];
  return (
    <tr>
      <td><span className="lab-tip">{i.name[locale]} <Tip text={`${i.rule[locale]} ${i.why[locale]}`} /></span></td>
      <td className="num"><b>{fmt(i.format, profile.values[i.key], locale)}</b></td>
      <td className="muted small">{targetText(i, profile, locale)}</td>
      <td>{profile.values[i.key] == null && lv === "good" ? <span className="muted small">{locale === "ro" ? "nu se aplică" : "not applicable"}</span> : <Level level={lv} locale={locale} signal={i} />}</td>
    </tr>
  );
}

/** A plain row for figures that inform without a limit. */
export function InfoRow({ label, value, tip }: { label: string; value: string; tip?: string }) {
  return (
    <tr>
      <td><span className="lab-tip">{label} {tip && <Tip text={tip} />}</span></td>
      <td className="num"><b>{value}</b></td>
      <td />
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
                <th scope="row"><RowLink className="link" href={href(r.id)}>{r.name}</RowLink></th>
                {cols.map((c) => {
                  const lv = r.levels[c.key];
                  return (
                    <td key={c.key} className={`hm ${lv}`} title={c.rule[locale]}>
                      <span className="hm-v">{fmt(c.format, r.values[c.key], locale).replace(/ (years|ani|months|luni)$/, "")}</span>
                      {lv === "warn" || lv === "bad" ? <span className="hm-w">{signalWord(c, lv, locale, true)}</span> : <span className="sr">{signalWord(c, lv, locale)}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        <span><span className="dot hm good" />{say("On target or within limit", "În țintă sau în limită")}</span>
        <span><span className="dot hm warn" />{say("Past your target, or close to a lender's limit", "Peste ținta ta sau aproape de limita creditorului")}</span>
        <span><span className="dot hm bad" />{say("Over a lender's limit, or a legal or safety matter", "Peste limita creditorului sau o problemă legală sau de siguranță")}</span>
        <span><span className="dot hm na" />{LEVEL_WORD.na[locale]}</span>
      </div>
      <details className="more">
        <summary>{say("How the colours are decided", "Cum se aleg culorile")}</summary>
        <table className="tbl" style={{ marginTop: 6 }}>
          <tbody>
            {cols.map((c) => <tr key={c.key}><td className="nowrap"><b>{c.name[locale]}</b></td><td>{c.rule[locale]} {c.why[locale]}</td></tr>)}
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
              <td><RowLink className="link" href={`/debt/${l.id}`}><b>{l.name}</b></RowLink><div className="muted small">{l.lender}</div></td>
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
          const lv: RiskLevel = r.icr == null ? "na" : r.icr < thresholdOf(ind, profile.settings).warn ? "warn" : "good";
          return (
            <tr key={r.bp}>
              <td>{points(r.bp, locale)}</td>
              <td className="num">{money(r.interest, currency, locale)}</td>
              <td className="num">{fmt("ratio", r.icr, locale)} {lv === "warn" && <span className="urgent warn">{signalWord(ind, lv, locale, true)}</span>}</td>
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
                <td><TenantLink id={t.key} name={t.label}><b>{t.label}</b></TenantLink></td>
                <td className="num">{money(t.rent, currency, locale)}</td>
                <td className="num">{pct(t.pct, locale, 1)}</td>
                <td>{t.grade == null ? <span className="muted">{gradeLabel(null, locale)}</span> : <span className={`badge ${t.grade >= 5 ? "bad" : t.grade >= 4 ? "warn" : ""}`}>{gradeLabel(t.grade, locale)}</span>}</td>
                <td className="num">{t.security > 0 ? <>{money(t.security, currency, locale)}<div className="muted small">{say(`${num(months, locale, 1)} months`, `${num(months, locale, 1)} luni`)}</div></> : <span className="muted">{say("none", "niciuna")}</span>}</td>
                <td className="nowrap">{date(t.nextEvent, locale)}{soon && <div className="muted small">{say("within 12 months", "în 12 luni")}</div>}</td>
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

export const STATUS_WORD: Record<PlanStatus, { en: string; ro: string }> = {
  decision: { en: "Decision needed", ro: "Necesită decizie" },
  late: { en: "Late", ro: "Întârziat" },
  now: { en: "To do", ro: "De făcut" },
  planned: { en: "Planned", ro: "Planificat" },
  on_track: { en: "On track", ro: "Conform planului" },
};

export const STAGES: { key: string; en: string; ro: string }[] = [
  { key: "none", en: "Not started", ro: "Neîncepută" },
  { key: "contacted", en: "Tenant contacted", ro: "Chiriaș contactat" },
  { key: "negotiating", en: "Negotiating", ro: "În negociere" },
  { key: "heads_of_terms", en: "Terms agreed", ro: "Condiții agreate" },
  { key: "signed", en: "Signed", ro: "Semnată" },
  { key: "lost", en: "Tenant leaving", ro: "Chiriașul pleacă" },
];

export const PLAN_KIND: Record<PlanItem["kind"], { en: string; ro: string }> = {
  lease: { en: "Lease", ro: "Contract" },
  leases: { en: "Apartments", ro: "Apartamente" },
  loan: { en: "Loan", ro: "Credit" },
  covenant: { en: "Covenant", ro: "Covenant" },
  hedge: { en: "Interest rate", ro: "Dobândă" },
  insurance: { en: "Insurance", ro: "Asigurare" },
  seismic: { en: "Seismic", ro: "Seismic" },
  energy: { en: "Energy", ro: "Energie" },
  tenant: { en: "Tenant", ro: "Chiriaș" },
  arrears: { en: "Late rent", ro: "Restanțe" },
  vacancy: { en: "Empty space", ro: "Spațiu liber" },
  data: { en: "Data", ro: "Date" },
};

export function StatusBadge({ item, locale }: { item: Pick<PlanItem, "status" | "severity">; locale: Locale }) {
  const cls = item.severity === "bad" ? "bad" : item.severity === "warn" ? "warn" : item.severity === "good" ? "good" : item.status === "now" ? "accent" : "";
  return <span className={`badge ${cls}`}>{STATUS_WORD[item.status][locale]}</span>;
}

function impactText(w: PlanItem, locale: Locale, currency: string) {
  if (w.impact <= 0) return "";
  const v = money(w.impact, currency, locale);
  const ro = locale === "ro";
  return w.impactKind === "expected" ? (ro ? `${v} cost așteptat` : `${v} expected cost`)
    : w.impactKind === "per_year" ? (ro ? `${v} pe an` : `${v} a year`)
    : w.impactKind === "per_month" ? (ro ? `${v} pe lună` : `${v} a month`)
    : ro ? `${v} în joc` : `${v} at stake`;
}

/** Each item: where it stands, when to act, what is happening, the next step and the money involved. */
export function ActionPlan({ items, locale, currency, stageForm, empty }: { items: PlanItem[]; locale: Locale; currency: string; stageForm?: (w: PlanItem) => React.ReactNode; empty?: string }) {
  const say = sayer(locale);
  if (!items.length) return <p className="muted" style={{ margin: 0 }}>{empty ?? say("Nothing to plan.", "Nimic de planificat.")}</p>;
  const href = (w: PlanItem) => (w.loanId ? `/debt/${w.loanId}` : w.unitId && w.propertyId ? `/risk/${w.propertyId}/${w.unitId}` : w.propertyId ? `/risk/${w.propertyId}` : null);
  return (
    <ul className="plan">
      {items.map((w) => {
        const h = href(w);
        const title = w.kind === "data" ? say("Data to fill in", "Date de completat") : w.title;
        return (
          <li key={w.key} className="plan-item">
            <div className="plan-when">
              <StatusBadge item={w} locale={locale} />
              {w.actBy && w.status !== "on_track" && <div className="muted small">{w.actBy <= new Date().toISOString().slice(0, 10) ? say(`due since ${date(w.actBy, locale)}`, `de la ${date(w.actBy, locale)}`) : say(`from ${date(w.actBy, locale)}`, `din ${date(w.actBy, locale)}`)}</div>}
            </div>
            <div className="plan-what">
              <div>
                <span className="muted small">{PLAN_KIND[w.kind][locale]}</span>{" "}
                {w.tenantId && (w.kind === "tenant" || w.kind === "arrears") ? <TenantLink id={w.tenantId} name={title}><b>{title}</b></TenantLink> : h ? <RowLink className="link" href={h}><b>{title}</b></RowLink> : <b>{title}</b>}
                {w.tenantId && w.kind === "lease" && <> <RowLink className="link small" href={`/tenants/${w.tenantId}`}>{sayer(locale)("tenant page", "pagina chiriașului")}</RowLink></>}
                {w.propertyName && w.title !== w.propertyName && <span className="muted small"> {say("in", "în")} {w.propertyName}</span>}
                {w.eventDate && <span className="muted small">, {date(w.eventDate, locale)}</span>}
              </div>
              <div>{w.situation[locale]}</div>
              <div className="plan-next">{w.next[locale]}</div>
              {stageForm && w.kind === "lease" && stageForm(w)}
            </div>
            <div className="plan-money num small">{impactText(w, locale, currency)}</div>
          </li>
        );
      })}
    </ul>
  );
}

/** The plan in three groups: what needs doing now, what is planned, what is on track. */
export function ActionPlanGroups({ items, locale, currency, stageForm }: { items: PlanItem[]; locale: Locale; currency: string; stageForm?: (w: PlanItem) => React.ReactNode }) {
  const say = sayer(locale);
  const now = items.filter((w) => w.status === "decision" || w.status === "late" || w.status === "now");
  const planned = items.filter((w) => w.status === "planned");
  const onTrack = items.filter((w) => w.status === "on_track");
  return (
    <>
      <h3 className="sub-h">{say(`To do now (${now.length})`, `De făcut acum (${now.length})`)}</h3>
      <ActionPlan items={now} locale={locale} currency={currency} stageForm={stageForm} empty={say("Nothing is due now.", "Nimic nu e de făcut acum.")} />
      {planned.length > 0 && (
        <details className="more">
          <summary>{say(`Planned (${planned.length})`, `Planificate (${planned.length})`)}</summary>
          <ActionPlan items={planned} locale={locale} currency={currency} stageForm={stageForm} />
        </details>
      )}
      {onTrack.length > 0 && (
        <details className="more">
          <summary>{say(`On track (${onTrack.length})`, `Conform planului (${onTrack.length})`)}</summary>
          <ActionPlan items={onTrack} locale={locale} currency={currency} stageForm={stageForm} />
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
