import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Fact, FactGroup } from "@/components/RecordFacts";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { confirmAction } from "@/components/ConfirmProvider";
import { errorText } from "@/lib/form-copy";
import { agreementDateText } from "@/lib/client-agreements";

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any

export type ClientAgreementRow = {
  id: string;
  unit_id: string;
  client_name: string | null;
  agreement_status: string | null;
  document_type: string | null;
  inception_date: string | null;
  inception_text: string | null;
  valid_from: string | null;
  valid_from_text: string | null;
  valid_to: string | null;
  valid_to_text: string | null;
  remarks: string | null;
  file_name: string | null;
  source_link: string | null;
  source: string | null;
};

type Draft = {
  id?: string;
  inception_date: string; inception_text: string | null;
  valid_from: string; valid_from_text: string | null;
  valid_to: string; valid_to_text: string | null;
  document_type: string; agreement_status: string; remarks: string;
};

const blank: Draft = {
  inception_date: "", inception_text: null, valid_from: "", valid_from_text: null, valid_to: "", valid_to_text: null,
  document_type: "", agreement_status: "", remarks: "",
};

function toDraft(r: ClientAgreementRow): Draft {
  return {
    id: r.id,
    inception_date: r.inception_date ?? "", inception_text: r.inception_text,
    valid_from: r.valid_from ?? "", valid_from_text: r.valid_from_text,
    valid_to: r.valid_to ?? "", valid_to_text: r.valid_to_text,
    document_type: r.document_type ?? "", agreement_status: r.agreement_status ?? "", remarks: r.remarks ?? "",
  };
}

/** Shown value: the text as the legal team wrote it, else the date. */
function shown(text: string | null, date: string | null) {
  return text || (date ? agreementDateText(date) : "") || "—";
}

/**
 * Agreement details for a client site (client_agreements): inception date, agreement period, document type,
 * status and the legal team's remarks, kept apart from the contract's own start/end dates (payroll/invoice).
 * Read: Contracts view or Sales with Clients. Edit: whoever may upload the signed agreement.
 */
export function ClientAgreementDetails({ unitId, variant = "full" }: { unitId: string; variant?: "full" | "front" }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const { isSuperAdmin, can } = useCurrentPermissions();
  const canEditQ = useQuery({
    queryKey: ["can-upload-agreement"], enabled: session, staleTime: 5 * 60_000,
    queryFn: async () => Boolean((await db.rpc("current_user_can_upload_agreement")).data),
  });
  const canEdit = isSuperAdmin || !!canEditQ.data;
  const canDelete = isSuperAdmin || can("contracts", "delete");
  const q = useQuery({
    queryKey: ["client-agreements", unitId], enabled: session && !!unitId,
    queryFn: async () => {
      const { data, error } = await db.from("client_agreements")
        .select("id,unit_id,client_name,agreement_status,document_type,inception_date,inception_text,valid_from,valid_from_text,valid_to,valid_to_text,remarks,file_name,source_link,source")
        .eq("unit_id", unitId)
        .order("valid_to", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as ClientAgreementRow[];
    },
  });
  // The signed file itself is kept with the contract copies.
  const signedQ = useQuery({
    queryKey: ["client-agreement-file", unitId], enabled: session && !!unitId && variant === "front",
    queryFn: async () => {
      const { data, error } = await db.from("contract_copies").select("id,client_contracts!inner(unit_id)").eq("doc_kind", "agreement").eq("client_contracts.unit_id", unitId).limit(1);
      if (error) throw error;
      return !!data?.length;
    },
  });
  // Inception falls back to the client's onboarding date (units.onboarding_date, filled from Pages 17-Dec) when no
  // agreement record carries one.
  const unitQ = useQuery({
    queryKey: ["unit-onboarding-date", unitId], enabled: session && !!unitId && variant === "front", staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await db.from("units").select("onboarding_date").eq("id", unitId).maybeSingle();
      return (data?.onboarding_date as string | null | undefined) ?? null;
    },
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const payload = {
        inception_date: draft.inception_date || null,
        inception_text: draft.inception_date ? agreementDateText(draft.inception_date) : draft.inception_text,
        // Agreement start/end are the contract's start/end (one date pair, owner 15-Dec): set in Edit contract,
        // copied here by the database — never typed twice.
        document_type: draft.document_type.trim() || null,
        agreement_status: draft.agreement_status.trim() || null,
        remarks: draft.remarks.trim() || null,
      };
      const res = draft.id
        ? await db.from("client_agreements").update(payload).eq("id", draft.id)
        : await db.from("client_agreements").insert({ ...payload, unit_id: unitId, source: "Entered in Radiant" });
      if (res.error) throw res.error;
      toast.success("Agreement details saved");
      setDraft(null);
      await qc.invalidateQueries({ queryKey: ["client-agreements", unitId] });
    } catch (e) {
      toast.error(errorText(e, "Could not save the agreement details"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r: ClientAgreementRow) => {
    const ok = await confirmAction({
      title: "Delete these agreement details?",
      description: `${r.document_type ?? "Agreement"} ${shown(r.valid_from_text, r.valid_from)} → ${shown(r.valid_to_text, r.valid_to)} will be removed from this client. The signed copy (if any) stays.`,
      confirmText: "Delete", destructive: true,
    });
    if (!ok) return;
    const { error } = await db.from("client_agreements").delete().eq("id", r.id);
    if (error) return toast.error(errorText(error, "Could not delete"));
    toast.success("Deleted");
    await qc.invalidateQueries({ queryKey: ["client-agreements", unitId] });
  };

  const rows = q.data ?? [];
  const editor = draft ? (
    <div className="space-y-3 rounded-lg border border-primary/40 bg-muted/30 p-3">
      <p className="text-[11px] text-muted-foreground">Agreement start and end are the contract's start and end — change them in Edit contract.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {([
          ["Inception date", "inception_date", "inception_text"],
        ] as const).map(([label, k, t]) => (
          <label key={k} className="space-y-1 text-xs text-muted-foreground">
            {label}
            <Input type="date" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
            {!draft[k] && draft[t] ? <span className="block text-[11px]">As written: {draft[t]}</span> : null}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-muted-foreground">Document type
          <Input value={draft.document_type} placeholder="AGREEMENT / WO / SCHEDULE" onChange={(e) => setDraft({ ...draft, document_type: e.target.value })} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">Status
          <Input value={draft.agreement_status} placeholder="ACTIVE / CLOSED" onChange={(e) => setDraft({ ...draft, agreement_status: e.target.value })} />
        </label>
      </div>
      <label className="block space-y-1 text-xs text-muted-foreground">Remarks
        <Textarea rows={3} value={draft.remarks} onChange={(e) => setDraft({ ...draft, remarks: e.target.value })} />
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
        <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
      </div>
    </div>
  ) : null;

  if (variant === "front") {
    // Front page (owner 15-Dec): the latest agreement's inception date and period beside the contract, one line;
    // the pencil opens the same editor. Older agreement records still show in the contract editor.
    const r = rows[0];
    if (q.isLoading) return null;
    if (draft) return <div>{editor}</div>;
    return (
      <div className="space-y-2" data-agreement-front>
        <FactGroup
          title="Agreement"
          action={canEdit ? (
            r ? (
              <Button type="button" variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-xs" onClick={() => setDraft(toDraft(r))}>
                <Pencil className="mr-1 h-3.5 w-3.5" /> Edit details
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-xs" onClick={() => setDraft({ ...blank })}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add details
              </Button>
            )
          ) : null}
        >
          <Fact label="Inception">{r && (r.inception_text || r.inception_date) ? shown(r.inception_text, r.inception_date) : unitQ.data ? shown(null, unitQ.data) : ""}</Fact>
          <Fact label="Document">{r?.document_type ?? ""}</Fact>
          <Fact label="Agreement status">{r?.agreement_status ?? ""}</Fact>
          <Fact label="Signed copy">{r?.file_name || signedQ.data ? "Attached" : r && signedQ.isSuccess ? "Not attached" : ""}</Fact>
        </FactGroup>
        {r?.remarks ? <p className="whitespace-pre-line rounded-[var(--r-inner)] bg-muted/40 px-3 py-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">Remarks · </span>{r.remarks}</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {q.isLoading ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
      {!q.isLoading && rows.length === 0 && !draft ? (
        <p className="text-xs text-muted-foreground">No agreement details recorded yet.</p>
      ) : null}
      {rows.map((r) => (draft?.id === r.id ? <div key={r.id}>{editor}</div> : (
        <div key={r.id} className="rounded-lg border border-border p-3 text-sm" data-panel>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <CalendarClock className="h-4 w-4 text-primary" />
              <span className="font-medium">{r.document_type || "Agreement"}</span>
              {r.agreement_status ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">{r.agreement_status}</span> : null}
            </div>
            {canEdit || canDelete ? (
              <div className="flex gap-1">
                {canEdit ? <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => setDraft(toDraft(r))}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button> : null}
                {canDelete ? <Button type="button" variant="ghost" size="sm" className="h-7 px-2" aria-label="Delete" onClick={() => void remove(r)}><Trash2 className="h-3.5 w-3.5" /></Button> : null}
              </div>
            ) : null}
          </div>
          <dl className="mt-2 grid gap-2 sm:grid-cols-3">
            <div><dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Inception</dt><dd>{shown(r.inception_text, r.inception_date)}</dd></div>
            {r.id === rows[0]?.id ? (
              <div className="sm:col-span-2"><dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Period</dt><dd className="text-muted-foreground">Same as the contract's start and end</dd></div>
            ) : (
              <div className="sm:col-span-2"><dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Earlier agreement period</dt><dd>{shown(r.valid_from_text, r.valid_from)} → {shown(r.valid_to_text, r.valid_to)}</dd></div>
            )}
          </dl>
          {r.remarks ? (
            <div className="mt-2">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Remarks</div>
              <p className="whitespace-pre-line">{r.remarks}</p>
            </div>
          ) : null}
          {r.file_name || r.source_link || r.source ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {r.file_name ? <span>File: {r.file_name}</span> : null}
              {r.source_link ? (
                <a href={r.source_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                  Original in Google Drive <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
              {r.source ? <span>{r.source}</span> : null}
            </div>
          ) : null}
        </div>
      )))}
      {draft && !draft.id ? editor : null}
      {canEdit && !draft ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...blank })}>
          <Plus className="mr-1.5 h-4 w-4" /> Add agreement details
        </Button>
      ) : null}
    </div>
  );
}
