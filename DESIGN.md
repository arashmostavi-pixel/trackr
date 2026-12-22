---
name: Nerva
description: A quiet, dense work interface on Inter, with a sidebar on the canvas, content in one inset panel, one-hue neutrals and colour only for state.
colors:
  canvas: "oklch(0.967 0.004 254)"
  panel: "oklch(1 0 0)"
  fill: "oklch(0.982 0.003 254)"
  hover: "oklch(0.962 0.004 254)"
  active: "oklch(0.935 0.006 254)"
  ink: "oklch(0.21 0.01 254)"
  ink-secondary: "oklch(0.38 0.014 254)"
  ink-muted: "oklch(0.52 0.014 254)"
  rule: "oklch(0.922 0.005 254)"
  rule-strong: "oklch(0.865 0.008 254)"
  blue: "oklch(0.45 0.13 254)"
  primary: "oklch(0.21 0.01 254)"
  blue-wash: "oklch(0.948 0.02 254)"
  good: "oklch(0.5 0.11 155)"
  warn: "oklch(0.53 0.11 75)"
  bad: "oklch(0.52 0.165 30)"
  dark-canvas: "oklch(0.145 0.004 254)"
  dark-panel: "oklch(0.18 0.005 254)"
  dark-ink: "oklch(0.975 0.002 254)"
  dark-accent: "oklch(0.74 0.105 254)"
  dark-primary: "oklch(0.975 0.002 254)"
typography:
  family: "Inter Variable (self-hosted, SIL OFL), weights 450, 500, 600"
  display: "Schibsted Grotesk Variable (self-hosted, SIL OFL), weight 600, titles only"
  scale: "13 px interface, 12 px small labels, 15 px headers and reading text, 22-24 px page titles and headline figures"
radius: "6 px controls, 10 px cards, 12 px content panel, full pills for tabs and badges"
---

# Nerva design system: quiet, dense, fast

Measured against Linear, the reference for work tools people use all day (see docs/linear-analysis.md for the numbers). Nerva matches its type scale, density and layout in its own code, and keeps its own accent and content.

## Principles
- **Density without clutter.** 13 px interface text, 28 px controls, 40 px rows. More figures on screen, less chrome.
- **One surface for work.** The sidebar sits on the canvas; all content lives in one inset panel (8 px gap, 12 px radius, hairline border).
- **Neutrals share one hue.** Greys differ only in lightness, in light and dark themes, so nothing competes with the figures.
- **Colour means something.** Green, amber and red mark state; blue marks links, selection and focus; the one primary action is ink (black on light, white on dark).
- **Instant response.** A click on a tab marks it immediately and shows a loading placeholder; data is cached per organization and date.

## Brand
- The logo is the word "Nerva" (`components/logo.tsx`), in the text colour. No symbol, tagline, colour or effect is added to it. Keep clear space of half its height; never below 14 px high.
- The app icon is a white N on near-black (`app/icon.svg`).
- Titles use Schibsted Grotesk (`--display`). Everything else uses Inter, every figure included: its tabular digits keep decimals tight.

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
Every colour is written in OKLCH at the top of apps/web/src/app/globals.css, with a full dark set. Each family keeps one hue and changes only lightness and chroma: neutrals and the blue accent at hue 254, green 155, amber 75, red 30. Charts use the blue family in steps of lightness, two neutrals and one muted brass; arrears ageing uses one red hue. Text contrast is at least 4.5:1 for every key pair in both themes (`scripts/perf/contrast.mjs`).

## Don't
- No serif, no capitals for labels, no heavy rules. One weight step separates a heading from text.
- No colour for categories; no coloured "fine" cells.
- No shadows except on floating layers (search, map cards, tooltips).

## Polish rules
Applied across the app and checked when anything changes.

1. **Few alignments.** Text starts on one left edge; only columns of figures align right. No centred text blocks, no one-off inline alignment: shared classes (`.check`, `.split`, `.bar.end`, `.stack-v`, `.top-aligned`, `.btn.block`).
2. **Never below 24 fps.** Only opacity and transform animate. Maps and charts start one at a time in idle moments after the page paints (`lib/idle.ts`). `scripts/perf/frame-rate.mjs` measures the worst 250 ms window: 28-36 fps at worst on the Properties switch here, 60 fps while scrolling.
3. **One hue per family** (see Colour).
4. **Eased gradients.** Gradients use many stops on an ease-in-out curve and interpolate in OKLCH (loading shimmer, the phone menu's edge fade). Hatching keeps hard stripes on purpose.
5. **Button labels never wrap** (`button, .btn, summary { white-space: nowrap }`).
6. **Fade groups, not pieces.** The loading placeholder fades in as one group, after 120 ms so instant pages never flash.
7. **Highlights reach past the text.** `mark` has padding with a matching negative margin and `box-decoration-break: clone`; search results mark the typed letters.
8. **The focus ring is never removed.** Every focusable element shows a 2 px blue outline on keyboard focus, inputs included.
9. **No thin small text.** Nothing at 12 px or below is lighter than weight 450; chart labels are 500.
10. **Urgency is written.** A red or amber figure always carries words: "act now", "watch", "overdue", "breached", "below market", "required". Pins say it on their card; heatmap cells under the number.
11. **svh, not vh.** Full-height layouts use `100svh` (with a `vh` fallback), so pages do not jump when a phone's address bar moves.
12. **Tinted shadows.** Shadows use the neutral hue, never black; things with a colour cast a darker shadow of that colour (primary button, map pins).
13. **OKLCH everywhere.** Charts and the map receive the same colours converted to RGB by `lib/css-color.ts`, because their libraries may not read OKLCH.
