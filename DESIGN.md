---
name: Trackr
description: Portfolio reporting set like a private bank's reporting pack, with white pages on a cool grey desk, a deep navy rail, hairline rules and serif headline figures.
colors:
  desk: "#eef0f3"
  page: "#ffffff"
  page-tint: "#f5f6f8"
  ink: "#0f1a26"
  ink-secondary: "#3b4856"
  ink-muted: "#5a6673"
  rule: "#d6dbe1"
  rule-faint: "#e7eaee"
  rule-strong: "#aab3bd"
  navy-rail: "#0a1e33"
  rail-text: "#b9c6d4"
  rail-dim: "#8696a8"
  rail-on: "#16324f"
  navy: "#123f6b"
  navy-deep: "#0b2f52"
  navy-wash: "#e3ebf3"
  good: "#1f6b4a"
  good-wash: "#e1efe7"
  warn: "#8a5a0c"
  warn-wash: "#f5ecd7"
  bad: "#a62b1e"
  bad-wash: "#f7e4e0"
typography:
  display: "Source Serif 4, weight 600 (titles, section headings, headline figures)"
  body: "Source Sans 3, weight 400-650, tabular digits (everything read or compared)"
radius: 3px
---

# Trackr design system: the institutional report

Written for owners of large portfolios and the people who report to them. The page should feel like a bank's quarterly reporting pack: calm, exact, dense where it counts, and never decorative.

## Principles
- **Serious before friendly.** A navy rail, white pages and blue-black type. No gradients, no playful colour, no rounded "app" cards.
- **Colour is for state only.** Green, amber and red mean fine, watch and problem. Everything else is navy, steel blue or slate. A cell that is fine is not coloured.
- **The figure is the headline.** Headline figures use the serif at 28-30px; their unit (mil. EUR, %, zile) is set at half size in the sans so the number leads.
- **One heavy rule.** Blocks that matter most (the headline schedule, "De rezolvat", the property overview, search) carry a 2px ink rule on top. Everything else uses 1px hairlines.
- **Find anything fast.** Ctrl/Cmd+K (or "/") searches properties, tenants, loans, accounts, projects and pages from anywhere.

## Colour
Tokens live at the top of `apps/web/src/app/globals.css`, with a matching dark set (`#0b1016` desk, `#111820` page, `#86b4e0` accent). Measured text contrast meets WCAG AA in both themes; the lowest text pair is about 5:1.

| Role | Light | Use |
|---|---|---|
| Desk | #eef0f3 | Page background |
| Page | #ffffff | Cards and tables |
| Ink | #0f1a26 | Text, heavy rules |
| Navy rail | #0a1e33 | Sidebar |
| Navy | #123f6b | Links, primary button, selection, chart lead series |
| Good / Warn / Bad | #1f6b4a / #8a5a0c / #a62b1e | State only, with soft washes for cells and badges |

Chart series use navies, steel blues and slate, with one muted brass (`--c-8`) for contrast. State colours never appear as series.

## Typography
- Source Serif 4 and Source Sans 3, self-hosted (SIL OFL) in `apps/web/public/fonts`, latin plus latin-ext so ă â î ș ț render natively.
- h1 30px serif 600; h2 20px serif 600; h3 15px sans 650; body 15px sans; tables 14.5px; small 13px.
- Digits are tabular everywhere, so columns of figures line up.
- Amounts are written in full below 1 million (370.770 EUR) and compacted above (76,33 mil. EUR).

## Components
- **Reporting controls.** Top right of each page: as-of date, comparison, Apply, Excel, Print. Quiet bordered toolbar, no decoration.
- **Section links.** A tab row under the page title that sticks to the top while the page scrolls (static on phones, scrolls sideways).
- **Headline schedule.** Ruled list of the four key figures with the change against the comparison date.
- **Risk heatmap.** Property x seven signs. Fine cells are uncoloured; watch cells amber wash with "!"; problem cells red wash with "!!"; missing data hatched. Every cell prints its number.
- **Lease-ending heatmap.** Property x year in four steps of navy, never state colours.
- **Map.** Pins are small solid dots in state colour (ink for developments), with a dashed rim when placed at the city centre; a click opens a card with photo and figures.
- **Property overview.** Cover photo, facts list and place in one block with the 2px top rule.
- **Property table.** Sort by any column heading; filter by name, type, city and state.
- **Search dialog.** Centred, 2px top rule, results grouped by kind, keyboard driven.
- **Setup checklist.** One collapsed line ("3 din 5 pași rămași") once any step is done.

## Hatching
Hatching means "nothing here" and only that: a vacant unit, missing data in the risk matrix, no photo yet, or a map that has not drawn.

## Don't
- No colour for categories, no coloured "OK" cells, no gradients or glows, no drop shadows except on floating layers (search, map cards).
- No mixed-language strings; every label comes in Romanian and English.
- No figures without units or a definition tooltip.
