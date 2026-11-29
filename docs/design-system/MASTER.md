# Radiant Glass — design system (v3)

Source of truth for the portal's look. Tokens live in `src/styles.css` (`:root` / `.dark`);
the live reference page is **/admin/design-system**. Built from the four reference
dashboards supplied on 30-Nov-2026 (Fingoals, Zentra, Automatic Payment, Salesforce Invoices).

## Principles
1. **Glass on light.** Every panel is frosted translucent white over a softly lit canvas.
   Colour sits *behind* the glass (canvas washes) and in small accents, never in big flat blocks.
2. **One accent.** Radiant blue `#1877F2` (`--accent`) for primary actions, links, focus and
   highlight data. Ink (`--ink`) carries emphasis: active nav pill, active tab, one dark hero.
3. **Big calm numbers.** KPIs are large, medium weight, tight tracking (`.display-num`).
4. **Pills and circles.** Buttons, tabs, filters and selects are pills; icon actions are 40px circles.
5. **One hero per screen.** At most one `.glass-ink` or `.glass-brand` panel per view.

## Tokens
| Role | Token | Light | Dark |
|---|---|---|---|
| Canvas | `--background` | cool grey `oklch(0.955 0.006 255)` + washes | `oklch(0.14 0.008 260)` |
| Glass panel | `--card` | white 72% + blur 22px | smoke 55% + blur |
| Popover / dialog | `--popover` | white 94% + blur 28px | `oklch(0.22 …/0.95)` |
| Text | `--foreground` | `oklch(0.18 0.012 260)` | `oklch(0.97 …)` |
| Muted text | `--muted-foreground` | `oklch(0.5 …)` (≥4.5:1 on glass) | `oklch(0.74 …)` |
| Ink | `--ink` / `--primary` | near-black | white (inverted) |
| Accent | `--accent` | Radiant blue | lighter blue |
| Navy | `--accent-secondary` | `oklch(0.32 0.14 262)` | |
| Status | `--success` `--warning` `--destructive` | green / amber / red | |
| Hairline | `--border` | ink 8% | white 9% |
| Charts | `--chart-1…5` | blue, navy, ink, sky, green | |

Radius: panels 24–28px, controls 16px (inputs) or full pill, chips full circle.
Glass recipe (`.glass`, `.tile`, `.bg-card`): `rgb(var(--surface)/α)` + `backdrop-filter: blur(22px) saturate(170%)`
+ bright inset top edge + 1px white ring + soft long shadow. Nested glass drops its own blur.
Touch devices and `prefers-reduced-transparency` get an opaque 94% surface (no live blur).

## Type
Geist (Google Fonts, variable 300–700). Display/page title 34px medium −0.025em; card title 18–20px;
body 15px (16px on mobile inputs); caption 13px; section label 10px uppercase +0.2em tracking.
Numbers always `tabular-nums`. Weight cap: 500–600; no bold blocks.

## Components
- **Shell:** floating glass sidebar (12px inset, 28px radius); ink pill marks the active module.
- **Page header:** large title directly on the canvas, no box; actions as pills on the right.
- **Buttons:** `default` blue, `ink`, `outline` (glass), `secondary`, `ghost`, `destructive`; 40px tall.
- **Tabs:** glass pill track, active tab = ink pill.
- **Inputs:** 44px, 16px radius, glass fill, blue focus ring.
- **Tables:** glass container, near-opaque sticky header, hairline rows.
- **KPI tiles:** glass with a soft accent wash top-left (meaning kept: rose = flagged, emerald = fine).
- **Charts:** striped bars (`.stripes`) in ink / blue / navy / sky; label values on the bars.
- **Utilities:** `.glass-ink`, `.glass-brand`, `.icon-chip`, `.pill-group`, `.display-num`, `.stripes`.

## Accessibility guardrails
Text ≥4.5:1 on glass (muted text is tuned for this); visible focus ring (`--ring`, blue);
44px touch targets; icon-only buttons need `aria-label`; motion respects `prefers-reduced-motion`.
