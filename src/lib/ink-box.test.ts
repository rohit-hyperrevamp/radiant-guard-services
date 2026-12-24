import { expect, it } from "vitest";
import { inkBox } from "./ink-box";
const page = (w: number, h: number, dots: [number, number, number][]) => {
  const d = new Array(w * h * 4).fill(255);
  for (const [x, y, v] of dots) d[(y * w + x) * 4 + 2] = v;
  return d;
};
it("finds the written area, keeps faint and coloured marks, and returns null for a blank page", () => {
  expect(inkBox(page(10, 8, [[3, 2, 0], [6, 5, 220]]), 10, 8)).toEqual({ x0: 3, y0: 2, x1: 7, y1: 6 });
  expect(inkBox(page(10, 8, [[1, 1, 250]]), 10, 8)).toBeNull();
});
