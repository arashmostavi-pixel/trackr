import type { Dashboard, FindingGroup } from "@trackr/domain";
import { money, num, pct } from "./format";
import type { Locale } from "./i18n";

/**
 * The briefing: five sentences an asset manager would say about the portfolio this month,
 * written from the dashboard figures by fixed templates. No model writes them; the same
 * figures always give the same words.
 */
export type Seg = { t: string; b?: boolean; tone?: "good" | "bad" };
export type Sentence = { topic: string; segs: Seg[] };

const signedPct = (v: number, locale: Locale) => `${v > 0 ? "+" : ""}${pct(v, locale, 1)}`;

export function briefing(dash: Dashboard, prev: Dashboard | null, groups: FindingGroup[], locale: Locale, subject: "portfolio" | "property" = "portfolio"): Sentence[] {
  const k = dash.portfolio;
  const cur = dash.currency;
  const ro = locale === "ro";
  const out: Sentence[] = [];
  const T = (en: string, r: string) => (ro ? r : en);
  const M = (v: number) => money(v, cur, locale);

  // 1. Income against plan.
  if (k.noiTtm !== 0) {
    const vb = k.noiBudgetTtm ? (k.noiTtm - k.noiBudgetTtm) / Math.abs(k.noiBudgetTtm) : null;
    const vy = k.noiPriorTtm ? (k.noiTtm - k.noiPriorTtm) / Math.abs(k.noiPriorTtm) : null;
    const s: Seg[] = [{ t: ro ? `În ultimele 12 luni, ${subject === "property" ? "proprietatea" : "portofoliul"} a adus un venit operațional net de ` : `Over the last 12 months the ${subject} earned ` }, { t: M(k.noiTtm), b: true }];
    if (!ro) s.push({ t: " of net operating income" });
    if (vb != null) {
      const above = vb >= 0;
      s.push({ t: ", " }, { t: ro ? `${pct(Math.abs(vb), locale, 1)} ${above ? "peste" : "sub"} buget` : `${pct(Math.abs(vb), locale, 1)} ${above ? "above" : "below"} budget`, b: true, tone: above ? "good" : "bad" });
    }
    if (vy != null) s.push({ t: ro ? `${vb != null ? " și" : ","} ${signedPct(vy, locale)} față de anul anterior` : `${vb != null ? " and" : ","} ${signedPct(vy, locale)} on the year before` });
    s.push({ t: "." });
    out.push({ topic: T("Income", "Venit"), segs: s });
  }

  // 2. Space and lease length.
  if (k.occPhysical != null) {
    // A building with no income a year ago was not on the books then: there is nothing to compare.
    const dOcc = prev?.portfolio.occPhysical != null && prev.portfolio.noiTtm !== 0 ? k.occPhysical - prev.portfolio.occPhysical : null;
    const next12 = dash.expiryProfile[0]?.breakPct ?? null;
    const s: Seg[] = [{ t: pct(k.occPhysical, locale, 1), b: true }, { t: ro ? " din suprafață este închiriată" : " of the space is let" }];
    if (dOcc != null && Math.abs(dOcc) >= 0.0005) s.push({ t: ro ? ` (${dOcc > 0 ? "+" : ""}${num(dOcc * 100, locale, 1)} pp)` : ` (${dOcc > 0 ? "+" : ""}${num(dOcc * 100, locale, 1)} pts)`, tone: dOcc > 0 ? "good" : "bad" });
    if (next12 != null && next12 > 0) {
      s.push({ t: ro ? "; " : "; " }, { t: pct(next12, locale, 0), b: true }, { t: ro ? " din chirie se poate încheia în următoarele 12 luni" : " of the rent can end in the next 12 months" });
    }
    if (k.waultBreak != null) s.push({ t: ro ? `, durata medie rămasă fiind ${num(k.waultBreak, locale, 1)} ani` : `, with ${num(k.waultBreak, locale, 1)} years left on average` });
    s.push({ t: "." });
    out.push({ topic: T("Space", "Spațiu"), segs: s });
  }

  // 3. Money owed.
  if (k.arrears.total > 0.5) {
    const late = k.arrears.d61_90 + k.arrears.d90plus;
    const share = k.contractedRent > 0 ? k.arrears.total / k.contractedRent : null;
    const s: Seg[] = [{ t: ro ? "Chiriașii datorează " : "Tenants owe " }, { t: M(k.arrears.total), b: true }];
    if (share != null) s.push({ t: ro ? `, ${pct(share, locale, 1)} din chiria pe un an` : `, ${pct(share, locale, 1)} of a year's rent` });
    if (late > 0.5) s.push({ t: ro ? "; " : "; " }, { t: M(late), b: true, tone: "bad" }, { t: ro ? " are peste 60 de zile întârziere" : " is more than 60 days late" });
    s.push({ t: "." });
    out.push({ topic: T("Arrears", "Restanțe"), segs: s });
  } else if (k.contractedRent > 0) {
    out.push({ topic: T("Arrears", "Restanțe"), segs: [{ t: ro ? "Nicio chirie nu este restantă." : "No rent is overdue.", tone: "good" }] });
  }

  // 4. Debt.
  if (k.debt > 0) {
    const tight = dash.covenants.filter((c) => c.headroom != null && c.headroom < 0.15).length;
    const s: Seg[] = [{ t: ro ? "Creditele însumează " : "Debt stands at " }, { t: M(k.debt), b: true }];
    if (k.ltv != null) s.push({ t: ro ? `, ${pct(k.ltv, locale, 1)} din valoare` : `, ${pct(k.ltv, locale, 1)} of value` });
    if (tight > 0) {
      s.push({ t: "; " }, {
        t: ro ? `${tight} ${tight === 1 ? "covenant are" : "covenante au"} sub 15% marjă` : `${tight} covenant${tight === 1 ? " has" : "s have"} less than 15% headroom`,
        b: true, tone: "bad",
      });
    } else if (dash.covenants.length > 0) {
      s.push({ t: ro ? "; toate covenantele au peste 15% marjă" : "; every covenant has more than 15% headroom" });
    }
    s.push({ t: "." });
    out.push({ topic: T("Debt", "Credite"), segs: s });
  }

  // 5. What needs deciding.
  const now = groups.filter((g) => g.urgency === "now");
  const soon = groups.filter((g) => g.urgency === "soon");
  if (now.length > 0) {
    out.push({ topic: T("Decisions", "Decizii"), segs: [
      { t: ro ? `${now.length} ${now.length === 1 ? "subiect cere" : "subiecte cer"} o decizie luna aceasta` : `${now.length} item${now.length === 1 ? " needs" : "s need"} a decision this month`, b: true },
      { t: ro ? `, alte ${soon.length} în acest trimestru.` : `, ${soon.length} more this quarter.` },
    ] });
  } else if (soon.length > 0) {
    out.push({ topic: T("Decisions", "Decizii"), segs: [{ t: ro ? `Nimic nu cere o decizie luna aceasta; ${soon.length} subiecte de planificat în acest trimestru.` : `Nothing needs a decision this month; ${soon.length} items to plan this quarter.` }] });
  }
  return out;
}
