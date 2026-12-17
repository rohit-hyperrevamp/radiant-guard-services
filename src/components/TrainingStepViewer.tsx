import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PDFJS_ASSETS } from "@/lib/pdfjs-assets";

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<any>; destroy?: () => void };

/**
 * Reads a training PDF one page at a time — the cover first, then Step 1, Step 2…
 * with Back / Next (arrow keys too). Pages are drawn by pdf.js from the same signed link
 * the full reader uses, so access stays with the training bucket's own rules.
 */
export function TrainingStepViewer({ url, title }: { url: string; title: string }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [image, setImage] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const cache = useRef(new Map<number, string>());

  useEffect(() => {
    let alive = true;
    let loaded: PdfDoc | null = null;
    setDoc(null);
    setFailed(false);
    setPage(1);
    setImage(null);
    cache.current = new Map();
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        loaded = (await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), ...PDFJS_ASSETS }).promise) as unknown as PdfDoc;
        if (alive) setDoc(loaded);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
      loaded?.destroy?.();
    };
  }, [url]);

  const render = useCallback(async (d: PdfDoc, n: number) => {
    const hit = cache.current.get(n);
    if (hit) return hit;
    const p = await d.getPage(n);
    const v1 = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: Math.min(3, 2200 / Math.max(v1.width, v1.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await p.render({ canvas, canvasContext: ctx, viewport }).promise;
    const out = canvas.toDataURL("image/jpeg", 0.9);
    cache.current.set(n, out);
    return out;
  }, []);

  useEffect(() => {
    if (!doc) return;
    let alive = true;
    setDrawing(true);
    void render(doc, page)
      .then((src) => {
        if (alive) setImage(src);
        // Draw the next page quietly so "Next" feels instant.
        if (page < doc.numPages) void render(doc, page + 1).catch(() => undefined);
      })
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setDrawing(false));
    return () => {
      alive = false;
    };
  }, [doc, page, render]);

  const total = doc?.numPages ?? 0;
  const back = () => setPage((p) => Math.max(1, p - 1));
  const next = () => setPage((p) => Math.min(total, p + 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "ArrowRight") setPage((p) => Math.min(total || 1, p + 1));
      if (e.key === "ArrowLeft") setPage((p) => Math.max(1, p - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [total]);

  if (failed) {
    return <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">This document can't be shown step by step. Use "Full document" instead.</div>;
  }

  const label = page === 1 ? "Start" : `Step ${page - 1} of ${Math.max(total - 1, 1)}`;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative grid min-h-0 flex-1 place-items-center p-2 sm:p-4">
        {image ? (
          // Absolute fill + object-contain: the whole page always fits, whatever the reader's size.
          <img src={image} alt={`${title} — ${label}`} className="absolute inset-2 h-[calc(100%-1rem)] w-[calc(100%-1rem)] object-contain drop-shadow-md sm:inset-4 sm:h-[calc(100%-2rem)] sm:w-[calc(100%-2rem)]" />
        ) : (
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        )}
        {drawing && image ? <Loader2 className="absolute right-4 top-4 h-4 w-4 animate-spin text-muted-foreground" /> : null}
      </div>
      <div className="flex items-center justify-between gap-2 border-t bg-card px-2 py-2 sm:px-3">
        <Button variant="outline" size="sm" onClick={back} disabled={page <= 1}>
          <ChevronLeft className="mr-1 h-4 w-4" />Back
        </Button>
        <div className="flex min-w-0 flex-col items-center gap-1">
          <p className="text-xs font-semibold">{total ? label : "Opening…"}</p>
          <div className="flex flex-wrap justify-center gap-1" aria-hidden>
            {Array.from({ length: total }, (_, i) => (
              <span key={i} className={cn("h-1.5 rounded-full transition-all", i + 1 === page ? "w-5 bg-accent" : i + 1 < page ? "w-2 bg-accent/60" : "w-2 bg-muted-foreground/25")} />
            ))}
          </div>
        </div>
        <Button size="sm" onClick={next} disabled={!total || page >= total}>
          {page === 1 ? "Start" : "Next"}<ChevronRight className="ml-1 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
