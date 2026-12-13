# Metric definitions

Generated from `packages/domain/src/definitions.ts` by `pnpm docs:metrics`. Do not edit by hand.
Each metric has one definition, used by the dashboard, the exports, the insights engine and the tests.
The same text is shown in the tooltip next to every figure, in English and Romanian.

## Conventions

- Stock metrics (occupancy, WAULT, LTV) are measured on the as-of date.
- Flow metrics (NOI, collection, OPEX) cover the 12 full calendar months before the as-of month.
- Amounts are net of VAT in the organization's reporting currency, converted at the official BNR rate. Collection and arrears include VAT.
- Area is GLA in sqm. Units flagged not lettable are excluded.
- Land and development properties count in value and debt only, not in occupancy, rent or yield.
- Expenses are accrued over their service period: an annual invoice is spread over the months it covers.
- A metric that cannot be computed (for example a yield with no valuation) is shown as a dash, never as zero.

## Metrics

| Metric | Unit | Definition |
| --- | --- | --- |
| Gross Asset Value | currency | Sum of each property's latest valuation on or before the as-of date. Without a valuation, Trackr uses acquisition cost plus capitalised CAPEX and flags the figure. |
| Passing rent | currency | Annualised base rent payable on the as-of date under current leases. Rent-free units count as 0. Excludes service charges and VAT. |
| Contracted rent | currency | Annualised base rent under current leases, ignoring rent-free periods. |
| ERV | currency | Estimated rental value: market rent per sqm per month x GLA x 12, over all lettable units. |
| NOI (12 months) | currency | Rent + other property income + service charges recovered - operating expenses, over the 12 full months before the as-of month. Excludes CAPEX, interest, tax. |
| Gross yield | % | Passing rent / value of income-producing properties. |
| Net yield | % | (Passing rent - non-recoverable operating expenses of the last 12 months) / value. |
| Yield on cost | % | NOI of the last 12 months / (acquisition cost + capitalised CAPEX). |
| Physical occupancy | % | Let GLA / lettable GLA. A unit is let from lease start to lease end, including rent-free. |
| Economic occupancy | % | Passing rent / (passing rent + ERV of vacant units). |
| Vacancy cost per month | currency | ERV per sqm per month x GLA, summed over vacant lettable units. |
| Under-rented | currency | Sum over let units of (ERV - passing rent) where ERV is higher. Annual. |
| Over-rented | currency | Sum over let units of (passing rent - ERV) where passing rent is higher. Annual. |
| WAULT to expiry | years | Sum of (contracted rent x years to lease end) / sum of contracted rent. Expired leases count 0. |
| WAULT to break | years | As WAULT to expiry, using the earlier of lease end and the first tenant break date. |
| Collection rate (12 months) | % | Cash allocated to charges due in the period / charges due in the period, including VAT. |
| Arrears | currency | Unpaid balance of charges past their due date, including VAT. |
| DSO | days | Open receivables / charges billed in the last 3 full months x 90. |
| Top-10 tenant concentration | % | Contracted rent of the 10 largest tenant groups / total contracted rent. |
| OPEX per sqm | currency / sqm / year | Operating expenses of the last 12 months / lettable GLA. Accrued by service period; CAPEX excluded. |
| OPEX ratio | % | Operating expenses / rental income, same 12 months. |
| Service-charge recovery | % | Service charges billed to tenants / recoverable expenses incurred, same 12 months. |
| LTV | % | Outstanding loan principal / value of the secured properties. |
| DSCR | x | NOI of the secured properties over the last 12 months / scheduled principal and interest of the same period. |
| ICR | x | NOI of the secured properties over the last 12 months / scheduled interest of the same period. |
| Covenant headroom | % | Distance from the actual value to the covenant threshold, as a share of the threshold. Positive is safe. |
| 12-month forward cash flow | currency | Per month: contracted rent and service charges - budgeted OPEX - scheduled debt service - planned CAPEX. No renewals assumed. |

Worked examples for every formula are in `packages/domain/test/metrics.test.ts`.

## Insight rules

Each rule is one file in `packages/domain/src/insights/rules`. Thresholds are per organization under Insights, in Rules and thresholds.

| Rule | Class | Thresholds (default) | Why it matters |
| --- | --- | --- | --- |
| Lease ending, no renewal action | risk | Months ahead: 12 | Rent that ends without a renewal or a new tenant in place turns into vacancy and re-letting cost. |
| Unit let below market rent | opportunity | Below ERV by more than (%): 15 | The gap to market rent is income the property can earn at the next break, expiry or renegotiation. |
| Long-vacant unit | opportunity | Vacant for more than (days): 180 | Every month a unit stays empty costs its market rent, plus service charges the owner cannot recover. |
| Tenant paying later or not at all | risk | Days slower than before: 10; Unpaid months in a row: 2 | Later payments are the first sign of a default. Acting early protects the deposit and the rent. |
| Yield below portfolio average | opportunity | Below average by more than (bps): 100 | A property earning less on its value than the rest of the portfolio is a candidate for re-letting, cost work or sale. |
| Operating costs above peers | opportunity | Above peer median by more than (%): 20; Minimum properties of the same type: 3 | Costs per sqm well above similar buildings usually point to a contract to retender or consumption to fix. |
| Service charges under-recovered | opportunity | Recovery below (%): 90 | Recoverable costs that are not billed on to tenants come straight out of NOI. |
| Loan covenant headroom is thin | risk | Headroom below (%): 15 | A breach can let the bank hold back cash, raise the margin or ask for early repayment. Acting before the test date costs less. |

## Heatmaps

Both heatmaps are fixed rules over the figures above; nothing is estimated or learned.

### Risk by property

One row per operating property (land and developments are left out), the most worrying first. A missing value is hatched, never green.
A property's state on the map and in lists is its worst cell: red if any cell is red, ochre if any is ochre, otherwise green.

| Sign | Rule |
| --- | --- |
| Empty space | Lettable area that is not let. Ochre from 5%, red above 15%. |
| Late rent | Unpaid amounts more than 30 days late, as a share of a year's rent. Ochre from 2%, red above 5%. |
| Lease length left | Rent-weighted years until leases end (WAULT). Ochre below 3 years, red below 1.5. |
| Rent ending in 12 months | Share of contracted rent whose lease ends within 12 months. Ochre from 10%, red above 25%. |
| Biggest tenant | Share of the property's rent paid by its largest tenant. Ochre from 20%, red above 40%. |
| Loan to value | Loan balance / value of the properties securing it. Ochre from 60%, red above 75%. |
| Debt cover | NOI / loan payments over 12 months (DSCR). Ochre below 1.25x, red below 1.10x. |

The loan-to-value and debt-cover limits follow common lender practice; the others are conventions chosen for this product.

### Lease endings by property and year

For each property, the share of its contracted rent whose lease ends in each of the next five 12-month periods, and later. Shading steps: under 10%, 10-25%, 25-50%, over 50%. The last row is the whole portfolio.
