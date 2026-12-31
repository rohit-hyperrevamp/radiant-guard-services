import { PURPOSE_LABELS, type DocumentPurpose } from "@/lib/document-followup";
import { RechecksCard } from "@/components/employees/RechecksCard";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronRight, Clock, Download, FileClock, Send, Upload } from "lucide-react";
import { CardGeometry, RingDial } from "@/components/Gauge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { recDb as supabase } from "@/lib/recruitment";
import { SELF_DETAILS } from "@/lib/profile-completeness";
import { itemName, useMyDocuments } from "@/components/recruitment/useMyDocuments";
import { decodeLetter, letterPdf, downloadLetter } from "@/lib/employment-letters";
import { useDutyLanguage } from "@/lib/duty-language";
import { cn } from "@/lib/utils";

type Issued = { id: string; candidate_id: string; rendered_body: string; issued_at: string; blob: Blob | null };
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
export function MyDocumentFollowup({ variant = "tile", className, open: openFromPage, onOpenChange }: {
  variant?: "tile" | "banner" | "feature"; className?: string;
  /** The page may open the checklist itself (profile: signed letters). */
  open?: boolean; onOpenChange?: (open: boolean) => void;
} = {}) {
  const { session, pending, items, busy, upload, sendDetail: send } = useMyDocuments();
  const [values, setValues] = useState<Record<string, string>>({});
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openFromPage ?? ownOpen;
  const setOpen = (o: boolean) => { setOwnOpen(o); onOpenChange?.(o); };
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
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
  const { t, lang } = useDutyLanguage();
  if (!session) return null;

  const rows = pending.data ?? [];
  const fileState = new Map((items.data?.files ?? []).map((f) => [f.key, f]));
  const detailState = new Map((items.data?.details ?? []).map((d) => [d.key, d]));
  const recent = (iso: string | null) => !!iso && Date.now() - new Date(iso).getTime() < RECENT_DAYS * 86_400_000;
  // A detail already sent waits with HR: it is not something to send again.
  const withHr = new Set((items.data?.details ?? []).filter((d) => d.status === "submitted").map((d) => d.key));
  const toSend = (r: (typeof rows)[number]) => r.missing.length + r.missing_details.filter((k) => !withHr.has(k)).length;
  const missingKeys = new Set(rows.flatMap((r) => [...r.missing, ...r.missing_details.filter((k) => !withHr.has(k))]));
  const inReview = [...(items.data?.files ?? []), ...(items.data?.details ?? [])].filter((x) => x.status === "submitted" && !missingKeys.has(x.key));
  const verified = [...(items.data?.files ?? []), ...(items.data?.details ?? [])].filter((x) => x.status === "verified" && recent(x.reviewed_at));
  const nameOf = itemName;
  const recheckId = rows.find((r) => (r.purpose as string) === "recheck")?.id;

  if (pending.isLoading || items.isLoading) return null;
  if (!pending.error && rows.every((r) => r.missing.length + r.missing_details.length === 0) && inReview.length === 0 && verified.length === 0) return null;

  async function sendDetail(key: string) {
    if (await send(key, values[key] ?? "")) setValues((s) => ({ ...s, [key]: "" }));
  }

  const total = rows.reduce((n, r) => n + toSend(r), 0);
  const dueDates = rows.filter((r) => r.due && toSend(r) > 0).map((r) => r.due!).sort();
  const itemCount = total + inReview.length + verified.length;
  const pct = itemCount ? Math.round((verified.length / itemCount) * 100) : 100;
  const rejectedCount = [...fileState.values(), ...detailState.values()].filter((x) => x.status === "rejected" && missingKeys.has(x.key)).length;
  const subtitle = total > 0
    ? dueDates[0] ? t("toSendBy", { n: total, date: new Date(dueDates[0]).toLocaleDateString(`${lang}-IN`, { day: "numeric", month: "short" }) }) : t("toSend", { n: total })
    : inReview.length > 0 ? t("withHr") : t("allVerified");
  const chips = (
    <div className="flex flex-wrap gap-1.5">
      {rejectedCount > 0 && <Chip tone="again">{t("toRedo", { n: rejectedCount })}</Chip>}
      {total - rejectedCount > 0 && <Chip tone="need">{t("needed", { n: total - rejectedCount })}</Chip>}
      {inReview.length > 0 && <Chip tone="review">{t("nWithHr", { n: inReview.length })}</Chip>}
      {verified.length > 0 && <Chip tone="ok">{t("nVerified", { n: verified.length })}</Chip>}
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
          className={cn("group relative flex h-full min-h-[280px] w-full min-w-0 flex-col overflow-hidden rounded-[var(--r-card)] bg-card p-4 text-left transition-transform hover:-translate-y-0.5 sm:p-6", className)}>
          <CardGeometry />
          <div className="relative flex items-start gap-3">
            {icon}
            <div className="min-w-0 flex-1">
              <div className="font-display text-[15px] font-medium leading-tight text-foreground sm:text-base">{t("documentsAndDetails")}</div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</div>
            </div>
          </div>
          <div className="relative my-4 flex flex-1 items-center gap-4 sm:gap-5">
            <RingDial value={verified.length} max={Math.max(1, itemCount)} size={112} thickness={12} tone={total > 0 ? "warn" : "good"}
              display={`${pct}%`} valueClassName="text-[22px]" label={t("verified")} className="shrink-0" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="display-num text-[28px] leading-none text-foreground">
                {verified.length}<span className="text-base font-normal text-muted-foreground"> / {itemCount}</span>
              </div>
              <div className="text-xs text-muted-foreground">{t("verifiedByHr")}</div>
              {chips}
            </div>
          </div>
          <span className={cn("relative inline-flex w-full items-center justify-between gap-2 rounded-full py-1.5 pl-4 pr-1.5 text-sm font-medium",
            total > 0 ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground")}>
            {total > 0 ? t("sendNow", { n: total }) : t("viewChecklist")}
            <span className={cn("grid h-8 w-8 place-items-center rounded-full transition-transform group-hover:translate-x-0.5", total > 0 ? "bg-primary-foreground/20" : "bg-card")}>
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </span>
        </button>
      ) : variant === "banner" ? (
        <button type="button" onClick={() => setOpen(true)} aria-label="Open my documents and details"
          className="group flex w-full flex-col gap-3 rounded-[var(--r-card)] bg-card p-4 text-left ring-1 ring-transparent transition-colors hover:ring-primary/30 sm:flex-row sm:items-center sm:p-5">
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
          className="group flex h-full min-h-0 w-full flex-col justify-between gap-3 sm:min-h-[140px] rounded-[var(--r-card)] bg-card p-4 text-left ring-1 ring-transparent transition-colors hover:ring-primary/30 sm:p-5">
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

      {recheckId && <RechecksCard candidateId={recheckId} title="Why this is asked" />}
      {rows.map((row, index) => (
        <div key={`${row.purpose}-${index}`} className="space-y-2">
          {(row.missing.length > 0 || row.missing_details.length > 0) && (
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {PURPOSE_LABELS[row.purpose as DocumentPurpose] ?? row.purpose}{row.due ? ` · ${new Date(`${row.due.slice(0, 10)}T23:59:59`) < new Date() ? "late — was due" : "submit by"} ${new Date(row.due).toLocaleDateString("en-IN")}` : ""}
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
                  {/* A chosen file is sent at once: closing afterwards loses nothing. */}
                  <div className="flex flex-wrap gap-2" data-no-dirty>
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
      {/* A temporary guard has no profile page. */}
      {!rows.some((x) => x.purpose === "temporary") && <Button asChild variant="link" className="h-auto px-0"><Link to="/admin/profile" onClick={() => setOpen(false)}>Open my profile</Link></Button>}
    </section>
        </DialogContent>
      </Dialog>
    </>
  );
}
