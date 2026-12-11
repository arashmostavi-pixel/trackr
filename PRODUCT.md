# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Owner / CEO (primary):** runs a Romanian real-estate group and checks portfolio health (value, rent, occupancy, arrears, loans, development sales) to decide what to act on. Not a finance or data specialist.
- **Office staff:** keep the data current: import rent rolls, bank statements, loan schedules and development price lists, record payments, add or split units, change leases.

## Product Purpose

A portfolio dashboard and back office for property owners: one place that shows how the portfolio is doing and what needs attention, built from the owner's own spreadsheets and bank data. Success means the owner trusts the numbers enough to decide from them, and staff can keep them current without help.

## Positioning

- **Simple for anyone in the team:** plain words and clear screens, so people who are not experts can use it.
- **All in one place:** rentals, loans, bank accounts and development stock together, instead of separate spreadsheets.
- Used by the owner's own group first, then offered to other owners in Romania and, later, the EU.

## Operating Context

- Data arrives as Excel or CSV: rent rolls, expense lists, valuations, budgets, loan schedules, bank statements exported from internet banking, development price lists. Downloadable templates exist for each.
- Rent is usually agreed in EUR and invoiced in RON at the BNR rate of the invoice day. Romanian VAT applies (commercial default 21%; new homes 21% since 1 Oct 2026).
- Lease ends are entered by hand and can be extended; no indexation.
- Read-only share links for outsiders (for example a bank) with tenant names hidden.
- Board-pack printing (A4 landscape) and Excel exports.

## Capabilities and Constraints

- No AI or LLM calls at runtime: every metric, insight and match comes from deterministic, documented rules (METRICS.md). Each metric has one definition, shown in a tooltip.
- Multi-tenant: one organization never sees another's data (PostgreSQL row-level security plus app checks).
- EU hosting, GDPR export, deletion and audit log; soft deletes; personal ID numbers (CNP) are never stored.
- Bilingual Romanian / English; EUR and RON with historical BNR rates.
- Dashboard under 2 seconds for 5,000 units.
- Roles: owner, editor, viewer.
- Rental yield counts rental properties only; development stock and land count in value and debt, not yield.
- Undecided: automatic bank connection (PSD2), e-Factura, instalment schedules per buyer, merging units.

## Brand Commitments

- Name: Trackr.
- The original brief asks for a premium, calm interface, and the owner asked for a simple UI that anyone in the organization can use, not only experts.

## Evidence on Hand

- A fictional demo organization ("Carpathia Estates (demo)") with 8 properties, loans, development units and bank lines, for screenshots and testing only.
- The owner's sample rent rolls were format examples only: never ship, commit or display their data.
- No testimonials, customers, pricing or benchmarks exist yet; do not invent them.

## Product Principles

1. Plain language first: say what a figure means and what to do about it.
2. The most important figures first and largest; detail one click away.
3. Every number is explainable and reproducible from the owner's own data.
4. Keeping data current must be easy for non-specialists: import from Excel, fix in the app.
5. Nothing leaks between organizations, and personal data is kept to the minimum.
