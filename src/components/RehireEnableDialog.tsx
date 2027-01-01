import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { actOnRehireRequest, type RehireRequest } from "@/lib/workflows";
import { autoAttachFormVii } from "@/lib/company-documents";
import { errorText } from "@/lib/form-copy";

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

/** Last step of a rehire: shows what the new record will be, then makes it (new ID, old record untouched). */
export function RehireEnableDialog({
  request,
  notes,
  onClose,
  onDone,
}: {
  request: RehireRequest | null;
  notes?: string;
  onClose: () => void;
  onDone?: (employeeCode?: string) => void;
}) {
  const qc = useQueryClient();
  const candidateId = request?.previous_candidate_id || null;

  const prevQ = useQuery({
    queryKey: ["rehire-enable-prev", candidateId],
    enabled: !!candidateId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidates")
        .select("id,full_name,employee_code,candidate_code")
        .eq("id", candidateId!)
        .maybeSingle();
      if (error) throw error;
      return data as { employee_code: string | null; candidate_code: string | null; full_name: string | null } | null;
    },
  });

  const siteQ = useQuery({
    queryKey: ["rehire-enable-site", request?.id],
    enabled: !!request,
    queryFn: async () => {
      const boss = request!.reports_to_candidate_id ?? request!.requested_by_candidate_id;
      const [u, f] = await Promise.all([
        request!.unit_id ? supabase.from("units").select("name,code").eq("id", request!.unit_id).maybeSingle() : null,
        boss ? supabase.from("candidates").select("full_name,employee_code").eq("id", boss).maybeSingle() : null,
      ]);
      const s = u?.data as { name: string; code: string | null } | null | undefined;
      const o = f?.data as { full_name: string; employee_code: string | null } | null | undefined;
      return { site: s ? `${s.name}${s.code ? ` (${s.code})` : ""}` : "", officer: o ? `${o.full_name}${o.employee_code ? ` (${o.employee_code})` : ""}` : "" };
    },
  });

  const previousCode = (prevQ.data?.employee_code ?? "").trim();

  const mut = useMutation({
    mutationFn: async () => {
      if (!request) throw new Error("No rehire request selected.");
      return actOnRehireRequest({
        request,
        action: "approve",
        notes,
      });
    },
    onSuccess: (res) => {
      toast.success(
        res.employeeCode ? `Enabled · employee ID ${res.employeeCode}` : "Rehire enabled",
      );
      // Rehired employees get a fresh Form VII and ID card with their current ID, site and nominee data.
      if (res.candidateId) autoAttachFormVii(res.candidateId, { force: true });
      qc.invalidateQueries({ queryKey: ["rehire-pipeline"] });
      qc.invalidateQueries({ queryKey: ["candidates"] });
      qc.invalidateQueries({ queryKey: ["employee-rehire-links"] });
      onDone?.(res.employeeCode);
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not enable this rehire")),
  });

  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="z-[160] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Enable {request?.full_name || "employee"}</DialogTitle>
          <DialogDescription>
            They come back with a new employee ID.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid gap-2 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          {([
            ["Old employee ID", previousCode || "Not recorded"],
            ["New employee ID", "Given when you press Enable"],
            ["New client", siteQ.data?.site || "Not chosen"],
            ["Field officer", siteQ.data?.officer || "The person who asked"],
            ["New joining date", request?.joining_date ? fmt(request.joining_date) : "Today"],
          ] as const).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words text-right font-medium text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          A new record starts from the joining date. The old record keeps its ID, attendance, payslips and dues.
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </Button>
          <Button
            onClick={() => mut.mutate()}
            disabled={mut.isPending}
            className="bg-violet-600 text-white hover:bg-violet-700"
          >
            {mut.isPending ? "Enabling…" : "Enable with new ID"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
