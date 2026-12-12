---
name: Trackr
description: A quiet, dense work interface on Inter, with a sidebar on the canvas, content in one inset panel, one-hue neutrals and colour only for state.
colors:
  canvas: "#f3f4f6"
  panel: "#ffffff"
  fill: "#f7f8f9"
  hover: "#f0f1f3"
  active: "#e7e8eb"
  ink: "#17181c"
  ink-secondary: "#3d4048"
  ink-muted: "#6a6e77"
  rule: "#e5e6ea"
  rule-strong: "#d2d4d9"
  navy: "#1f4f86"
  navy-wash: "#e6eef7"
  good: "#1d7150"
  warn: "#946200"
  bad: "#b3341f"
  dark-canvas: "#08090b"
  dark-panel: "#0f1013"
  dark-ink: "#f7f8f8"
  dark-accent: "#7fa8d9"
typography:
  family: "Inter Variable (self-hosted, SIL OFL), weights 450, 500, 600"
  scale: "13 px interface, 12 px small labels, 15 px headers and reading text, 22-24 px page titles and headline figures"
radius: "6 px controls, 10 px cards, 12 px content panel, full pills for tabs and badges"
---

# Trackr design system: quiet, dense, fast

Measured against Linear, the reference for work tools people use all day (see docs/linear-analysis.md for the numbers). Trackr matches its type scale, density and layout in its own code, and keeps its own navy accent and content.

## Principles
- **Density without clutter.** 13 px interface text, 28 px controls, 40 px rows. More figures on screen, less chrome.
- **One surface for work.** The sidebar sits on the canvas; all content lives in one inset panel (8 px gap, 12 px radius, hairline border).
- **Neutrals share one hue.** Greys differ only in lightness, in light and dark themes, so nothing competes with the figures.
- **Colour means something.** Green, amber and red mark state; navy marks links, selection and the one primary action.
- **Instant response.** A click on a tab marks it immediately and shows a loading placeholder; data is cached per organization and date.

## Type
| Use | Size | Weight |
|---|---|---|
| Interface (nav, rows, labels, buttons) | 13 px | 450-500 |
| Small (column headers, chips, dates, pills) | 12 px | 450-500 |
| Panel header, section heading | 15 px | 600 |
| Page title (detail pages) | 22 px | 600, -0.015em |
| Headline figures | 24 px | 600, -0.02em; unit at half size, muted |

Digits are tabular everywhere.

## Layout
- Sidebar 244 px: brand, search (Ctrl/Cmd+K), grouped links 28 px tall, 6 px radius; the active link has a light fill.
- Panel header 50 px: page name left, reporting controls right as 28 px pills (date, comparison, Apply, Excel, Print).
- Section links: pills, sticky while the page scrolls.
- Cards: 10 px radius, 1 px rule, no shadow. Figures sit in ruled rows inside a card.
- Tables: 32 px header in 12 px muted text; 13 px rows; hover fill; sortable headings.
- Badges: 22 px pills with a 1 px rule; state badges use the state wash.
- Phone: the sidebar becomes a top strip that scrolls sideways; the panel fills the screen.

## Colour
Tokens live at the top of apps/web/src/app/globals.css, with a full dark set (canvas #08090b, panel #0f1013, text #f7f8f8, accent #7fa8d9). Charts use navies, steel blues and slate, with one muted brass.

## Don't
- No serif, no capitals for labels, no heavy rules. One weight step separates a heading from text.
- No colour for categories; no coloured "fine" cells.
- No shadows except on floating layers (search, map cards, tooltips).
