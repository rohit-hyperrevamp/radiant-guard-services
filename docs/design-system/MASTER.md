# Radiant design system (v4) — matched to the "Fingoals" reference

Source of truth for the portal's look. Tokens: `src/styles.css` (`:root` / `.dark`).
Live reference page: **/admin/design-system**. Colours were sampled from the reference image.

## Layout
- **App frame** (`--frame`, white): top bar (84px) + left sidebar (260px, 84px collapsed).
- **Top bar:** logo left · the active module's pages as pills (grey `--secondary`, active = blue `--accent`)
  · round grey icon buttons (view-as, theme, notifications) · avatar + name + designation.
- **Sidebar:** "Welcome Back, {first name}!" (28px) + caption; section labels 11px uppercase grey;
  items 14px with plain icons; active item = full-width ink pill (`--ink` #191919).
- **Content panel:** grey `--background` (#F1F1F1), 32px radius, inset 20px from the right/bottom edge.
- **Page header:** title 30px medium on the grey panel + breadcrumb 13px grey; actions as pills on the right.

## Colour (sampled)
| Role | Token | Value |
|---|---|---|
| Frame | `--frame` | #FFFFFF |
| Content panel | `--background` | #F1F1F1 |
| Card | `--card` | #FFFFFF (flat, no shadow, 22px radius) |
| Text | `--foreground` | #111111 |
| Muted text | `--muted-foreground` | #767676 (4.5:1 on white) |
| Grey pill / chip | `--secondary` | #EFEFEF |
| Ink | `--ink` | #191919 (dark hero card #1D1D1D) |
| Blue | `--accent` | #1677F2 |
| Navy | `--accent-secondary` | #123474 |
| Light blue | `--sky` | #B3D6FF |
| Hairline | `--border` | #EBEBEB |
| Charts | `--chart-1…5` | blue, navy, ink #292929, light blue, green |

Dark mode is a neutral charcoal version of the same system.

## Type
Geist, medium (500) for titles and numbers, regular body. Page title 30px; card title 16–18px;
big numbers 28–42px (`.display-num`, tabular); body 14–15px; caption 13px.

## Components
- **Cards:** white, 22px radius, no border or shadow; card title top-left, round outlined arrow
  button (`.icon-chip-outline`) top-right, optional "Weekly ⌄" pill.
- **Hero cards:** at most one ink (`.glass-ink`) and one blue (`.glass-brand`) per screen.
- **Buttons:** pills. `default` blue, `ink`, `outline` (white with hairline), `secondary` grey, `ghost`.
- **Tabs:** grey pills, active = blue pill (same as the top-bar module pills).
- **Inputs:** 44px pill, white, hairline border, blue focus ring.
- **Charts:** striped bars (`.stripes`) in ink / blue / navy / light blue; dot grids in the same set.
- **Popovers / dialogs:** white with a soft lift shadow (the only shadows in the system).

## Accessibility
Text ≥4.5:1; visible blue focus ring; 44px targets; icon-only buttons need `aria-label`.
