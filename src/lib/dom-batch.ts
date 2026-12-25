/** Helpers for page-wide watchers: collect what changed and handle it once per frame. */

/** Collects items and hands them over together on the next frame (once a second in a hidden tab, where frames stop). */
export function frameBatch<T>(run: (items: Set<T>) => void) {
  let items = new Set<T>();
  let cancel: (() => void) | null = null;
  const flush = () => {
    cancel = null;
    const batch = items;
    items = new Set();
    run(batch);
  };
  return {
    add(...next: T[]) {
      if (!next.length) return;
      next.forEach((item) => items.add(item));
      if (cancel) return;
      if (document.hidden) {
        const timer = window.setTimeout(flush, 1000);
        cancel = () => clearTimeout(timer);
      } else {
        const frame = requestAnimationFrame(flush);
        cancel = () => cancelAnimationFrame(frame);
      }
    },
    stop() {
      cancel?.();
      cancel = null;
      items.clear();
    },
  };
}

/** Tables whose rows or cells changed: the closest one to each change, plus newly added ones. */
export function changedTables(mutations: MutationRecord[], selector: string): HTMLTableElement[] {
  const out = new Set<HTMLTableElement>();
  for (const m of mutations) {
    if (m.type !== "childList") continue;
    m.addedNodes.forEach((node) => {
      if (!(node instanceof Element)) return;
      if (node.matches(selector)) out.add(node as HTMLTableElement);
      node.querySelectorAll<HTMLTableElement>(selector).forEach((t) => out.add(t));
    });
    // A change inside one cell (a badge, a button) moves no column.
    if (m.target instanceof Element && (m.target.matches("tr, tbody, thead, table") || m.target.closest("thead"))) {
      const table = m.target.closest<HTMLTableElement>(selector);
      if (table) out.add(table);
    }
  }
  return [...out];
}

/** Writes each body cell's column title into `data-label` (phone cards read it). */
export function labelTable(table: HTMLTableElement) {
  const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead th")).map((th) =>
    (th.textContent ?? "").replace(/\s+/g, " ").trim(),
  );
  table.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach((row) => {
    Array.from(row.children).forEach((cell, index) => {
      if (!(cell instanceof HTMLTableCellElement) || cell.colSpan > 1) return;
      const label = headers[index] ?? "";
      if (label && cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
    });
  });
}
