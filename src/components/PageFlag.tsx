import { useLayoutEffect } from "react";

const held = new Map<string, number>();

/**
 * Marks <html> while this is on screen, so a style far away can follow it. Use this, never
 * `html:has(…)`, `body:has(…)` or `main:has(…)`: those make phones restyle the whole page each time anything
 * is added to it (the jerks of 27-Dec; test `page-wide-styles`).
 */
export function PageFlag({ name }: { name: `data-${string}` }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    held.set(name, (held.get(name) ?? 0) + 1);
    root.setAttribute(name, "");
    return () => {
      const left = (held.get(name) ?? 1) - 1;
      held.set(name, left);
      if (left <= 0) root.removeAttribute(name);
    };
  }, [name]);
  return null;
}
