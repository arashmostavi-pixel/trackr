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

## Risks tab

Generated from `packages/domain/src/risk-profile.ts`. Research and sources: `docs/risk-research.md`. Worked examples: `packages/domain/test/risk-profile.test.ts`.
Every signal is measured for the whole portfolio, for one property and, where it applies, for one unit. A missing input is "no data", never fine.
A signal that does not apply is fine: no debt carries no debt risk, and residential leases are left out of lease-term signals because one-year leases are normal.

### Leverage and debt service

Does the rent pay the debt, and how far can value fall?

| Signal | Rule |
| --- | --- |
| Loan to value (LTV) | Loan balance / value of the properties securing it. Watch from 60%, act above 75%. |
| Interest cover (ICR) | NOI / interest paid over the last 12 months. Watch below 2.0x, act below 1.5x. |
| Debt service cover (DSCR) | NOI / principal and interest paid over the last 12 months. Watch below 1.25x, act below 1.10x. |
| Debt yield | NOI over 12 months / loan balance. It does not depend on the interest rate. Watch below 10%, act below 8%. |
| Break-even occupancy | Operating costs and loan payments over 12 months / income with every space let at market rent. Watch above 80%, act above 90%. |
| Tightest covenant headroom | Distance to the closest bank limit, as a share of the limit. Watch below 10%, act when the limit is breached. |

### Refinancing

Can each loan be repaid or refinanced when it ends?

| Signal | Rule |
| --- | --- |
| Debt due within 24 months | Balance of loans that end within 24 months / total balance. Watch from 25%, act above 50%. |
| LTV at maturity | Balance still owed when the loan ends / today's value of its security. Watch from 60%, act above 75%. |
| Equity needed to refinance | Balance at maturity that a new loan would not cover under the refinancing test, as a share of that balance. Watch when above 0, act above 10%. |

### Interest rates and currency

What happens when rates rise or the currency moves?

| Signal | Rule |
| --- | --- |
| Unhedged floating debt | Floating-rate balance with no swap or cap / total balance. A loan with no hedge recorded counts as unhedged. Watch from 25%, act above 50%. |
| Interest cover if rates rise 2 points | ICR with unhedged floating debt repriced 2 percentage points higher. Watch below 1.5x, act below 1.2x. |
| Currency mismatch | Share of debt in a currency the rent is not set in. Watch from 25%, act above 50%. |

### Income and tenants

Where could rent stop?

| Signal | Rule |
| --- | --- |
| Income at risk in 12 months | Rent of commercial leases that end or can break within 12 months, and of any lease whose tenant is graded 4 or 5 or owes more than a month's rent. Each lease counts once. One-year residential leases are normal, so their end dates do not count. Watch from 15%, act above 30%. |
| Lease length to first break | Rent-weighted years until each commercial lease ends or the tenant can first break it. Residential leases are left out. Watch below 3 years, act below 1.5. |
| Largest tenant | Share of rent paid by the largest tenant group. Watch from 20%, act above 40%. |
| Rent from weak tenants | Share of rent from tenants graded 4 (weak) or 5 (distressed). Watch from 10%, act above 25%. |
| Deposits and guarantees held | Deposits and bank or parent guarantees held / monthly rent, in months of rent. Watch below 3 months, act below 1. |
| Rent above market | Rent above market rent, at risk when the lease is renewed, as a share of rent. Watch from 5%, act above 15%. |
| Rent more than 90 days late | Unpaid amounts more than 90 days past due / a year's rent. Watch from 1%, act above 3%. |

### Asset and collateral

Is the value reliable and spread out?

| Signal | Rule |
| --- | --- |
| Empty space | Lettable area that is not let. Watch from 5%, act above 15%. |
| Empty for more than 12 months | Lettable area empty for more than 12 months / lettable area. Watch from 2%, act above 5%. |
| Age of valuation | Months since the latest valuation, weighted by value. Watch beyond 12 months, act beyond 24. |
| Largest asset | Share of total value in the single most valuable property. Watch from 25%, act above 40%. |

### Physical and regulatory

Could an earthquake, flood or energy rule hit the buildings?

| Signal | Rule |
| --- | --- |
| Seismic exposure | Share of value in seismic class RsI or RsII, or built before 1978 with no survey. Act now on any RsI building. Watch on any other exposure. |
| Energy class E to G | Share of value in energy class E, F or G, the group EU rules require to be renovated first. Watch from 10%. Act when classes F and G alone reach 25%. |
| Value without insurance in force | Share of value with no insurance on record or with a policy that has ended. A policy ending within 60 days is a watch. Act above 25%. |
| Value in flood zones | Share of value in a flood risk zone. Watch on any exposure: check the flood cover in the insurance policy. |

### Refinancing test

For each loan, the balance still owed just before the final repayment is compared with the largest new loan its security would raise today: the lowest of value x maximum LTV (default 65%), NOI / (minimum ICR (default 1.75x) x test rate) and NOI / minimum debt yield (default 9%). The test rate is the loan's rate today plus 1.5 percentage points. Values are held at today's level. The defaults can be changed on the page.

### Stress test

Applied loan by loan to each loan's security: NOI falls by the rent fall x 12-month rent plus the cost rise x 12-month costs, value falls by the value fall, and interest rises by the rate rise on floating debt without a swap or cap. Presets: moderate (rent -10%, value -15%, rates +1 point, costs +5%), severe (rent -20%, value -30%, rates +2 points, costs +10%).

### Other conventions

- Seismic: a building from before 1978 with no technical survey counts as exposed.
- Insurance: a policy ending within 60 days needs attention.
- Tenant credit grade: 1 very strong, 2 strong, 3 adequate, 4 weak, 5 distressed. Private individuals are not graded.
- Rent agreed in EUR and invoiced in RON at the BNR rate counts as EUR for currency mismatch.
