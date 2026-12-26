/**
 * Fits tile text to its box, all tiles of a page together: first every write, then every read. Measuring one tile
 * after the other made the browser lay the whole page out again for each of them (jerks on phones, 27-Dec).
 */
export type Tile = { box: HTMLElement; content: HTMLElement; label: boolean };

const waiting = new Map<HTMLElement, Tile>();
let queued = false;

export function fitTile(tile: Tile): void {
  waiting.set(tile.box, tile);
  if (queued) return;
  queued = true;
  queueMicrotask(flush); // same moment, before the next paint
}
export function dropTile(box: HTMLElement): void {
  waiting.delete(box);
}

const size = (el: HTMLElement, px: number) => el.style.setProperty("font-size", `${px}px`, "important");
const oneLine = (el: HTMLElement) => {
  el.style.whiteSpace = "";
  el.style.width = "";
};

function flush() {
  queued = false;
  const tiles = [...waiting.values()];
  waiting.clear();
  const sized = tiles
    .filter((t) => t.box.isConnected && t.box.clientWidth > 0)
    .map((t) => ({ ...t, base: parseFloat(getComputedStyle(t.box).fontSize) }));
  sized.forEach((t) => { size(t.content, t.base); oneLine(t.content); });
  const measured = sized.map((t) => ({ ...t, room: t.box.clientWidth, natural: t.content.getBoundingClientRect().width }));
  const tooWide = measured.filter((t) => t.natural > t.room);
  // A label is read: below 11px it goes onto two lines instead of shrinking (when its words fit).
  const wrapped = tooWide.filter((t) => t.label && (t.base * t.room) / t.natural < 11);
  wrapped.forEach((t) => {
    size(t.content, Math.min(t.base, 11));
    t.content.style.whiteSpace = "normal";
    t.content.style.width = "100%";
  });
  const fits = new Set(wrapped.filter((t) => t.content.scrollWidth <= t.box.clientWidth).map((t) => t.box));
  tooWide.forEach((t) => {
    if (fits.has(t.box)) return;
    oneLine(t.content);
    size(t.content, (t.base * (t.room - 1)) / t.natural);
  });
}
