/** Smallest box holding everything darker than near-white in an RGBA picture; null for a blank page. */
export function inkBox(rgba: ArrayLike<number>, w: number, h: number, limit = 235): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) >= limit) continue;
      if (x < x0) x0 = x;
      if (x + 1 > x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y + 1 > y1) y1 = y + 1;
    }
  return x1 ? { x0, y0, x1, y1 } : null;
}
