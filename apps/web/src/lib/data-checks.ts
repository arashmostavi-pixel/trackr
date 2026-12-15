import type { DataCheck } from "@trackr/domain";
import { date, monthLabel } from "./format";
import type { Locale } from "./i18n";

/** One sentence per data check, and the page where it can be fixed. */
export function checkText(c: DataCheck, locale: Locale): string {
  const ro = locale === "ro";
  switch (c.key) {
    case "valuation_old":
      return ro ? `Ultima evaluare are ${c.n} luni (${date(c.since, locale)}). Valoarea, randamentul și LTV se bazează pe ea.` : `The last valuation is ${c.n} months old (${date(c.since, locale)}). Value, yield and LTV rest on it.`;
    case "valuation_missing":
      return ro ? "Nu există o evaluare; se folosește costul de achiziție." : "No valuation yet; the purchase cost stands in for the value.";
    case "costs_missing":
      return ro
        ? `Nicio cheltuială în ${c.n === 1 ? "ultima lună" : `ultimele ${c.n} luni`}${c.since ? ` (ultima: ${monthLabel(c.since, locale)})` : ""}. NOI poate apărea mai mare decât este.`
        : `No costs recorded for ${c.n === 1 ? "the last month" : `the last ${c.n} months`}${c.since ? ` (last: ${monthLabel(c.since, locale)})` : ""}. NOI may look higher than it is.`;
    case "budget_missing":
      return ro ? `Nu există buget pentru ${c.n}, deci nu se poate compara cu planul.` : `No budget for ${c.n}, so there is no plan to compare against.`;
    case "erv_missing":
      return ro ? `${c.n} ${c.n === 1 ? "spațiu nu are" : "spații nu au"} chirie de piață, deci potențialul nu se vede complet.` : `${c.n} unit${c.n === 1 ? " has" : "s have"} no market rent, so the reversion is understated.`;
    case "payments_missing":
      return ro ? "Nu s-au înregistrat încasări, deci restanțele nu se calculează." : "No payments recorded yet, so arrears are not calculated.";
  }
}

export function checkHref(c: DataCheck): string {
  switch (c.key) {
    case "valuation_old":
    case "valuation_missing":
    case "costs_missing":
    case "budget_missing":
      return "/import";
    case "erv_missing":
      return c.propertyId ? `/properties/${c.propertyId}#units` : "/properties";
    case "payments_missing":
      return "/bank";
  }
}

export function checkAction(c: DataCheck, locale: Locale): string {
  const ro = locale === "ro";
  switch (c.key) {
    case "valuation_old":
    case "valuation_missing":
      return ro ? "Importă o evaluare" : "Import a valuation";
    case "costs_missing":
      return ro ? "Importă cheltuieli" : "Import costs";
    case "budget_missing":
      return ro ? "Importă bugetul" : "Import the budget";
    case "erv_missing":
      return ro ? "Completează chiria de piață" : "Add market rents";
    case "payments_missing":
      return ro ? "Încarcă un extras" : "Upload a statement";
  }
}
