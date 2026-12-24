import { TrainingCategories } from "@/components/TrainingCategories";
import { ListSkeleton } from "@/components/Skeletons";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, BookOpen, BriefcaseBusiness, Monitor, PlayCircle, Smartphone, CalendarCheck, ChevronLeft, Download, FileSignature, FileText, Footprints, Library, Loader2, Package, Radio, RefreshCw, Scale, Shield, Truck, UserPlus, Users, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { FilePreview } from "@/components/FileViewer";
import { cn } from "@/lib/utils";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { topBreakdown } from "@/lib/insight-parts";
import { ScrollingText } from "@/components/ScrollingText";
import { TRAINING_CATEGORIES, categoryDocuments, trainingCategory, type TrainingDocument } from "@/lib/training-library";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { Input } from "@/components/ui/input";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";
import { TrainingStepViewer } from "@/components/TrainingStepViewer";
import { TrainingVideoPlayer } from "@/components/TrainingVideoPlayer";
import { toast } from "sonner";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { isTrainingVideo, trainingPlatformOf, type TrainingPlatform } from "@/lib/training-library";

const BUCKET = "training";

type TrainingModule = {
  id: string;
  role_key: string;
  title: string;
  description: string | null;
  file_path: string;
  file_name: string;
  size_bytes: number;
  sort_order: number;
  title_hi?: string | null;
  description_hi?: string | null;
  file_path_hi?: string | null;
  file_name_hi?: string | null;
  mime_type?: string | null;
  platform?: string | null;
  duration_seconds?: number | null;
};

type Lang = "en" | "hi";
const LANG_KEY = "radiant.training.lang";
const PLATFORM_KEY = "radiant.training.platform";
/** The file, title and summary for the chosen language — English when no Hindi copy exists. */
const inLang = (m: TrainingModule, lang: Lang) => {
  const hi = lang === "hi" && !!m.file_path_hi;
  return {
    hi,
    title: hi && m.title_hi ? m.title_hi : m.title,
    description: hi && m.description_hi ? m.description_hi : m.description,
    path: hi ? (m.file_path_hi as string) : m.file_path,
    fileName: hi ? m.file_name_hi || m.file_name : m.file_name,
  };
};

export const Route = createFileRoute("/admin/my-training")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { open?: string } => ({ open: typeof s.open === "string" ? s.open : undefined }),
  component: MyTrainingPage,
  head: () => ({ meta: [
    { title: "Department Training Library | Radiant Guard Services" },
    { name: "description", content: "Read Radiant training guides by department, including HR, payroll, finance, transport and field operations." },
    { property: "og:title", content: "Department Training Library | Radiant Guard Services" },
    { property: "og:description", content: "Department-wise training guides for Radiant teams." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});

function formatDuration(sec: number) {
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
}

function formatSize(bytes: number) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function MyTrainingPage() {
  const hasSession = useHasSupabaseSession();
  const [categoryKey, setCategoryKey] = useState<string | null>(null);
  const [search, setSearch] = useSessionState("admin.my-training:search", "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  // Step-by-step guides open one step at a time; other documents open whole.
  const [stepMode, setStepMode] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [lang, setLangState] = useState<Lang>(() => (typeof window !== "undefined" && window.localStorage.getItem(LANG_KEY) === "hi" ? "hi" : "en"));
  const setLang = (l: Lang) => { setLangState(l); try { window.localStorage.setItem(LANG_KEY, l); } catch { /* private mode */ } };

  // Phone app videos vs computer guides: phones open on the app videos, the choice is kept.
  const mobileApp = useMobileApp();
  const [platformPick, setPlatformPick] = useState<TrainingPlatform | null>(() => {
    if (typeof window === "undefined") return null;
    const v = window.localStorage.getItem(PLATFORM_KEY);
    return v === "mobile" || v === "desktop" ? v : null;
  });
  const platform: TrainingPlatform = platformPick ?? (mobileApp ? "mobile" : "desktop");
  const setPlatform = (p: TrainingPlatform) => {
    setPlatformPick(p);
    setCategoryKey(null);
    setSelectedId(null);
    try { window.localStorage.setItem(PLATFORM_KEY, p); } catch { /* private mode */ }
  };

  const modulesQ = useQuery({
    queryKey: ["my-training-modules"],
    enabled: hasSession,
    queryFn: async () => {
      const db = supabase as any;
      const { data, error } = await db
        .from("training_modules")
        .select("id, role_key, title, description, file_path, file_name, size_bytes, sort_order, title_hi, description_hi, file_path_hi, file_name_hi, mime_type, platform, duration_seconds")
        .eq("is_active", true)
        .order("sort_order")
        .order("created_at");
      if (error) throw error;
      return (data ?? []) as TrainingModule[];
    },
  });

  const allModules = useMemo(() => modulesQ.data ?? [], [modulesQ.data]);
  const modules = useMemo(() => allModules.filter((m) => trainingPlatformOf(m) === platform), [allModules, platform]);
  const hasVideos = useMemo(() => allModules.some((m) => trainingPlatformOf(m) === "mobile"), [allModules]);
  // "?" help finder links here with ?open=<guide id>: open that guide in its department.
  const { open: openId } = Route.useSearch();
  const navigateTo = Route.useNavigate();
  useEffect(() => {
    if (!openId || !modules.length) return;
    const m = allModules.find((x) => x.id === openId);
    if (m) {
      if (trainingPlatformOf(m) !== platform) setPlatformPick(trainingPlatformOf(m));
      setCategoryKey(trainingCategory(m.role_key));
      setSelectedId(m.id);
    }
    void navigateTo({ search: {}, replace: true });
  }, [openId, allModules]); // eslint-disable-line react-hooks/exhaustive-deps
  const category = TRAINING_CATEGORIES.find((c) => c.key === categoryKey);
  const visibleModules = useMemo(() => rankBySearch(categoryDocuments(modules, categoryKey ?? ""), search, (m) => [m.title, m.description, m.title_hi, m.description_hi]), [modules, categoryKey, search]);
  const selected = modules.find((m) => m.id === selectedId) ?? null;
  const selectedVideo = !!selected && isTrainingVideo(selected);

  const loadSignedUrl = async (m: TrainingModule, valid: () => boolean = () => true) => {
    setViewerLoading(true);
    setViewerError(null);
    try {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(inLang(m, lang).path, 600);
      if (error) throw error;
      if (valid()) setSignedUrl(data.signedUrl);
    } catch (e) {
      if (valid()) setViewerError(errorText(e, "Could not open the document."));
    } finally {
      if (valid()) setViewerLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    setSignedUrl(null);
    setStepMode(selected ? isStepGuide(selected) && !isTrainingVideo(selected) : true);
    if (selected) void loadSignedUrl(selected, () => active);
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, lang]);

  const downloadPdf = async (m: TrainingModule) => {
    setDownloading(true);
    try {
      const l = inLang(m, lang);
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(l.path, 600, { download: l.fileName || `${l.title}${isTrainingVideo(m) ? ".mp4" : ".pdf"}` });
      if (error) throw error;
      const a = document.createElement("a");
      a.href = data.signedUrl;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(errorText(e, "Could not download the PDF."));
    } finally {
      setDownloading(false);
    }
  };

  const selectedIndex = selected ? visibleModules.findIndex((module) => module.id === selected.id) : -1;
  const goTo = (i: number) => { const m = visibleModules[i]; if (m) setSelectedId(m.id); };

  return (
    <div className="flex h-[calc(100dvh-4rem)] min-h-0 w-full flex-col gap-3 overflow-hidden px-3 pb-2 pt-3 sm:h-[calc(100dvh-5rem)] sm:px-5 sm:pb-4 sm:pt-4 lg:gap-4 lg:px-6">
      <div className={cn(selected && !selectedVideo && "hidden lg:block")}>
        <PageHeader
          title={category?.name ?? "Training"}
          icon={BookOpen}
          description={platform === "mobile" ? `Phone app videos · ${modules.length} videos` : `${category ? "Department guides" : "Department library"} · ${modules.length} guides`}
          crumbs={[{ label: "Home", to: "/" }, ...(category ? [{ label: "Training" }] : [])]}
          className="mb-0 sm:mb-0"
          kpis={
            !category && modules.length > 0 ? (
              <>
                <PageStat label={platform === "mobile" ? "Videos" : "Guides"} value={modules.length.toLocaleString("en-IN")} sub="available to you" />
                {topBreakdown(modules, (m) => trainingCategory(m.role_key), 3, "Other departments").map((p) => (
                  <PageStat
                    key={p.key}
                    label={p.other ? p.label : TRAINING_CATEGORIES.find((c) => c.key === p.key)?.name ?? p.label}
                    value={p.count.toLocaleString("en-IN")}
                    onClick={p.other ? undefined : () => setCategoryKey(p.key)}
                  />
                ))}
              </>
            ) : undefined
          }
        />
      </div>

      {hasVideos && (!selected || selectedVideo) && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Training for">
          <div className="flex rounded-full bg-muted p-1">
            <Button variant={platform === "mobile" ? "default" : "ghost"} size="sm" className="h-9 rounded-full px-4" aria-pressed={platform === "mobile"} onClick={() => setPlatform("mobile")}>
              <Smartphone className="mr-1.5 h-4 w-4" />Phone app videos
            </Button>
            <Button variant={platform === "desktop" ? "default" : "ghost"} size="sm" className="h-9 rounded-full px-4" aria-pressed={platform === "desktop"} onClick={() => setPlatform("desktop")}>
              <Monitor className="mr-1.5 h-4 w-4" />Computer guides
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{platform === "mobile" ? "Short videos: how to use the Radiant app on your phone." : "Step-by-step guides for the Radiant portal on a computer."}</p>
        </div>
      )}
      {category && <div className="flex flex-wrap items-center gap-3"><Button variant="outline" size="sm" onClick={() => { setCategoryKey(null); setSelectedId(null); setSearch(""); }}><ChevronLeft className="mr-1 h-4 w-4" />All categories</Button><Input aria-label="Search training guides" placeholder={platform === "mobile" ? "Search videos" : "Search guides"} value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" /></div>}
      {modulesQ.isError ? <div><p>Could not load training guides.</p><Button onClick={() => void modulesQ.refetch()}>Try again</Button></div> : !hasSession || modulesQ.isLoading ? (
        <div className="flex-1 rounded-2xl border bg-card">
          <ListSkeleton rows={6} />
        </div>
      ) : modules.length === 0 ? (
        <div className="grid flex-1 place-items-center rounded-2xl border bg-card p-8 text-center">
          <div>
            <FileText className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-semibold">{platform === "mobile" ? "No phone app videos yet" : "No training documents yet"}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              When your team adds training material for your role, it will appear here.
            </p>
          </div>
        </div>
      ) : !category ? <div className="min-h-0 flex-1 overflow-y-auto"><TrainingCategories documents={modules} onSelect={setCategoryKey} unit={platform === "mobile" ? "video" : "guide"} /></div> : (
        <div className="grid min-h-0 flex-1 lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-4">
          {/* Document list */}
          <div
            className={cn(
              "min-h-0 flex-col overflow-y-auto bg-card lg:gap-1.5 lg:rounded-lg lg:border lg:p-2",
              selected && !selectedVideo ? "hidden lg:flex" : "flex",
            )}
          >
            <div className="mb-2 flex items-center justify-between border-b px-1 pb-3 lg:hidden">
              <p className="text-sm font-semibold">{platform === "mobile" ? "Videos" : "Your documents"}</p>
              <p className="text-xs text-muted-foreground">{visibleModules.length} available</p>
            </div>
            {visibleModules.length === 0 && <p className="p-3 text-sm text-muted-foreground">No guides match your search.</p>}
            {visibleModules.map((m, i) => {
              const active = m.id === selectedId;
              return (
                <Button
                  key={m.id}
                  variant="ghost"
                  onClick={() => setSelectedId(m.id)}
                  className={cn(
                    "h-auto w-full justify-start gap-3 rounded-lg border-0 px-2 py-3 text-left lg:py-2.5",
                    active
                      ? "bg-primary/10 hover:bg-primary/10"
                      : "hover:bg-muted/60",
                  )}
                >
                  <div
                    className={cn(
                      "grid h-9 w-9 shrink-0 place-items-center rounded-md text-sm font-bold",
                      active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {i + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <ScrollingText text={inLang(m, lang).title} className="block text-sm font-semibold leading-5" />
                    {inLang(m, lang).description ? (
                      <ScrollingText text={inLang(m, lang).description ?? ""} className="mt-0.5 block text-xs font-normal text-muted-foreground" />
                    ) : null}
                    <p className="mt-1 flex items-center gap-1 text-[11px] font-normal text-muted-foreground">
                      {isTrainingVideo(m) ? <><PlayCircle className="h-3 w-3" />Video{m.duration_seconds ? ` · ${formatDuration(m.duration_seconds)}` : ""}</> : <>PDF{formatSize(m.size_bytes) ? ` · ${formatSize(m.size_bytes)}` : ""}</>}
                    </p>
                  </div>
                </Button>
              );
            })}
          </div>

          {/* In-app reader */}
          <div
            className={cn(
              "min-h-0 flex-col overflow-hidden bg-card lg:rounded-lg lg:border",
              selected && !selectedVideo ? "flex" : "hidden lg:flex",
            )}
          >
            {selected && !selectedVideo ? (
              <>
                <div className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-b px-1 sm:px-2 lg:px-3">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0 lg:hidden"
                    onClick={() => setSelectedId(null)}
                    aria-label="Back to document list"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <div className="min-w-0 flex-1">
                    <ScrollingText text={inLang(selected, lang).title} className="block text-sm font-semibold" />
                    <p className="text-[11px] text-muted-foreground lg:hidden">
                      Document {selectedIndex + 1} of {visibleModules.length}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {selected.file_path_hi && (
                      <div className="flex rounded-full bg-muted p-0.5" role="group" aria-label="Language">
                        <Button variant={lang === "en" ? "default" : "ghost"} size="sm" className="h-7 rounded-full px-2.5 text-xs" aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</Button>
                        <Button variant={lang === "hi" ? "default" : "ghost"} size="sm" className="h-7 rounded-full px-2.5 text-xs" aria-pressed={lang === "hi"} onClick={() => setLang("hi")}>हिंदी</Button>
                      </div>
                    )}
                    <div className={cn("hidden rounded-full bg-muted p-0.5", !selectedVideo && "sm:flex")} role="group" aria-label="Reading mode">
                      <Button variant={stepMode ? "default" : "ghost"} size="sm" className="h-7 rounded-full px-3 text-xs" onClick={() => setStepMode(true)}>
                        <Footprints className="mr-1 h-3.5 w-3.5" />Step by step
                      </Button>
                      <Button variant={!stepMode ? "default" : "ghost"} size="sm" className="h-7 rounded-full px-3 text-xs" onClick={() => setStepMode(false)}>
                        Full document
                      </Button>
                    </div>
                    <Button variant="outline" size="sm" className="h-8" onClick={() => void downloadPdf(selected)} disabled={downloading}>
                      {downloading ? <Loader2 className="h-4 w-4 animate-spin sm:mr-1" /> : <Download className="h-4 w-4 sm:mr-1" />}
                      <span className="hidden sm:inline">{selectedVideo ? "Download video" : "Download PDF"}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      onClick={() => void loadSignedUrl(selected)}
                      aria-label="Reload document"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="relative min-h-0 flex-1 bg-muted/30">
                  {viewerLoading ? (
                    <div className="grid h-full place-items-center">
                      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                    </div>
                  ) : viewerError ? (
                    <div className="grid h-full place-items-center p-6 text-center">
                      <div>
                        <p className="text-sm font-semibold">Couldn't open the document</p>
                        <p className="mt-1 text-xs text-muted-foreground">{viewerError}</p>
                        <Button className="mt-3" size="sm" onClick={() => void loadSignedUrl(selected)}>
                          Try again
                        </Button>
                      </div>
                    </div>
                  ) : signedUrl && (stepMode || isPhone()) ? (
                    <TrainingStepViewer key={signedUrl} url={signedUrl} title={inLang(selected, lang).title} />
                  ) : signedUrl ? (
                    <FilePreview
                      key={signedUrl}
                      file={{ url: signedUrl, name: inLang(selected, lang).title, mime: "application/pdf" }}
                      className="h-full"
                    />
                  ) : null}
                </div>
              </>
            ) : (
              <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">
                {platform === "mobile" ? "Pick a video to start watching." : "Pick a document to start reading."}
              </div>
            )}
          </div>
        </div>
      )}
      {selected && selectedVideo && (
        <TrainingVideoPlayer
          url={signedUrl}
          title={inLang(selected, lang).title}
          position={selectedIndex >= 0 ? `Video ${selectedIndex + 1} of ${visibleModules.length}` : "Video"}
          loading={viewerLoading}
          error={viewerError}
          onRetry={() => void loadSignedUrl(selected)}
          onClose={() => setSelectedId(null)}
          onPrev={selectedIndex > 0 ? () => goTo(selectedIndex - 1) : undefined}
          onNext={selectedIndex >= 0 && selectedIndex < visibleModules.length - 1 ? () => goTo(selectedIndex + 1) : undefined}
          lang={lang}
          onLang={setLang}
          hasHindi={!!selected.file_path_hi}
          onDownload={() => void downloadPdf(selected)}
          downloading={downloading}
        />
      )}
    </div>
  );
}

/** Step-by-step guides live under a "guides/" folder; they open one step at a time. */
function isStepGuide(m: { file_path: string }) {
  return /(^|\/)guides\//.test(m.file_path);
}

/** Phones can't show an embedded PDF reliably, so they always read page by page. */
function isPhone() {
  return typeof window !== "undefined" && window.matchMedia?.("(max-width: 639px)").matches;
}

const CATEGORY_ICONS = [BriefcaseBusiness, Users, UserPlus, CalendarCheck, FileSignature, Wallet, Package, Truck, Scale, Users, Shield, Radio, Library];

/** Category picker in the Attendance style: neutral cards, icon in a small accent-tinted circle. */
