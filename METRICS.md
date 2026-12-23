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
| Gross Asset Value | currency | Sum of each property's latest valuation on or before the as-of date. Without a valuation, Nerva uses acquisition cost plus capitalised CAPEX and flags the figure. |
| Passing rent | currency | Annualised base rent payable on the as-of date under current leases. Rent-free units count as 0. Excludes service charges and VAT. |
| Contracted rent | currency | Annualised base rent under current leases, ignoring rent-free periods. |
| ERV | currency | Estimated rental value: market rent per sqm per month x GLA x 12, over all lettable units. |
| NOI (12 months) | currency | Rent + other property income + service charges recovered - operating expenses, over the 12 full months before the as-of month. Excludes CAPEX, interest, tax. |
| Gross yield | % | Passing rent / value of income-producing properties. |
| Net yield | % | (Passing rent - non-recoverable operating expenses of the last 12 months) / value. |
| Yield on cost | % | NOI of the last 12 months / (acquisition cost + capitalised CAPEX). |
| Physical occupancy | % | Let GLA / lettable GLA. A unit is let from lease start to lease end, including rent-free. |
| Economic occupancy | % | Passing rent / (passing rent + ERV of vacant units). Empty units without a market rent are left out. |
| Vacancy cost per month | currency | ERV per sqm per month x GLA, summed over vacant lettable units. |
| Under-rented | currency | Sum over let units of (ERV - agreed rent) where ERV is higher. Annual. Rent-free months count at the agreed rent. |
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
| Lease ending, renewal not agreed | risk | Months ahead: 12 | Rent that ends without a renewal or a new tenant in place turns into vacancy and re-letting cost. |
| Unit let below market rent | opportunity | Below ERV by more than (%): 15 | The gap to market rent is income the property can earn at the next break, expiry or renegotiation. |
| Long-vacant unit | opportunity | Vacant for more than (days): 180 | Every month a unit stays empty costs its market rent, plus service charges the owner cannot recover. |
| Tenant paying later or not at all | risk | Days slower than before: 10; Unpaid months in a row: 2 | Later payments are the first sign of a default. Acting early protects the deposit and the rent. |
| Yield below portfolio average | opportunity | Below average by more than (bps): 100 | A property earning less on its value than the rest of the portfolio is a candidate for re-letting, cost work or sale. |
| Operating costs above peers | opportunity | Above peer median by more than (%): 20; Minimum properties of the same type: 3 | Costs per sqm well above similar buildings usually point to a contract to retender or consumption to fix. |
| Service charges under-recovered | opportunity | Recovery below (%): 90 | Recoverable costs that are not billed on to tenants come straight out of NOI. |
| Loan covenant headroom is thin | risk | Headroom below (%): 15 | A breach can let the bank hold back cash, raise the margin or ask for early repayment. Acting before the test date costs less. |
| Loan ending, refinancing to arrange | risk |  | Lenders usually need six to twelve months. Starting early leaves time to compare offers and to raise equity if the new loan is smaller. |
| Interest rate not covered | risk |  | Floating interest without a cap or swap moves with the market, and interest cover moves with it. |
| Building insurance ending | risk |  | Loan agreements require cover at all times, and a loss without it falls on the owner. |
| Seismic survey | risk |  | Lenders, insurers and buyers ask for the seismic class of older buildings. |
| Low energy class | risk |  | The least efficient buildings are the first that EU rules ask to improve. |
| Large tenant with a weak credit grade | risk |  | If a tenant with a large share of the rent fails, several months of income go with it. |
| Rent more than 90 days late | risk |  | The older a debt, the less of it is recovered. |

## Heatmaps

Both heatmaps are fixed rules over the figures above; nothing is estimated or learned.

### Risk by property

One row per operating property (land and developments are left out), the most worrying first. A missing value is hatched, never green.
A property's state on the map and in lists is its worst cell: red if any cell is red, ochre if any is ochre, otherwise green.

| Sign | Rule |
| --- | --- |
| Empty space | Lettable area that is not let. Ochre from 5%; above 15% it reads high. |
| Late rent | Unpaid amounts more than 30 days late, as a share of a year's rent. Ochre from 2%; above 5% it reads high. |
| Lease length left | Rent-weighted years until leases end (WAULT). Ochre below 3 years; below 1.5 it reads high. Not coloured for apartments. |
| Rent ending in 12 months | Share of contracted rent whose lease ends within 12 months. Ochre from 10%; above 25% it reads high. Not coloured for apartments. |
| Biggest tenant | Share of the property's rent paid by its largest tenant. Ochre from 20%; above 40% it reads high. |
| Loan to value | Loan balance / value of the properties securing it. A lender's line: ochre from 60%, red above 75%. |
| Debt cover | NOI / loan payments over 12 months (DSCR). A lender's line: ochre below 1.25x, red below 1.10x. |

The loan-to-value and debt-cover limits follow common lender practice; the others are conventions chosen for this product.

### Lease endings by property and year

For each property, the share of its contracted rent whose lease ends in each of the next five 12-month periods, and later. Shading steps: under 10%, 10-25%, 25-50%, over 50%. The last row is the whole portfolio.

## Risks tab

Generated from `packages/domain/src/risk-profile.ts`. Research and sources: `docs/risk-research.md`. Worked examples: `packages/domain/test/risk-profile.test.ts`.
Every signal is measured for the whole portfolio, for one property and, where it applies, for one unit. A missing input is "no data", never fine.
A signal that does not apply is fine: no debt carries no debt risk, and residential leases are left out of lease-term signals because one-year leases are normal.

### Limits and targets

A signal is one of two kinds.

- A lender limit comes from a loan agreement or a lender's credit policy: LTV, ICR, DSCR, debt yield and covenant headroom. It reads within limit, close to limit or over limit. Over limit is red.
- A target is the owner's own comfort level. It reads on target, or above or below target, which means review it. A target never turns red: a lease ending or a tenant concentration is part of running property, not a breach.

Red is used for a lender limit that is crossed and for three matters that are breaches in themselves: a building in seismic class RsI, an insurance policy that has ended, and a loan ending within 12 months whose balance its security can no longer refinance. The organization sets its own targets, limits and assumptions under Risks, Targets and assumptions; the values below are Nerva's defaults.

### Leverage and debt service

Does the rent pay the debt, and how far can value fall?

| Signal | Rule |
| --- | --- |
| Loan to value (LTV) | Loan balance / value of the properties securing it. |
| Interest cover (ICR) | NOI / interest paid over the last 12 months. |
| Debt service cover (DSCR) | NOI / principal and interest paid over the last 12 months. |
| Debt yield | NOI over 12 months / loan balance. |
| Break-even occupancy | Operating costs and loan payments over 12 months / income with every space let at market rent. |
| Tightest covenant headroom | Distance to the closest limit in a loan agreement, as a share of the limit. |

### Refinancing

Can each loan be repaid or refinanced when it ends?

| Signal | Rule |
| --- | --- |
| Debt due within 24 months | Balance of loans that end within 24 months / total balance. |
| LTV at maturity | Balance still owed when the loan ends / today's value of its security. |
| Equity needed to refinance | Balance at maturity that a new loan would not cover under the refinancing test, as a share of that balance. |

### Interest rates and currency

What happens when rates rise or the currency moves?

| Signal | Rule |
| --- | --- |
| Unhedged floating debt | Floating-rate balance with no swap or cap / total balance. A floating loan with no hedge recorded counts as unhedged. |
| Interest cover if rates rise 2 points | ICR with unhedged floating debt repriced 2 percentage points higher. |
| Currency mismatch | Share of debt in a currency the rent is not set in. |

### Income and tenants

How much rent should you expect to lose, and to whom are you exposed?

| Signal | Rule |
| --- | --- |
| Expected rent loss, next 12 months | For each lease that ends or can break within 12 months: the chance the tenant leaves x months empty x rent, plus the letting costs. For each tenant: its yearly default rate x the rent lost if it fails, less deposits held. Divided by a year's rent. |
| Lease length to first break | Rent-weighted years until each commercial lease ends or the tenant can first break it. Residential leases are left out. |
| Largest tenant | Share of rent paid by the largest tenant group. |
| Rent from weak tenants | Share of rent from tenants graded 4 (weak) or 5 (distressed). |
| Deposits and guarantees held | Deposits and bank or parent guarantees held / monthly rent, in months of rent. |
| Rent above market | Rent above market rent, as a share of rent. |
| Rent more than 90 days late | Unpaid amounts more than 90 days past due / a year's rent. |

### Asset and collateral

Is the value reliable and spread out?

| Signal | Rule |
| --- | --- |
| Empty space | Lettable area that is not let. |
| Empty for more than 12 months | Lettable area empty for more than 12 months / lettable area. |
| Age of valuation | Months since the latest valuation, weighted by value. |
| Largest asset | Share of total value in the single most valuable property. |

### Physical and regulatory

Could an earthquake, flood or energy rule hit the buildings?

| Signal | Rule |
| --- | --- |
| Seismic exposure | Share of value in seismic class RsI or RsII, or built before 1978 with no technical survey. |
| Energy class E to G | Share of value in energy class E, F or G. |
| Value without insurance in force | Share of value with no insurance on record or with a policy that has ended. |
| Value in flood zones | Share of value in a flood risk zone. |

### Expected rent loss

Instead of counting all rent with a lease end as lost, each lease is weighted by what is likely to happen, the way valuers weight renewal and re-letting in a cash-flow model. Over the next 12 months, per lease:

- chance of staying: the default for the type of space, replaced by the renewal stage recorded (signed 100%, terms agreed at least 90%, negotiating at least 75%, tenant leaving 0%);
- months empty: (1 - chance of staying) x the months a space usually stays empty, counted only inside the 12 months;
- letting: (1 - chance of staying) x (letting cost x a year's rent + rent-free months x a month's rent), at market rent where it is known;
- tenant failing: the yearly default rate for the tenant's credit grade x (months of rent lost + months empty) x a month's rent, less the deposit and guarantee held.

Expected loss = the sum over leases, as a share of contracted rent a year. Defaults:

| Space type | Chance of staying | Months empty | Rent-free months | Letting cost, share of a year's rent |
| --- | --- | --- | --- | --- |
| office | 65% | 9 | 3 | 15% |
| retail | 70% | 6 | 2 | 12% |
| industrial | 70% | 6 | 1 | 10% |
| residential | 60% | 1 | 0 | 8% |
| other | 65% | 6 | 2 | 12% |

Yearly default rate by credit grade: g1 0.1%, g2 0.3%, g3 1%, g4 4%, g5 25%, unrated 2%. Months of rent lost when a tenant fails: 3.

### Action plan

Each item has a status, a date to act by, the date of the event, what is happening, the next step and the money involved. Commercial renewal talks are planned 12 months before a lease end or break, residential renewals 3 months before, refinancing 12 months before a loan ends.

- Planned: the date to act has not come yet.
- To do: the date to act has passed and nothing is recorded yet.
- Late: under 3 months to the event and nothing recorded.
- On track: renewal talks or a signed renewal are recorded.
- Decision needed: something has to be decided, such as funding a refinancing gap, re-letting space a tenant is leaving, or curing a covenant breach.

### Refinancing test

For each loan, the balance still owed just before the final repayment is compared with the largest new loan its security would raise today: the lowest of value x maximum LTV (default 65%), NOI / (minimum ICR (default 1.75x) x test rate) and NOI / minimum debt yield (default 9%). The test rate is the loan's rate today plus 1.5 percentage points. Values are held at today's level. The defaults can be changed on the page.

### Stress test

Applied loan by loan to each loan's security: NOI falls by the rent fall x 12-month rent plus the cost rise x 12-month costs, value falls by the value fall, and interest rises by the rate rise on floating debt without a swap or cap. Presets: moderate (rent -10%, value -15%, rates +1 point, costs +5%), severe (rent -20%, value -30%, rates +2 points, costs +10%).

### Other conventions

- Seismic: a building from before 1978 with no technical survey counts as exposed.
- Insurance: a policy ending within 60 days needs attention.
- Tenant credit grade: 1 very strong, 2 strong, 3 adequate, 4 weak, 5 distressed. Private individuals are not graded.
- Rent agreed in EUR and invoiced in RON at the BNR rate counts as EUR for currency mismatch.

## e-Factura

Code: `packages/domain/src/efactura/`. Worked examples: `packages/domain/test/efactura.test.ts`. Rules and sources: `docs/efactura.md`.

- Deadline at ANAF: 5 working days after the invoice date, not counting weekends and Romanian legal holidays (1-2, 6-7 and 24 January, Orthodox Good Friday, Easter Sunday and Monday, 1 May, 1 June, Orthodox Pentecost Sunday and Monday, 15 August, 30 November, 1 December, 25-26 December).
- Invoice lines: one per charge whose period starts in the month. A charge in EUR on a lease invoiced in RON is converted at the latest BNR rate on or before the invoice date, rounded to the cent per line.
- VAT: the charge's rate snapped to a legal rate (21, 19, 11, 9, 5%); 0 is category E with the art. 292 alin. (2) lit. e) reason. VAT is computed per rate on the sum of the lines (EN 16931 BR-S-09), so it can differ by a cent from the sum of the charges' VAT.
- Due date: the latest due date of the charges, or the invoice date plus the company's days to pay.


Code: `packages/domain/src/insights/priority.ts`. Worked examples: `packages/domain/test/report.test.ts`.

Findings of the same rule on the same property form one group, worth the sum of their yearly amounts. A group takes the deadline of its most urgent finding:

- This month: covenant headroom under 10%; a tenant with months unpaid or owing a quarter of a year's rent; a commercial lease ending (or with a break) within 6 months and no renewal started.
- This quarter: other thin covenant headroom; a tenant paying later than before; a commercial lease ending within 12 months; an apartment lease ending within 2 months; a long-vacant unit; a below-market rent that can be closed within a year.
- No deadline: everything else, such as costs above peers or a yield below the portfolio average. Apartment leases usually renew each year, so their ends are routine until the last two months.

Groups sort by deadline, then by money a year. Dismissed findings leave the list; findings marked as seen stay on it.

## Data checks

Code: `packages/domain/src/data-checks.ts`.

- Valuation old: the latest valuation is more than 365 days before the as-of date (value, yield and LTV rest on it). Valuation missing: no valuation, so the purchase cost stands in.
- Costs missing: an operating property with leases has no recorded cost in one or more of the last 3 full months (NOI may be overstated).
- Budget missing: no budget line in the as-of year. Market rent missing: lettable units with no ERV (reversion understated). Payments missing: no payment recorded yet, so arrears are not computed.

## Monthly report

Code: `packages/domain/src/report.ts`. The report month is the last full calendar month before the as-of date; the year to date runs from January to that month. NOI is accrual-basis as on the dashboard. Rent ending is grouped by calendar quarter on the earlier of break and expiry, as a share of contracted rent today. Collections are billed against collected for the month and the last 12 months; the largest amounts owed are open charges past their due date.

## Analysis

Code: `packages/domain/src/analysis.ts`. Worked examples: `packages/domain/test/analysis.test.ts`.

### Scenarios and the portfolio stress test

A scenario is a set of changes from today: rent levels, extra empty space, valuation yields, a further value change, floating rates, operating costs, the other currency, and the largest tenant groups that stop paying. Per property, over the last 12 months:

- rent = rent x (1 + rent change) x (1 - extra empty space) x (1 - share of rent from tenants lost) x (1 + currency change x share of rent in the other currency);
- service charge = service charge x (1 - extra empty space) x (1 - share from tenants lost); costs = costs x (1 + cost change);
- value = value x (NOI in the scenario / NOI today) x yield / (yield + yield shift) x (1 + further value change), where yield is the valuer's, else NOI / value (direct capitalisation). Land and development keep their value except for the further change.
- each loan: NOI and value of its own security; interest rises by the rate change on the floating balance not covered by a hedge in force; a loan in the other currency moves with it. Covenants are tested on the result.

Presets:

- Moderate downturn: Rents 5% lower, 5% more empty space, yields 0.5 points higher, rates 1 point higher, costs 5% higher.
- Severe downturn: Rents 10% lower, 10% more empty space, yields 1 point higher, rates 2 points higher, costs 10% higher.
- Deep downturn: Rents 20% lower, 15% more empty space, yields 1.5 points higher, rates 3 points higher, and the largest tenant stops paying.
- Interest rates up: Rates 3 points higher; valuation yields follow by 0.75 points. Rents unchanged.
- Currency moves 15%: The other currency loses 15% against the reporting currency: rent and debt agreed in it are worth 15% less.
- Two largest tenants leave: The two largest tenant groups stop paying and their space stays empty.

### Risk factors

Each factor alone, both ways where both exist: Rent levels ±10%; Empty space +5 points; Valuation yields ±0.5 points; Interest rates ±1 point; Operating costs ±10%; Other currency ±10%; Largest tenant leaves. Ordered by the loss of equity (value - debt) on the bad side. Concentration is the Herfindahl index (sum of squared shares). Leverage multiple = value / equity.

### Liquidity forecast

Month by month from the cash entered for today. Expected rent: each lease to its end; after it, the chance of staying from the leasing assumptions (moved by the renewal stage) times the rent, plus the rest times market rent from when the usual empty and rent-free months are over. Collected = rent and service charge x the share of billed rent collected in the last 12 months. Costs: the budget, else the last 12 months' average. Capital works: the CAPEX plan. Debt: the repayment schedule; a loan's final payment is refinanced up to the largest new loan the refinancing test allows, the rest comes from cash. Runway = cash / the average monthly net of the next 12 months, when that is negative.

### Performance attribution

- Income return = NOI over 12 months / (value a year ago + half the capital spent).
- Capital return = (value today - value a year ago - capital spent) / the same.
- Total return = income + capital. Contribution = weight x total return, weight = the property's share of capital employed.
- Segment against the average = weight x (segment return - portfolio return).
- Return on equity = (NOI - interest + value gain) / (value a year ago - debt a year ago + half the capital spent).
- Contracted rent bridge: a year of rent a year ago, minus leases that ended, plus new lettings, plus rent changes on leases in force at both dates.

### Debt risk

Each loan's tests: its recorded covenants, else the lender limits in the organization's settings. Distance to breach: value can fall 1 - debt / (LTV line x value); NOI can fall 1 - line x interest / NOI (ICR) or 1 - line x debt service / NOI (DSCR); rates can rise (NOI / line - interest) / floating balance not hedged. Average rate and years to maturity are weighted by balance.

### Portfolio optimisation

- Yield after expected losses = (NOI - expected rent loss from the Risks tab) / value. Review: below the average cost of debt while carrying debt, or LTV over the limit. Improve: 1.5 points under the portfolio median, or over 15% empty.
- A sale: proceeds after 2% costs repay the property's share of each loan by value.
- Spare cash for debt: first the amount that brings a broken LTV covenant back, then the dearest loan first.
- Value added = yearly gain / the property's yield, for letting empty units at market rent, rents under market by more than 5% with a lease event within 24 months, and costs over the portfolio median share of rent by more than 10%.

### Ask Nerva

Optional and off by default. Claude answers questions by calling tools that run the functions above; the figures in an answer come from those tools, not from the model.
