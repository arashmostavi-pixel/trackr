# Metric definitions

One definition per metric, used by the dashboard, exports, insights and tests. None is
implemented yet; each gains worked-example unit tests when its increment lands.

## Conventions

- Stock metrics use an as-of date; flow metrics use a period. Annual flow figures are trailing
  12 months unless labelled "annualised".
- Amounts are net of VAT in the reporting currency. Collection and arrears are gross of VAT.
- Area is GLA in sqm. Lettable area excludes units flagged not lettable, sold, or in development.
- Land and development properties count in GAV and debt only.
- Like-for-like comparisons include only properties held throughout both periods.

## Value and income

| Metric | Definition |
| --- | --- |
| Gross Asset Value (GAV) | Sum of each property's latest valuation on or before the as-of date. Fallback: acquisition cost plus capitalised CAPEX, flagged |
| Passing rent | Annualised base rent payable on the as-of date under current leases. Rent-free units count as 0 |
| Contracted rent | Annualised base rent under current leases, ignoring rent-free periods |
| Gross rental income (GRI) | Rent charges accrued in the period |
| Net operating income (NOI) | GRI + other property income + service charges recovered - property operating expenses |
| Gross yield | Passing rent / GAV |
| Net yield | (Passing rent - non-recoverable OPEX, trailing 12 months) / GAV |
| Yield on cost | NOI trailing 12 months / (acquisition cost + capitalised CAPEX) |
| ERV | Sum over lettable units of ERV per sqm per month x GLA x 12 |

## Occupancy and leasing

| Metric | Definition |
| --- | --- |
| Physical occupancy | Let GLA / lettable GLA |
| Economic occupancy | Passing rent / (passing rent + ERV of vacant units) |
| Vacancy cost | Sum over vacant units of ERV per sqm per month x GLA, per month |
| Reversionary potential | Sum over let units of (ERV - passing rent); split into under-rented and over-rented |
| WAULT to expiry | Sum of (contracted rent x years to lease end) / sum of contracted rent. Expired leases count 0 |
| WAULT to break | Same, using the earlier of lease end and first tenant break date |
| Lease expiry profile | Contracted rent expiring in each of the next 5 years and beyond, as % of total |
| Tenant concentration | Contracted rent of the 10 largest tenant groups / total |
| Sector exposure | Contracted rent by tenant sector / total |

## Collection

| Metric | Definition |
| --- | --- |
| Collection rate | Cash allocated to charges due in the period / charges due in the period |
| Arrears | Unpaid balance of charges past due, bucketed 0-30, 31-60, 61-90, 90+ days |
| DSO | Open receivables / charges billed in the trailing 90 days x 90 |

## Costs

| Metric | Definition |
| --- | --- |
| OPEX per sqm | Operating expenses trailing 12 months / average GLA |
| OPEX ratio | Operating expenses / GRI, same period |
| Service-charge recovery | Service charges billed / recoverable expenses incurred, same period |

## Debt

| Metric | Definition |
| --- | --- |
| LTV | Outstanding principal / GAV of the secured properties |
| DSCR | NOI trailing 12 months / (scheduled principal + interest, same period) |
| ICR | NOI trailing 12 months / interest, same period |
| Covenant headroom | Distance from actual to threshold as % of threshold; positive is safe |
| Maturity ladder | Outstanding principal by year of contractual repayment |

## Forward view

| Metric | Definition |
| --- | --- |
| 12-month forward cash flow | Per month: contracted rent and service charges due - budgeted OPEX - scheduled debt service - planned CAPEX. No renewals assumed |
| Budget variance | Actual - budget, in currency and %, per P&L line and period |
