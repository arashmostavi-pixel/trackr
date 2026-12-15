import { METRIC, type MetricFormat } from "@trackr/domain";
import { delta, metric } from "@/lib/format";
import type { Locale } from "@/lib/i18n";

export function Tip({ text }: { text: string }) {
  return (
    <span className="tip" tabIndex={0} role="note" aria-label={text} data-tip={text}>
      i
    </span>
  );
}

export interface KpiProps {
  /** Key into the metric definitions: gives the label, the tooltip and the format. */
  metricKey: string;
  value: number | null;
  locale: Locale;
  currency: string;
  /** Same metric at the comparison date. */
  previous?: number | null;
  compareLabel?: string;
  unit?: string;
  /** Extra lines under the value, e.g. "Budget €5.2M". */
  notes?: { label: string; value: string; tone?: "good" | "bad" | "flat" }[];
  format?: MetricFormat;
  label?: string;
  /** "row" renders one line of a ruled schedule (label, figure, change) instead of a tile. */
  variant?: "tile" | "row";
  /** One of the page's headline figures: set larger. */
  emphasis?: boolean;
}

/** A figure with its unit set smaller: "109,85" + " mil. EUR", "88,3" + " %". The split is at the last digit. */
export function Fig({ text }: { text: string }) {
  const m = /^(.*\d)(\D+)$/.exec(text);
  if (!m) return <>{text}</>;
  return <>{m[1]}<span className="unit">{m[2]}</span></>;
}

/** One KPI tile. The definition shown in the tooltip is the single documented one. */
export function Kpi(p: KpiProps) {
  const def = METRIC[p.metricKey];
  const format = p.format ?? def?.format ?? "count";
  const d = p.previous === undefined ? null : delta(p.value, p.previous ?? null, format, p.locale);
  const better = def?.higherIsBetter;
  const tone = !d || d.sign === 0 || better == null ? "flat" : (d.sign > 0) === better ? "good" : "bad";
  if (p.variant === "row")
    return (
      <tr>
        <th scope="row">
          <span className="lab">
            {p.label ?? def?.name[p.locale] ?? p.metricKey}
            {def && <Tip text={def.definition[p.locale]} />}
          </span>
        </th>
        <td className="sch-val">
          <Fig text={metric(p.value, format, p.currency, p.locale)} />
          {p.unit && p.value != null && <small>{p.unit}</small>}
        </td>
        <td className="sch-sub">
          {d && (
            <span>
              <span className={`chip ${tone}`}>{d.text}</span> {p.compareLabel}
            </span>
          )}
          {p.notes?.map((n) => (
            <span key={n.label}>
              {n.label}{n.value ? <> <span className={`chip ${n.tone ?? "flat"}`}>{n.value}</span></> : null}
            </span>
          ))}
        </td>
      </tr>
    );
  return (
    <div className={p.emphasis ? "kpi head" : "kpi"}>
      <div className="lab">
        {p.label ?? def?.name[p.locale] ?? p.metricKey}
        {def && <Tip text={def.definition[p.locale]} />}
      </div>
      <div className="val">
        <Fig text={metric(p.value, format, p.currency, p.locale)} />
        {p.unit && p.value != null && <small>{p.unit}</small>}
      </div>
      <div className="sub">
        {d && (
          <span>
            <span className={`chip ${tone}`}>{d.text}</span> {p.compareLabel}
          </span>
        )}
        {p.notes?.map((n) => (
          <span key={n.label}>
            {n.label}{n.value ? <> <span className={`chip ${n.tone ?? "flat"}`}>{n.value}</span></> : null}
          </span>
        ))}
      </div>
    </div>
  );
}
