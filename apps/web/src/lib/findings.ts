import type { Finding } from "@trackr/domain";
import { date, money, num, pct } from "./format";
import type { Locale } from "./i18n";

type Ev = Record<string, string | number | null>;
const n = (v: unknown) => (typeof v === "number" ? v : null);
const s = (v: unknown) => (v == null ? "" : String(v));

const STAGE_WORD: Record<string, { en: string; ro: string }> = {
  contacted: { en: "tenant contacted, no terms yet", ro: "chiriaș contactat, fără condiții încă" }, negotiating: { en: "negotiating, nothing signed yet", ro: "în negociere, nimic semnat încă" },
  heads_of_terms: { en: "terms agreed, not signed yet", ro: "condiții agreate, nesemnate încă" }, lost: { en: "the tenant is leaving", ro: "chiriașul pleacă" },
};
const stageWord = (v: unknown, l: Locale) => STAGE_WORD[s(v)]?.[l] ?? s(v).replace(/_/g, " ");

/** The next step the risk plan proposes, for the findings that carry one. */
export const nextStep = (f: Pick<Finding, "evidence">, locale: Locale) => s(locale === "en" ? f.evidence.nextEn : f.evidence.nextRo) || null;

/** "What was detected", written from the evidence stored with the finding. */
export function describeFinding(f: Pick<Finding, "ruleKey"> & { evidence: Ev }, locale: Locale, cur: string): string {
  const e = f.evidence;
  const en = locale === "en";
  switch (f.ruleKey) {
    case "lease_expiring":
      return en
        ? `${e.isBreak ? "Tenant can break on" : "Ends"} ${date(s(e.endsOn), locale)}, ${num(n(e.areaSqm), locale)} sqm. ${s(e.renewalStage) === "none" ? "Renewal not started" : s(e.renewalStage) === "signed" ? "Renewal signed: record the new end date" : `Renewal: ${stageWord(e.renewalStage, "en")}`}.`
        : `${e.isBreak ? "Chiriașul poate rezilia" : "Contractul se încheie"} la ${date(s(e.endsOn), locale)}, ${num(n(e.areaSqm), locale)} mp. ${s(e.renewalStage) === "none" ? "Reînnoirea nu a început" : s(e.renewalStage) === "signed" ? "Reînnoire semnată: înregistrează noua dată de sfârșit" : `Reînnoire: ${stageWord(e.renewalStage, "ro")}`}.`;
    case "under_rented":
      return en
        ? `Pays ${money(n(e.rentPerSqm), cur, locale, { compact: false, digits: 2 })}/sqm against a market rent of ${money(n(e.ervPerSqm), cur, locale, { compact: false, digits: 2 })}/sqm (${pct(n(e.gapPct), locale, 0)}), on ${num(n(e.areaSqm), locale)} sqm. Can be captured from ${date(s(e.capturableFrom), locale)}.`
        : `Plătește ${money(n(e.rentPerSqm), cur, locale, { compact: false, digits: 2 })}/mp față de o chirie de piață de ${money(n(e.ervPerSqm), cur, locale, { compact: false, digits: 2 })}/mp (${pct(n(e.gapPct), locale, 0)}), pe ${num(n(e.areaSqm), locale)} mp. Poate fi recuperat din ${date(s(e.capturableFrom), locale)}.`;
    case "long_vacant":
      return en
        ? `Vacant for ${num(n(e.vacantDays), locale)} days, since ${date(s(e.vacantSince), locale)}, ${num(n(e.areaSqm), locale)} sqm. Rent lost so far: ${money(n(e.lostToDate), cur, locale)}.`
        : `Liberă de ${num(n(e.vacantDays), locale)} zile, din ${date(s(e.vacantSince), locale)}, ${num(n(e.areaSqm), locale)} mp. Chirie pierdută până acum: ${money(n(e.lostToDate), cur, locale)}.`;
    case "payment_worsening": {
      const slow = n(e.daysToPayRecent) != null && n(e.daysToPayBefore) != null;
      const a = en
        ? `Owes ${money(n(e.arrears), cur, locale)}; annual rent ${money(n(e.annualRent), cur, locale)}.`
        : `Datorează ${money(n(e.arrears), cur, locale)}; chirie anuală ${money(n(e.annualRent), cur, locale)}.`;
      const b = n(e.unpaidMonths)
        ? en ? ` The charges of the last ${e.unpaidMonths} months are all unpaid.` : ` Sumele din ultimele ${e.unpaidMonths} luni sunt toate neplătite.`
        : "";
      const c = slow
        ? en
          ? ` Pays ${num(n(e.daysToPayRecent), locale)} days after the due date, up from ${num(n(e.daysToPayBefore), locale)}.`
          : ` Plătește la ${num(n(e.daysToPayRecent), locale)} zile după scadență, față de ${num(n(e.daysToPayBefore), locale)} anterior.`
        : "";
      return a + b + c;
    }
    case "yield_below_portfolio":
      return en
        ? `Net yield ${pct(n(e.netYield), locale, 2)} against a portfolio average of ${pct(n(e.portfolioNetYield), locale, 2)}, on a value of ${money(n(e.value), cur, locale)}.`
        : `Randament net ${pct(n(e.netYield), locale, 2)} față de media portofoliului de ${pct(n(e.portfolioNetYield), locale, 2)}, la o valoare de ${money(n(e.value), cur, locale)}.`;
    case "opex_above_peers":
      return en
        ? `Operating costs ${money(n(e.opexPerSqm), cur, locale, { compact: false, digits: 1 })}/sqm a year against a median of ${money(n(e.peerMedian), cur, locale, { compact: false, digits: 1 })}/sqm for ${e.peers} properties of the same type.`
        : `Costuri de operare ${money(n(e.opexPerSqm), cur, locale, { compact: false, digits: 1 })}/mp pe an față de o mediană de ${money(n(e.peerMedian), cur, locale, { compact: false, digits: 1 })}/mp pentru ${e.peers} proprietăți de același tip.`;
    case "service_charge_under_recovered":
      return en
        ? `Recovers ${pct(n(e.recovery), locale, 0)} of recoverable costs: ${money(n(e.billed), cur, locale)} billed against ${money(n(e.recoverable), cur, locale)} incurred in 12 months.`
        : `Recuperează ${pct(n(e.recovery), locale, 0)} din costurile recuperabile: ${money(n(e.billed), cur, locale)} facturat față de ${money(n(e.recoverable), cur, locale)} cheltuit în 12 luni.`;
    case "covenant_headroom": {
      const isPct = e.kind === "ltv";
      const fmt = (v: number | null) => (isPct ? pct(v, locale, 1) : `${num(v, locale, 2)}x`);
      return en
        ? `${s(e.kind).toUpperCase()} is ${fmt(n(e.actual))} against a limit of ${fmt(n(e.threshold))}. A fall of ${money(n(e.cushion), cur, locale)} in ${isPct ? "value" : "yearly NOI"} would breach it.`
        : `${s(e.kind).toUpperCase()} este ${fmt(n(e.actual))} față de o limită de ${fmt(n(e.threshold))}. O scădere de ${money(n(e.cushion), cur, locale)} a ${isPct ? "valorii" : "NOI"} ar încălca pragul.`;
    }
    default:
      // Decisions from the risk plan carry their own sentences.
      return s(en ? e.situationEn : e.situationRo);
  }
}

/** Where the data behind a finding lives. */
export function findingHref(f: Pick<Finding, "entityType" | "entityId" | "propertyId"> & { evidence?: Ev }): string {
  if (f.entityType === "loan") return `/debt/${f.entityId}`;
  if (f.entityType === "unit" && f.propertyId) return `/properties/${f.propertyId}?unit=${f.entityId}#units`;
  if (f.entityType === "loan_covenant") return f.evidence?.loanId ? `/debt/${f.evidence.loanId}#conditions` : "/debt";
  if (f.entityType === "tenant" && f.entityId) return `/tenants/${f.entityId}`;
  if (f.propertyId) return `/properties/${f.propertyId}${f.entityType === "lease" ? `?lease=${f.entityId}#units` : f.entityType === "tenant" ? `?tenant=${f.entityId}#units` : ""}`;
  return "/";
}
