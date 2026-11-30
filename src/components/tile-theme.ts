/**
 * Shared tile design language — mirrors the dashboard metric tiles so every
 * KPI/stat tile across the platform reads the same way:
 * vivid accent surface, quiet label, oversized numeral, solid accent icon chip.
 *
 * Palette pairs the Radiant brand blue with saturated corporate accents so the
 * interior feels alive instead of washed out.
 */
export type Accent =
  | "rose"
  | "cyan"
  | "lime"
  | "violet"
  | "amber"
  | "emerald"
  | "sky"
  | "indigo";

export const ACCENTS: Accent[] = [
  "rose",
  "cyan",
  "amber",
  "lime",
  "violet",
  "emerald",
  "sky",
  "indigo",
];

/** Tile surfaces — flat white cards as in the reference; the accent lives in the icon chip. */
export const ACCENT_TILE_BG: Record<Accent, string> = {
  rose: "bg-card",
  cyan: "bg-card",
  lime: "bg-card",
  violet: "bg-card",
  amber: "bg-card",
  emerald: "bg-card",
  sky: "bg-card",
  indigo: "bg-card",
};

/** Icon chips — reference style: white circle, hairline ring, ink glyph (no colour discs). */
const NEUTRAL_CHIP = "bg-card text-foreground ring-1 ring-border dark:bg-card dark:text-foreground dark:ring-border";
export const ACCENT_CHIP: Record<Accent, string> = {
  rose: NEUTRAL_CHIP,
  cyan: NEUTRAL_CHIP,
  lime: NEUTRAL_CHIP,
  violet: NEUTRAL_CHIP,
  amber: NEUTRAL_CHIP,
  emerald: NEUTRAL_CHIP,
  sky: NEUTRAL_CHIP,
  indigo: NEUTRAL_CHIP,
};

/** Stable accent derived from a tile label, so colours stay consistent per page. */
export function accentFromKey(key: string): Accent {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return ACCENTS[hash % ACCENTS.length];
}

/** Map semantic tones used by older stat components onto the tile palette. */
export function accentFromTone(
  tone?: "default" | "accent" | "success" | "warning" | "destructive",
): Accent | null {
  switch (tone) {
    case "success":
      return "emerald";
    case "warning":
      return "amber";
    case "destructive":
      return "rose";
    case "accent":
      return "sky";
    default:
      return null;
  }
}
