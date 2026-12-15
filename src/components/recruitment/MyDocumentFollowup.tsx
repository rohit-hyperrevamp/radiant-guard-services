import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronRight, Clock, Download, FileClock, Send, Upload } from "lucide-react";
import { CardGeometry, RingDial } from "@/components/Gauge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { recDb as supabase } from "@/lib/recruitment";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { DOCUMENT_TYPES, DETAIL_TYPES } from "@/lib/document-followup";
import { decodeLetter, letterPdf, downloadLetter } from "@/lib/employment-letters";
import { uploadFollowupDocument, DOCUMENT_FOLLOWUP_QK } from "@/lib/document-followup-data";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";

type Issued = { id: string; candidate_id: string; rendered_body: string; issued_at: string; blob: Blob | null };
type Pending = { id: string; purpose: string; start_date: string | null; missing: string[]; missing_details: string[]; due: string | null };
type ItemState = { key: string; status: "submitted" | "verified" | "rejected"; note: string | null; created_at: string; reviewed_at: string | null; file_name?: string | null };
type MyItems = { files: ItemState[]; details: ItemState[] };

/** Details an employee may type from the phone (the rest are filled by HR). */
const SELF_DETAILS: Record<string, { type: string; placeholder: string; inputMode?: "numeric" | "tel" | "text" }> = {
  aadhaar_number: { type: "text", placeholder: "12-digit Aadhaar number", inputMode: "numeric" },
  pan_number: { type: "text", placeholder: "ABCDE1234F" },
  bank_account: { type: "text", placeholder: "Account number", inputMode: "numeric" },
  bank_ifsc: { type: "text", placeholder: "IFSC e.g. SBIN0001234" },
  bank_name: { type: "text", placeholder: "Bank name" },
  date_of_birth: { type: "date", placeholder: "" },
  present_address: { type: "text", placeholder: "House, street, city, PIN" },
  permanent_address: { type: "text", placeholder: "House, street, city, PIN" },
  emergency_contact: { type: "tel", placeholder: "10-digit mobile", inputMode: "tel" },
};
const RECENT_DAYS = 30;

function Chip({ tone, children }: { tone: "need" | "review" | "ok" | "again"; children: React.ReactNode }) {
  const cls = {
    need: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    review: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
    ok: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    again: "bg-destructive/10 text-destructive",
  }[tone];
  const Icon = { need: AlertCircle, review: Clock, ok: CheckCircle2, again: AlertCircle }[tone];
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", cls)}><Icon className="h-3 w-3" />{children}</span>;
}

/**
 * The signed-in employee's documents and details: what is still needed, what HR is reviewing, what is
 * verified, and what must be sent again (with HR's note). Files are uploaded and details typed right here,
 * from the phone; each item then waits for HR verification.
 */
/**
 * Variants: "feature" = the square-ish dashboard card (ring of verified items, status chips and a clear
 * call to action) placed below the operational cards; "tile" = compact card (profile); "banner" = one row.
 */
export function MyDocumentFollowup({ variant = "tile", className }: { variant?: "tile" | "banner" | "feature"; className?: string } = {}) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  const pending = useQuery({
    queryKey: ["my-document-followup"], enabled: session, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_document_followup");
      if (error) throw error;
      return (data ?? []) as Pending[];
    },
  });
  const items = useQuery({
    queryKey: ["my-document-items"], enabled: session, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("my_document_items");
      if (error) throw error;
      return (data ?? { files: [], details: [] }) as MyItems;
    },
  });
  const letters = useQuery({
    queryKey: ["my-issued-letters"], enabled: session,
    queryFn: async () => {
      const { data: id, error: idError } = await supabase.rpc("current_user_candidate_id");
      if (idError) throw idError;
      if (!id) return [];
      const { data, error } = await supabase.from("employee_signed_documents").select("id,candidate_id,rendered_body,issued_at")
        .eq("candidate_id", id).not("issued_at", "is", null).order("issued_at", { ascending: false });
      if (error) throw error;
      return Promise.all((data ?? []).map(async (row: Omit<Issued, "blob">) => {
        const copy = decodeLetter(row.rendered_body);
        return { ...row, blob: copy ? await letterPdf(copy) : null };
      }));
    },
  });
  if (!session) return null;

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["my-document-followup"] }),
    qc.invalidateQueries({ queryKey: ["my-document-items"] }),
    qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK }),
  ]);
  const rows = pending.data ?? [];
  const fileState = new Map((items.data?.files ?? []).map((f) => [f.key, f]));
  const detailState = new Map((items.data?.details ?? []).map((d) => [d.key, d]));
  const recent = (iso: string | null) => !!iso && Date.now() - new Date(iso).getTime() < RECENT_DAYS * 86_400_000;
  const missingKeys = new Set(rows.flatMap((r) => [...r.missing, ...r.missing_details]));
  const inReview = [...(items.data?.files ?? []), ...(items.data?.details ?? [])].filter((x) => x.status === "submitted" && !missingKeys.has(x.key));
  const verified = [...(items.data?.files ?? []), ...(items.data?.details ?? [])].filter((x) => x.status === "verified" && recent(x.reviewed_at));
  const nameOf = (k: string) => DOCUMENT_TYPES[k] ?? DETAIL_TYPES[k] ?? k.replace(/_/g, " ");

  if (pending.isLoading || items.isLoading) return null;
  if (!pending.error && rows.every((r) => r.missing.length + r.missing_details.length === 0) && inReview.length === 0 && verified.length === 0) return null;

  async function upload(rowId: string, key: string, file: File, letterId?: string) {
    if (file.size > 10 * 1024 * 1024) return toast.error("Each file must be 10 MB or smaller");
    setBusy(key);
    try {
      await uploadFollowupDocument(rowId, undefined, key, file, letterId);
      await refresh();
      toast.success(`${nameOf(key)} sent to HR for verification`);
    } catch (e) {
      toast.error(errorText(e, "Upload failed"));
    } finally { setBusy(null); }
  }
  async function sendDetail(key: string) {
    const v = (values[key] ?? "").trim();
    if (!v) return;
    setBusy(key);
    const { error } = await (supabase as any).rpc("doc_submit_detail", { _field: key, _value: v });
    setBusy(null);
    if (error) return toast.error(error.message);
    setValues((s) => ({ ...s, [key]: "" }));
    await refresh();
    toast.success(`${nameOf(key)} sent to HR for verification`);
  }

  const total = rows.reduce((n, r) => n + r.missing.length + r.missing_details.length, 0);
  const dueDates = rows.filter((r) => r.due && r.missing.length + r.missing_details.length > 0).map((r) => r.due!).sort();
  const itemCount = total + inReview.length + verified.length;
  const pct = itemCount ? Math.round((verified.length / itemCount) * 100) : 100;
  const rejectedCount = [...fileState.values(), ...detailState.values()].filter((x) => x.status === "rejected" && missingKeys.has(x.key)).length;
  const subtitle = total > 0
    ? `${total} to send${dueDates[0] ? ` · by ${new Date(dueDates[0]).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}`
    : inReview.length > 0 ? "With HR for verification" : "All verified";
  const chips = (
    <div className="flex flex-wrap gap-1.5">
      {rejectedCount > 0 && <Chip tone="again">{rejectedCount} to redo</Chip>}
      {total - rejectedCount > 0 && <Chip tone="need">{total - rejectedCount} needed</Chip>}
      {inReview.length > 0 && <Chip tone="review">{inReview.length} with HR</Chip>}
      {verified.length > 0 && <Chip tone="ok">{verified.length} verified</Chip>}
    </div>
  );
  const progress = (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
  const icon = (
    <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", total > 0 ? "bg-amber-500/15 text-amber-600 dark:text-amber-300" : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300")}>
      <FileClock className="h-5 w-5" />
    </span>
  );
  return (
    <>
      {variant === "feature" ? (
        <button type="button" onClick={() => setOpen(true)} aria-label="Open my documents and details"
          className={cn("group relative flex h-full min-h-[280px] w-full min-w-0 flex-col overflow-hidden rounded-[var(--r-card,22px)] bg-card p-4 text-left transition-transform hover:-translate-y-0.5 sm:p-6", className)}>
          <CardGeometry />
          <div className="relative flex items-start gap-3">
            {icon}
            <div className="min-w-0 flex-1">
              <div className="font-display text-[15px] font-medium leading-tight text-foreground sm:text-base">Your documents &amp; details</div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</div>
            </div>
          </div>
          <div className="relative my-4 flex flex-1 items-center gap-4 sm:gap-5">
            <RingDial value={verified.length} max={Math.max(1, itemCount)} size={112} thickness={12} tone={total > 0 ? "warn" : "good"}
              display={`${pct}%`} valueClassName="text-[22px]" label="verified" className="shrink-0" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="display-num text-[28px] leading-none text-foreground">
                {verified.length}<span className="text-base font-normal text-muted-foreground"> / {itemCount}</span>
              </div>
              <div className="text-xs text-muted-foreground">items verified by HR</div>
              {chips}
            </div>
          </div>
          <span className={cn("relative inline-flex w-full items-center justify-between gap-2 rounded-full py-1.5 pl-4 pr-1.5 text-sm font-medium",
            total > 0 ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground")}>
            {total > 0 ? `Send ${total} item${total === 1 ? "" : "s"} now` : "View checklist"}
            <span className={cn("grid h-8 w-8 place-items-center rounded-full transition-transform group-hover:translate-x-0.5", total > 0 ? "bg-primary-foreground/20" : "bg-card")}>
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </span>
        </button>
      ) : variant === "banner" ? (
        <button type="button" onClick={() => setOpen(true)} aria-label="Open my documents and details"
          className="group flex w-full flex-col gap-3 rounded-[var(--r-card,22px)] bg-card p-4 text-left ring-1 ring-transparent transition-colors hover:ring-primary/30 sm:flex-row sm:items-center sm:p-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {icon}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">Your documents & details</div>
              <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
            </div>
          </div>
          <div className="flex items-center gap-3 sm:w-[46%]">
            <div className="min-w-0 flex-1 space-y-2">{chips}{progress}</div>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </div>
        </button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} aria-label="Open my documents and details"
          className="group flex h-full min-h-0 w-full flex-col justify-between gap-3 sm:min-h-[140px] rounded-[var(--r-card,22px)] bg-card p-4 text-left ring-1 ring-transparent transition-colors hover:ring-primary/30 sm:p-5">
          <div className="flex items-start gap-3">
            {icon}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-foreground">Documents & details</div>
              <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="space-y-2">{chips}{progress}</div>
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Your documents & details</DialogTitle>
            <DialogDescription>Upload a photo or PDF, or type the detail. HR checks each item; anything sent back shows HR's note.</DialogDescription>
          </DialogHeader>
    <section className="space-y-3" aria-label="My documents and details">
      {pending.error && <p className="text-sm text-destructive">Your checklist could not be loaded.</p>}

      {rows.map((row, index) => (
        <div key={`${row.purpose}-${index}`} className="space-y-2">
          {(row.missing.length > 0 || row.missing_details.length > 0) && (
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {row.purpose}{row.due ? ` · submit by ${new Date(row.due).toLocaleDateString("en-IN")}` : ""}
            </p>
          )}
          {row.missing_details.map((key) => {
            const st = detailState.get(key);
            const self = SELF_DETAILS[key];
            const waiting = st?.status === "submitted";
            return (
              <div key={`d-${key}`} className="space-y-1.5 rounded-xl bg-muted/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{nameOf(key)}</span>
                  {waiting ? <Chip tone="review">With HR for verification</Chip> : st?.status === "rejected" ? <Chip tone="again">Send again</Chip> : <Chip tone="need">Needed</Chip>}
                </div>
                {st?.status === "rejected" && st.note && <p className="text-xs text-destructive">HR: {st.note}</p>}
                {!waiting && (self ? (
                  <div className="flex gap-2">
                    <Input type={self.type} inputMode={self.inputMode} placeholder={self.placeholder} value={values[key] ?? ""}
                      onChange={(e) => setValues((s) => ({ ...s, [key]: e.target.value }))} className="h-10" />
                    <Button size="sm" className="h-10" disabled={busy !== null || !(values[key] ?? "").trim()} onClick={() => sendDetail(key)}>
                      <Send className="mr-1 h-4 w-4" />Send
                    </Button>
                  </div>
                ) : <p className="text-xs text-muted-foreground">Share this with your HR team.</p>)}
              </div>
            );
          })}
          {row.missing.map((key) => {
            const st = fileState.get(key);
            const issued = key.startsWith("signed_")
              ? letters.data?.filter((l) => decodeLetter(l.rendered_body)?.kind === key.replace("signed_", "") && (!row.start_date || new Date(l.issued_at).getTime() === new Date(row.start_date).getTime())) ?? []
              : [null];
            return issued.map((letter) => {
              const ref = `${key}-${letter?.id ?? index}`;
              return (
                <div key={ref} className="space-y-1.5 rounded-xl bg-muted/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{nameOf(key)}{letter?.issued_at ? ` · ${new Date(letter.issued_at).toLocaleDateString("en-IN")}` : ""}</span>
                    {st?.status === "rejected" ? <Chip tone="again">Upload again</Chip> : <Chip tone="need">Needed</Chip>}
                  </div>
                  {st?.status === "rejected" && st.note && <p className="text-xs text-destructive">HR: {st.note}</p>}
                  <div className="flex flex-wrap gap-2">
                    {letter && (
                      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => { const copy = decodeLetter(letter.rendered_body); if (copy && letter.blob) downloadLetter(letter.blob, `${copy.kind}.pdf`); }}>
                        <Download className="mr-1 h-4 w-4" />Download letter
                      </Button>
                    )}
                    <Button size="sm" disabled={busy !== null} onClick={() => refs.current[ref]?.click()}>
                      <Upload className="mr-1 h-4 w-4" />{busy === key ? "Sending…" : letter ? "Upload signed copy" : "Upload or take photo"}
                    </Button>
                    <input type="file" className="hidden" accept=".pdf,image/*"
                      ref={(node) => { refs.current[ref] = node; }}
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(row.id, key, f, letter?.id); }} />
                  </div>
                </div>
              );
            });
          })}
        </div>
      ))}

      {inReview.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">With HR for verification</p>
          {inReview.map((x) => (
            <div key={`r-${x.key}`} className="flex items-center justify-between gap-2 text-sm">
              <span>{nameOf(x.key)}</span><Chip tone="review">Under review</Chip>
            </div>
          ))}
        </div>
      )}
      {verified.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Verified</p>
          {verified.map((x) => (
            <div key={`v-${x.key}`} className="flex items-center justify-between gap-2 text-sm">
              <span>{nameOf(x.key)}</span><Chip tone="ok">Verified</Chip>
            </div>
          ))}
        </div>
      )}
      {letters.error && <p className="text-sm text-destructive">Issued letters could not be loaded.</p>}
      <Button asChild variant="link" className="h-auto px-0"><Link to="/admin/profile" onClick={() => setOpen(false)}>Open my profile</Link></Button>
    </section>
        </DialogContent>
      </Dialog>
    </>
  );
}
