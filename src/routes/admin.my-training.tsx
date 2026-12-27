import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, ChevronLeft, Clapperboard, Monitor, Search, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { ListSkeleton } from "@/components/Skeletons";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { TrainingCategories } from "@/components/TrainingCategories";
import { TrainingLangSwitch, TrainingVideoRow } from "@/components/TrainingVideoRow";
import { TrainingVideoWindow } from "@/components/TrainingVideoWindow";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveLang, useSavedLang } from "@/lib/duty-language";
import { searchGuides, type HelpReason } from "@/lib/help-finder";
import { topBreakdown } from "@/lib/insight-parts";
import { useCurrentPermissions } from "@/lib/rbac";
import { TRAINING_CATEGORIES, categoryDocuments, trainingCategory, trainingPlatformOf, type TrainingPlatform, type TrainingVideo } from "@/lib/training-library";
import { useSessionState } from "@/lib/use-session-state";
import { useTrainingVideos } from "@/lib/use-training-videos";
import { cn } from "@/lib/utils";

const PLATFORM_KEY = "radiant.training.platform";
const WORDS = {
  en: {
    search: "Type your problem", phone: "Phone app", computer: "Computer", all: "All departments",
    soon: "Video coming soon", soonText: "Videos for this department are being made. They will appear here on their own.",
    otherPhone: "Watch the phone videos", otherComputer: "Watch the computer videos",
    best: "Best videos", closest: "No exact match. Closest videos", useful: "Useful for your work",
  },
  hi: {
    search: "अपनी समस्या लिखें", phone: "फ़ोन ऐप", computer: "कंप्यूटर", all: "सारे विभाग",
    soon: "वीडियो जल्द आ रहा है", soonText: "इस विभाग के वीडियो बन रहे हैं। तैयार होते ही यहाँ दिखेंगे।",
    otherPhone: "फ़ोन वाले वीडियो देखें", otherComputer: "कंप्यूटर वाले वीडियो देखें",
    best: "सबसे सही वीडियो", closest: "ठीक यही वीडियो नहीं मिला। सबसे मिलते-जुलते", useful: "आपके काम के वीडियो",
  },
} as const;

export const Route = createFileRoute("/admin/my-training")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { open?: string } => ({ open: typeof s.open === "string" ? s.open : undefined }),
  component: MyTrainingPage,
  head: () => ({ meta: [
    { title: "Department Training Library | Radiant Guard Services" },
    { name: "description", content: "Watch Radiant training videos by department, for the phone app and the computer, in English and Hindi." },
    { property: "og:title", content: "Department Training Library | Radiant Guard Services" },
    { property: "og:description", content: "Department-wise training videos for Radiant teams." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});

type Shown = { video: TrainingVideo; reason?: HelpReason };
type Section = { title: string | null; rows: Shown[] };

function MyTrainingPage() {
  const [categoryKey, setCategoryKey] = useState<string | null>(null);
  const [search, setSearch] = useSessionState("admin.my-training:search", "");
  const deferred = useDeferredValue(search);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const lang = useSavedLang();
  const w = WORDS[lang];
  const { roleKey } = useCurrentPermissions();

  // Phones open on the phone app's videos, computers on the computer's; a choice is kept.
  const mobileApp = useMobileApp();
  const [platformPick, setPlatformPick] = useState<TrainingPlatform | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const v = window.localStorage.getItem(PLATFORM_KEY);
      return v === "mobile" || v === "desktop" ? v : null;
    } catch { return null; }
  });
  const platform: TrainingPlatform = platformPick ?? (mobileApp ? "mobile" : "desktop");
  const setPlatform = (p: TrainingPlatform) => {
    setPlatformPick(p);
    try { window.localStorage.setItem(PLATFORM_KEY, p); } catch { /* private mode */ }
  };

  const videosQ = useTrainingVideos(true, false);
  // The step text is read when somebody searches; until it arrives the titles and problems already match.
  const stepsQ = useTrainingVideos(search.trim().length > 0);
  const all = useMemo(() => videosQ.data ?? [], [videosQ.data]);
  const videos = useMemo(() => all.filter((m) => trainingPlatformOf(m) === platform), [all, platform]);

  // Links open a video with ?open=<id>.
  const { open: openId } = Route.useSearch();
  const navigateTo = Route.useNavigate();
  useEffect(() => {
    if (!openId || !videosQ.data) return;
    const m = videosQ.data.find((x) => x.id === openId);
    if (m) {
      setPlatformPick(trainingPlatformOf(m));
      setCategoryKey(trainingCategory(m.role_key));
      setSearch("");
      setSelectedId(m.id);
    } else {
      toast.info("That guide is being replaced by a video. Please search for the topic here.");
    }
    void navigateTo({ search: {}, replace: true });
  }, [openId, videosQ.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const category = TRAINING_CATEGORIES.find((c) => c.key === categoryKey);
  const inCategory = useMemo(() => (categoryKey ? categoryDocuments(videos, categoryKey) : []), [videos, categoryKey]);
  const searching = deferred.trim().length > 0;
  const sections = useMemo<Section[]>(() => {
    if (!searching) return categoryKey ? [{ title: null, rows: inCategory.map((video) => ({ video })) }] : [];
    // A search looks through every department and both devices; the chosen ones come first.
    const r = searchGuides(deferred, stepsQ.data ?? all, { device: platform, department: categoryKey ?? (roleKey ? trainingCategory(roleKey) : null) }, 12);
    return ([["best", r.matches], ["closest", r.closest], ["useful", r.useful]] as const)
      .filter(([, hits]) => hits.length > 0)
      .map(([key, hits]) => ({ title: w[key], rows: hits.map((h) => ({ video: h.guide, reason: h.reason })) }));
  }, [searching, deferred, all, stepsQ.data, platform, categoryKey, inCategory, roleKey, w]);

  const playlist = sections.flatMap((s) => s.rows.map((r) => r.video));
  const selected = all.find((m) => m.id === selectedId) ?? null;
  const at = selected ? playlist.findIndex((m) => m.id === selected.id) : -1;

  const other: TrainingPlatform = platform === "mobile" ? "desktop" : "mobile";
  const otherCount = categoryDocuments(all.filter((m) => trainingPlatformOf(m) === other), categoryKey ?? "").length;

  return (
    <div className="space-y-4">
      <PageHeader
        title={category?.name ?? "Training"}
        icon={BookOpen}
        description={`${platform === "mobile" ? "Phone app" : "Computer"} videos · ${(category ? inCategory : videos).length}`}
        crumbs={[{ label: "Home", to: "/" }, ...(category ? [{ label: "Training" }] : [])]}
        kpis={
          !category && !searching && videos.length > 0 ? (
            <>
              <PageStat label="Videos" value={videos.length.toLocaleString("en-IN")} sub="available to you" />
              {topBreakdown(videos, (m) => trainingCategory(m.role_key), 3, "Other departments").map((p) => (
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

      <div className="flex flex-wrap items-center gap-2" data-no-translate>
        <div className="relative w-full sm:min-w-64 sm:max-w-md sm:flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={w.search} placeholder={w.search} value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 rounded-full pl-11" />
        </div>
        <div className="flex rounded-full bg-muted p-1" role="group" aria-label="Videos for">
          {([["mobile", w.phone, Smartphone], ["desktop", w.computer, Monitor]] as const).map(([key, label, Icon]) => (
            <Button key={key} variant={platform === key ? "default" : "ghost"} size="sm" className="h-11 rounded-full px-4 sm:h-8" aria-pressed={platform === key} onClick={() => setPlatform(key)}>
              <Icon className="mr-1.5 h-4 w-4" />{label}
            </Button>
          ))}
        </div>
        <TrainingLangSwitch lang={lang} onLang={saveLang} />
      </div>

      {(category || searching) && (
        <Button variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => { setCategoryKey(null); setSearch(""); }}>
          <ChevronLeft className="mr-1 h-4 w-4" />{w.all}
        </Button>
      )}

      {videosQ.isError ? (
        <div className="rounded-[var(--r-card)] bg-card p-8 text-center">
          <p className="text-sm">The training videos could not be loaded.</p>
          <Button className="mt-3" size="sm" onClick={() => void videosQ.refetch()}>Try again</Button>
        </div>
      ) : !videosQ.data ? (
        <div className="rounded-[var(--r-card)] bg-card"><ListSkeleton rows={6} /></div>
      ) : !category && !searching ? (
        <TrainingCategories documents={videos} onSelect={setCategoryKey} emptyText={w.soon} />
      ) : playlist.length === 0 ? (
        <div className="grid place-items-center rounded-[var(--r-card)] bg-card px-6 py-12 text-center" data-no-translate>
          <Clapperboard className="mb-3 h-8 w-8 text-muted-foreground" />
          <p className="font-medium">{w.soon}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{w.soonText}</p>
          {!searching && otherCount > 0 && (
            <Button className="mt-4 h-11 sm:h-9" variant="outline" onClick={() => setPlatform(other)}>
              {other === "mobile" ? w.otherPhone : w.otherComputer} ({otherCount})
            </Button>
          )}
        </div>
      ) : (
        <div className="rounded-[var(--r-card)] bg-card p-2" data-no-translate>
          {sections.map((s, i) => (
            <section key={s.title ?? "all"} className={cn(i > 0 && "mt-2")}>
              {s.title && <h2 className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{s.title}</h2>}
              <div className="grid grid-cols-1 gap-1 xl:grid-cols-2">
                {s.rows.map(({ video, reason }) => (
                  <TrainingVideoRow key={video.id} video={video} lang={lang} reason={reason} onClick={() => setSelectedId(video.id)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {selected && (
        <TrainingVideoWindow
          video={selected}
          position={at >= 0 ? `${at + 1} / ${playlist.length}` : ""}
          onClose={() => setSelectedId(null)}
          onPrev={at > 0 ? () => setSelectedId(playlist[at - 1].id) : undefined}
          onNext={at >= 0 && at < playlist.length - 1 ? () => setSelectedId(playlist[at + 1].id) : undefined}
        />
      )}
    </div>
  );
}
