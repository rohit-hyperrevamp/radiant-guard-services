import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Download, ExternalLink, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";
import { inkBox } from "@/lib/ink-box";
import { PDFJS_ASSETS, PDF_VIEW_LONG_SIDE } from "@/lib/pdfjs-assets";

type FileItem = { url: string; name: string; mime?: string | null };

const Ctx = createContext<(f: FileItem) => void>(() => {});

/** Opens images, PDFs and spreadsheets inside the app so stored documents can be viewed any time. */
export function useFileViewer() {
  return useContext(Ctx);
}

// Plain functions (outside React) open files through the mounted viewer too.
let globalOpen: ((f: FileItem) => void) | null = null;
/** Shows the file in the in-app pop-up viewer; false when no viewer is mounted. */
export function openFileInViewer(f: FileItem): boolean {
  if (!globalOpen) return false;
  globalOpen(f);
  return true;
}

export function isPdfFile(f: { url: string; name?: string; mime?: string | null }) {
  return (
    f.mime === "application/pdf" ||
    /\.pdf(\?|$)/i.test(f.name ?? "") ||
    /\.pdf(\?|$)/i.test(f.url.split("?")[0])
  );
}
export function isImageFile(f: { url: string; name?: string; mime?: string | null }) {
  return (
    (f.mime ?? "").startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|heic|bmp)$/i.test(f.name ?? f.url.split("?")[0])
  );
}

export function isSpreadsheetFile(f: { url: string; name?: string; mime?: string | null }) {
  const m = f.mime ?? "";
  return (
    /spreadsheetml|ms-excel|text\/csv/i.test(m) ||
    /\.(xlsx|xlsm|xls|csv)$/i.test(f.name ?? "") ||
    /\.(xlsx|xlsm|xls|csv)(\?|$)/i.test(f.url.split("?")[0])
  );
}

/** Shows an Excel / CSV file as a table inside the viewer (no download needed). */
function SpreadsheetPreview({ url }: { url: string }) {
  const [sheets, setSheets] = useState<{ name: string; rows: (string | number)[][] }[] | null>(
    null,
  );
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setSheets(null);
    setError(null);
    setActive(0);
    (async () => {
      try {
        const [XLSX, res] = await Promise.all([import("xlsx"), fetch(url)]);
        if (!res.ok) throw new Error(`Could not load the file (${res.status})`);
        const wb = XLSX.read(await res.arrayBuffer(), { type: "array" });
        const out = wb.SheetNames.filter(
          (n) => !wb.Workbook?.Sheets?.find((x) => x.name === n)?.Hidden,
        ).map((n) => ({
          name: n,
          rows: XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[n], {
            header: 1,
            raw: false,
            blankrows: false,
            defval: "",
          }),
        }));
        if (alive) setSheets(out);
      } catch (e) {
        if (alive) setError(errorText(e, "Could not read this spreadsheet"));
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);
  if (error)
    return (
      <div className="p-10 text-center text-sm text-muted-foreground">
        {error}. Use Download or New tab.
      </div>
    );
  if (!sheets)
    return (
      <div className="p-10 text-center text-sm text-muted-foreground">Loading spreadsheet…</div>
    );
  const sheet = sheets[active];
  const width = Math.max(0, ...(sheet?.rows ?? []).map((r) => r.length));
  return (
    <div>
      {sheets.length > 1 && (
        <div className="sticky top-0 z-10 flex gap-1 overflow-x-auto border-b border-border bg-background p-1.5">
          {sheets.map((sh, i) => (
            <Button
              key={sh.name}
              size="sm"
              variant={i === active ? "default" : "ghost"}
              onClick={() => setActive(i)}
            >
              {sh.name}
            </Button>
          ))}
        </div>
      )}
      <table className="min-w-full border-collapse bg-background text-xs">
        <tbody>
          {(sheet?.rows ?? []).map((r, ri) => (
            <tr key={ri}>
              {Array.from({ length: width }, (_, ci) => (
                <td
                  key={ci}
                  className="whitespace-nowrap border border-border px-1.5 py-0.5 align-top"
                >
                  {r[ci] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Rotates (quarter turns) and zooms whatever it holds — photo, rendered PDF pages or a spreadsheet
 * table — and sizes itself to the turned content so the viewer keeps scrolling normally.
 */
function Turnable({
  turns,
  zoom,
  width,
  children,
}: {
  turns: number;
  zoom: number;
  /** Content width at 100% (photos / PDF pages); omit for natural width (tables). */
  width?: number;
  children: ReactNode;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sideways = turns % 2 === 1;
  const w = (size?.w ?? 0) * zoom;
  const h = (size?.h ?? 0) * zoom;
  return (
    <div
      className="relative mx-auto"
      style={size ? { width: sideways ? h : w, height: sideways ? w : h } : undefined}
    >
      <div
        ref={inner}
        style={{
          position: size ? "absolute" : "static",
          top: "50%",
          left: "50%",
          width: width ?? "max-content",
          transform: size
            ? `translate(-50%, -50%) rotate(${turns * 90}deg) scale(${zoom})`
            : undefined,
          transformOrigin: "center center",
        }}
      >
        {children}
      </div>
    </div>
  );
}

const MAX_PDF_PAGES = 40;

/** The page without its empty white margins (nothing darker than near-white is ever cut); the page itself when there are none. */
function withoutBlankMargins(page: HTMLCanvasElement): HTMLCanvasElement {
  const k = 400 / Math.max(page.width, page.height);
  const w = Math.max(1, Math.round(page.width * k));
  const h = Math.max(1, Math.round(page.height * k));
  const small = document.createElement("canvas");
  small.width = w;
  small.height = h;
  const ctx = small.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(page, 0, 0, w, h);
  const box = inkBox(ctx.getImageData(0, 0, w, h).data, w, h);
  if (!box) return page;
  const pad = 8;
  const x = Math.max(0, box.x0 - pad) / k;
  const y = Math.max(0, box.y0 - pad) / k;
  const cw = Math.min(page.width, (box.x1 + pad) / k) - x;
  const ch = Math.min(page.height, (box.y1 + pad) / k) - y;
  if (cw > page.width * 0.95 && ch > page.height * 0.95) return page;
  const out = document.createElement("canvas");
  out.width = Math.round(cw);
  out.height = Math.round(ch);
  out.getContext("2d")!.drawImage(page, x, y, cw, ch, 0, 0, out.width, out.height);
  return out;
}

/** Draws every PDF page as an image so pages can be rotated and zoomed like photos. */
function usePdfPages(url: string | null, trim = false) {
  const [pages, setPages] = useState<string[] | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    setPages(null);
    setPageCount(0);
    setFailed(false);
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), ...PDFJS_ASSETS })
          .promise;
        if (alive) setPageCount(doc.numPages);
        const out: string[] = [];
        for (let i = 1; alive && i <= Math.min(doc.numPages, MAX_PDF_PAGES); i++) {
          const page = await doc.getPage(i);
          const v1 = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: Math.min(4, PDF_VIEW_LONG_SIDE / Math.max(v1.width, v1.height)),
          });
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          out.push((trim ? withoutBlankMargins(canvas) : canvas).toDataURL("image/jpeg", 0.92));
          if (alive) setPages([...out]);
        }
        if (alive && !out.length) setFailed(true);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [url, trim]);
  return { pages, pageCount, failed };
}

/**
 * The ONE file preview (owner 24-Dec): photo, PDF or spreadsheet with the same rotate left / right and zoom
 * buttons everywhere — the pop-up viewer, Compare, document review, resumes. PDFs are drawn as pages, never in
 * the browser's own PDF frame: its floating buttons sit above pop-ups and it cannot rotate.
 */
export function FilePreview({
  file,
  label,
  actions,
  className,
  areaClassName,
  trimMargins,
}: {
  file: FileItem;
  /** Text at the left of the button bar. */
  label?: ReactNode;
  /** Extra buttons at the right end of the bar. */
  actions?: ReactNode;
  className?: string;
  areaClassName?: string;
  /** Leave out empty white page margins (scanned musters in Compare open at the table). */
  trimMargins?: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  // Quarter turns — sideways photos, scans and sheets can be turned upright.
  const [turns, setTurns] = useState(0);
  const [areaW, setAreaW] = useState(800);
  const roRef = useRef<ResizeObserver | null>(null);
  // Follows the pane's width (dialogs mount late, Compare's divider resizes it).
  const setArea = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const measure = () => setAreaW(Math.max(200, el.clientWidth - 16));
    measure();
    roRef.current = new ResizeObserver(measure);
    roRef.current.observe(el);
  }, []);
  useEffect(() => {
    setZoom(1);
    setTurns(0);
  }, [file.url]);
  const sheet = isSpreadsheetFile(file);
  const pdf = !sheet && isPdfFile(file);
  const img =
    !pdf &&
    !sheet &&
    (isImageFile(file) || file.url.startsWith("data:image") || file.url.startsWith("blob:"));
  const { pages, pageCount, failed } = usePdfPages(pdf ? file.url : null, trimMargins);
  const adjustable = img || sheet || (pdf && !failed);
  const contentW = turns % 2 === 1 ? Math.round(areaW * 0.75) : areaW;
  const step = (by: number) =>
    setZoom((z) => Math.min(4, Math.max(0.25, Math.round((z + by) * 100) / 100)));
  const newTab = (
    <a className="text-primary underline" href={file.url} target="_blank" rel="noreferrer">
      Open it in a new tab
    </a>
  );
  return (
    <div data-file-preview className={cn("flex min-h-0 min-w-0 flex-col", className)}>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 px-2 py-1.5">
        {label ? <div className="mr-auto min-w-0 truncate">{label}</div> : null}
        {adjustable && (
          <div className="flex items-center gap-1.5" role="group" aria-label="Rotate and zoom">
            <Button size="sm" variant="outline" title="Rotate left" aria-label="Rotate left" onClick={() => setTurns((t) => (t + 3) % 4)}>
              <RotateCcw className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="outline" title="Rotate right" aria-label="Rotate right" onClick={() => setTurns((t) => (t + 1) % 4)}>
              <RotateCw className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="outline" title="Zoom out" aria-label="Zoom out" disabled={zoom <= 0.25} onClick={() => step(-0.25)}>
              <ZoomOut className="h-4 w-4" />
            </Button>
            <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
            <Button size="sm" variant="outline" title="Zoom in" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => step(0.25)}>
              <ZoomIn className="h-4 w-4" />
            </Button>
          </div>
        )}
        {actions}
      </div>
      <div
        ref={setArea}
        data-lenis-prevent
        className={cn("min-h-0 flex-1 overflow-auto rounded-lg bg-muted/40 p-2 [scrollbar-gutter:stable]", areaClassName)}
      >
        {sheet ? (
          <Turnable key={`${file.url}-s`} turns={turns} zoom={zoom}>
            <SpreadsheetPreview url={file.url} />
          </Turnable>
        ) : pdf ? (
          failed ? (
            <div className="p-10 text-center text-sm text-muted-foreground">This PDF can't be shown here. {newTab}.</div>
          ) : !pages ? (
            <div className="p-10 text-center text-sm text-muted-foreground">Loading PDF…</div>
          ) : (
            <>
              <Turnable key={`${file.url}-p-${turns % 2}`} turns={turns} zoom={zoom} width={contentW}>
                <div className="space-y-3">
                  {pages.map((src, i) => (
                    <img key={i} src={src} alt={`${file.name} page ${i + 1}`} className="block w-full bg-white shadow-sm" />
                  ))}
                </div>
              </Turnable>
              {pageCount > MAX_PDF_PAGES && pages.length >= MAX_PDF_PAGES ? (
                <div className="p-4 text-center text-sm text-muted-foreground">
                  First {MAX_PDF_PAGES} of {pageCount} pages. {newTab} for the rest.
                </div>
              ) : null}
            </>
          )
        ) : img ? (
          <Turnable key={`${file.url}-i-${turns % 2}`} turns={turns} zoom={zoom} width={contentW}>
            <img src={file.url} alt={file.name} className="block w-full" />
          </Turnable>
        ) : (
          <div className="p-10 text-center text-sm text-muted-foreground">
            This file type can't be shown here. {newTab}.
          </div>
        )}
      </div>
    </div>
  );
}

export function FileViewerProvider({ children }: { children: ReactNode }) {
  const [file, setFile] = useState<FileItem | null>(null);
  const open = useCallback((f: FileItem) => setFile(f), []);
  useEffect(() => {
    globalOpen = open;
    return () => {
      if (globalOpen === open) globalOpen = null;
    };
  }, [open]);
  return (
    <Ctx.Provider value={open}>
      {children}
      <Dialog open={!!file} onOpenChange={(o) => !o && setFile(null)}>
        <DialogContent className="max-w-5xl sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">{file?.name}</DialogTitle>
          </DialogHeader>
          {file && (
            <FilePreview
              file={file}
              areaClassName="h-[75vh] flex-none"
              actions={
                <>
                  <Button size="sm" variant="outline" asChild>
                    <a href={file.url} target="_blank" rel="noreferrer">
                      <ExternalLink className="mr-1 h-4 w-4" />
                      New tab
                    </a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={file.url} download={file.name}>
                      <Download className="mr-1 h-4 w-4" />
                      Download
                    </a>
                  </Button>
                </>
              }
            />
          )}
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}
