# Interface reference: what Linear does, measured

Measured on 12 Dec 2026 in a live Linear workspace (dark theme, 1920 px wide window), using the browser's computed styles. No Linear source code was copied; Trackr's implementation is its own.

## Type
| Use | Size / line | Weight | Notes |
|---|---|---|---|
| Interface text (nav, rows, labels) | 13 px / normal | 500 | Inter Variable |
| Small text (dates, chips, column headers, filter pills) | 12 px | 450 | muted colour |
| Issue identifiers | 13 px | 450 | muted |
| Prose (descriptions) | 15 px / 24 px | 450 | letter-spacing -0.1 px |
| Section heading ("Activity") | 15 px / 23 px | 600 | |
| Page title (issue) | 24 px / 32 px | 600 | letter-spacing -0.16 px |

Font: Inter Variable (SIL Open Font License, free), with in-between weights 450 and 550. Antialiased.

## Layout
- Canvas: near-black (lch 2.6). Sidebar 244 px wide sits directly on the canvas.
- Content sits in one inset panel: 8 px from the top, right and bottom edges, 12 px corner radius, 1 px border, faint shadow.
- Sidebar items: 28 px tall, 8 px radius, 8-9 px side padding, muted text; the active item gets a slightly lighter fill and white text. Section labels ("Workspace") 12 px, muted, no capitals.
- Panel header: about 48 px tall, breadcrumb at 13 px / 500.
- Filter tabs: pills 28 px tall, fully rounded, 12 px / 500, 10 px side padding; the selected one is lighter.
- Lists: group header 36 px; rows 44 px; project rows 48 px; table header 32 px with 12 px muted labels; hover shows a rounded fill.
- Chips: 24 px pill, 1 px border, 12 px / 450 muted text.

## Colour
- All neutrals share one cool hue (lch hue 272) and differ only in lightness: canvas 2.6, panel 5.5, group row 9.2, hover/active 13.8, borders 9.8.
- Text: primary 100, secondary about 90, muted about 61.
- Colour is used only for state (status icons, priority, labels, health).

## Speed
- First load is slow (about 3-6 s of loading screen), because the whole workspace is synced into the browser.
- After that, every tab switch renders from local data: measured 140-570 ms here (Projects 163-315, Issues 365-574, Views 141-229, Documents 158-229).
- Techniques: client-side routing, data already in memory, optimistic updates, keyboard shortcuts, no page reloads.

## What Trackr adopts
- Inter Variable, self-hosted; the same type scale (13 / 12 / 15 / 24).
- The inset-panel shell, 244 px sidebar, 28 px nav items, pill tabs, 44 px rows, 24 px chips.
- One-hue neutrals in light and dark, with colour only for state.
- Speed: prefetched tabs, an instant loading state, client cache of visited tabs, and shared cached data per organization and date.
- Kept as Trackr's own: the navy accent, the product's content, and its own code.
