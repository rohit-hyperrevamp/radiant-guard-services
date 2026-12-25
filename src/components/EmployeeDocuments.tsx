import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, FileImage, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { openFileInViewer } from "@/components/FileViewer";
import { useSensitiveAccess } from "@/components/SensitiveValue";
import { DOCUMENT_TYPES } from "@/lib/document-followup";
import { employeeFiles, fileKind, isHiddenScan, type EmployeeFile } from "@/lib/employee-files";
import { recDb, REC_BUCKET } from "@/lib/recruitment";
import { cn } from "@/lib/utils";

type Receipt = { id: string; document_key: string; file_name: string; file_path: string; review_status: string | null };

/** Shows a stored file inside the app (zoom, rotate, PDF pages); a new tab only when no viewer is mounted. */
export function openEmployeeFile(label: string, url: string, kind: EmployeeFile["kind"]) {
  const mime = kind === "pdf" ? "application/pdf" : kind === "image" ? "image/jpeg" : null;
  if (!openFileInViewer({ url, name: label, mime })) window.open(url, "_blank", "noopener");
}

function Tile({ label, note, kind, src, blur, busy, onOpen }: {
  label: string; note?: string; kind: EmployeeFile["kind"]; src?: string; blur?: boolean; busy?: boolean; onOpen: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const Icon = kind === "image" ? FileImage : FileText;
  return (
    // A link-like div, not a <button>: it keeps working inside read-only (disabled) fieldsets.
    <div
      role="button" tabIndex={0} title={`Open ${label}`} aria-label={`Open ${label}`} data-no-confirm="true"
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      className="group min-w-0 cursor-pointer overflow-hidden rounded-xl border border-border/70 bg-card outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative grid h-28 place-items-center overflow-hidden bg-muted/50">
        {src && kind === "image" && !broken ? (
          <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)}
            className={cn("h-full w-full object-cover", blur && "scale-110 blur-md")} />
        ) : <Icon className="h-7 w-7 text-muted-foreground/70" />}
        {busy ? <span className="absolute inset-0 grid place-items-center bg-background/60"><Loader2 className="h-5 w-5 animate-spin" /></span> : null}
      </div>
      <div className="px-2.5 py-2">
        <div className="truncate text-xs font-medium" title={label}>{label}</div>
        <div className="truncate text-[11px] text-muted-foreground">{note ?? (kind === "pdf" ? "PDF" : kind === "image" ? "Picture" : "File")}</div>
      </div>
    </div>
  );
}

/** Every file uploaded for an employee, as pictures that open in the in-app viewer. */
export function EmployeeDocuments({ record, narrow }: {
  record: Record<string, unknown> & { id: string };
  /** Half-width column (own profile): fewer pictures per row, and nothing at all instead of an empty box. */
  narrow?: boolean;
}) {
  const { canViewSensitive } = useSensitiveAccess();
  const [busy, setBusy] = useState<string | null>(null);
  const files = employeeFiles(record);
  const receiptsQ = useQuery({
    queryKey: ["document-evidence", record.id, "files"],
    queryFn: async () => {
      const { data, error } = await recDb.from("employee_document_receipts")
        .select("id,document_key,file_name,file_path,review_status").eq("candidate_id", record.id).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Receipt[];
    },
  });
  const receipts = receiptsQ.data ?? [];
  const openReceipt = async (r: Receipt, label: string) => {
    setBusy(r.id);
    try {
      const { data, error } = await recDb.storage.from(REC_BUCKET).createSignedUrl(r.file_path, 300);
      if (error) throw error;
      openEmployeeFile(label, data.signedUrl, fileKind(r.file_path, r.file_name));
    } catch {
      toast.error("Could not open this document. Please try again.");
    } finally {
      setBusy(null);
    }
  };
  const total = files.length + receipts.length;
  if (narrow && total === 0 && !receiptsQ.isError) return null;
  return (
    <section>
      <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Documents</h3>
        <span className="text-xs text-muted-foreground">{total ? `${total} ${total === 1 ? "file" : "files"} · tap to open` : ""}</span>
      </div>
      {receiptsQ.isError ? <p className="mb-2 text-xs text-destructive">Some uploaded files could not be loaded. Close and open again.</p> : null}
      {total === 0 && !receiptsQ.isLoading ? (
        <p className="rounded-xl border border-dashed border-border py-6 text-center text-sm text-muted-foreground">No documents uploaded yet.</p>
      ) : (
        <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", narrow ? "md:grid-cols-4 lg:grid-cols-3 2xl:grid-cols-4" : "md:grid-cols-4 lg:grid-cols-6")}>
          {files.map((f) => (
            <Tile key={f.key} label={f.label} kind={f.kind} src={f.url} blur={f.hidden && !canViewSensitive}
              onOpen={() => openEmployeeFile(f.label, f.url, f.kind)} />
          ))}
          {receipts.map((r) => {
            const label = DOCUMENT_TYPES[r.document_key] ?? r.file_name;
            const note = r.review_status === "rejected" ? "Rejected" : r.review_status === "submitted" ? "Waiting for review" : "Received";
            return <Tile key={r.id} label={label} note={note} kind={fileKind(r.file_path, r.file_name)} blur={isHiddenScan(label)}
              busy={busy === r.id} onOpen={() => void openReceipt(r, label)} />;
          })}
        </div>
      )}
    </section>
  );
}
