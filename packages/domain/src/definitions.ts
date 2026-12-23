/**
 * The single documented definition of every metric, in both languages.
 * The UI shows `definition` in a tooltip; METRICS.md is generated from the same wording.
 */
export type MetricFormat = "money" | "pct" | "years" | "ratio" | "days" | "sqm" | "moneyPerSqm" | "count";

export interface MetricDef {
  key: string;
  format: MetricFormat;
  /** Whether a higher value is good news; drives the colour of comparisons. */
  higherIsBetter: boolean | null;
  name: { en: string; ro: string };
  definition: { en: string; ro: string };
}

const d = (
  key: string,
  format: MetricFormat,
  higherIsBetter: boolean | null,
  en: [string, string],
  ro: [string, string],
): MetricDef => ({ key, format, higherIsBetter, name: { en: en[0], ro: ro[0] }, definition: { en: en[1], ro: ro[1] } });

export const METRICS: MetricDef[] = [
  d("gav", "money", true,
    ["Gross Asset Value", "Sum of each property's latest valuation on or before the as-of date. Without a valuation, Nerva uses acquisition cost plus capitalised CAPEX and flags the figure."],
    ["Valoarea brută a activelor", "Suma celei mai recente evaluări a fiecărei proprietăți la data de referință. Fără evaluare, Nerva folosește costul de achiziție plus CAPEX capitalizat și semnalează cifra."]),
  d("passingRent", "money", true,
    ["Passing rent", "Annualised base rent payable on the as-of date under current leases. Rent-free units count as 0. Excludes service charges and VAT."],
    ["Chirie curentă", "Chiria de bază anualizată datorată la data de referință. Unitățile în perioadă de grație contează 0. Fără taxe de servicii și TVA."]),
  d("contractedRent", "money", true,
    ["Contracted rent", "Annualised base rent under current leases, ignoring rent-free periods."],
    ["Chirie contractată", "Chiria de bază anualizată din contractele în vigoare, ignorând perioadele de grație."]),
  d("erv", "money", null,
    ["ERV", "Estimated rental value: market rent per sqm per month x GLA x 12, over all lettable units."],
    ["ERV", "Valoarea de piață estimată a chiriei: chiria de piață pe mp pe lună x GLA x 12, pentru toate unitățile închiriabile."]),
  d("noiTtm", "money", true,
    ["NOI (12 months)", "Rent + other property income + service charges recovered - operating expenses, over the 12 full months before the as-of month. Excludes CAPEX, interest, tax."],
    ["NOI (12 luni)", "Chirii + alte venituri + taxe de servicii recuperate - cheltuieli de operare, în ultimele 12 luni complete. Fără CAPEX, dobânzi, impozit."]),
  d("grossYield", "pct", true,
    ["Gross yield", "Passing rent / value of income-producing properties."],
    ["Randament brut", "Chiria curentă / valoarea proprietăților generatoare de venit."]),
  d("netYield", "pct", true,
    ["Net yield", "(Passing rent - non-recoverable operating expenses of the last 12 months) / value."],
    ["Randament net", "(Chiria curentă - cheltuielile nerecuperabile din ultimele 12 luni) / valoare."]),
  d("yieldOnCost", "pct", true,
    ["Yield on cost", "NOI of the last 12 months / (acquisition cost + capitalised CAPEX)."],
    ["Randament la cost", "NOI din ultimele 12 luni / (cost de achiziție + CAPEX capitalizat)."]),
  d("occPhysical", "pct", true,
    ["Physical occupancy", "Let GLA / lettable GLA. A unit is let from lease start to lease end, including rent-free."],
    ["Grad de ocupare fizic", "GLA închiriat / GLA închiriabil. O unitate este închiriată de la începutul la sfârșitul contractului."]),
  d("occEconomic", "pct", true,
    ["Economic occupancy", "Passing rent / (passing rent + ERV of vacant units). Empty units without a market rent are left out."],
    ["Grad de ocupare economic", "Chiria curentă / (chiria curentă + ERV al unităților libere). Unitățile libere fără chirie de piață nu intră în calcul."]),
  d("vacancyCostMonth", "money", false,
    ["Vacancy cost per month", "ERV per sqm per month x GLA, summed over vacant lettable units."],
    ["Costul neocupării pe lună", "ERV pe mp pe lună x GLA, însumat pentru unitățile libere închiriabile."]),
  d("underRented", "money", null,
    ["Under-rented", "Sum over let units of (ERV - agreed rent) where ERV is higher. Annual. Rent-free months count at the agreed rent."],
    ["Sub nivelul pieței", "Suma (ERV - chiria convenită) pentru unitățile unde ERV este mai mare. Anual. Lunile gratuite se iau la chiria convenită."]),
  d("overRented", "money", null,
    ["Over-rented", "Sum over let units of (passing rent - ERV) where passing rent is higher. Annual."],
    ["Peste nivelul pieței", "Suma (chirie curentă - ERV) pentru unitățile unde chiria este mai mare. Anual."]),
  d("waultExpiry", "years", true,
    ["WAULT to expiry", "Sum of (contracted rent x years to lease end) / sum of contracted rent. Expired leases count 0."],
    ["WAULT până la expirare", "Suma (chirie contractată x ani până la sfârșitul contractului) / suma chiriei contractate."]),
  d("waultBreak", "years", true,
    ["WAULT to break", "As WAULT to expiry, using the earlier of lease end and the first tenant break date."],
    ["WAULT până la reziliere", "Ca WAULT până la expirare, folosind prima dintre data de sfârșit și prima opțiune de reziliere a chiriașului."]),
  d("collectionRate", "pct", true,
    ["Collection rate (12 months)", "Cash allocated to charges due in the period / charges due in the period, including VAT."],
    ["Rata de încasare (12 luni)", "Încasări alocate facturilor scadente în perioadă / facturi scadente în perioadă, cu TVA."]),
  d("arrears", "money", false,
    ["Arrears", "Unpaid balance of charges past their due date, including VAT."],
    ["Restanțe", "Soldul neîncasat al facturilor cu scadența depășită, cu TVA."]),
  d("dso", "days", false,
    ["DSO", "Open receivables / charges billed in the last 3 full months x 90."],
    ["DSO", "Creanțe deschise / facturi emise în ultimele 3 luni complete x 90."]),
  d("top10Concentration", "pct", false,
    ["Top-10 tenant concentration", "Contracted rent of the 10 largest tenant groups / total contracted rent."],
    ["Concentrare top 10 chiriași", "Chiria contractată a celor mai mari 10 grupuri de chiriași / total chirie contractată."]),
  d("opexPerSqm", "moneyPerSqm", false,
    ["OPEX per sqm", "Operating expenses of the last 12 months / lettable GLA. Accrued by service period; CAPEX excluded."],
    ["OPEX pe mp", "Cheltuieli de operare din ultimele 12 luni / GLA închiriabil. Pe perioada de serviciu; fără CAPEX."]),
  d("opexRatio", "pct", false,
    ["OPEX ratio", "Operating expenses / rental income, same 12 months."],
    ["Rata OPEX", "Cheltuieli de operare / venituri din chirii, aceleași 12 luni."]),
  d("scRecovery", "pct", true,
    ["Service-charge recovery", "Service charges billed to tenants / recoverable expenses incurred, same 12 months."],
    ["Recuperare taxe de servicii", "Taxe de servicii facturate chiriașilor / cheltuieli recuperabile, aceleași 12 luni."]),
  d("ltv", "pct", false,
    ["LTV", "Outstanding loan principal / value of the secured properties."],
    ["LTV", "Principalul rămas al creditelor / valoarea proprietăților gajate."]),
  d("dscr", "ratio", true,
    ["DSCR", "NOI of the secured properties over the last 12 months / scheduled principal and interest of the same period."],
    ["DSCR", "NOI al proprietăților gajate în ultimele 12 luni / principal și dobândă programate în aceeași perioadă."]),
  d("icr", "ratio", true,
    ["ICR", "NOI of the secured properties over the last 12 months / scheduled interest of the same period."],
    ["ICR", "NOI al proprietăților gajate în ultimele 12 luni / dobânda programată în aceeași perioadă."]),
  d("covenantHeadroom", "pct", true,
    ["Covenant headroom", "Distance from the actual value to the covenant threshold, as a share of the threshold. Positive is safe."],
    ["Marjă covenant", "Distanța dintre valoarea actuală și pragul din contract, ca procent din prag. Pozitiv înseamnă în siguranță."]),
  d("forwardCashFlow", "money", true,
    ["12-month forward cash flow", "Per month: contracted rent and service charges - budgeted OPEX - scheduled debt service - planned CAPEX. No renewals assumed."],
    ["Cash flow pe 12 luni", "Pe lună: chirii și taxe de servicii contractate - OPEX bugetat - serviciul datoriei - CAPEX planificat. Fără reînnoiri presupuse."]),
];

export const METRIC = Object.fromEntries(METRICS.map((x) => [x.key, x])) as Record<string, MetricDef>;
