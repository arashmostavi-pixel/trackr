# Risk tab: research and design

This note records what banks, supervisors and portfolio managers measure when they look at real-estate risk, and how the Risks tab maps each measure to data Trackr holds. Every figure in the tab is computed by fixed, published rules. No figure comes from a model or a service outside Trackr.

## Who reads the Risks tab

- **The lender's risk department.** It checks whether the rent pays the debt today and at maturity, and how much the value can fall before a covenant is breached.
- **The owner's portfolio manager.** They check where income could stop: leases ending, weak tenants, empty space, too much rent from one tenant.
- **The investment committee or the board.** They want a stress test, the concentrations, and the physical and regulatory risks that can strand a building.

## Sources

| Source | What it adds |
|---|---|
| ECB Banking Supervision, supervisory newsletter on bullet loans, November 2025 | Refinancing risk for bullet commercial real-estate loans. Exit LTV and ICR at maturity, high-balloon loans (over 80% repaid at maturity), deeper review under 18 months to maturity, rate and value stress, the equity a sponsor must inject to refinance. |
| ECB, "Commercial real estate: connecting the dots", 2022 | Supervisory focus on valuations, LTV, ICR and monitoring. |
| ESRB Recommendation 2022/9 and Occasional Paper 29 | LTV, ICR and DSCR as the core borrower measures for commercial real estate. |
| ESRB Recommendation 2016/14 on closing real-estate data gaps | Common indicators: LTV, ICR, DSCR, vacancy, rental yields. |
| EBA Guidelines on loan origination and monitoring, 2020 | Commercial real-estate lending needs tenant quality, lease terms, vacancy, collateral valuation and regular revaluation. |
| CRR Article 449a, Pillar 3 ESG Template 2 | Banks disclose the energy class (EPC) of real-estate collateral, so EPC data is needed for every building. |
| EPBD recast, Directive (EU) 2024/1275 | Minimum energy standards for non-residential buildings. The worst 16% must be renovated by 2030 and the worst 26% by 2033. EPC classes E to G are the exposed group. |
| Basel III, CRE20, and CRR3 Article 126 | Income-producing real estate is weighted by LTV band: up to 60%, 60 to 80%, over 80%. |
| Underwriting practice: CMBS, Altus, PropertyMetrics | Debt yield (NOI / loan) as a rate-free test, usually 8 to 10% at least. Break-even occupancy at no more than about 85%. DSCR of 1.20 to 1.35x. |
| MSCI Portfolio Income Insights (IRIS), IPD income-quality research | Income risk is tracked through tenant risk, lease events, over-renting, tenant concentration and WAULT. Looking only at the top 10 tenants misses much of the risk. |
| Law 212/2022 on reducing seismic risk (Romania) | Seismic classes RsI (may collapse) to RsIV. Banks avoid lending against RsI and the older "U" classifications. |
| BNR Financial Stability Reports, 2025–2026 | Commercial real-estate loans perform worse than other corporate loans. Foreign-currency lending is high, so the currency of the debt against the rent matters. |
| CRREM | Transition risk measured as the year a building's energy use exceeds a decarbonisation pathway. CRREM pathways are licensed data, so Trackr records the EPC class and energy use per square metre instead and does not ship the pathways. |

## Risk families and measures

Thresholds are Trackr defaults. Each one is printed beside its measure.

### 1. Leverage and debt service (lender view)
- LTV: loan balance / value of the security. Watch from 60%, act above 75%. The Basel III LTV band (up to 60%, 60 to 80%, over 80%) is shown beside it.
- ICR: NOI / interest over 12 months. Watch below 2.0x, act below 1.5x.
- DSCR: NOI / principal and interest over 12 months. Watch below 1.25x, act below 1.10x.
- Debt yield: NOI / loan balance. Watch below 10%, act below 8%.
- Break-even occupancy: costs and debt payments that rent must cover, as a share of full rent with every space let at market rent. Watch above 80%, act above 90%.
- Value fall to breach: how far the value can fall before the tightest LTV covenant is breached. NOI fall to breach: the same for the tightest ICR or DSCR covenant.

### 2. Refinancing
- Debt due within 12 and 24 months.
- Weighted average time to maturity of the debt.
- Balloon: the balance left at maturity as a share of today's balance. A share over 80% marks a high-balloon loan.
- Exit LTV: the balance at maturity / today's value.
- Refinancing test at maturity, with editable assumptions (rate, maximum LTV, minimum ICR, minimum debt yield):
  - The largest new loan is the lowest of value × maximum LTV, NOI / (minimum ICR × rate) and NOI / minimum debt yield.
  - Equity needed = balance at maturity − that largest new loan, when positive.

### 3. Interest rates and currency
- Floating-rate share of debt, the hedged share of the floating debt, and unhedged floating debt.
- Hedges that end before the loan does.
- ICR and DSCR when rates rise by 100, 200 and 300 basis points. Only unhedged floating debt reprices.
- Weighted all-in cost of debt.
- Currency mismatch: the share of debt in a currency the rent is not set in.

### 4. Income and tenants
- WAULT to expiry and to the first break.
- Rent at a lease event, that is an end date or a tenant break, within 12 and 24 months.
- Income at risk over 12 months: rent of leases that end or can break within 12 months, or whose tenant is graded 4 or 5, or whose tenant owes more than a month's rent. Each lease counts once.
- Tenant concentration: the largest tenant group, the top 10, and the effective number of tenants (1 / HHI).
- Sector concentration: the largest sector and its HHI.
- Tenant credit grade, 1 (very strong) to 5 (distressed): the share of rent by grade and the share with weak tenants (grades 4 and 5).
- Security held: months of rent covered by deposits and guarantees, and the share of rent with no security.
- Over-renting: rent above market rent that is at risk at renewal.
- Late rent and collection: amounts more than 90 days late, the collection rate and DSO.

### 5. Asset and collateral
- Vacancy by area, economic vacancy, and long-term vacancy (empty for more than 12 months).
- Concentration by asset, city and property type: the largest share of value and the effective number of assets.
- Valuation age, weighted by value. Default target: 12 months. Value that is still shown at cost.
- Yield shift: value and LTV after the valuation yield rises by 50 and 100 basis points. Value = NOI / yield, so value × (y / (y + Δ)).

### 6. Physical and regulatory
- Seismic class: share of value by class. RsI is red: the law requires works. RsII, or no assessment on a building from before 1978, is marked for review.
- Energy class: share of value by class. Classes E to G are flagged. Energy use per square metre is shown, weighted by area.
- Flood zone, insurance in force and its end date, and the fire safety permit (ISU).
- Data coverage: the share of value or rent for which each risk input is filled in.

### 7. Stress test
- Inputs: rent fall, value fall, rate rise and cost rise. Two presets, moderate and severe, and custom values.
- Outputs: NOI, value, LTV, ICR, DSCR, debt yield, covenant breaches and the equity needed to cure LTV breaches, base against stressed.

## Levels
- **Portfolio**: every family, the property heatmap, the action plan, the refinancing table and the stress test.
- **Property**: the same families for one building, its loans, tenants and units, and its risk profile form for seismic class, EPC, insurance and fire safety.
- **Unit**: the tenant, lease events, security held, rent against market rent, late rent and its ageing, payment trend, vacancy and its cost, and the building's physical risks.

## New data
| Where | Field | Why |
|---|---|---|
| Property | EPC class, energy use per sqm a year | EPBD, Pillar 3 ESG and transition risk |
| Property | Seismic class (Law 212/2022) | Collateral eligibility in Romania |
| Property | Flood zone | Physical risk |
| Property | Sum insured, currency, insurance end date | Collateral protection |
| Property | Fire safety permit (ISU) | Compliance for buildings open to the public |
| Tenant | Credit grade 1–5, date, source | Tenant default risk (MSCI, RICS) |
| Loan | Hedged share, hedge type, hedge end, cap strike | Interest-rate risk |
| Rent roll import | Break date, deposit or guarantee, credit grade, sector | Fills the tenant and lease fields above from Excel |
| New import "Property risk profile" | All property fields above | One row per building |

## Second round: from colours to a plan

The first version turned every lease ending within six months red with "act now". A portfolio cannot be all green: leases end and tenants leave in every portfolio, and no button keeps a tenant. Research on how risk departments and valuers treat this changed three things.

### What a colour means
Risk-appetite practice separates a limit from an appetite or target. The Institute of Operational Risk reads green as acceptable, keep monitoring, and amber as tolerable, investigate ([IOR](https://www.ior-institute.org/)). ASIC's guidance to boards treats amber as a discussion point and red as needing action to return within appetite ([ASIC REP 802](https://asic.gov.au/)). ServiceNow's GRC model uses amber for approaching a limit and red for crossing it.

Trackr now has two kinds of signal:
- Lender limits (LTV, ICR, DSCR, debt yield, covenant headroom) come from loan agreements. Close is amber, over is red.
- Targets (lease expiries, tenant concentration, vacancy, hedging, energy class and the rest) are the owner's comfort levels. Past target is amber, "review". A target never turns red.

Red is kept for breaches: a lender limit crossed, a building in seismic class RsI, an insurance policy that has ended, and a loan ending within 12 months whose balance its security can no longer refinance.

### Expected loss in money, not exposure
Valuers do not treat a lease end as lost rent. ARGUS market leasing assumptions weight the renewal and re-letting outcomes by a renewal probability: at 75% renewal and 9 months empty for a new tenant, the model carries 2.25 months of vacancy ([REFM](https://www.getrefm.com/), [ARGUS help](https://www.askhaleyargushelp.com/)). Common inputs are a 70% renewal chance and 6 months empty ([rets.ai](https://rets.ai/)). Letting commissions are typically 4 to 6% of total lease value for a new lease and 2 to 3% for a renewal; new tenants commonly get 1 to 3 months rent-free ([Wiss](https://wiss.com/)).

Trackr now shows the expected loss over 12 months in money, split into months empty, letting costs and tenants failing, with the assumptions per type of space editable by the organization. Tenant default rates follow S&P's long-run default study: CCC/C issuers default at about 28% a year, speculative grade at about 2 to 4% ([S&P Global](https://www.spglobal.com/ratings/)). Defaults: grade 1 0.1%, 2 0.3%, 3 1%, 4 4%, 5 25%, no grade 2%.

### A plan with dates
Renewal talks for commercial leases usually start 9 to 18 months before expiry ([MRI Software](https://www.mrisoftware.com/)); landlords and tenants often start 12 to 24 months ahead ([LoopNet](https://www.loopnet.com/)), and occupier advisers suggest 18 to 24 months for large spaces (JLL). Lenders expect refinancing to start about a year before maturity.

The watchlist became an action plan. Each item has a status (planned, to do, late, on track, decision needed), a date to act by, the date of the event, what is happening, the next step and the money involved. Recording a renewal's stage (contacted, negotiating, terms agreed, signed, tenant leaving) moves the item on and changes the chance of staying used in the expected loss. The lead times are editable.

### Export
The Risks tab exports to Excel for the portfolio or one property: summary with targets and limits, action plan, expected loss lease by lease with the assumptions used, properties, loans, tenants, units, stress test, assumptions and data coverage.
