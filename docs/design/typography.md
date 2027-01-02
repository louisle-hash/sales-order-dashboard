# Type scale for the AS Supply Chain app

**Current sizes (Louis 2026-12-28 10:36, "chữ đang to quá giảm xuống khoảng 20%")**: every step below is scaled by 0.8.
Labels are 10 px, body text and table numbers 11 px, section titles 13 px, page titles 16–19 px, KPI figures 22 px and up, and body text without a set size 13 px.
This is below the Material / Carbon minimum of 12 px. It was Louis's decision; keep the hierarchy and do not add sizes outside these steps.

Louis asked on 2026-12-28 for font sizes chosen from a common standard rather than enlarged by eye. Every text role uses one step of this scale, and no text is smaller than 12 px.

| Role | Size | Weight | Standard it follows |
|---|---|---|---|
| Small labels: table headers (uppercase), chips, units, notes, chart axis ticks and legends | 12 px | 600–700 for headers | Material Design 3 *Label Medium / Body Small* = 12 sp; IBM Carbon *label-01* = 12 px; Carbon Charts axis labels = 12 px |
| Body text, table cells and numbers, inputs, buttons, chart tooltips | 14 px | 400 (numbers: tabular figures) | Material 3 *Body Medium* = 14 sp; Carbon *body-compact-01* = 14 px (the data-table cell style) |
| Section / card titles | 16 px | 600–700 | Material 3 *Title Medium* = 16 sp; Carbon *heading-compact-02* = 16 px |
| Page titles | 20–24 px | 700 | Material 3 *Title Large / Headline Small* = 22–24 sp; Carbon *heading-03/04* = 20–28 px |
| KPI figures | 28 px and up | 700 | Material 3 *Headline Medium* = 28 sp |

Other rules:
- Minimum 12 px: Material 3's smallest label is 11 sp and Apple's macOS HIG minimum is 10–11 pt. These apply to short labels at normal viewing distance. 12 px is used as the floor here because the screens are dense business tables read for long periods.
- Contrast follows WCAG 2.2 SC 1.4.3: at least 4.5:1 for text below 18.66 px bold / 24 px regular.
- WCAG 2.2 SC 1.4.4: the layout must still work when the browser zooms to 200%.
- Numbers in tables use `font-variant-numeric: tabular-nums` so columns line up.

Implementation:
- CSS variables `--fs-label`, `--fs-body`, `--fs-title`, `--fs-page` and `--fs-kpi` are defined in `web/src/styles/app.css`.
- The old 6–11 px sizes were mapped by role: header and label selectors become 12 px; td, inputs, buttons and values become 14 px; anything else below 12 px becomes 12 px.
