---
version: 1
slug: "src-app-app-page-tsx"
primary_target: "src/app/(app)/page.tsx"
related_targets: []
---

# Surface brief: Trackr app shell and Portfolio overview

Scope: the whole authenticated app (shell, navigation, controls, tables, figures, stacking plan); first surface is the Portfolio overview, then Property, Development, Loans, Bank.
Mode: Operate.
Audience and job: owner/CEO deciding what to act on (laptop, a few times a week; phone on the go); office staff keeping data current (desktop, daily).
Constraints: PRODUCT.md. Must not feel playful or flashy; must not look like every other app. Light and dark themes stay (existing feature); RO/EN; WCAG 2.2 AA.
Open decisions: none.

## Direction contract

THESIS: Every Trackr screen is a drawing sheet for the owner's buildings: ink linework on drafting film, and each page's context (organisation, sheet, date, comparison, currency) set in a title block (cartuș) like a real plan. It refuses the white-card SaaS dashboard with a blue accent and the dark trading terminal.

OWN-WORLD: Drafting-film ground (cool pale grey), white sheets ruled with 1px ink lines, near-square corners, no shadows. Rail in deep diazo ink (violet-black) with pale lettering; diazo violet for selection, links and primary actions. Construction red for problems, ochre for watch, drafting green for healthy, used only for state. Archivo throughout: normal width for reading, narrow width (title-block lettering) for headings, labels of the title block and figures; tabular digits. Hatching marks empty space.

STORY: The owner opens Portfolio, reads the title block to know which date and comparison the sheet shows, sees what needs attention beside the headline figures, then drills into a building's floors, a loan or a bank account; staff import and correct data with standard forms.

FIRST VIEWPORT: Diazo rail left with grouped navigation. Header row: page title left; title block right, a ruled grid of cells (Organisation · Sheet · As of · Compared with) with Apply, Excel and Print as its last cells. Below: left two thirds a ruled schedule of four headline figures (value, rent per year, occupancy, arrears) with deltas, then the NOI chart; right third "Needs attention" list, the primary action being each item's Open link.

FORM: Assigned grounded direction 4 of 7 (architect's drawing sheet); seed:23e41844f05cb830 (degraded roll, no challengers).

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
