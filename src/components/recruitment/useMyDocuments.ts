import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { recDb as supabase } from "@/lib/recruitment";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { DETAIL_TYPES, DOCUMENT_TYPES } from "@/lib/document-followup";
import { uploadFollowupDocument, DOCUMENT_FOLLOWUP_QK } from "@/lib/document-followup-data";
import type { MyItems, MyPendingRow } from "@/lib/profile-completeness";
import { errorText } from "@/lib/form-copy";

export const itemName = (k: string) => DOCUMENT_TYPES[k] ?? DETAIL_TYPES[k] ?? k.replace(/_/g, " ");

/** The signed-in person's own checklist and the one way to send a file or a typed detail to HR. */
export function useMyDocuments() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useQuery({
    queryKey: ["my-document-followup"], enabled: session, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_document_followup");
      if (error) throw error;
      return (data ?? []) as MyPendingRow[];
    },
  });
  const items = useQuery({
    queryKey: ["my-document-items"], enabled: session, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_document_items");
      if (error) throw error;
      return (data ?? { files: [], details: [] }) as MyItems;
    },
  });
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["my-document-followup"] }),
    qc.invalidateQueries({ queryKey: ["my-document-items"] }),
    qc.invalidateQueries({ queryKey: ["document-evidence"] }),
    qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK }),
  ]);
  /** Resolves true when the file reached HR. */
  async function upload(personId: string, key: string, file: File, letterId?: string): Promise<boolean> {
    if (file.size > 10 * 1024 * 1024) { toast.error("Each file must be 10 MB or smaller"); return false; }
    setBusy(key);
    try {
      await uploadFollowupDocument(personId, undefined, key, file, letterId);
      await refresh();
      toast.success(`${itemName(key)} sent to HR for verification`);
      return true;
    } catch (e) {
      toast.error(errorText(e, "Upload failed"));
      return false;
    } finally { setBusy(null); }
  }
  /** Resolves true when the detail reached HR. */
  async function sendDetail(key: string, value: string): Promise<boolean> {
    const v = value.trim();
    if (!v) return false;
    setBusy(key);
    try {
      const { error } = await supabase.rpc("doc_submit_detail", { _field: key, _value: v });
      if (error) { toast.error(error.message); return false; }
      await refresh();
      toast.success(`${itemName(key)} sent to HR for verification`);
      return true;
    } catch (e) {
      toast.error(errorText(e, "Could not send it. Please try again."));
      return false;
    } finally { setBusy(null); }
  }
  return { session, pending, items, busy, upload, sendDetail };
}
