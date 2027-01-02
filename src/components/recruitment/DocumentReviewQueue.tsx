import { ReadFailed } from "@/components/ReadFailed";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, EyeOff, FileCheck2, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { pollMs } from "@/lib/device-perf";
import { Button } from "@/components/ui/button";
import { FilePreview } from "@/components/FileViewer";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { recDb } from "@/lib/recruitment";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { DETAIL_TYPES, DOCUMENT_TYPES } from "@/lib/document-followup";
import { DOCUMENT_FOLLOWUP_QK, downloadFollowupDocument, keepVerifiedPicture } from "@/lib/document-followup-data";
import { PENDING_QK } from "@/components/PendingTracker";
import { errorText } from "@/lib/form-copy";
import { maskSensitive, sensitiveFieldOf } from "@/lib/sensitive";

type Item = {
  kind: "file" | "detail"; id: string; candidate_id: string; full_name: string; code: string | null;
  item_key: string; value: string | null; file_path: string | null; file_name: string | null; created_at: string;
};
const DOCUMENT_REVIEW_QK = ["document-review-items"] as const;

const label = (i: Item) => (i.kind === "file" ? DOCUMENT_TYPES[i.item_key] : DETAIL_TYPES[i.item_key]) ?? i.item_key.replace(/_/g, " ");
const ago = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h < 1 ? "just now" : h < 24 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`;
};

export function useDocumentReviewItems(enabled: boolean) {
  return useQuery({
    queryKey: DOCUMENT_REVIEW_QK,
    enabled,
    refetchInterval: () => pollMs(60_000),
    queryFn: async () => {
      const { data, error } = await (recDb as any).rpc("document_review_items");
      if (error) throw error;
      return (data ?? []) as Item[];
    },
  });
}

/**
 * Items employees sent from their phone, waiting for verification — one decision per document or detail.
 * Verify accepts it (details are written to the employee record); Reject needs a note the employee sees.
 * Shown only to people with Employees → Verify documents in Access Control.
 */
export function DocumentReviewQueue({ person = "" }: { /** Only this person's items (employee ID or name, from the hiring desk). */ person?: string }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Item | null>(null);
  const [preview, setPreview] = useState<{ url: string; name: string; image: boolean } | null>(null);
  const q = useDocumentReviewItems(session);
  const rows = (q.data ?? []).filter((i) => !person || i.code === person || i.full_name === person);
  if (q.error && !q.data) return <ReadFailed className="rounded-xl border border-border bg-card" what="The documents to verify" onRetry={() => void q.refetch()} />;
  if (!q.isLoading && rows.length === 0) return null;

  async function decide(i: Item, accept: boolean, note = "") {
    setBusy(i.id);
    const { error } = await (recDb as any).rpc("doc_review", { _kind: i.kind, _id: i.id, _accept: accept, _note: note });
    if (error) { setBusy(null); return toast.error(error.message); }
    let kept = true;
    if (accept && i.kind === "file") {
      try { kept = await keepVerifiedPicture(i.candidate_id, i.item_key, i.file_path); } catch (e) { console.error("Verified picture not put on the record", e); kept = false; }
    }
    setBusy(null);
    toast.success(accept ? `${label(i)} verified for ${i.full_name}` : `${label(i)} sent back to ${i.full_name}`);
    if (!kept) toast.warning(`${label(i)} is verified but could not be put on the employee record — add it in Edit`);
    setRejecting(null);
    void Promise.all([
      qc.invalidateQueries({ queryKey: DOCUMENT_REVIEW_QK }),
      qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK }),
      qc.invalidateQueries({ queryKey: PENDING_QK }),
    ]);
  }
  async function open(i: Item) {
    if (!i.file_path) return;
    try {
      const blob = await downloadFollowupDocument(i.file_path, i.file_name ?? "document");
      setPreview({ url: URL.createObjectURL(blob), name: `${i.full_name} · ${label(i)}`, image: blob.type.startsWith("image/") });
    } catch (e) {
      toast.error(errorText(e, "Could not open the file"));
    }
  }

  // Group by person so HR reviews one employee at a time.
  const people = new Map<string, Item[]>();
  for (const r of rows) people.set(r.candidate_id, [...(people.get(r.candidate_id) ?? []), r]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border/60 bg-card">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-3 text-sm font-semibold">
        <FileCheck2 className="h-4 w-4 text-accent" /> Waiting for verification
        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] text-accent">{rows.length}</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">Sent by employees from their phone</span>
      </div>
      {q.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : (
        <ul className="divide-y divide-border/60">
          {[...people.entries()].map(([pid, items]) => (
            <li key={pid} className="px-4 py-3">
              <div className="mb-2 text-sm font-semibold">{items[0].full_name}{items[0].code ? <span className="ml-2 font-mono text-xs text-muted-foreground">{items[0].code}</span> : null}</div>
              <div className="space-y-2">
                {items.map((i) => (
                  <div key={i.id} className="flex flex-col gap-2 rounded-xl bg-muted/40 px-3 py-2 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{label(i)}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {i.kind === "detail" ? <DetailValue item={i} /> : i.file_name} · {ago(i.created_at)}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {i.kind === "file" && <Button size="sm" variant="ghost" onClick={() => open(i)}><Eye className="mr-1 h-4 w-4" />View</Button>}
                      <Button size="sm" variant="outline" disabled={busy === i.id} onClick={() => setRejecting(i)}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
                      <Button size="sm" disabled={busy === i.id} onClick={() => decide(i, true)}>
                        {busy === i.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}Verify
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {rejecting && <RejectDialog item={rejecting} busy={busy === rejecting.id} onClose={() => setRejecting(null)} onReject={(note) => decide(rejecting, false, note)} />}
      <Dialog open={!!preview} onOpenChange={(o) => { if (!o && preview) { URL.revokeObjectURL(preview.url); setPreview(null); } }}>
        <DialogContent className="max-w-3xl sm:max-w-3xl">
          <DialogHeader><DialogTitle>{preview?.name}</DialogTitle></DialogHeader>
          {preview && <FilePreview file={{ url: preview.url, name: preview.name, mime: preview.image ? "image/*" : "application/pdf" }} areaClassName="h-[70vh] flex-none" />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Aadhaar, PAN, bank and similar numbers stay masked until the reviewer asks to see that one. */
function DetailValue({ item }: { item: Item }) {
  const [shown, setShown] = useState(false);
  const field = sensitiveFieldOf(item.item_key);
  if (!field) return <span className="font-mono text-foreground">{item.value}</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono text-foreground">{shown ? item.value : maskSensitive(field, item.value)}</span>
      <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={shown ? `Hide ${label(item)}` : `Show ${label(item)}`} onClick={() => setShown((v) => !v)}>
        {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

function RejectDialog({ item, busy, onClose, onReject }: { item: Item; busy: boolean; onClose: () => void; onReject: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject {label(item)}</DialogTitle>
          <DialogDescription>{item.full_name} sees this note on their dashboard and sends it again.</DialogDescription>
        </DialogHeader>
        <Textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Photo is blurred — upload a clear picture of the front side" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={busy || note.trim().length < 3} onClick={() => onReject(note.trim())}>Reject with note</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
