import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Download, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Lang = "en" | "hi";

/**
 * Training video (phone or computer), played in one full-screen window above the page, the top bar and the
 * bottom dock. The video always fits whole (object-contain) — on a laptop the 9:16 film is shown at
 * the window's height, on a phone it fills the screen — so nothing is cropped or hidden behind chrome.
 */
export function TrainingVideoPlayer({
  url, title, position, loading, error, onRetry, onClose, onPrev, onNext,
  lang, onLang, hasHindi, onDownload, downloading,
}: {
  url: string | null;
  title: string;
  position: string;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  lang: Lang;
  onLang: (l: Lang) => void;
  hasHindi: boolean;
  onDownload: () => void;
  downloading: boolean;
}) {
  const at = useRef({ title: "", time: 0 });
  const tries = useRef(0);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    tries.current = 0;
    setBroken(false);
  }, [title]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col bg-black/95 text-white backdrop-blur-sm"
      role="dialog"
      data-state="open"
      aria-modal="true"
      aria-label={title}
      data-training-video
    >
      <div className="flex shrink-0 items-center gap-2 px-2 pb-2 pt-[max(0.5rem,var(--safe-top))] sm:px-4">
        <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0 text-white hover:bg-white/10 hover:text-white" onClick={onClose} aria-label="Close video">
          <ChevronLeft className="h-5 w-5 sm:hidden" /><X className="hidden h-5 w-5 sm:block" />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className="text-[11px] text-white/60">{position}</p>
        </div>
        {hasHindi && (
          <div className="flex shrink-0 rounded-full bg-white/10 p-0.5" role="group" aria-label="Language">
            <button type="button" className={cn("h-11 rounded-full px-3 text-xs font-medium sm:h-8", lang === "en" ? "bg-white text-black" : "text-white/80")} aria-pressed={lang === "en"} onClick={() => onLang("en")}>English</button>
            <button type="button" className={cn("h-11 rounded-full px-3 text-xs font-medium sm:h-8", lang === "hi" ? "bg-white text-black" : "text-white/80")} aria-pressed={lang === "hi"} onClick={() => onLang("hi")}>हिंदी</button>
          </div>
        )}
        <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0 text-white hover:bg-white/10 hover:text-white" onClick={onDownload} disabled={downloading} aria-label="Download video">
          {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        </Button>
      </div>

      <div className="relative min-h-0 flex-1 pb-[max(0.5rem,var(--safe-bottom))]">
        {loading ? (
          <div className="grid h-full place-items-center"><Loader2 className="h-7 w-7 animate-spin text-white/70" /></div>
        ) : error ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <p className="text-sm font-semibold">Couldn't open the video</p>
              <p className="mt-1 text-xs text-white/60">{error}</p>
              <Button className="mt-3" size="sm" onClick={onRetry}>Try again</Button>
            </div>
          </div>
        ) : broken ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <p className="text-sm font-semibold">The video stopped</p>
              <p className="mt-1 text-xs text-white/60">Check the internet and try again. It continues where it stopped.</p>
              <Button className="mt-3" size="sm" onClick={() => { tries.current = 0; setBroken(false); onRetry(); }}>Try again</Button>
            </div>
          </div>
        ) : url ? (
          <video
            key={url}
            src={url}
            onPlaying={() => { tries.current = 0; }}
            onTimeUpdate={(e) => { at.current = { title, time: e.currentTarget.currentTime }; }}
            onLoadedMetadata={(e) => { if (at.current.title === title && at.current.time > 1) e.currentTarget.currentTime = at.current.time; }}
            onError={() => {
              // The private link lasts ten minutes: after a long pause a fresh one is fetched.
              if (tries.current++ < 2) onRetry();
              else setBroken(true);
            }}
            controls
            autoPlay
            playsInline
            preload="metadata"
            className="absolute inset-0 h-full w-full object-contain"
            aria-label={title}
          />
        ) : null}
        {onPrev && (
          <button type="button" onClick={onPrev} aria-label="Previous video" className="absolute left-3 top-1/2 hidden h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 hover:bg-white/20 md:grid">
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        {onNext && (
          <button type="button" onClick={onNext} aria-label="Next video" className="absolute right-3 top-1/2 hidden h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 hover:bg-white/20 md:grid">
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
