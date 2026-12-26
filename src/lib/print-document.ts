/**
 * The one way to print a page: a complete HTML document goes into a hidden frame, waits for its fonts
 * and pictures, then opens the browser's print window ("Save as PDF" makes the file). No pop-up window,
 * so pop-up blockers never matter, and `printDocument` shows the same progress card as every export.
 *
 * The document's own <title> becomes the PDF file name — build it with `escapeHtml`.
 */
import { runExport, type ExportProgress } from "@/lib/export-progress";

/** A picture that never answers must not hold the print back for ever. */
const PICTURE_WAIT_MS = 10_000;
/** Phones and Safari return from print() at once and still read the frame, so it stays a while. */
const FRAME_LIFE_MS = 60_000;

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);

const pictureReady = (img: HTMLImageElement) =>
  img.complete
    ? null
    : new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, PICTURE_WAIT_MS);
        img.onload = img.onerror = () => {
          clearTimeout(timer);
          resolve();
        };
      });

/** Print a complete HTML document. Use inside a `runExport` of your own; otherwise call `printDocument`. */
export async function printHtml(html: string): Promise<void> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  let restoreTitle = () => {};
  try {
    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc) throw new Error("The print window could not be opened");
    doc.open();
    doc.write(html);
    doc.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await doc.fonts?.ready;
    await Promise.all(Array.from(doc.images).map(pictureReady));

    // Some browsers name the PDF after the page that holds the frame, so lend it our title meanwhile.
    const fileTitle = doc.title;
    if (fileTitle) {
      const pageTitle = document.title;
      document.title = fileTitle;
      restoreTitle = () => {
        if (document.title === fileTitle) document.title = pageTitle;
      };
      win.addEventListener("afterprint", restoreTitle, { once: true });
    }
    win.focus();
    win.print();
    setTimeout(() => {
      restoreTitle();
      frame.remove();
    }, FRAME_LIFE_MS);
  } catch (e) {
    restoreTitle();
    frame.remove();
    throw e;
  }
}

/**
 * A part of the page as a document of its own, with the app's styles. Printing the app page itself gave a grey, shifted
 * sheet cut off at the screen's height. Buttons lose their frame; rows marked `data-open-slot` (nobody posted) are left out.
 */
export function pageElementHtml(source: HTMLElement, title: string, size: string): string {
  const copy = source.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[data-open-slot], [data-print-hide]").forEach((e) => e.remove());
  copy.removeAttribute("id");
  const css = Array.from(document.styleSheets).map((sheet) => {
    try { return Array.from(sheet.cssRules).map((r) => r.cssText).join("\n"); } catch { return ""; } // another site's sheet
  }).join("\n").replace(/<\/style/gi, "");
  return `<!doctype html><html><head><title>${escapeHtml(title)}</title><style>${css}</style><style>
    @page { size: ${size}; margin: 8mm; }
    html, body { background: #fff !important; height: auto !important; min-height: 0 !important; overflow: visible !important; margin: 0 !important; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body > div { display: block !important; padding: 0 !important; border: 0 !important; box-shadow: none !important; }
    body > div * { overflow: visible !important; }
    table { width: 100% !important; min-width: 0 !important; } tr { break-inside: avoid; } button { border: 0 !important; background: none !important; }
  </style></head><body>${copy.outerHTML}</body></html>`;
}

/** Print with the progress card. `build` returns the complete HTML document, or `false` for nothing to print. */
export const printDocument = (
  title: string,
  build: (progress: ExportProgress) => string | false | Promise<string | false>,
): Promise<boolean> =>
  runExport({ title, kind: "print" }, async (progress) => {
    await progress.step("Preparing the pages");
    const html = await build(progress);
    if (html === false) return false;
    await printHtml(html);
  });
