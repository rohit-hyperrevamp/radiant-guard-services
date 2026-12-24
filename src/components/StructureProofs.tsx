import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Loader2, Paperclip, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

/**
 * Proof attached to a contract role's billing structure (client rate sheet / annexure)
 * or salary structure (wage approval / appointment terms). Files live in the private
 * contract-copies bucket under structure-proofs/<contract>/<resource>/<kind>/ and open
 * through 5-minute signed links in the in-app viewer.
 */
export type StructureProofKind = "billing" | "salary";

type ProofRow = {
  id: string;
  kind: StructureProofKind;
  file_path: string;
  file_name: string;
  effective_from: string | null;
  created_at: string;
};

const fmtDay = (d: string | null) =>
  d
    ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";

export function useStructureProofs(resourceId: string | null | undefined) {
  return useQuery({
    queryKey: ["contract_structure_proofs", resourceId ?? ""],
    enabled: !!resourceId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contract_structure_proofs" as never)
        .select("id, kind, file_path, file_name, effective_from, created_at")
        .eq("resource_id" as never, resourceId as never)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as ProofRow[];
    },
  });
}

export async function openStructureProof(p: { file_path: string; file_name: string }) {
  const { data, error } = await supabase.storage
    .from("contract-copies")
    .createSignedUrl(p.file_path, 300);
  if (error || !data?.signedUrl) return toast.error(error?.message ?? "Could not open the proof");
  if (!openFileInViewer({ url: data.signedUrl, name: p.file_name }))
    window.open(data.signedUrl, "_blank", "noopener");
}

export function StructureProofs({
  resourceId,
  kind,
  canEdit,
  compact = false,
}: {
  resourceId: string | null | undefined;
  kind: StructureProofKind;
  canEdit: boolean;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const proofs = useStructureProofs(resourceId);
  const mine = (proofs.data ?? []).filter((p) => p.kind === kind);
  const latest = mine[0];
  const [busy, setBusy] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const label = kind === "billing" ? "Client rate sheet" : "Wage approval";

  if (!resourceId) {
    return (
      <span className="text-[11px] text-muted-foreground">
        Save the designation first to attach the {label.toLowerCase()}.
      </span>
    );
  }

  async function upload(file: File) {
    setBusy(true);
    try {
      const { data: res, error: rErr } = await supabase
        .from("contract_resources")
        .select("contract_id")
        .eq("id", resourceId as string)
        .maybeSingle();
      if (rErr || !res) throw rErr ?? new Error("Designation not found");
      const contractId = String((res as { contract_id: string }).contract_id);
      const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80);
      const path = `structure-proofs/${contractId}/${resourceId}/${kind}/${Date.now()}-${safe}`;
      const up = await supabase.storage
        .from("contract-copies")
        .upload(path, file, { upsert: false });
      if (up.error) throw up.error;
      const { error } = await supabase.from("contract_structure_proofs" as never).insert({
        contract_id: contractId,
        resource_id: resourceId,
        kind,
        file_path: path,
        file_name: file.name.slice(0, 200),
        effective_from: effectiveFrom || null,
      } as never);
      if (error) {
        await supabase.storage.from("contract-copies").remove([path]);
        throw error;
      }
      setEffectiveFrom("");
      toast.success(`${label} attached`);
      await qc.invalidateQueries({ queryKey: ["contract_structure_proofs", resourceId] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(p: ProofRow) {
    setBusy(true);
    const { error } = await supabase
      .from("contract_structure_proofs" as never)
      .delete()
      .eq("id" as never, p.id as never);
    if (!error) await supabase.storage.from("contract-copies").remove([p.file_path]);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Proof removed");
    await qc.invalidateQueries({ queryKey: ["contract_structure_proofs", resourceId] });
  }

  return (
    <div className="space-y-1.5 text-left">
      {latest ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <button
            type="button"
            className="min-w-0 truncate text-xs font-medium text-primary hover:underline"
            title={latest.file_name}
            onClick={() => void openStructureProof(latest)}
          >
            {latest.file_name}
          </button>
          {latest.effective_from ? (
            <span className="shrink-0 text-[10px] text-muted-foreground">
              from {fmtDay(latest.effective_from)}
            </span>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 w-6 shrink-0 p-0"
            aria-label={`View ${label}`}
            onClick={() => void openStructureProof(latest)}
          >
            <Eye className="h-3.5 w-3.5" />
          </Button>
          {canEdit ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-destructive"
              aria-label={`Remove ${label}`}
              disabled={busy}
              onClick={() => void remove(latest)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          ) : null}
        </div>
      ) : (
        <span className="text-[11px] text-muted-foreground">No {label.toLowerCase()} attached</span>
      )}
      {mine.length > 1 && !compact ? (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer">Earlier proofs ({mine.length - 1})</summary>
          <ul className="mt-1 space-y-0.5">
            {mine.slice(1).map((p) => (
              <li key={p.id} className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="truncate text-primary hover:underline"
                  onClick={() => void openStructureProof(p)}
                >
                  {p.file_name}
                </button>
                <span>
                  {p.effective_from ? `from ${fmtDay(p.effective_from)}` : fmtDay(p.created_at)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {canEdit ? (
        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            value={effectiveFrom}
            onChange={(e) => setEffectiveFrom(e.target.value)}
            className="h-7 w-[8.5rem] px-2 text-[11px]"
            aria-label={`${label} applies from`}
            title="Applies from (optional)"
          />
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.doc,.docx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-[11px]"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {busy ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Paperclip className="mr-1 h-3 w-3" />
            )}
            {latest ? "Replace" : "Attach"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
