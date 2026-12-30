import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { ArrowLeftRight, CircleHelp, Clapperboard, GraduationCap, Search } from "lucide-react";
import { useScrollDirection } from "@/components/mobile/mobile-app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { TrainingLangSwitch, TrainingVideoRow } from "@/components/TrainingVideoRow";
import { TrainingVideoWindow } from "@/components/TrainingVideoWindow";
import { saveLang, useSavedLang } from "@/lib/duty-language";
import { useCurrentPermissions } from "@/lib/rbac";
import { searchGuides, usefulGuides, type HelpContext, type HelpHit } from "@/lib/help-finder";
import { trainingCategory, type TrainingVideo } from "@/lib/training-library";
import { useTrainingVideos } from "@/lib/use-training-videos";

const WORDS = {
  en: {
    title: "What do you need help with?",
    placeholder: "Type your problem, e.g. salary kam aayi",
    hint: "Any words, English or Hindi: “salary kam aayi”, “reopen attendance”",
    page: "Useful here", best: "Best videos", closest: "No exact match. Closest videos", useful: "Useful for your work",
    loading: "Loading videos…", failed: "The videos could not be loaded.", retry: "Try again",
    soon: "Video coming soon", soonText: "Videos for your work are being added. Until then, please ask your officer or the office.",
    all: "All training videos", video: "Training video", left: "Move button to left", right: "Move button to right",
  },
  hi: {
    title: "किस काम में मदद चाहिए?",
    placeholder: "समस्या लिखें, जैसे: सैलरी कम आई",
    hint: "किसी भी तरह लिखें: “सैलरी कम आई”, “punch nahi ho raha”",
    page: "यहाँ काम आएँगे", best: "सबसे सही वीडियो", closest: "ठीक यही वीडियो नहीं मिला। सबसे मिलते-जुलते", useful: "आपके काम के वीडियो",
    loading: "वीडियो खुल रहे हैं…", failed: "वीडियो नहीं खुल पाए।", retry: "फिर कोशिश करें",
    soon: "वीडियो जल्द आ रहा है", soonText: "आपके काम के वीडियो जोड़े जा रहे हैं। तब तक अपने ऑफ़िसर या ऑफ़िस से पूछें।",
    all: "सारे ट्रेनिंग वीडियो", video: "ट्रेनिंग वीडियो", left: "बटन बाईं ओर करें", right: "बटन दाईं ओर करें",
  },
} as const;

type Side = "left" | "right";
const SIDE_KEY = "radiant.help.side";
const readSide = (): Side => {
  try { return window.localStorage.getItem(SIDE_KEY) === "left" ? "left" : "right"; } catch { return "right"; }
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || !!t.closest("input, textarea, select, [contenteditable='true'], [role='textbox']"));

/** The small floating "?": a tap opens help, a drag moves it to the other side of the screen. */
function HelpButton({ side, onSide, onOpen, inset, mobile }: { mobile: boolean; side: Side; onSide: (s: Side) => void; onOpen: () => void; inset: number }) {
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  // Set until the next press, so the click that ends a drag does not open help.
  const dragged = useRef(false);
  const [offset, setOffset] = useState<number | null>(null);
  // Phones: out of the way while the person reads down the page.
  const away = useScrollDirection(mobile) === "down";

  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 8) return;
    d.moved = true;
    setOffset(dx);
  };
  const drop = (e: ReactPointerEvent<HTMLButtonElement>, cancelled = false) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    dragged.current = true;
    setOffset(null);
    if (cancelled) return;
    const box = e.currentTarget.getBoundingClientRect();
    onSide(box.left + box.width / 2 < (window.innerWidth + inset) / 2 ? "left" : "right");
  };

  return (
    <button
      type="button"
      data-help-button
      data-side={side}
      data-dragging={offset !== null || undefined}
      data-away={away || undefined}
      data-glass="pill"
      data-no-pill
      data-testid="help-finder-button"
      aria-label="Help: find a training video"
      aria-keyshortcuts="?"
      title="Help (?)"
      style={{ ["--help-inset" as string]: `${inset}px`, translate: offset !== null ? `${offset}px 0` : undefined }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dragged.current = false;
        drag.current = { x: e.clientX, moved: false };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={(e) => drop(e)}
      onPointerCancel={(e) => drop(e, true)}
      onClick={(e) => { if (e.detail === 0 || !dragged.current) onOpen(); }}
      className="fixed z-40 grid h-12 w-12 place-items-center rounded-full text-foreground shadow-[var(--glass-shadow)] outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden"
    >
      <CircleHelp className="h-6 w-6" />
    </button>
  );
}

/**
 * "?" help: type a problem in English, Hindi or Hindi in English letters and the training video that solves it
 * plays at once. Opens from the floating button, the "?" key, or a `radiant:help-open` event.
 */
export function HelpFinder({ mobile = false, sidebarWidth = 0 }: { mobile?: boolean; sidebarWidth?: number }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState<TrainingVideo | null>(null);
  const [side, setSide] = useState<Side>("right");
  const deferred = useDeferredValue(query);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { roleKey, can } = useCurrentPermissions();
  const lang = useSavedLang();
  const w = WORDS[lang];
  const videosQ = useTrainingVideos(open);
  const videos = videosQ.data;

  useEffect(() => setSide(readSide()), []);
  // The page's bottom space, the uploads tray and the button's own height follow this mark (glass.css).
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-help-side", side);
    return () => root.removeAttribute("data-help-side");
  }, [side]);
  const chooseSide = (s: Side) => {
    setSide(s);
    try { window.localStorage.setItem(SIDE_KEY, s); } catch { /* private mode: until the page closes */ }
  };

  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "?" || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      // A film is playing full screen: its own keys only.
      if (document.querySelector("[data-training-video]")) return;
      e.preventDefault();
      show();
    };
    window.addEventListener("radiant:help-open", show);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("radiant:help-open", show);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Another page, another question.
  useEffect(() => { setQuery(""); setActive(0); }, [pathname]);

  const sections = useMemo(() => {
    if (!open || !videos?.length) return [];
    const ctx: HelpContext = {
      path: pathname,
      device: mobile ? "mobile" : "desktop",
      department: roleKey ? trainingCategory(roleKey) : null,
      canOpen: (m) => (m === "compliance" ? can("payroll") || can("employees") : can(m)),
    };
    if (!deferred.trim()) return [{ key: "page" as const, hits: usefulGuides(videos, ctx, 6) }];
    const r = searchGuides(deferred, videos, ctx);
    return [
      { key: "best" as const, hits: r.matches },
      { key: "closest" as const, hits: r.closest },
      { key: "useful" as const, hits: r.useful },
    ].filter((s) => s.hits.length > 0);
    // `can` is a new function on every render; the role decides it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, videos, deferred, pathname, mobile, roleKey]);
  const hits: HelpHit<TrainingVideo>[] = sections.flatMap((s) => s.hits);
  const at = Math.min(active, Math.max(0, hits.length - 1));

  const play = (video: TrainingVideo) => {
    setOpen(false);
    setPlaying(video);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!hits.length) return;
      const next = (at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      setActive(next);
      listRef.current?.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && hits[at]) {
      e.preventDefault();
      play(hits[at].guide);
    }
  };

  if (typeof document === "undefined") return null;
  const other: Side = side === "left" ? "right" : "left";
  let row = -1;
  return (
    <>
      {/* On <body>: the admin shell has transformed ancestors that would break position: fixed. */}
      {/* Phones have Help in the bottom bar (guards) or its "More" menu: nothing floats over the page there. */}
      {!mobile && createPortal(<HelpButton mobile={false} side={side} onSide={chooseSide} onOpen={() => setOpen(true)} inset={sidebarWidth} />, document.body)}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent id="help-finder-window" data-testid="help-finder" data-no-dirty data-no-translate className="!flex flex-col !gap-0 overflow-hidden p-0" lang={lang}>
          <div className="shrink-0 px-4 pb-3 pt-4 sm:px-5">
            <DialogTitle className="pr-12 text-lg font-medium">{w.title}</DialogTitle>
            <DialogDescription className="mt-1 block text-xs text-muted-foreground">{w.hint}</DialogDescription>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <input
                autoFocus
                type="search"
                role="combobox"
                aria-expanded={hits.length > 0}
                aria-controls={listId}
                aria-activedescendant={hits.length ? `${listId}-${at}` : undefined}
                aria-autocomplete="list"
                aria-label={w.placeholder}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                value={query}
                placeholder={w.placeholder}
                data-testid="help-finder-input"
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                onKeyDown={onKeyDown}
                className="h-12 w-full rounded-full border-0 bg-secondary pl-12 pr-4 text-[16px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-accent/40"
              />
            </div>
          </div>

          <div ref={listRef} className="qs-scroll min-h-0 px-2 pb-2 sm:px-3" data-lenis-prevent aria-busy={videosQ.isLoading}>
            {videosQ.isError ? (
              <div className="px-3 py-8 text-center text-sm">
                <p>{w.failed}</p>
                <Button className="mt-3" size="sm" onClick={() => void videosQ.refetch()}>{w.retry}</Button>
              </div>
            ) : !videos ? (
              <p role="status" className="px-3 py-8 text-center text-sm text-muted-foreground">{w.loading}</p>
            ) : hits.length === 0 ? (
              <div className="grid place-items-center px-4 py-8 text-center">
                <Clapperboard className="mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">{w.soon}</p>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">{w.soonText}</p>
              </div>
            ) : (
              <div id={listId} role="listbox" aria-label={w.best}>
                {sections.map((s) => (
                  <div key={s.key} role="group" aria-labelledby={`${listId}-${s.key}`}>
                    <p id={`${listId}-${s.key}`} className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{w[s.key]}</p>
                    {s.hits.map((h) => {
                      const i = ++row;
                      return (
                        <TrainingVideoRow
                          key={h.guide.id}
                          id={`${listId}-${i}`}
                          data-row={i}
                          data-testid="help-finder-result"
                          role="option"
                          aria-selected={i === at}
                          tabIndex={-1}
                          active={i === at}
                          video={h.guide}
                          lang={lang}
                          reason={h.reason}
                          onPointerMove={() => { if (i !== at) setActive(i); }}
                          onClick={() => play(h.guide)}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-2 border-t border-border/60 px-3 py-2">
            <TrainingLangSwitch lang={lang} onLang={saveLang} />
            <Button
              variant="ghost" size="sm" className="ml-auto h-11 sm:h-9"
              onClick={() => { setOpen(false); void navigate({ to: "/admin/my-training" }); }}
            >
              <GraduationCap className="mr-1.5 h-4 w-4" />{w.all}
            </Button>
            <button
              type="button" data-no-pill aria-label={w[other]} title={w[other]} onClick={() => chooseSide(other)}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {playing && <TrainingVideoWindow video={playing} position={w.video} onClose={() => setPlaying(null)} />}
    </>
  );
}
