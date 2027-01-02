import { ReadFailed } from "@/components/ReadFailed";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardCheck, Eye, FileText, Loader2, Paperclip, StickyNote, Trash2, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useFileViewer } from "@/components/FileViewer";
import { logActivity } from "@/lib/activity-log";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const BUCKET = "invoice-payments";

export type BundleDocKind = "attendance" | "real_invoice" | "received_proof" | "other";
type Doc = { id: string; kind: BundleDocKind; storage_path: string | null; file_name: string | null; note: string; created_at: string };

const KIND_LABEL: Record<BundleDocKind, string> = {
  attendance: "Attendance",
  real_invoice: "Real invoice",
  received_proof: "Received by client",
  other: "Other document",
};

export const bundleDocsQueryKey = (bundleId: string, periodEnd: string) => ["invoice-bundle-docs", bundleId, periodEnd];

/**
 * State-wise invoice documents for one bundle and month: the Attendance section (client attendance / MIS sheet + note)
 * and the Invoice section (real invoice, proof the client received it, any other file — each with a note).
 * Files live in private invoice-payments under bundles/<bundle>/<period end>/… (read Invoice view, write Invoice edit).
 */
export type BundleDocSite = { unitId: string; code: string; name: string; start: string; end: string };

export function BundleDocuments({ bundleId, bundleName, periodEnd, canEdit, sites = [] }: {
  bundleId: string; bundleName: string; periodEnd: string; canEdit: boolean;
  /** The card's sites this month: their own attendance cards (attached on each sheet) are listed in Attendance. */
  sites?: BundleDocSite[];
}) {
  const q = useQuery({
    queryKey: bundleDocsQueryKey(bundleId, periodEnd),
    enabled: !!bundleId && !!periodEnd,
    queryFn: async (): Promise<Doc[]> => {
      const { data, error } = await db
        .from("invoice_bundle_documents")
        .select("id,kind,storage_path,file_name,note,created_at")
        .eq("bundle_id", bundleId)
        .eq("period_end", periodEnd)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Doc[];
    },
  });
  const docs = q.data ?? [];
  if (q.error && !q.data) return <ReadFailed what="The documents" onRetry={() => void q.refetch()} />;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <DocSection
        title="Attendance" icon={<ClipboardCheck className="h-4 w-4 text-primary" />}
        empty="No attendance attached for this month."
        kinds={["attendance"]} docs={docs.filter((d) => d.kind === "attendance")}
        bundleId={bundleId} bundleName={bundleName} periodEnd={periodEnd} canEdit={canEdit} loading={q.isLoading}
        before={sites.length ? <SiteAttendanceCards sites={sites} /> : null}
      />
      <DocSection
        title="Invoice" icon={<FileText className="h-4 w-4 text-primary" />}
        empty="No real invoice or proof attached yet."
        kinds={["real_invoice", "received_proof", "other"]} docs={docs.filter((d) => d.kind !== "attendance")}
        bundleId={bundleId} bundleName={bundleName} periodEnd={periodEnd} canEdit={canEdit} loading={q.isLoading}
      />
    </div>
  );
}

function DocSection({ title, icon, empty, kinds, docs, bundleId, bundleName, periodEnd, canEdit, loading, before }: {
  title: string; icon: React.ReactNode; empty: string; kinds: BundleDocKind[]; docs: Doc[]; before?: React.ReactNode;
  bundleId: string; bundleName: string; periodEnd: string; canEdit: boolean; loading: boolean;
}) {
  const qc = useQueryClient();
  const viewFile = useFileViewer();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<BundleDocKind>(kinds[0]);
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: bundleDocsQueryKey(bundleId, periodEnd) });

  const save = async (file: File | null) => {
    if (!file && !note.trim()) return toast.error("Choose a file or write a note");
    setBusy(true);
    let path: string | null = null;
    try {
      if (file) {
        const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-120);
        path = `bundles/${bundleId}/${periodEnd}/${Date.now()}_${safe}`;
        const up = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || undefined });
        if (up.error) throw up.error;
      }
      const { data, error } = await db.from("invoice_bundle_documents")
        .insert({ bundle_id: bundleId, period_end: periodEnd, kind, storage_path: path, file_name: file?.name ?? null, note: note.trim() })
        .select("id").single();
      if (error) throw error;
      void logActivity({ module: "Invoice", action: "upload", entityType: "invoice_bundle_documents", entityId: (data as { id: string }).id,
        entityLabel: `${bundleName} · ${periodEnd}`, details: { kind: KIND_LABEL[kind], filename: file?.name ?? null } });
      toast.success(file ? `${KIND_LABEL[kind]} attached` : "Note saved");
      setNote(""); setAdding(false);
      await refresh();
    } catch (e) {
      if (path) await supabase.storage.from(BUCKET).remove([path]);
      toast.error(errorText(e, "Could not save"));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const open = async (d: Doc) => {
    if (!d.storage_path) return;
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(d.storage_path, 300);
    if (error || !data?.signedUrl) return toast.error(errorText(error, "Could not open the file"));
    const lower = (d.file_name ?? d.storage_path).toLowerCase();
    const mime = lower.endsWith(".pdf") ? "application/pdf" : /\.(png|jpe?g|webp|gif)$/.test(lower) ? "image/*" : /\.(xlsx?|csv)$/.test(lower) ? "application/vnd.ms-excel" : undefined;
    viewFile({ url: data.signedUrl, name: d.file_name ?? KIND_LABEL[d.kind], mime });
  };

  const remove = async (d: Doc) => {
    setBusy(true);
    const { error } = await db.from("invoice_bundle_documents").delete().eq("id", d.id);
    if (!error && d.storage_path) await supabase.storage.from(BUCKET).remove([d.storage_path]);
    setBusy(false);
    if (error) return toast.error(errorText(error, "Could not remove"));
    void logActivity({ module: "Invoice", action: "delete", entityType: "invoice_bundle_documents", entityId: d.id, entityLabel: `${bundleName} · ${periodEnd}`, details: { kind: KIND_LABEL[d.kind], filename: d.file_name } });
    toast.success("Removed");
    await refresh();
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{title}</span>
        {canEdit && !adding ? (
          <Button size="sm" variant="outline" className="ml-auto h-8" onClick={() => setAdding(true)}><Upload className="mr-1.5 h-4 w-4" /> Attach</Button>
        ) : null}
      </div>
      {before}
      {loading ? <div className="text-xs text-muted-foreground"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> Loading…</div>
        : !docs.length && !adding && !before ? <div className="text-sm text-muted-foreground">{empty}</div> : null}
      {docs.map((d) => (
        <div key={d.id} className="flex items-start gap-2 rounded-lg border px-2.5 py-2 text-sm">
          {d.storage_path ? <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2">
              {kinds.length > 1 ? <span className="rounded bg-muted px-1.5 text-[11px] font-medium">{KIND_LABEL[d.kind]}</span> : null}
              {d.file_name ? <span className="truncate font-medium">{d.file_name}</span> : null}
              <span className="text-xs text-muted-foreground">{new Date(d.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</span>
            </div>
            {d.note ? <div className="mt-0.5 whitespace-pre-wrap text-xs text-amber-900 dark:text-amber-200">{d.note}</div> : null}
          </div>
          {d.storage_path ? <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void open(d)}><Eye className="h-4 w-4" /> <span className="sr-only">View</span></Button> : null}
          {canEdit ? <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive" disabled={busy} onClick={() => void remove(d)}><Trash2 className="h-4 w-4" /> <span className="sr-only">Remove</span></Button> : null}
        </div>
      ))}
      {adding ? (
        <div className="space-y-2 rounded-lg border border-dashed p-2.5">
          {kinds.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              {kinds.map((k) => (
                <button key={k} type="button" onClick={() => setKind(k)}
                  className={cn("rounded-full border px-2.5 py-1 text-xs", kind === k ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground")}>{KIND_LABEL[k]}</button>
              ))}
            </div>
          ) : null}
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={kind === "attendance" ? "Note — e.g. client MIS attendance, 2 sites differ by 1 duty" : "Note — e.g. invoice received by client on 26-Dec, acknowledged by mail"} />
          <input ref={fileRef} type="file" className="hidden" accept="image/*,application/pdf,.xlsx,.xls,.csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void save(f); }} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="h-8" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />} Choose file & save
            </Button>
            <Button size="sm" variant="outline" className="h-8" disabled={busy || !note.trim()} onClick={() => void save(null)}>Save note only</Button>
            <Button size="sm" variant="ghost" className="h-8" disabled={busy} onClick={() => { setAdding(false); setNote(""); }}>Cancel</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const CARD_BUCKET = "attendance-cards";
const LEGACY_BUCKET = "attendance-uploads";
type SiteFile = { id: string; bucket: string; path: string; name: string };

function mimeFor(name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg" || ext === "jfif") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "xlsx" || ext === "xlsm") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === "xls") return "application/vnd.ms-excel";
  if (ext === "csv") return "text/csv";
  return "application/pdf";
}

/**
 * Each site's attendance card for its exact sheet period (attendance_card_copies — the same file the sheet and the
 * site invoice page show), else its old attendance upload. Read-only here: cards are attached on the attendance sheet.
 */
function SiteAttendanceCards({ sites }: { sites: BundleDocSite[] }) {
  const viewFile = useFileViewer();
  const ids = sites.map((x) => x.unitId);
  const q = useQuery({
    queryKey: ["bundle-site-attendance-cards", ids.join(","), sites.map((x) => x.end).join(",")],
    enabled: ids.length > 0,
    queryFn: async (): Promise<Map<string, SiteFile[]>> => {
      const want = new Map(sites.map((x) => [x.unitId, x]));
      const out = new Map<string, SiteFile[]>();
      const ends = [...new Set(sites.map((x) => x.end))];
      for (let i = 0; i < ids.length; i += 80) {
        const chunk = ids.slice(i, i + 80);
        const { data, error } = await db.from("attendance_card_copies").select("id,unit_id,period_start,period_end,storage_path,file_name,created_at")
          .in("unit_id", chunk).in("period_end", ends).order("created_at", { ascending: false });
        if (error) throw error;
        for (const r of (data ?? []) as { id: string; unit_id: string; period_start: string; period_end: string; storage_path: string; file_name: string | null }[]) {
          const w = want.get(r.unit_id);
          if (!w || r.period_start !== w.start || r.period_end !== w.end) continue;
          out.set(r.unit_id, [...(out.get(r.unit_id) ?? []), { id: r.id, bucket: CARD_BUCKET, path: r.storage_path, name: r.file_name || "Attendance card" }]);
        }
      }
      const missing = ids.filter((id) => !out.has(id));
      for (let i = 0; i < missing.length; i += 80) {
        const chunk = missing.slice(i, i + 80);
        const { data, error } = await db.from("attendance_uploads").select("id,unit_id,period_start,path,file_name").in("unit_id", chunk);
        if (error) throw error;
        for (const r of (data ?? []) as { id: string; unit_id: string; period_start: string; path: string; file_name: string | null }[]) {
          if (want.get(r.unit_id)?.start !== r.period_start) continue;
          out.set(r.unit_id, [...(out.get(r.unit_id) ?? []), { id: r.id, bucket: LEGACY_BUCKET, path: r.path, name: r.file_name || "Attendance" }]);
        }
      }
      return out;
    },
  });
  const open = async (f: SiteFile) => {
    const { data, error } = await supabase.storage.from(f.bucket).createSignedUrl(f.path, 300);
    if (error || !data?.signedUrl) return toast.error(errorText(error, "Could not open the attendance"));
    viewFile({ url: data.signedUrl, name: f.name, mime: mimeFor(f.name || f.path) });
  };
  const files = q.data ?? new Map<string, SiteFile[]>();
  const have = sites.filter((x) => files.has(x.unitId)).length;
  return (
    <div className="space-y-1.5">
      <div className="text-xs text-muted-foreground">
        {q.isLoading ? <><Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> Loading site attendance…</>
          : q.error ? <ReadFailed className="p-0" what="The attendance cards" onRetry={() => void q.refetch()} />
          : <>Site attendance cards: <b className={have === sites.length ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>{have} of {sites.length}</b> attached</>}
      </div>
      <div className="max-h-64 space-y-1 overflow-y-auto pr-1" data-lenis-prevent="">
        {sites.map((x) => {
          const fs = files.get(x.unitId) ?? [];
          return (
            <div key={x.unitId} className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate" title={`${x.code} · ${x.name}`}><span className="font-medium">{x.code}</span> <span className="text-muted-foreground">· {x.name}</span></span>
              {fs.length ? fs.map((f, i) => (
                <Button key={f.id} size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-primary" onClick={() => void open(f)}>
                  <Eye className="mr-1 h-4 w-4" /> {fs.length > 1 ? `View ${i + 1}` : "View attendance"}
                </Button>
              )) : q.isSuccess ? <span className="shrink-0 text-xs text-muted-foreground">Not attached</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
