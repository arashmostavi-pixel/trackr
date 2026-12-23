import { type ExpiryRow, expiryStep, RISK_INDICATORS, type RiskRow } from "@trackr/domain";
import Link from "next/link";
import { money, num, pct } from "@/lib/format";
import type { Locale } from "@/lib/i18n";

/** Every coloured cell also says in words how urgent it is; colour is never the only signal. */
const LEVEL = {
  good: { en: "fine", ro: "în regulă", word: false },
  warn: { en: "review", ro: "de revăzut", word: true },
  bad: { en: "high", ro: "ridicat", word: true },
  na: { en: "no data", ro: "fără date", word: false },
  info: { en: "normal for apartments", ro: "normal la apartamente", word: false },
} as const;

function show(format: "pct" | "years" | "ratio", v: number | null, locale: Locale) {
  if (v == null) return "–";
  if (format === "pct") return pct(v, locale, v > 0 && v < 0.1 ? 1 : 0);
  if (format === "years") return num(v, locale, 1);
  return `${num(v, locale, 2)}x`;
}

/**
 * Risk by property: one row per property, one column per warning sign. Every cell prints its
 * number; the colour comes from a fixed limit, listed under the table.
 */
export function RiskHeatmap({ rows, locale, propertyHref }: { rows: RiskRow[]; locale: Locale; propertyHref: ((id: string) => string) | null }) {
  const ro = locale === "ro";
  if (rows.length === 0) return null;
  return (
    <section className="card">
      <div className="scroll">
        <table className="heat">
          <thead>
            <tr>
              <th scope="col">{ro ? "Proprietate" : "Property"}</th>
              {RISK_INDICATORS.map((i) => (
                <th key={i.key} scope="col" title={i.rule[locale]}>{i.name[locale]}{i.format === "years" ? (ro ? " (ani)" : " (years)") : ""}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">{propertyHref ? <Link className="link" href={propertyHref(r.id)}>{r.name}</Link> : r.name}</th>
                {r.cells.map((c) => {
                  const ind = RISK_INDICATORS.find((i) => i.key === c.key)!;
                  // No loan on the building is a fact, not a gap in the data.
                  if ((c.key === "ltv" || c.key === "dscr") && c.value == null) return <td key={c.key} className="hm none"><span className="hm-w">{ro ? "fără credit" : "no loan"}</span></td>;
                  return (
                    <td key={c.key} className={`hm ${c.level === "info" ? "" : c.level === "bad" && ind.kind === "target" ? "warn" : c.level}`} title={c.level === "info" ? (ro ? "Contractele de un an sunt normale la apartamente, deci nu se colorează." : "One-year leases are normal for apartments, so this is not coloured.") : ind.rule[locale]}>
                      <span className="hm-v">{show(ind.format, c.value, locale)}</span>
                      {c.level === "bad" && ind.kind === "limit" ? <span className="hm-w">{ro ? "peste limită" : "over limit"}</span> : LEVEL[c.level].word ? <span className="hm-w">{LEVEL[c.level][locale]}</span> : <span className="sr">{LEVEL[c.level][locale]}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        <span><span className="dot hm good" />{ro ? "În regulă" : "Fine"}</span>
        <span><span className="dot hm warn" />{ro ? "De revăzut, sau ridicat față de țintă" : "Worth a review, or high against the target"}</span>
        <span><span className="dot hm bad" />{ro ? "Peste limita creditorului" : "Over a lender's line"}</span>
        <span><span className="dot hm na" />{ro ? "Fără date" : "No data"}</span>
        <span>{ro ? "Locuințe: durata și expirările nu se colorează, contractele scurte sunt normale." : "Apartments: lease length and rent ending are not coloured; short leases are normal."}</span>
      </div>
      <details className="more" style={{ marginTop: 8 }}>
        <summary>{ro ? "Cum se aleg culorile" : "How the colours are decided"}</summary>
        <table className="tbl" style={{ marginTop: 6 }}>
          <tbody>
            {RISK_INDICATORS.map((i) => (
              <tr key={i.key}><td style={{ whiteSpace: "nowrap" }}><b>{i.name[locale]}</b></td><td>{i.rule[locale]}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

/** Lease expiries by property and year: the darker the cell, the larger the share of that property's rent ending then. */
export function ExpiryHeatmap({ rows, locale, currency, propertyHref }: { rows: ExpiryRow[]; locale: Locale; currency: string; propertyHref: ((id: string) => string) | null }) {
  const ro = locale === "ro";
  if (rows.length === 0) return null;
  const heads = rows[0]!.cells.map((_, i, all) => (i === 0 ? (ro ? "Următoarele 12 luni" : "Next 12 months") : i === all.length - 1 ? (ro ? "Mai târziu" : "Later") : ro ? `Anul ${i + 1}` : `Year ${i + 1}`));
  return (
    <section className="card">
      <div className="scroll">
        <table className="heat">
          <thead>
            <tr>
              <th scope="col">{ro ? "Proprietate" : "Property"}</th>
              <th scope="col" className="num">{ro ? "Chirie pe an" : "Rent a year"}</th>
              {heads.map((h) => <th key={h} scope="col">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id ?? "all"} className={r.id ? undefined : "total"}>
                <th scope="row">{r.id == null ? (ro ? "Tot portofoliul" : "Whole portfolio") : propertyHref ? <Link className="link" href={propertyHref(r.id)}>{r.name}</Link> : r.name}</th>
                <td className="num">{money(r.rentAnnual, currency, locale)}</td>
                {r.cells.map((c) => (
                  <td key={c.label} className={`hm step${expiryStep(c.pct)}`} title={money(c.rentAnnual, currency, locale, { compact: false })}>
                    <span className="hm-v">{c.pct <= 0 ? "–" : pct(c.pct, locale, c.pct < 0.1 ? 1 : 0)}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        <span>{ro ? "Pondere din chiria proprietății care expiră:" : "Share of the property's rent that ends:"}</span>
        <span><span className="dot hm step1" />{ro ? "sub 10%" : "under 10%"}</span>
        <span><span className="dot hm step2" />10–25%</span>
        <span><span className="dot hm step3" />25–50%</span>
        <span><span className="dot hm step4" />{ro ? "peste 50%" : "over 50%"}</span>
      </div>
    </section>
  );
}
