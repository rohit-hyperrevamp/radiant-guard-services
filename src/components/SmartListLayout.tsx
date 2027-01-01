import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { frameBatch } from "@/lib/dom-batch";

type Detail = { label: string; value: string; press: HTMLElement[] };
type RowDetails = { host: HTMLElement; title: string; fields: Detail[] };

/** Adds progressive disclosure to existing directory tables without changing
 * their data, sort order, permissions, exports or mutation controls. */
export function SmartListLayout() {
  const anchor = useRef<HTMLSpanElement>(null);
  const [rows, setRows] = useState<RowDetails[]>([]);
  const [selected, setSelected] = useState<RowDetails | null>(null);
  // Phones: rows become Material list items (headline, up to 2 supporting fields,
  // trailing status/actions, row tap = the row's visible primary action).
  const phone = useMobileApp();

  useEffect(() => {
    const root = anchor.current?.closest("[data-admin-scroll]");
    if (!root) return;
    // Only tables that changed are laid out again, once per frame; the others keep their rows.
    const rowsByTable = new Map<HTMLTableElement, RowDetails[]>();
    const hosts = new Set<HTMLElement>();
    const observed = new Set<HTMLElement>();
    const batch = frameBatch<HTMLTableElement>(refresh);
    const resize = new ResizeObserver((entries) =>
      entries.forEach((entry) => batch.add(...entry.target.querySelectorAll<HTMLTableElement>(":scope > table"))),
    );
    const excluded = /\/(?:attendance|payroll|invoice)\/|bulk-rate-revision/;
    const avatars = new Set<HTMLElement>();

    function refresh(tables: Set<HTMLTableElement>) {
      for (const table of rowsByTable.keys()) if (!table.isConnected) rowsByTable.delete(table);
      tables.forEach((table) => {
        if (!table.isConnected) return;
        const next: RowDetails[] = [];
        rowsByTable.set(table, next);
        // Registers, calendars and editable calculation matrices are tools,
        // not directory lists. Never collapse their cells. The employee directory keeps its
        // own desktop layout but uses the shared phone list item in the app view.
        if (excluded.test(window.location.pathname) || table.closest('[role="dialog"], form') || table.hasAttribute("data-payroll-register") || (table.hasAttribute("data-stable-directory") && !document.documentElement.hasAttribute("data-mobile-app"))) return;
        const header = table.tHead?.rows[0];
        const body = table.tBodies[0];
        if (!header || !body || header.cells.length < (phone ? 2 : 4) || table.querySelector('input:not([type="checkbox"]), textarea, select')) return;
        const shell = table.parentElement;
        if (!shell) return;
        if (!observed.has(shell)) { observed.add(shell); resize.observe(shell); }
        // On phones a last column without a title that holds the row's buttons is the actions column too.
        const lastHasButtons = phone && Array.from(body.rows).some((row) => row.cells.length === header.cells.length && row.cells[row.cells.length - 1]?.querySelector("button, a"));
        const headings = Array.from(header.cells).map((cell, index) => cell.textContent?.trim() || (lastHasButtons && index === header.cells.length - 1 ? "Actions" : "Details"));
        if (Array.from(header.cells).some((cell) => cell.colSpan > 1)) return;
        // Only record lists with row actions participate. Analytics matrices
        // and plain report tables must keep their original presentation.
        // A phone register without row buttons is still a list of people or sites: one line each, the
        // rest in the opened row (tick boxes must stay in sight, so those tables keep their layout).
        const phoneRegister = phone && Boolean(table.closest("[data-m3-register]")) && !body.querySelector('[role="checkbox"], input');
        if (!phoneRegister && !headings.some((label) => /actions?/i.test(label)) && !body.querySelector('[data-col="actions"], [data-col="employee-actions"]')) return;
        const width = shell.clientWidth;
        if (!width) return;
        table.setAttribute("data-smart-list", "true");
        shell.setAttribute("data-smart-list-shell", "true");
        const visible = new Set<number>([0, 1]);
        const bodyRows = Array.from(body.rows).filter((row) => row.cells.length === headings.length && row.cells[0]?.colSpan === 1);
        const actionWidth = Math.max(110, ...bodyRows.map((row) => {
          const cell = Array.from(row.cells).find((cell, index) => /actions?/i.test(headings[index]) || /actions/.test(cell.dataset.col ?? ""));
          // Measure the real buttons (labelled "View" pills are wider than icon circles).
          return cell
            ? Array.from(cell.querySelectorAll<HTMLElement>("button, a")).reduce((sum, b) => sum + Math.max(32, b.offsetWidth) + 6, 24)
            : 0;
        }));
        table.style.setProperty("--smart-action-width", `${actionWidth}px`);
        const isActionCol = (index: number) => /actions?/i.test(headings[index]) || bodyRows.some((row) => /actions/.test(row.cells[index]?.dataset.col ?? ""));
        const interactive = (index: number) => bodyRows.some((row) => row.cells[index]?.querySelector('button, a, input, [role="switch"], [role="checkbox"]'));
        if (phone) {
          // Phone list item: actions + interactive cells + status always; then fill to 3 key fields.
          visible.clear();
          headings.forEach((label, index) => {
            if (isActionCol(index) || /status|^active$/i.test(label) || interactive(index)) visible.add(index);
          });
          const keyFields = () => Array.from(visible).filter((index) => !isActionCol(index)).length;
          headings.forEach((_, index) => { if (keyFields() < 3) visible.add(index); });
        } else {
          // Status, key totals and every actionable cell stay in the main row.
          headings.forEach((label, index) => {
            if (/status|active|actions?|amount|total|net pay/i.test(label) || interactive(index)) visible.add(index);
          });
          const budget = Math.max(3, Math.min(7, Math.floor((width - actionWidth) / 150) + 1));
          headings.forEach((_, index) => { if (visible.size < budget) visible.add(index); });
          // Measure, don't guess: a column still under the pinned row buttons moves to "More details" (the widest plain
          // text first, money and status last; the name and anything pressable stay).
          const show = (index: number) => [header, ...bodyRows].forEach((row) => row.cells[index]?.setAttribute("data-smart-secondary", String(!visible.has(index))));
          headings.forEach((_, index) => show(index));
          const key = (index: number) => /status|active|amount|total|net pay|tax|rate/i.test(headings[index]);
          const named = /^(#|id|sr\.?|s\.?\s?no\.?|no\.?|code)$/i.test(headings[0]) ? 1 : 0;
          const spare = Array.from(visible).filter((index) => index > named && !isActionCol(index) && !interactive(index))
            .sort((x, y) => Number(key(x)) - Number(key(y)) || header.cells[y].offsetWidth - header.cells[x].offsetWidth || y - x);
          for (const index of spare) {
            if (table.offsetWidth <= width + 2) break;
            visible.delete(index);
            show(index);
          }
        }
        table.setAttribute("data-smart-stacked", String(phone || width < (visible.size - 1) * 115 + actionWidth));
        if (phone) table.setAttribute("data-m3-list", "true");
        else table.removeAttribute("data-m3-list");
        // Material roles for the phone layout (ignored by desktop CSS).
        const visibleFields = Array.from(visible).filter((index) => !isActionCol(index)).sort((a, b) => a - b);
        const statusIndex = visibleFields.find((index) => /status|^active$/i.test(headings[index])) ?? -1;
        const nameLike = /name|title|subject|client|employee|organi[sz]ation|vendor|item|product|vehicle|asset|case|task|unit|site|branch|warehouse/i;
        const idLike = /^(#|id|sr\.?|s\.?\s?no\.?|no\.?|code)$/i;
        // The list's own name cell (person, site …) is the headline; else the column title decides.
        const named = visibleFields.find((index) => index !== statusIndex && bodyRows.some((row) => row.cells[index]?.querySelector("[data-name-cell]")));
        const headlineIndex = named ??
          visibleFields.find((index) => index !== statusIndex && nameLike.test(headings[index])) ??
          visibleFields.find((index) => index !== statusIndex && !idLike.test(headings[index])) ??
          visibleFields[0] ?? 0;
        if (phone) {
          // A phone row has ONE detail line (mobile-app.css): the money when the list has any, else the
          // first detail. Every other column goes to the opened row, so nothing is out of reach.
          const line = headings.findIndex((label, index) => index !== headlineIndex && index !== statusIndex && MONEY.test(label));
          const first = visibleFields.find((index) => index !== headlineIndex && index !== statusIndex);
          // A list may name its own line (`data-m3-line` on the cell), e.g. what is missing on an ID card.
          const own = headings.findIndex((_, index) => bodyRows.some((row) => row.cells[index]?.hasAttribute("data-m3-line")));
          const key = own >= 0 ? own : line >= 0 ? line : first;
          visible.clear();
          headings.forEach((_, index) => {
            if (isActionCol(index) || index === headlineIndex || index === statusIndex || index === key) visible.add(index);
          });
        }
        const hidden = headings.map((_, index) => index).filter((index) => !visible.has(index));
        // The opened row repeats the money line, whose small print (paid by, rate) has no room in the list.
        const opened = phone ? headings.map((_, index) => index).filter((index) => hidden.includes(index) || (visible.has(index) && MONEY.test(headings[index]) && index !== headlineIndex)) : hidden;
        const roleOf = (index: number) =>
          isActionCol(index) ? "actions" : index === headlineIndex ? "headline" : index === statusIndex ? "status" : "support";
        Array.from(header.cells).forEach((cell, index) => cell.setAttribute("data-smart-secondary", String(hidden.includes(index))));
        bodyRows.forEach((row) => {
          Array.from(row.cells).forEach((cell, index) => {
            cell.setAttribute("data-smart-secondary", String(hidden.includes(index)));
            if (!cell.dataset.label) cell.dataset.label = headings[index];
            if (/actions?/i.test(headings[index]) && !cell.dataset.col) cell.dataset.col = "actions";
            if (phone) cell.dataset.m3 = roleOf(index);
            else delete cell.dataset.m3;
            // Words explain themselves ("26 January", "Pune"); only a bare figure needs its column name.
            cell.toggleAttribute("data-m3-plain", phone && /\p{L}{3}|\d{10}/u.test(cell.textContent ?? ""));
            cell.toggleAttribute("data-m3-money", phone && cell.dataset.m3 === "support" && MONEY.test(headings[index]) && !hidden.includes(index));
          });
          if (phone) {
            const headline = row.cells[headlineIndex];
            if (headline && !headline.querySelector('img, [data-m3-avatar], [data-m3-lead], [data-avatar], span.rounded-full.grid, [class*="rounded-full"][class*="h-9"]')) {
              const badge = document.createElement("span");
              badge.setAttribute("data-m3-avatar", "true");
              badge.setAttribute("aria-hidden", "true");
              const words = (headline.textContent ?? "").replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
              badge.textContent = ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "•";
              headline.prepend(badge);
              avatars.add(badge);
            }
            const primaryAction = rowPrimaryAction(row);
            row.toggleAttribute("data-m3-tap", Boolean(primaryAction));
            row.querySelectorAll("[data-m3-row-primary]").forEach((el) => { if (el !== primaryAction) el.removeAttribute("data-m3-row-primary"); });
            if (primaryAction && /^(view|open|details?)\b/i.test(((primaryAction.textContent ?? "").trim() || primaryAction.getAttribute("aria-label") || primaryAction.getAttribute("title") || ""))) primaryAction.setAttribute("data-m3-row-primary", "true");
          } else {
            row.removeAttribute("data-m3-tap");
          }
          const primary = phone ? row.cells[headlineIndex] ?? row.cells[0] : row.cells[1] ?? row.cells[0];
          if (!primary) return;
          let host = primary.querySelector<HTMLElement>(":scope > [data-smart-details-host]");
          if (!host && hidden.length) {
            host = document.createElement("span");
            host.setAttribute("data-smart-details-host", "true");
            primary.appendChild(host);
            hosts.add(host);
          }
          if (host && hidden.length) {
            const text = (cell: HTMLTableCellElement | undefined) => {
              if (!cell) return "—";
              const copy = cell.cloneNode(true) as HTMLElement;
              cell.querySelectorAll('[role="switch"]').forEach((node, k) => {
                copy.querySelectorAll('[role="switch"]')[k]?.replaceWith(node.getAttribute("aria-checked") === "true" ? "On" : "Off");
              });
              copy.querySelectorAll('[aria-hidden="true"], [data-smart-details-host], [data-m3-lead], button').forEach((node) => node.remove());
              return joinedText(copy) || "—";
            };
            next.push({ host, title: text(primary), fields: opened.map((index) => ({ label: headings[index], value: text(row.cells[index]), press: Array.from(row.cells[index]?.querySelectorAll<HTMLElement>('button:not([role="switch"]):not([role="checkbox"])') ?? []).filter((el) => (el.textContent ?? "").trim() && !(el as HTMLButtonElement).disabled) })) });
          }
        });
      });
      setRows([...rowsByTable.values()].flat());
    }
    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        const element = record.target instanceof Element ? record.target : record.target.parentElement;
        if (element?.closest("[data-smart-details-host], [data-m3-avatar]")) return;
        const touched = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
        if (touched.length > 0 && touched.every((node) => node instanceof Element && node.hasAttribute("data-m3-avatar"))) return;
        const own = element?.closest("table");
        if (own) batch.add(own);
        record.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node instanceof HTMLTableElement) batch.add(node);
          batch.add(...node.querySelectorAll("table"));
        });
      });
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    batch.add(...root.querySelectorAll("table"));
    // Phone: tapping a list item runs its visible primary action (View / name link / Edit / details).
    const onRowTap = (event: Event) => {
      if (!phone) return;
      const target = event.target as HTMLElement | null;
      const row = target?.closest<HTMLTableRowElement>("table[data-m3-list] tbody tr[data-m3-tap]");
      if (!row || target?.closest('button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="switch"], [role="menuitem"], [data-smart-details-host]')) return;
      if (window.getSelection()?.toString()) return;
      rowPrimaryAction(row)?.click();
    };
    root.addEventListener("click", onRowTap);
    return () => {
      batch.stop();
      observer.disconnect();
      resize.disconnect();
      root.removeEventListener("click", onRowTap);
      hosts.forEach((host) => host.remove());
      avatars.forEach((badge) => badge.remove());
    };
  }, [phone]);

  return <>
    <span ref={anchor} hidden />
    {rows.map((row, index) => createPortal(
      <Button variant="secondary" size="icon" className="smart-details-button" aria-label={`More details: ${row.title}`} title="More details" data-no-confirm="true" onClick={(event) => { event.stopPropagation(); setSelected(row); }}><ListFilter /></Button>, row.host, String(index),
    ))}
    <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle className="min-w-0 break-words">{selected?.title}</DialogTitle></DialogHeader>
        <dl className="grid gap-3 sm:grid-cols-2">{selected?.fields.map((field, index) => <div key={`${field.label}-${index}`} className="min-w-0 border-b border-border py-2"><dt className="text-xs text-muted-foreground">{field.label}</dt><dd className="mt-1 break-words text-sm font-medium">{(field.value !== "—" || !field.press.length) && field.value}{field.press.map((el, k) => <Button key={k} size="sm" variant="outline" className="mr-2 mt-1 rounded-full" data-no-confirm="true" onClick={() => { setSelected(null); el.click(); }}>{el.textContent?.trim()}</Button>)}</dd></div>)}</dl>
      </DialogContent>
    </Dialog>
  </>;
}
const MONEY = /^(?:net |total )?(?:amount|total|pay|value|cost|owed)$/i;
const BLOCK = 'div, p, li, br, td, span.block, span[class*="flex-col"] > *, [data-name-cell] > div > span';
/** A cell's words with a dot between its separate lines, so "26 Dec" and "10:30" never read as one word. */
export function joinedText(cell: HTMLElement): string {
  const lines: { block: Element | null; text: string }[] = [];
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    // The moving copy of a long text (ScrollingText) is not a second value.
    if (walk.currentNode.parentElement?.closest(".scrolling-text-copy")) continue;
    const block = walk.currentNode.parentElement?.closest(BLOCK) ?? null;
    const last = lines[lines.length - 1];
    if (last && last.block === block) last.text += walk.currentNode.textContent ?? "";
    else lines.push({ block, text: walk.currentNode.textContent ?? "" });
  }
  return lines.map((line) => line.text.replace(/\s+/g, " ").trim()).filter(Boolean).join(" · ");
}

const DESTRUCTIVE = /delete|remove|deactivate|disable|archive|reject|cancel|block/i;

/** The row's main tap target on phones: View/Open, else the name link, else Edit, else the details button. */
function rowPrimaryAction(row: HTMLTableRowElement): HTMLElement | null {
  const usable = (el: HTMLElement) =>
    !(el as HTMLButtonElement).disabled &&
    el.getAttribute("aria-disabled") !== "true" &&
    !el.getAttribute("aria-haspopup")?.match(/menu|listbox|true/) &&
    el.getAttribute("data-variant") !== "destructive";
  const name = (el: HTMLElement) => `${el.textContent ?? ""} ${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""}`.trim();
  const actions = Array.from(row.querySelectorAll<HTMLElement>('td[data-m3="actions"] :is(button, a[href])')).filter(
    (el) => usable(el) && !DESTRUCTIVE.test(name(el)),
  );
  const view = actions.find((el) => /^(view|open|details?|show)\b/i.test(name(el)));
  if (view) return view;
  const link = row.querySelector<HTMLElement>('td[data-m3="headline"] a[href]');
  if (link) return link;
  const edit = actions.find((el) => /\bedit\b/i.test(name(el)));
  if (edit) return edit;
  return row.querySelector<HTMLElement>("[data-smart-details-host] button");
}
