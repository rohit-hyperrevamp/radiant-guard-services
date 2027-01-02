import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, Columns2, Eye, FileImage, Trash2, Upload, UserCheck } from "lucide-react";
import { AttendanceCompareDialog, type CompareSheet } from "@/components/AttendanceCompareDialog";
import { Button } from "@/components/ui/button";
import { useCurrentPermissions } from "@/lib/rbac";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useFileViewer } from "@/components/FileViewer";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { AttendanceReviewNote } from "@/components/AttendanceReviewNote";
import { ClientReviewBadge } from "@/components/ClientReviewBadge";
import { errorText } from "@/lib/form-copy";

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const BUCKET = "attendance-cards";
const SIGN_TTL = 300; // short-lived link: the card carries employee attendance
const MAX_BYTES = 20 * 1024 * 1024;
/** Files kept by the older "Uploaded sheets" store; shown read-only when a period has no card. */
const LEGACY_BUCKET = "attendance-uploads";

function mimeFor(name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg" || ext === "jfif") return "image/jpeg";
  if (ext === "xlsx" || ext === "xlsm")
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === "xls") return "application/vnd.ms-excel";
  if (ext === "csv") return "text/csv";
  return "application/pdf";
}

type Source = { file: string; label: string };
type Row = {
  id: string;
  storage_path: string;
  file_name: string;
  sources: Source[] | null;
  check_status: string | null;
  check_summary: { people?: number; duties?: number; order?: string[]; sheet_total?: number | null } | null;
};

export const attendanceCardQueryKey = (unitId: string, periodStart: string, periodEnd: string) => [
  "attendance-card-copies",
  unitId,
  periodStart,
  periodEnd,
];

/** The same file may back another site's card (split scans): it goes only when a real count says nobody uses it. */
async function removeUnusedCardFile(path: string) {
  const { count, error } = await db
    .from("attendance_card_copies")
    .select("id", { count: "exact", head: true })
    .eq("storage_path", path);
  if (!error && count === 0) await supabase.storage.from(BUCKET).remove([path]);
}

/**
 * Keep the scanned / uploaded sheet as this period's attendance card, replacing whatever card was
 * there (a rescan swaps the file). New files are stored and linked first; the previous card rows are
 * removed only after that succeeds, so a failure never leaves the period without its card.
 */
export async function replaceAttendanceCard(params: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
  files: File[];
  label: string;
  /** Sheet sequence (employee IDs) and the totals written on it, kept for Compare. */
  checkSummary?: { order?: string[]; sheet_total?: number | null; people?: number } | null;
  /** Add the file beside the cards already attached instead of replacing them. */
  keepOld?: boolean;
}) {
  const { unitId, periodStart, periodEnd, label } = params;
  const tooBig = params.files.find((f) => f.size > MAX_BYTES);
  if (tooBig) throw new Error(`${tooBig.name} is larger than 20 MB`);
  const files = params.files.filter((f) => f.size > 0);
  if (!files.length) throw new Error("No file to keep (empty or larger than 20 MB)");
  const { data: old, error: oldErr } = await db
    .from("attendance_card_copies")
    .select("id,storage_path")
    .eq("unit_id", unitId)
    .eq("period_start", periodStart)
    .eq("period_end", periodEnd);
  if (oldErr) throw oldErr;
  const stamp = Date.now();
  const stored: { path: string; name: string }[] = [];
  try {
    for (const [i, f] of files.entries()) {
      const path = `uploads/${unitId}/${periodStart}_${periodEnd}/${stamp}-${i + 1}-${f.name.replace(/[^\w.-]+/g, "_")}`;
      const up = await supabase.storage
        .from(BUCKET)
        .upload(path, f, { contentType: f.type || mimeFor(f.name) });
      if (up.error) throw up.error;
      stored.push({ path, name: f.name });
    }
    const ins = await db.from("attendance_card_copies").insert(
      stored.map((s) => ({
        unit_id: unitId,
        period_start: periodStart,
        period_end: periodEnd,
        storage_path: s.path,
        file_name: s.name,
        sources: [{ file: s.name, label }],
        ...(params.checkSummary ? { check_summary: params.checkSummary } : {}),
      })),
    );
    if (ins.error) throw ins.error;
  } catch (e) {
    if (stored.length) await supabase.storage.from(BUCKET).remove(stored.map((s) => s.path));
    throw e;
  }
  const oldRows = (params.keepOld ? [] : (old ?? [])) as { id: string; storage_path: string }[];
  if (oldRows.length) {
    const gone = await db
      .from("attendance_card_copies")
      .delete()
      .in("id", oldRows.map((r) => r.id))
      .select("id");
    if (gone.error || (gone.data?.length ?? 0) < oldRows.length)
      throw new Error(
        "The new card is attached, but the old one could not be removed (it may be the proof of a correction). Both are shown on the sheet",
      );
    for (const r of oldRows) await removeUnusedCardFile(r.storage_path);
  }
}

/**
 * Proof files for a period, as bytes, for exports: the attendance card(s), or — when a period has
 * no card — files from the retired "Uploaded sheets" store.
 */
export async function loadAttendanceProofFiles(
  unitId: string,
  periodStart: string,
  periodEnd: string,
): Promise<{ name: string; mime: string; bytes: ArrayBuffer }[]> {
  const out: { name: string; mime: string; bytes: ArrayBuffer }[] = [];
  const grab = async (bucket: string, path: string, name: string, mime: string) => {
    const { data, error } = await supabase.storage.from(bucket).download(path);
    if (error || !data) throw new Error(`Could not load ${name}`);
    out.push({ name, mime: data.type || mime, bytes: await data.arrayBuffer() });
  };
  const { data: cards, error } = await db
    .from("attendance_card_copies")
    .select("storage_path,file_name,created_at")
    .eq("unit_id", unitId)
    .eq("period_start", periodStart)
    .eq("period_end", periodEnd)
    .order("created_at", { ascending: true });
  if (error) throw error;
  for (const c of (cards ?? []) as { storage_path: string; file_name: string }[])
    await grab(BUCKET, c.storage_path, c.file_name, mimeFor(c.storage_path));
  if (out.length) return out;
  const { data: legacy, error: legacyErr } = await db
    .from("attendance_uploads")
    .select("path,file_name,mime,created_at")
    .eq("unit_id", unitId)
    .eq("period_start", periodStart)
    .order("created_at", { ascending: true })
    .limit(20);
  if (legacyErr) throw legacyErr;
  for (const r of (legacy ?? []) as { path: string; file_name: string; mime: string | null }[])
    await grab(LEGACY_BUCKET, r.path, r.file_name, r.mime ?? mimeFor(r.path));
  return out;
}

/** The client attendance card this sheet was checked against (attendance_card_copies, private bucket). */
export function AttendanceCardSection({
  unitId,
  periodStart,
  periodEnd,
  compareSheet,
  onSetCode,
  onSetEd,
  renderCompareGrid,
  onAddEmployee,
  onCheckNames,
  editable,
  uploadBlocked,
}: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
  /** The attendance as entered on this page; enables the side-by-side Compare view. */
  compareSheet?: CompareSheet | null;
  /** Edit muster cells from the Compare view (omit when the sheet is not editable). */
  onSetCode?: (rowKey: string, date: string, code: string) => Promise<void>;
  onSetEd?: (rowKey: string, date: string, edDays: number) => Promise<void>;
  /** The page's own muster table (Att + ED rows) for these lines, in this order. */
  renderCompareGrid?: (rowKeys: string[]) => ReactNode;
  onAddEmployee?: () => void;
  /** Compare the names on the attached sheet with the people saved here ("!" on a difference). */
  onCheckNames?: () => Promise<void>;
  /** The sheet is open (not approved / invoice-locked): a file can be uploaded by hand. */
  editable?: boolean;
  /** True (with its own message) while a scan is still being read into this sheet. */
  uploadBlocked?: () => boolean;
}) {
  const session = useHasSupabaseSession();
  const viewFile = useFileViewer();
  const qc = useQueryClient();
  const { canAction, isSuperAdmin } = useCurrentPermissions();
  const canUpload = isSuperAdmin || canAction("attendance", "upload", "edit");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [checkingNames, setCheckingNames] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [compare, setCompare] = useState<{
    id: string;
    url: string;
    name: string;
    kind: "image" | "pdf" | "other";
  } | null>(null);
  const qk = attendanceCardQueryKey(unitId, periodStart, periodEnd);
  const q = useQuery({
    queryKey: qk,
    enabled: session && !!unitId && !!periodStart && !!periodEnd,
    queryFn: async () => {
      const { data, error } = await db
        .from("attendance_card_copies")
        .select("id,storage_path,file_name,sources,check_status,check_summary")
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
  const view = async (r: Row) => {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(r.storage_path, SIGN_TTL);
    if (error || !data) return toast.error("Could not open the attendance card");
    viewFile({ url: data.signedUrl, name: r.file_name, mime: mimeFor(r.storage_path) });
  };
  const openCompare = async (r: Row) => {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(r.storage_path, SIGN_TTL);
    if (error || !data) return toast.error("Could not open the attendance card");
    const mime = mimeFor(r.storage_path);
    setCompare({
      id: r.id,
      url: data.signedUrl,
      name: r.file_name,
      kind: mime.startsWith("image/") ? "image" : mime === "application/pdf" ? "pdf" : "other",
    });
  };
  /** Earlier uploads can be compared side by side too (their card order isn't saved). */
  const openCompareLegacy = async (r: {
    id: string;
    path: string;
    file_name: string;
    mime: string | null;
  }) => {
    const { data, error } = await supabase.storage
      .from(LEGACY_BUCKET)
      .createSignedUrl(r.path, SIGN_TTL);
    if (error || !data) return toast.error("Could not open the file");
    const mime = r.mime ?? mimeFor(r.path);
    setCompare({
      id: `legacy:${r.id}`,
      url: data.signedUrl,
      name: r.file_name,
      kind: mime.startsWith("image/") ? "image" : /pdf/i.test(mime) ? "pdf" : "other",
    });
  };
  /** Upload by hand: only the file is kept as the attendance card, no mark on the sheet changes. */
  const attach = async (files: File[], keepOld: boolean) => {
    if (uploadBlocked?.()) return;
    const tooBig = files.find((f) => !f.size || f.size > MAX_BYTES);
    if (tooBig) return void toast.error(`${tooBig.name} is ${tooBig.size ? "larger than 20 MB" : "empty"}`);
    setUploading(true);
    try {
      const when = new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
      await replaceAttendanceCard({ unitId, periodStart, periodEnd, files, label: `Uploaded ${when}`, keepOld });
      toast.success(keepOld ? "Attendance file added" : "Attendance file uploaded");
      setPicked(null);
      await qc.invalidateQueries({ queryKey: qk });
    } catch (e) {
      toast.error(errorText(e, "Could not upload the attendance file"));
    } finally {
      setUploading(false);
    }
  };
  const remove = async (r: Row) => {
    setRemovingId(r.id);
    try {
      const del = await db.from("attendance_card_copies").delete().eq("id", r.id).select("id");
      if (del.error) throw del.error;
      if (!del.data?.length) throw new Error("You don't have permission to remove this file");
      await removeUnusedCardFile(r.storage_path);
      toast.success("Attendance file removed");
      await qc.invalidateQueries({ queryKey: qk });
    } catch (e) {
      toast.error(errorText(e, "Could not remove the attendance file"));
    } finally {
      setRemovingId(null);
      setConfirmId(null);
    }
  };
  // Files from the retired "Uploaded sheets" store, shown only while a period has no card.
  const legacyQ = useQuery({
    queryKey: ["attendance-uploads-legacy", unitId, periodStart],
    enabled: session && !!unitId && !!periodStart && q.isSuccess && !(q.data ?? []).length,
    queryFn: async () => {
      const { data, error } = await db
        .from("attendance_uploads")
        .select("id,path,file_name,mime,created_at")
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as { id: string; path: string; file_name: string; mime: string | null }[];
    },
  });
  const removeLegacy = async (r: { id: string; path: string }) => {
    setRemovingId(r.id);
    try {
      const del = await db.from("attendance_uploads").delete().eq("id", r.id).select("id");
      if (del.error) throw del.error;
      if (!del.data?.length) throw new Error("You don't have permission to remove this file");
      await supabase.storage.from(LEGACY_BUCKET).remove([r.path]);
      toast.success("File removed");
      await qc.invalidateQueries({ queryKey: ["attendance-uploads-legacy", unitId, periodStart] });
    } catch (e) {
      toast.error(errorText(e, "Could not remove the file"));
    } finally {
      setRemovingId(null);
      setConfirmId(null);
    }
  };
  const viewLegacy = async (r: { path: string; file_name: string; mime: string | null }) => {
    const { data, error } = await supabase.storage
      .from(LEGACY_BUCKET)
      .createSignedUrl(r.path, SIGN_TTL);
    if (error || !data) return toast.error("Could not open the file");
    viewFile({ url: data.signedUrl, name: r.file_name, mime: r.mime ?? mimeFor(r.path) });
  };
  const rows = q.data ?? [];
  return (
    <div className="rounded-xl border border-border/60 bg-card p-2.5 print:hidden sm:p-3">
      <AttendanceCompareDialog
        open={!!compare}
        onOpenChange={(o) => !o && setCompare(null)}
        card={compare}
        sheet={compareSheet ?? null}
        title={compare?.name ?? ""}
        cardOrder={rows.find((x) => x.id === compare?.id)?.check_summary?.order ?? null}
        onSetCode={onSetCode}
        onSetEd={onSetEd}
        renderGrid={renderCompareGrid}
        onAddEmployee={onAddEmployee}
        sheetTotal={(() => {
          const cs = rows.find((x) => x.id === compare?.id)?.check_summary;
          return cs?.sheet_total ?? cs?.duties ?? null;
        })()}
        onSaveSheetTotal={
          canUpload && compare && !compare.id.startsWith("legacy:")
            ? async (total) => {
                const cur = rows.find((x) => x.id === compare.id)?.check_summary ?? {};
                const res = await db
                  .from("attendance_card_copies")
                  .update({ check_summary: { ...cur, sheet_total: total } })
                  .eq("id", compare.id)
                  .select("id");
                if (res.error || !res.data?.length) {
                  toast.error(res.error?.message ?? "You don't have permission to save the sheet total");
                  return;
                }
                await qc.invalidateQueries({ queryKey: qk });
              }
            : undefined
        }
        onSaveOrder={
          canUpload && compare && !compare.id.startsWith("legacy:")
            ? async (codes) => {
                const cur = rows.find((x) => x.id === compare.id)?.check_summary ?? {};
                const res = await db
                  .from("attendance_card_copies")
                  .update({ check_summary: { ...cur, order: codes } })
                  .eq("id", compare.id)
                  .select("id");
                if (res.error || !res.data?.length) {
                  toast.error(
                    res.error?.message ?? "You don't have permission to save the card order",
                  );
                  throw res.error ?? new Error("not saved");
                }
                toast.success("Card order saved");
                await qc.invalidateQueries({ queryKey: qk });
              }
            : undefined
        }
      />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <ClipboardList className="h-4 w-4 text-muted-foreground" />
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Attendance card
        </span>
        <span className="ml-auto" />
        {editable !== undefined && canUpload ? (
          <>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              aria-label="Attendance file"
              accept="image/*,application/pdf,.pdf,.xlsx,.xls,.xlsm,.csv"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                if (!files.length) return;
                // A file is already attached: ask whether the new one takes its place.
                if (rows.length) setPicked(files);
                else void attach(files, false);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!editable || uploading || !q.isSuccess}
              title={editable ? "Attach the attendance file by hand. The marks on the sheet do not change." : "The sheet is locked. Reopen it to upload a file."}
              onClick={() => fileInput.current?.click()}
            >
              <Upload className="mr-1.5 h-4 w-4" /> {uploading ? "Uploading…" : "Upload"}
            </Button>
          </>
        ) : null}
        {onCheckNames && (rows.length || (legacyQ.data ?? []).length) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={checkingNames}
            title="Compare the names on the attached sheet with the names in Radiant. Attendance is not changed."
            onClick={() => {
              setCheckingNames(true);
              void onCheckNames().finally(() => setCheckingNames(false));
            }}
          >
            <UserCheck className="mr-1.5 h-4 w-4" /> {checkingNames ? "Checking names…" : "Check names"}
          </Button>
        ) : null}
      </div>
      {picked ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-sm max-sm:basis-full" title={picked.map((f) => f.name).join(", ")}>
            {picked.length === 1 ? picked[0]!.name : `${picked.length} files`}
          </span>
          <Button type="button" size="sm" disabled={uploading || !editable} onClick={() => void attach(picked, false)}>
            Replace the old file
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={uploading || !editable} onClick={() => void attach(picked, true)}>
            Keep both
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={uploading} onClick={() => setPicked(null)}>
            Cancel
          </Button>
        </div>
      ) : null}
      {q.isLoading ? (
        <div className="text-sm text-muted-foreground">Loading…</div>
      ) : !rows.length ? (
        <div className="space-y-2">
          <span className="block text-sm text-muted-foreground">
            No attendance card for this period yet. Scan attendance fills the sheet and keeps the file here;
            Upload only attaches the file.
          </span>
          {(legacyQ.data ?? []).map((r) => (
            <div key={r.id} className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap">
              <button
                type="button"
                onClick={() => void viewLegacy(r)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-dashed border-border bg-background px-3 py-2.5 text-left hover:bg-muted max-sm:basis-full"
              >
                <FileImage className="h-5 w-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.file_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    Earlier upload
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
                  <Eye className="h-4 w-4" /> <span className="max-sm:sr-only">View attendance</span>
                </span>
              </button>
              {compareSheet ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-auto shrink-0 max-sm:h-10 max-sm:flex-1 max-sm:rounded-full"
                  onClick={() => void openCompareLegacy(r)}
                  title="Show this file and the entered attendance side by side"
                >
                  <Columns2 className="mr-1.5 h-4 w-4" /> Compare
                </Button>
              ) : null}
              {canUpload ? (
                <Button
                  type="button"
                  variant={confirmId === r.id ? "destructive" : "outline"}
                  size="sm"
                  className="h-auto shrink-0 max-sm:h-10 max-sm:flex-1 max-sm:rounded-full"
                  disabled={removingId === r.id}
                  onClick={() => (confirmId === r.id ? void removeLegacy(r) : setConfirmId(r.id))}
                  onBlur={() => setConfirmId((c) => (c === r.id ? null : c))}
                  aria-label={`Remove ${r.file_name}`}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  {removingId === r.id
                    ? "Removing…"
                    : confirmId === r.id
                      ? "Confirm remove"
                      : "Remove"}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap">
              <button
                type="button"
                onClick={() => void view(r)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-left hover:bg-muted max-sm:basis-full"
              >
                {r.check_status === "match" ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                ) : (
                  <ClipboardList className="h-5 w-5 shrink-0 text-primary" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.file_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {r.check_status === "match"
                      ? `Matches this sheet${r.check_summary?.people ? ` · ${r.check_summary.people} people` : ""}${r.check_summary?.duties != null ? ` · ${r.check_summary.duties} duties` : ""}`
                      : r.sources?.length
                        ? r.sources.map((s) => s.label).join(" · ")
                        : "Attendance card"}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
                  <Eye className="h-4 w-4" /> <span className="max-sm:sr-only">View attendance</span>
                </span>
              </button>
              {compareSheet ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-auto shrink-0 max-sm:h-10 max-sm:flex-1 max-sm:rounded-full"
                  onClick={() => void openCompare(r)}
                  title="Show this card and the entered attendance side by side"
                >
                  <Columns2 className="mr-1.5 h-4 w-4" /> Compare
                </Button>
              ) : null}
              {canUpload ? (
                <Button
                  type="button"
                  variant={confirmId === r.id ? "destructive" : "outline"}
                  size="sm"
                  className="h-auto shrink-0 max-sm:h-10 max-sm:flex-1 max-sm:rounded-full"
                  disabled={removingId === r.id}
                  onClick={() => (confirmId === r.id ? void remove(r) : setConfirmId(r.id))}
                  onBlur={() => setConfirmId((c) => (c === r.id ? null : c))}
                  aria-label={`Remove ${r.file_name}`}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  {removingId === r.id
                    ? "Removing…"
                    : confirmId === r.id
                      ? "Confirm remove"
                      : "Remove"}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <ClientReviewBadge unitId={unitId} periodStart={periodStart} periodEnd={periodEnd} />
      <AttendanceReviewNote unitId={unitId} periodStart={periodStart} periodEnd={periodEnd} />
    </div>
  );
}

/**
 * Read-only "Attendance card" panel for the invoice page: the client-signed attendance card for
 * this site and exact sheet period (or the older uploaded sheet when no card exists), so the
 * invoice can be checked without leaving the page. Same short-lived signed links and RLS as the sheet.
 */
export function InvoiceAttendanceCard({
  unitId,
  periodStart,
  periodEnd,
}: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
}) {
  const session = useHasSupabaseSession();
  const viewFile = useFileViewer();
  const enabled = session && !!unitId && !!periodStart && !!periodEnd;
  const q = useQuery({
    queryKey: attendanceCardQueryKey(unitId, periodStart, periodEnd),
    enabled,
    queryFn: async () => {
      const { data, error } = await db
        .from("attendance_card_copies")
        .select("id,storage_path,file_name,sources,check_status,check_summary")
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
  const legacyQ = useQuery({
    queryKey: ["attendance-uploads-legacy", unitId, periodStart],
    enabled: enabled && q.isSuccess && !(q.data ?? []).length,
    queryFn: async () => {
      const { data, error } = await db
        .from("attendance_uploads")
        .select("id,path,file_name,mime,created_at")
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as { id: string; path: string; file_name: string; mime: string | null }[];
    },
  });
  const files = (q.data ?? []).length
    ? (q.data ?? []).map((r) => ({ id: r.id, bucket: BUCKET, path: r.storage_path, name: r.file_name, mime: mimeFor(r.storage_path), people: r.check_summary?.people, duties: r.check_summary?.duties }))
    : (legacyQ.data ?? []).map((r) => ({ id: r.id, bucket: LEGACY_BUCKET, path: r.path, name: r.file_name, mime: r.mime ?? mimeFor(r.path), people: undefined, duties: undefined }));
  const open = async (f: (typeof files)[number]) => {
    const { data, error } = await supabase.storage.from(f.bucket).createSignedUrl(f.path, SIGN_TTL);
    if (error || !data) return toast.error("Could not open the attendance card");
    viewFile({ url: data.signedUrl, name: f.name, mime: f.mime });
  };
  const loading = !enabled || q.isLoading || (q.isSuccess && !(q.data ?? []).length && legacyQ.isLoading);
  return (
    <div className="h-full rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <ClipboardList className="h-4 w-4 text-emerald-600" />
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Attendance card</span>
      </div>
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading attendance card…</p>
      ) : files.length === 0 && (q.isError || legacyQ.isError) ? (
        <p className="rounded-lg border border-dashed border-border bg-background px-3 py-2.5 text-sm text-muted-foreground">
          The attendance card could not be read.{" "}
          <button type="button" className="font-medium text-accent" onClick={() => { void q.refetch(); void legacyQ.refetch(); }}>Try again</button>
        </p>
      ) : files.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-background px-3 py-2.5 text-sm text-muted-foreground">
          No attendance card is attached to this period yet.
        </p>
      ) : (
        <div className="space-y-2">
          {files.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => void open(f)}
              className="flex w-full items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-left hover:bg-muted"
            >
              <FileImage className="h-5 w-5 shrink-0 text-emerald-600" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{f.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  The client's attendance for this period
                  {f.people != null && f.duties != null ? ` · ${f.people} people, ${f.duties} duties` : ""}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white">
                <Eye className="h-4 w-4" /> <span className="max-sm:sr-only">View attendance</span>
              </span>
            </button>
          ))}
        </div>
      )}
      <ClientReviewBadge unitId={unitId} periodStart={periodStart} periodEnd={periodEnd} />
      <AttendanceReviewNote unitId={unitId} periodStart={periodStart} periodEnd={periodEnd} />
    </div>
  );
}
