import type { Shock } from "@trackr/domain";
import { money, pct } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { sayer } from "@/lib/i18n";

export const ratio = (v: number | null | undefined, locale: Locale) =>
  v == null || !Number.isFinite(v) ? "–" : `${new Intl.NumberFormat(locale === "ro" ? "ro-RO" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}x`;

/** A change shown with its sign; worse is red. `better` says which direction is good. */
export function Delta({ v, kind, locale, currency, better = "up" }: { v: number | null | undefined; kind: "money" | "pct" | "pts" | "ratio" | "count"; locale: Locale; currency?: string; better?: "up" | "down" }) {
  if (v == null || !Number.isFinite(v) || Math.abs(v) < 1e-9) return <span className="muted">–</span>;
  const good = better === "up" ? v > 0 : v < 0;
  const sign = v > 0 ? "+" : "−";
  const a = Math.abs(v);
  const nf = new Intl.NumberFormat(locale === "ro" ? "ro-RO" : "en-GB", { maximumFractionDigits: 1, minimumFractionDigits: kind === "pts" ? 1 : 0 });
  const text = kind === "money" ? money(a, currency ?? "EUR", locale) : kind === "pct" ? pct(a, locale, 1) : kind === "pts" ? `${nf.format(a * 100)} ${locale === "ro" ? "pp" : "pts"}` : kind === "count" ? nf.format(a) : ratio(a, locale);
  return <span className={good ? "pos" : "neg"}>{sign}{text}</span>;
}

/** One line describing a scenario's changes in words. */
export function shockText(s: Shock, locale: Locale) {
  const say = sayer(locale);
  const p = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(Math.abs(v * 100) % 1 ? 1 : 0)}`;
  const parts: string[] = [];
  if (s.rent) parts.push(say(`rents ${p(s.rent)}%`, `chirii ${p(s.rent)}%`));
  if (s.vacancy) parts.push(say(`empty space +${(s.vacancy * 100).toFixed(0)} pts`, `spațiu liber +${(s.vacancy * 100).toFixed(0)} pp`));
  if (s.yieldShift) parts.push(say(`yields ${p(s.yieldShift)} pts`, `randamente ${p(s.yieldShift)} pp`));
  if (s.value) parts.push(say(`values ${p(s.value)}%`, `valori ${p(s.value)}%`));
  if (s.rate) parts.push(say(`rates ${p(s.rate)} pts`, `dobânzi ${p(s.rate)} pp`));
  if (s.costs) parts.push(say(`costs ${p(s.costs)}%`, `costuri ${p(s.costs)}%`));
  if (s.fx) parts.push(say(`other currency ${p(s.fx)}%`, `cealaltă monedă ${p(s.fx)}%`));
  if (s.topTenants) parts.push(say(`${s.topTenants} largest tenant${s.topTenants > 1 ? "s" : ""} leave`, `pleacă ${s.topTenants} cei mai mari chiriași`));
  return parts.length ? parts.join(", ") : say("no change", "fără schimbări");
}

/** The custom scenario fields, in percentages. */
export function ShockFields({ s, locale }: { s: Shock; locale: Locale }) {
  const say = sayer(locale);
  const v = (x: number) => (x ? String(+(x * 100).toFixed(2)) : "");
  return (
    <div className="form-grid shock-grid">
      <label className="field"><span>{say("Rent change, %", "Schimbare chirii, %")}</span><input type="text" inputMode="decimal" name="rent" defaultValue={v(s.rent)} placeholder="-10" /></label>
      <label className="field"><span>{say("More empty space, points", "Spațiu liber în plus, puncte")}</span><input type="text" inputMode="decimal" name="vac" defaultValue={v(s.vacancy)} placeholder="5" /></label>
      <label className="field"><span>{say("Valuation yields, points", "Randamente de evaluare, puncte")}</span><input type="text" inputMode="decimal" name="yld" defaultValue={v(s.yieldShift)} placeholder="0.5" /></label>
      <label className="field"><span>{say("Further value change, %", "Altă schimbare a valorii, %")}</span><input type="text" inputMode="decimal" name="val" defaultValue={v(s.value)} placeholder="0" /></label>
      <label className="field"><span>{say("Interest rates, points", "Dobânzi, puncte")}</span><input type="text" inputMode="decimal" name="rate" defaultValue={v(s.rate)} placeholder="2" /></label>
      <label className="field"><span>{say("Operating costs, %", "Costuri de exploatare, %")}</span><input type="text" inputMode="decimal" name="cost" defaultValue={v(s.costs)} placeholder="10" /></label>
      <label className="field"><span>{say("Other currency, %", "Cealaltă monedă, %")}</span><input type="text" inputMode="decimal" name="fx" defaultValue={v(s.fx)} placeholder="-10" /></label>
      <label className="field"><span>{say("Largest tenants that leave", "Cei mai mari chiriași care pleacă")}</span><input type="number" min={0} max={10} name="top" defaultValue={s.topTenants || ""} placeholder="0" /></label>
    </div>
  );
}
