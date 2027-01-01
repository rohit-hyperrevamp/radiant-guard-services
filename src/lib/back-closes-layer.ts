import { useBlocker } from "@tanstack/react-router";

const OPEN_LAYER = ["dialog", "alertdialog", "menu", "listbox"].map((r) => `[role="${r}"][data-state="open"]`).join(",");

/** Back (phone button, swipe, browser) closes the top open window, menu or list the way Esc does, so a form with
 *  typing still asks "Discard unsaved changes?". False when nothing is open and back may leave the page. */
export function closeTopLayer(): boolean {
  if (typeof document === "undefined" || !document.querySelector(OPEN_LAYER)) return false;
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  return true;
}

/** Mounted once, in the root. */
export function useBackClosesLayer() {
  useBlocker({
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => action === "BACK" && closeTopLayer(),
  });
}
