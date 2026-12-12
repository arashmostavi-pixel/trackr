---
name: Trackr
description: A portfolio dashboard drawn as an architect's sheet, with ink linework on drafting film and a title block on every page.
colors:
  drafting-film: "#e6e9ed"
  sheet: "#ffffff"
  sheet-tint: "#f3f5f8"
  drawing-ink: "#1b1d27"
  ink-secondary: "#474a58"
  ink-muted: "#5c5f6d"
  rule: "#c8cdd5"
  rule-faint: "#e1e5eb"
  rule-strong: "#9da3ae"
  diazo-rail: "#24213f"
  rail-lettering: "#c4c1e3"
  rail-dim: "#8d89b5"
  rail-on: "#39355f"
  rail-rule: "#3a3660"
  diazo-violet: "#4a43a3"
  diazo-violet-deep: "#3a3486"
  diazo-wash: "#e9e7f6"
  diazo-violet-ink: "#312c78"
  drafting-green: "#2c7350"
  green-wash: "#e2f0e8"
  green-ink: "#1d5238"
  construction-red: "#b93a29"
  red-wash: "#f8e5e1"
  red-ink: "#85241a"
  ochre: "#9a6612"
  ochre-wash: "#f6edd8"
  ochre-ink: "#6a4508"
  tooltip-ground: "#1b1d27"
  tooltip-ink: "#f1f1f5"
  unit-let: "#dcede3"
  unit-let-ink: "#173f2c"
  unit-vacant-ink: "#555866"
  unit-hatch: "rgba(27, 29, 39, 0.22)"
  unit-expiring: "#f3e2b5"
  unit-expiring-ink: "#5a3c06"
  unit-under-rented: "#e2dff4"
  unit-under-rented-ink: "#2f2a73"
  unit-arrears: "#f2cdc6"
  unit-arrears-ink: "#6e1d13"
  unit-not-lettable: "#eaedf1"
  unit-not-lettable-ink: "#8a8d97"
typography:
  display:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 640
    lineHeight: 1.1
    letterSpacing: "-0.005em"
    fontVariation: "'wdth' 76"
  headline:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 620
    lineHeight: 1.25
    fontVariation: "'wdth' 76"
  figure-head:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 640
    lineHeight: 1.1
    fontFeature: "'tnum' 1"
    fontVariation: "'wdth' 76"
  figure-lead:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "27px"
    fontWeight: 640
    lineHeight: 1.1
    fontFeature: "'tnum' 1"
    fontVariation: "'wdth' 76"
  figure:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 640
    lineHeight: 1.15
    fontFeature: "'tnum' 1"
    fontVariation: "'wdth' 76"
  title-block-value:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 620
    lineHeight: 1.3
    fontVariation: "'wdth' 76"
  title-block-label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 560
    lineHeight: 1.2
    fontVariation: "'wdth' 76"
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 620
    lineHeight: 1.5
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "'tnum' 1"
  table:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "'tnum' 1"
  table-head:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 540
    lineHeight: 1.5
    fontVariation: "'wdth' 76"
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  none: "0px"
  sharp: "2px"
  round: "50%"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "8px"
  row: "11px"
  md: "14px"
  lg: "18px"
  page: "34px"
  section: "36px"
components:
  button:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.drawing-ink}"
    rounded: "{rounded.sharp}"
    padding: "6px 13px"
    height: "34px"
  button-hover:
    backgroundColor: "{colors.sheet-tint}"
  button-active:
    backgroundColor: "{colors.rule-faint}"
  button-primary:
    backgroundColor: "{colors.diazo-violet}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.sharp}"
    padding: "6px 13px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.diazo-violet-deep}"
  button-danger:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.construction-red}"
    rounded: "{rounded.sharp}"
    padding: "6px 13px"
  button-small:
    padding: "3px 9px"
    height: "28px"
    typography: "{typography.label}"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.drawing-ink}"
    rounded: "{rounded.sharp}"
    padding: "6px 9px"
    height: "36px"
  title-block:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.drawing-ink}"
    rounded: "{rounded.none}"
    typography: "{typography.title-block-value}"
  title-block-cell:
    padding: "5px 10px 6px"
    typography: "{typography.title-block-label}"
  sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.drawing-ink}"
    rounded: "{rounded.sharp}"
    padding: "16px 18px"
  schedule-row:
    padding: "11px 0"
    typography: "{typography.figure-lead}"
  nav-rail:
    backgroundColor: "{colors.diazo-rail}"
    textColor: "{colors.rail-lettering}"
    width: "224px"
    padding: "22px 12px 18px"
  nav-item:
    textColor: "{colors.rail-lettering}"
    rounded: "{rounded.sharp}"
    padding: "7px 10px"
    height: "36px"
  nav-item-active:
    backgroundColor: "{colors.rail-on}"
    textColor: "{colors.sheet}"
  badge-risk:
    backgroundColor: "{colors.red-wash}"
    textColor: "{colors.red-ink}"
    rounded: "{rounded.sharp}"
    padding: "1px 7px"
  badge-opportunity:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.green-ink}"
    rounded: "{rounded.sharp}"
    padding: "1px 7px"
  badge-watch:
    backgroundColor: "{colors.ochre-wash}"
    textColor: "{colors.ochre-ink}"
    rounded: "{rounded.sharp}"
    padding: "1px 7px"
  notice-error:
    backgroundColor: "{colors.red-wash}"
    textColor: "{colors.red-ink}"
    rounded: "{rounded.sharp}"
    padding: "10px 14px"
  tooltip:
    backgroundColor: "{colors.tooltip-ground}"
    textColor: "{colors.tooltip-ink}"
    rounded: "{rounded.sharp}"
    padding: "9px 11px"
    width: "270px"
  tab:
    textColor: "{colors.ink-secondary}"
    padding: "8px 12px"
    height: "36px"
  tab-active:
    textColor: "{colors.drawing-ink}"
---

# Design System: Trackr

## Overview

**Creative North Star: "The Drawing Sheet"**

Every Trackr screen is a drawing sheet for the owner's buildings. The page ground is drafting film (cool pale grey); content sits on white sheets ruled with thin ink lines; and each page states its context (owner, sheet, date, comparison) in a title block (cartuș) in the top right corner, as a real plan does. The owner reads the title block to learn what date and comparison the sheet shows, then reads the figures, then what needs attention. The navigation rail is printed in deep diazo ink, and diazo violet is the one colour for selection, links and primary actions.

The system is calm and exact rather than decorative. Hierarchy comes from the weight of ruled lines, the narrow lettering of headings and figures, and the size of the figures. There are no shadows and no gradients. Corners are near-square. Red, ochre and green appear only when something has a state (a problem, something to watch, something healthy), never as decoration or as chart series. Empty space is hatched, the way a drawing marks it.

Trackr deliberately rejects two looks: the white-card SaaS dashboard with a blue accent, and the dark trading terminal. Dark mode is the same sheet at night (graphite-violet ground, softened state colours), not a terminal.

**Key Characteristics:**
- Drafting-film ground, white sheets, 1px ink rules; no shadows.
- A ruled title block on every page, holding the page's context and its Apply / Excel / Print actions.
- Archivo throughout: normal width for reading, narrow width (76%) for headings, title-block lettering and figures; tabular digits everywhere.
- Diazo violet for selection, links, focus and primary actions only.
- Red, ochre and green for state only.
- Hatching marks empty cells and vacant units.

## Colors

Cool, low-chroma neutrals tinted towards violet, with one violet accent and three state colours; all values below are the light theme, with the dark theme recorded in the sidecar.

### Primary
- **Diazo Violet** (#4a43a3): links, primary buttons, focus outlines, selected units, active tabs, checkbox accent, and the NOI line in charts. Hover deepens to **Diazo Violet Deep** (#3a3486).
- **Diazo Wash** (#e9e7f6) with **Diazo Violet Ink** (#312c78): selected table rows, text selection, info badges, the import preview strip.

### Rail
- **Diazo Rail** (#24213f): the navigation rail's ground, the darkest surface in the light theme.
- **Rail Lettering** (#c4c1e3): rail links and the theme switch; **Rail Dim** (#8d89b5) for nav group headings; **Rail On** (#39355f) for the current page; **Rail Rule** (#3a3660) for the rail's divider and switch outline.

### State
- **Construction Red** (#b93a29), with **Red Wash** (#f8e5e1) and **Red Ink** (#85241a): risks, arrears, errors, negative deltas where lower is worse.
- **Ochre** (#9a6612), with **Ochre Wash** (#f6edd8) and **Ochre Ink** (#6a4508): leases expiring, warnings, items to watch.
- **Drafting Green** (#2c7350), with **Green Wash** (#e2f0e8) and **Green Ink** (#1d5238): healthy state, success notices, opportunities, completed steps.

### Neutral
- **Drafting Film** (#e6e9ed): the page ground behind the sheets.
- **Sheet** (#ffffff): every panel, the title block, fields.
- **Sheet Tint** (#f3f5f8): button hover, table-row hover, file rows, drop zones.
- **Drawing Ink** (#1b1d27): body text, and the heavy rules (title block, table heads, headline schedules).
- **Ink Secondary** (#474a58): row labels, table heads, descriptions.
- **Ink Muted** (#5c5f6d): units, comparison text, title-block labels, breadcrumbs.
- **Rule** (#c8cdd5), **Rule Faint** (#e1e5eb), **Rule Strong** (#9da3ae): schedule rows, table body rows, and sheet edges and field borders, respectively.

### Stacking plan
Unit fills are pale washes of the state colours so the unit's ink lettering stays readable: **Unit Let** (#dcede3 / #173f2c), **Unit Expiring** (#f3e2b5 / #5a3c06), **Unit Under-rented** (#e2dff4 / #2f2a73), **Unit Arrears** (#f2cdc6 / #6e1d13), **Unit Not Lettable** (#eaedf1 / #8a8d97). A vacant unit is the white sheet, hatched with **Unit Hatch** (rgba(27, 29, 39, 0.22)), with **Unit Vacant Ink** (#555866).

### Named Rules
**The State-Only Rule.** Construction red, ochre and drafting green mean a state and nothing else. Chart series are drawn in diazo violets and ink greys; the arrears-ageing ramp, which is itself a severity scale, is the one chart that runs ochre to red.

**The One Violet Rule.** Diazo violet is the only accent. Full-strength violet as text, fill, outline or underline means selected, clickable, focused or the primary action. Its washes and tints also carry data (chart series, the under-rented state, info badges), so a violet wash alone never signals interactivity.

## Typography

**Font:** Archivo variable (self-hosted, OFL; width 62–125%, weight 100–900), falling back to `ui-sans-serif, system-ui`. One family does all the work by changing width: normal width (100%) reads as plain text, while narrow width (76%) reads as title-block lettering, used for headings, title-block cells, table heads and every large figure. A system monospace is used only for IBANs, share links and recovery codes.

### Hierarchy
- **Display** (narrow, 640, 30px, 1.1, -0.005em): the page title, one per page; 25px under 860px.
- **Headline** (narrow, 620, 19px, 1.25): section headings (h2), with 36px above and 12px below; also empty-state headings.
- **Figure Head** (narrow, 640, 32px, 1.1): headline figures in emphasised schedules and single big numbers.
- **Figure Lead** (narrow, 640, 27px, 1.1): the overview's headline schedule; 22px under 860px.
- **Figure** (narrow, 640, 22px, 1.15): every other schedule figure. Units after a figure (/ an, %) drop to 12.5px, normal width, weight 400, Ink Muted.
- **Title Block Value** (narrow, 620, 15px, 1.3) and **Title Block Label** (narrow, 560, 11.5px, 1.2, Ink Muted): the cartuș cells; schedule captions and the "Needs attention" heading use the 15px value style.
- **Title** (620, 14px): card headings (h3) at normal width.
- **Body** (400, 14px, 1.5, measure 75ch): all reading text.
- **Table** (13.5px) with **Table Head** (narrow, 540, 12.5px, Ink Secondary).
- **Label** (12.5px): field labels, comparison lines, notes, breadcrumbs, legends.

### Named Rules
**The Lettering Rule.** Narrow width is for lettering, not reading: headings, title-block cells, table heads and figures. Sentences, descriptions and form labels stay at normal width.

**The Tabular Rule.** Digits are tabular everywhere (set on `body`) and figures are right-aligned, so columns of numbers line up like a schedule.

## Layout

- **Shell:** a 224px diazo rail on the left (sticky, full height) and a main column with 26px top, 34px side and 72px bottom padding, capped at 1500px wide.
- **Page header:** the page title on the left, aligned to the bottom edge of the title block on the right (flex, 16px gap, 18px below).
- **Overview lead:** the headline schedule and NOI chart in a left column (1.25fr) beside "Needs attention" (1fr), 14px gap.
- **Grids:** `g2`, `g3` and `g23` (2fr / 1fr) with a 14px gap; forms use auto-fill columns of at least 230px with 2px × 18px gaps.
- **Rhythm:** 14px between sheets, 16px × 18px sheet padding, 11px vertical padding on schedule rows, 8px × 10px on table cells, 36px above each section heading.
- **Density:** desktop-dense but not cramped; controls are at least 34–36px tall (28px for small buttons, 24px minimum target for the rail's text buttons).
- **Breakpoints:** at 1200px the overview lead stacks; at 1100px three-column and 2:1 grids stack and the title block becomes a two-column grid with its actions on a full-width last row; at 860px the rail becomes a sticky top bar with horizontally scrolling links, all grids become one column, and schedule rows reflow so the change line sits under the figure.
- **Print:** A4 landscape, 11mm margins, 10.5px body, no rail, controls or tooltips; sheets avoid breaking across pages.

## Elevation & Depth

Trackr is flat. There are no shadows (`--shadow: none`) and no blur. Depth and hierarchy come from tonal layering (film below, sheet above, sheet tint for hover) and from the weight of the ruling.

**Shadow Vocabulary:** none. The rail is distinguished by its ink colour, tooltips by their inverted ink ground.

### Named Rules
**The Ink Weight Rule.** Hierarchy is drawn with line weight: 1px Rule Faint between table rows, 1px Rule between schedule rows, 1px Rule Strong for sheet edges and fields, 1.5px Drawing Ink for the title block, table heads and footers, the first row of a schedule and emphasised schedules, and 3px for the ground line of the stacking plan. Never add a shadow to lift something; draw a heavier line.

## Shapes

- **Near-square corners** (2px) on sheets, buttons, fields, badges, notices, tooltips and nav items.
- **Square corners** (0px) on the title block, bars and tracks, the stacking plan and its units.
- **Circles** (50%) only for small status dots and the step counters.
- **Dashed borders** (1px Rule Strong) mark places that are waiting for content: empty states and file drop zones. The chart's budget line is dashed for the same reason: it is a plan, not an actual.
- **Hatching** (135°, 1px line every 7px, Unit Hatch) fills empty space: the odd last cell of a two-column schedule and vacant units in the stacking plan.

### Named Rules
**The Hatching Rule.** Empty space on a sheet is hatched, never left as a blank card or filled with a placeholder.

## Components

### Title block (cartuș)
*The page's context, ruled like the corner of a drawing.* A grid of cells with a 1.5px Drawing Ink border, 1px ink dividers between cells, square corners and a Sheet ground. Each cell holds a Title Block Label over a Title Block Value (Owner, Sheet, As of, Compared with, plus extra cells such as currency). On data pages the date and comparison are borderless inputs inside their cells, the whole block is a GET form, and the last cell holds Apply, Excel and Print as standard buttons. Long values (owner, sheet name) cap at 230px with an ellipsis. Hidden in print.

### Schedules (figure rows)
*Figures set as a ruled schedule, not as tiles.* Each row is label (with definition tooltip), figure, then change: the label in Ink Secondary at 13px, the figure right-aligned in Figure, Figure Lead or Figure Head style, and the change as a coloured delta followed by "vs <date>" in Ink Muted. The overview uses a table version with a 1.5px ink rule above the first row; elsewhere schedules run in two or three columns inside a sheet with 28px between columns, and an emphasised schedule gets a 1.5px ink border. Delta colour follows whether higher is better for that metric (green better, red worse, Ink Muted flat).

### Needs attention (findings)
*What to act on, with its money impact.* Each finding has a state badge (Risks or Opportunities) and a bold title, a plain-language description in Ink Secondary, the yearly impact right-aligned in narrow 16–19px with "/ year" beneath, and an Open link as its single action. Rows are separated by 1px Rule. The list heading sits on a 1.5px ink rule.

### Buttons
*Outlined in ink, like a stamped box.* Standard buttons: Sheet ground, 1px Drawing Ink border, 2px corners, 6px × 13px padding, 34px tall, weight 540; hover Sheet Tint, active Rule Faint, disabled at 50% opacity; background and colour transition over 0.15s ease-out. Primary: Diazo Violet fill and border with white text, weight 600, hovering to Diazo Violet Deep. Danger: Construction Red text and border on Sheet. Small: 3px × 9px, 28px tall, 12.5px.

### Inputs and fields
*Plain, ruled boxes.* 1px Rule Strong border, 2px corners, 6px × 9px padding, 36px tall, Sheet ground (Field). Focus: 2px Diazo Violet outline and violet border. Placeholders in Ink Muted. Field labels sit above at 12.5px, weight 540, Ink Secondary, with 5px gap. File pickers use an ink-outlined button.

### Navigation rail
*Deep diazo ink, pale lettering.* The Trackr mark (a line drawing of a building) and name in narrow 21px white, then links grouped under Rail Dim group names (Money, Records). Links: 36px tall, 17px line icons at 80% opacity, Rail Lettering; hover a 7% white wash with white text; current page Rail On ground, white, weight 600, with a 1px inset outline. The foot holds the organisation, user, the light / dark / system switch (a segmented control outlined in Rail Rule), the language toggle and sign out. Focus outlines in the rail are white.

### Tables
*Ruled registers.* 13.5px text, narrow table heads on a 1.5px ink rule, 1px Rule Faint between rows, totals on a 1.5px ink rule in weight 620. Row hover Sheet Tint; selected rows Diazo Wash. Numbers right-aligned; wide tables scroll horizontally inside their sheet.

### Badges and notices
Badges: 2px corners, 1px × 7px padding, 12px weight 540, a state wash with its state ink (risk and arrears red, expiring and warn ochre, let, good and opportunity green, under-rented and info violet, vacant neutral). Notices: 1px border in the state colour on its wash, 10px × 14px padding.

### Stacking plan (signature)
*A building section drawn in ink.* Each floor is a row: a narrow right-aligned floor label (92px column), then the units as cells side by side with 1px wall lines between them, a 1.5px wall around each floor and a 3px ground line under the building. Units carry their number in narrow 13.5px weight 660 and a detail line, filled with the unit-state washes; vacant units are hatched. The selected unit has a 2.5px Diazo Violet inset outline.

### Map
An ink-framed sheet (1.5px ink border, hatched until drawn). Pins are 22px discs: green, ochre or red for state with a "!" in ochre and red pins, ink for developments, a dashed rim when the pin stands at the city centre. A click opens a ruled card (photo, name, three figures, link); no drop shadows. Street tiles are a light grey basemap; offline the map falls back to county outlines in the sheet's own line colours.

### Property overview (hero)
One ink-framed block in three ruled cells: cover photo (4:3, hatched "No photo yet" when empty), a facts list, and the place on a small map. It sits above the anchor tabs and the headline schedule.

### Heatmaps
Tables, not charts: every cell prints its number. Risk cells use the state tints (green soft, ochre soft, solid red) plus "!" / "!!" marks and hatch for no data. Lease-ending cells use four steps of the primary violet, never state colours, because an ending is a fact, not a verdict. A legend sits under each; the risk rules open below the table.

### Definition tooltip
Every metric label carries a small round trigger (16px, 1px Rule Strong) that shows the metric's single definition on hover or focus: a 270px panel on the inverted Tooltip Ground with Tooltip Ink at 12.5px, 2px corners, fading in over 0.12s.

### Tabs
Links on a 1.5px ink rule; the active tab has a 3px Diazo Violet underline and weight 620, the rest Ink Secondary at 520.

### Charts
ECharts with the SVG renderer, no animation, Archivo, colours read from the stylesheet so charts follow the theme. Series use the diazo violets and ink greys; the NOI line is Diazo Violet at 2.2px, the budget line a dashed ink line; axes in Rule, grid lines in Rule Faint, labels in Ink Secondary at 11px; the legend uses 10px square keys.

## Do's and Don'ts

### Do:
- **Do** put every page's context (owner, sheet, date, comparison) in the title block, with its actions as the block's last cell.
- **Do** set headings, title-block cells, table heads and figures in Archivo at narrow width (76%), and keep reading text at normal width.
- **Do** separate and rank things with ruled lines: 1px Rule or Rule Faint inside a sheet, 1.5px Drawing Ink for heads, totals and the title block.
- **Do** keep corners at 2px (0px for the title block, bars and the stacking plan).
- **Do** keep full-strength Diazo Violet (#4a43a3) for selection, links, focus and primary actions; use its washes and tints for data.
- **Do** hatch empty space (135°, 1px every 7px) instead of leaving a blank cell.
- **Do** give every metric label its definition tooltip, and right-align figures with tabular digits.
- **Do** use Ink Muted (#5c5f6d) for secondary text; it reads at about 5.2:1 even on the drafting film.

### Don't:
- **Don't** build the white-card SaaS dashboard with a blue accent, or the dark trading terminal.
- **Don't** use shadows, glows or blur to lift anything; Trackr has none.
- **Don't** use Construction Red, Ochre or Drafting Green for decoration, branding or chart series.
- **Don't** add a second accent colour or a gradient.
- **Don't** set sentences or form labels at narrow width.
- **Don't** round corners beyond 2px, or make anything a pill.
- **Don't** present figures as a grid of separate tiles; set them as rows of a ruled schedule.
