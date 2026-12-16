import { useQuery } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { mimeFor } from "@/components/ContractCopySection";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { copiesForPeriod, proofForPeriod } from "@/lib/rate-attachments";

/**
 * The rate-structure files of one role for one rate period (owner 17-Dec): the client rate sheet(s) attached to the
 * contract for that period (contract_copies 'contract', by review month) plus the role's billing / salary proofs
 * attached in the role editor (contract_structure_proofs, by effective date). Older periods show their own files,
 * the current period the latest; "All files" lists everything. Read-only — attaching stays in the contract editor.
 */
const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const BUCKET = "contract-copies";

type Copy = { id: string; storage_path: string; file_name: string; review_period: string | null; created_at: string };
type Proof = { id: string; kind: string; file_path: string; file_name: string; effective_from: string | null; created_at: string };

const fmtDay = (d: string | null | undefined) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
const fmtMonth = (m: string | null) =>
  m && /^\d{4}-\d{2}$/.test(m) ? new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : "";

async function openPath(path: string, name: string) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return toast.error(error?.message ?? "Could not open the file");
  if (!openFileInViewer({ url: data.signedUrl, name, mime: mimeFor(path) })) window.open(data.signedUrl, "_blank", "noopener");
}

function FileLink({ path, name, note }: { path: string; name: string; note?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <button type="button" className="min-w-0 truncate text-xs font-medium text-primary hover:underline" title={name} onClick={() => void openPath(path, name)}>
        {name}
      </button>
      {note ? <span className="shrink-0 text-[10px] text-muted-foreground">{note}</span> : null}
    </div>
  );
}

export function useRateAttachmentFiles(contractId: string | null | undefined) {
  const session = useHasSupabaseSession();
  return useQuery({
    queryKey: ["rate-attachments", contractId ?? ""],
    enabled: session && !!contractId,
    staleTime: 60_000,
    queryFn: async () => {
      const [c, p] = await Promise.all([
        db.from("contract_copies").select("id,storage_path,file_name,review_period,created_at").eq("contract_id", contractId).eq("doc_kind", "contract").order("created_at", { ascending: false }),
        db.from("contract_structure_proofs").select("id,resource_id,kind,file_path,file_name,effective_from,created_at").eq("contract_id", contractId).order("created_at", { ascending: false }),
      ]);
      if (c.error) throw c.error;
      if (p.error) throw p.error;
      return { copies: (c.data ?? []) as Copy[], proofs: (p.data ?? []) as (Proof & { resource_id: string })[] };
    },
  });
}

export function RateAttachments({ contractId, resourceId, from, to, periodText }: {
  contractId: string | null | undefined; resourceId: string | null | undefined; from: string | null; to: string | null; periodText?: string;
}) {
  const q = useRateAttachmentFiles(contractId);
  if (!contractId) return null;
  if (q.isLoading) return <div className="text-xs text-muted-foreground">Loading attachments…</div>;
  const copies = q.data?.copies ?? [];
  const proofs = (q.data?.proofs ?? []).filter((p) => p.resource_id === resourceId);
  const sheets = copiesForPeriod(copies, from, to);
  const billing = proofForPeriod(proofs, "billing", to);
  const salary = proofForPeriod(proofs, "salary", to);
  const shown = new Set([...sheets.map((s) => s.id), billing?.id, salary?.id].filter(Boolean) as string[]);
  const others = [
    ...copies.filter((c) => !shown.has(c.id)).map((c) => ({ id: c.id, path: c.storage_path, name: c.file_name, note: c.review_period ? `rate sheet · ${fmtMonth(c.review_period)}` : `rate sheet · ${fmtDay(c.created_at)}` })),
    ...proofs.filter((p) => !shown.has(p.id)).map((p) => ({ id: p.id, path: p.file_path, name: p.file_name, note: `${p.kind === "billing" ? "billing" : "salary"} · ${p.effective_from ? `from ${fmtDay(p.effective_from)}` : fmtDay(p.created_at)}` })),
  ];
  return (
    <div className="space-y-3 rounded-[var(--r-inner)] border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm font-semibold">Rate structure attachments</div>
        {periodText ? <div className="text-[11px] text-muted-foreground">{periodText}</div> : null}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-blue-700 dark:text-blue-300">Billing — client rate sheet</div>
          {sheets.map((s) => <FileLink key={s.id} path={s.storage_path} name={s.file_name} note={s.review_period ? fmtMonth(s.review_period) : fmtDay(s.created_at)} />)}
          {billing ? <FileLink path={billing.file_path} name={billing.file_name} note={billing.effective_from ? `from ${fmtDay(billing.effective_from)}` : undefined} /> : null}
          {!sheets.length && !billing ? <div className="text-[11px] text-muted-foreground">No client rate sheet attached for this period</div> : null}
        </div>
        <div className="space-y-1">
          <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Salary — wage approval</div>
          {salary ? <FileLink path={salary.file_path} name={salary.file_name} note={salary.effective_from ? `from ${fmtDay(salary.effective_from)}` : undefined} />
            : <div className="text-[11px] text-muted-foreground">No wage approval attached for this period</div>}
        </div>
      </div>
      {others.length ? (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer">Other periods' files ({others.length})</summary>
          <div className="mt-1 space-y-1">{others.map((o) => <FileLink key={o.id} path={o.path} name={o.name} note={o.note} />)}</div>
        </details>
      ) : null}
    </div>
  );
}
