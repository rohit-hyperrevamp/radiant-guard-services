import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ExternalLink, FileText, PlayCircle, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { InsightStrip } from "@/components/viz/InsightStrip";
import { topBreakdown } from "@/lib/insight-parts";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { confirmAction } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useCurrentPermissions } from "@/lib/rbac";
import { logActivity } from "@/lib/activity-log";
import { TrainingCategories } from "@/components/TrainingCategories";
import { TrainingPreview } from "@/components/TrainingPreview";
import { TrainingVideoWindow } from "@/components/TrainingVideoWindow";
import { TRAINING_CATEGORIES, categoryDocuments, isTrainingVideo, trainingCategory, trainingPlatformOf, videoLength, type TrainingPlatform, type TrainingVideo } from "@/lib/training-library";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { ScrollingText } from "@/components/ScrollingText";

export const Route = createFileRoute("/admin/training")({
  component: TrainingPage,
  head: () => ({
    meta: [
      { title: "Training | Radiant Guard Services" },
      { name: "description", content: "Manage Radiant training videos for every department." },
      { property: "og:title", content: "Training | Radiant Guard Services" },
      { property: "og:description", content: "Manage training videos for every department." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

const MODULE = "Training";
const BUCKET = "training";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type Role = { key: string; name: string };
type TrainingModule = TrainingVideo & { version: number; is_active: boolean; created_at: string };

const NOT_ALLOWED = "Nothing was changed: only an admin can change training videos.";

function fmtSize(n: number | null) {
  if (!n) return "—";
  return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

/** Length of a chosen film in seconds, read on this device; null when the browser cannot tell. */
function filmLength(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const film = document.createElement("video");
    const done = (seconds: number | null) => { window.clearTimeout(timer); URL.revokeObjectURL(url); resolve(seconds); };
    const timer = window.setTimeout(() => done(null), 8000);
    film.preload = "metadata";
    film.onloadedmetadata = () => done(Number.isFinite(film.duration) ? Math.round(film.duration) : null);
    film.onerror = () => done(null);
    film.src = url;
  });
}

function TrainingPage() {
  const { isSuperAdmin } = useCurrentPermissions();
  const hasSession = useHasSupabaseSession();
  const [roleKey, setRoleKey] = useState<string | null>(null);

  const modulesQ = useQuery({
    queryKey: ["training-modules"],
    enabled: hasSession && isSuperAdmin,
    queryFn: async () => {
      const { data, error } = await db.from("training_modules").select("*").order("sort_order").order("created_at");
      if (error) throw error;
      return (data ?? []) as TrainingModule[];
    },
  });

  if (!isSuperAdmin) {
    return <div className="p-6 text-sm text-muted-foreground">Only Super Admin can manage training.</div>;
  }

  const modules = modulesQ.data ?? [];
  const videos = modules.filter(isTrainingVideo);
  const oldGuides = modules.length - videos.length;
  const category = TRAINING_CATEGORIES.find((r) => r.key === roleKey);
  const role = category ? { key: category.key, name: category.name } : null;

  if (role) {
    return <RoleModules role={role} modules={categoryDocuments(modules, role.key)} onBack={() => setRoleKey(null)} />;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Training"
        description={`${videos.length} training videos · Department library`}
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Training" }]}
        kpis={
          <>
            <PageStat label="Training videos" value={modulesQ.isLoading ? "…" : videos.length.toLocaleString("en-IN")} sub="across the department library" />
            {topBreakdown(videos, (m) => trainingCategory(m.role_key), 3, "Other departments").map((p) => (
              <PageStat
                key={p.key}
                label={p.other ? p.label : TRAINING_CATEGORIES.find((c) => c.key === p.key)?.name ?? p.label}
                value={p.count.toLocaleString("en-IN")}
                onClick={p.other ? undefined : () => setRoleKey(p.key)}
              />
            ))}
          </>
        }
      />
      <InsightStrip
        items={[
          { label: "Active", value: videos.filter((m) => m.is_active).length.toLocaleString("en-IN"), sub: "visible to staff" },
          { label: "Switched off", value: videos.filter((m) => !m.is_active).length.toLocaleString("en-IN"), sub: "hidden from staff" },
          { label: "Departments covered", value: `${new Set(videos.map((m) => trainingCategory(m.role_key))).size} / ${TRAINING_CATEGORIES.length}` },
          { label: "Old PDF guides", value: oldGuides.toLocaleString("en-IN"), sub: "kept, not shown to staff" },
        ]}
      />
      {modulesQ.isLoading ? <p className="text-muted-foreground">Loading videos…</p> : modulesQ.isError ? <Button onClick={() => void modulesQ.refetch()}>Retry loading videos</Button> : <TrainingCategories documents={videos} onSelect={setRoleKey} />}
    </div>
  );
}

function RoleModules({ role, modules, onBack }: { role: Role; modules: TrainingModule[]; onBack: () => void }) {
  const qc = useQueryClient();
  const roleLabel = role.key === "guard" ? "Security Guard" : role.name;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<TrainingModule | null>(null);
  const [words, setWords] = useState("");
  const [platform, setPlatform] = useState<TrainingPlatform>("mobile");
  const [videos, oldGuides] = useMemo(() => {
    const sorted = [...modules].sort((a, b) => a.sort_order - b.sort_order);
    return [sorted.filter(isTrainingVideo), sorted.filter((m) => !isTrainingVideo(m))];
  }, [modules]);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["training-modules"] }), qc.invalidateQueries({ queryKey: ["my-training-modules"] })]);

  const upload = useMutation({
    mutationFn: async () => {
      if (!file || !title.trim()) throw new Error("Add a title and choose a video.");
      const mime = file.type || (/\.webm$/i.test(file.name) ? "video/webm" : "video/mp4");
      if (!isTrainingVideo({ mime_type: file.type, file_path: file.name })) throw new Error("Training shows videos only. Choose an MP4 video.");
      const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
      const path = `${role.key}/videos/${Date.now()}-${safe}`;
      const seconds = await filmLength(file);
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: mime });
      if (up.error) throw up.error;
      const nextOrder = modules.reduce((m, x) => Math.max(m, x.sort_order), 0) + 1;
      const { error } = await db.from("training_modules").insert({
        role_key: role.key, title: title.trim(), description: description.trim() || null, file_path: path,
        file_name: file.name, mime_type: mime, size_bytes: file.size, sort_order: nextOrder,
        platform, duration_seconds: seconds, search_text: words.trim() || null,
      });
      if (error) {
        await supabase.storage.from(BUCKET).remove([path]);
        throw error;
      }
      await logActivity({ module: MODULE, action: "create", entityType: "training_module", entityLabel: `Added "${title.trim()}" for ${roleLabel}` });
    },
    onSuccess: () => { toast.success("Video added"); setTitle(""); setWords(""); setDescription(""); setFile(null); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggle = useMutation({
    mutationFn: async (m: TrainingModule) => {
      const { data, error } = await db.from("training_modules").update({ is_active: !m.is_active }).eq("id", m.id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(NOT_ALLOWED);
      await logActivity({ module: MODULE, action: m.is_active ? "disable" : "enable", entityType: "training_module", entityLabel: `${m.is_active ? "Disabled" : "Enabled"} "${m.title}"` });
    },
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (m: TrainingModule) => {
      const { data, error } = await db.from("training_modules").delete().eq("id", m.id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(NOT_ALLOWED);
      await supabase.storage.from(BUCKET).remove([m.file_path]);
      await logActivity({ module: MODULE, action: "delete", entityType: "training_module", entityLabel: `Deleted "${m.title}" from ${roleLabel}` });
    },
    onSuccess: () => { toast.success("Deleted"); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const askToDelete = async (m: TrainingModule) => {
    const ok = await confirmAction({
      title: `Delete "${m.title}"?`,
      description: isTrainingVideo(m) ? "The video is removed for everyone." : "This old PDF guide and its file are deleted for good.",
      confirmText: "Delete",
      destructive: true,
    });
    if (ok) remove.mutate(m);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Training — ${roleLabel}`}
        description={`${videos.length} department videos`}
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Training" }, { label: roleLabel }]}
      />
      <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />All categories</Button>

      <div className="grid gap-2 rounded-xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto] lg:items-center">
        <Input placeholder="Title" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Input placeholder="Short description (optional)" aria-label="Short description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <div className="flex w-fit rounded-full bg-muted p-1" role="group" aria-label="Video for">
          {([["mobile", "Phone app"], ["desktop", "Computer"]] as const).map(([key, label]) => (
            <Button key={key} type="button" size="sm" variant={platform === key ? "default" : "ghost"} className="h-9 rounded-full px-3 sm:h-8" aria-pressed={platform === key} onClick={() => setPlatform(key)}>{label}</Button>
          ))}
        </div>
        <Input type="file" aria-label="Video file" accept="video/mp4,video/webm,video/quicktime" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="lg:w-60" />
        <Button onClick={() => upload.mutate()} disabled={upload.isPending}>
          <Upload className="mr-1 h-4 w-4" />{upload.isPending ? "Uploading…" : "Add video"}
        </Button>
        <Input className="sm:col-span-full" placeholder="Words people may type for this problem, in English and Hindi" aria-label="Search words" value={words} onChange={(e) => setWords(e.target.value)} />
      </div>

      <ModuleTable rows={videos} empty="Video coming soon. Add the first one above." onOpen={setPreview} onToggle={(m) => toggle.mutate(m)} onDelete={(m) => void askToDelete(m)} />

      {oldGuides.length > 0 && (
        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <FileText className="h-4 w-4 text-muted-foreground" />Old PDF guides ({oldGuides.length})
            <span className="font-normal text-muted-foreground">Kept here, never shown to staff</span>
            <ChevronDown className="ml-auto h-4 w-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="space-y-3 p-3 pt-0">
            <ModuleTable rows={oldGuides} empty="" onOpen={setPreview} onDelete={(m) => void askToDelete(m)} />
          </div>
        </details>
      )}

      {preview && isTrainingVideo(preview) ? (
        <TrainingVideoWindow video={preview} position={roleLabel} onClose={() => setPreview(null)} />
      ) : (
        <TrainingPreview document={preview} onClose={() => setPreview(null)} />
      )}
    </div>
  );
}

/** Rows of one department. Old PDF guides have no on/off switch: staff never see them either way. */
function ModuleTable({ rows, empty, onOpen, onToggle, onDelete }: {
  rows: TrainingModule[]; empty: string; onOpen: (m: TrainingModule) => void; onToggle?: (m: TrainingModule) => void; onDelete: (m: TrainingModule) => void;
}) {
  const pg = usePagination(rows, 20);
  const columns = onToggle ? 6 : 5;
  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2">#</th><th className="p-2">{onToggle ? "Video" : "Document"}</th><th className="p-2">{onToggle ? "Length" : "Size"}</th><th className="p-2">Added</th>
              {onToggle && <th className="p-2">Active</th>}<th className="p-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {pg.pageRows.length === 0 && (
              <tr><td colSpan={columns} className="p-6 text-center text-muted-foreground">{empty}</td></tr>
            )}
            {pg.pageRows.map((m) => (
              <tr key={m.id} className="border-t border-border">
                <td className="p-2">{m.sort_order}</td>
                <td className="p-2">
                  <div className="flex items-center gap-2 font-medium">
                    {onToggle ? <PlayCircle className="h-4 w-4 shrink-0 text-accent" /> : <FileText className="h-4 w-4 shrink-0 text-accent" />}
                    <ScrollingText text={m.title} className="max-w-sm" />
                  </div>
                  {m.description && <div className="line-clamp-2 text-xs text-muted-foreground">{m.description}</div>}
                  <div className="text-xs text-muted-foreground">
                    {onToggle ? `${trainingPlatformOf(m) === "mobile" ? "Phone app" : "Computer"} · ${m.file_path_hi ? "English + Hindi" : "One language"} · ` : ""}{m.file_name}
                  </div>
                </td>
                <td className="p-2 tabular-nums">{(onToggle && videoLength(m.duration_seconds)) || fmtSize(m.size_bytes)}</td>
                <td className="p-2">{new Date(m.created_at).toLocaleDateString("en-IN")}</td>
                {onToggle && <td className="p-2"><Switch checked={m.is_active} aria-label={`Show ${m.title}`} onCheckedChange={() => onToggle(m)} /></td>}
                <td className="p-2 text-right whitespace-nowrap">
                  <Button size="sm" variant="outline" onClick={() => onOpen(m)}><ExternalLink className="mr-1 h-4 w-4" />Open</Button>
                  <Button size="sm" variant="ghost" aria-label={`Delete ${m.title}`} onClick={() => onDelete(m)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DataPagination {...pg} />
    </>
  );
}
