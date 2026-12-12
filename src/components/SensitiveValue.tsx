import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Eye, EyeOff, Loader2, Lock, Pencil } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { logActivity } from "@/lib/activity-log";
import {
  maskSensitive,
  sensitiveAccessFor,
  SENSITIVE_FIELD_LABELS,
  SENSITIVE_GRANT_HOURS,
  type SensitiveAccessRow,
  type SensitiveField,
  type SensitiveKind,
} from "@/lib/sensitive";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const SENSITIVE_ACCESS_QK = ["sensitive-access"] as const;
const REHIDE_MS = 60_000;

/** Signed-in person's own candidate id (shared key with the rest of the app). */
function useMyCandidateId() {
  const hasSession = useHasSupabaseSession();
  return useQuery({
    queryKey: ["auth", "my-candidate-id"],
    enabled: hasSession,
    staleTime: 300_000,
    queryFn: async () => (await supabase.rpc("current_user_candidate_id")).data as string | null,
  });
}

/** Who may reveal what: Access Control switch + the caller's own access requests. */
export function useSensitiveAccess() {
  const { canExplicit, isLoading } = useCurrentPermissions();
  const hasSession = useHasSupabaseSession();
  const canViewSensitive = !isLoading && canExplicit("employees", "view_sensitive");
  const me = useMyCandidateId();
  const rowsQ = useQuery({
    queryKey: SENSITIVE_ACCESS_QK,
    enabled: hasSession && !canViewSensitive,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await db.rpc("my_sensitive_access");
      // Older databases (migration not applied yet) simply mean "no requests".
      if (error) return [] as SensitiveAccessRow[];
      return (data ?? []) as SensitiveAccessRow[];
    },
  });
  return { canViewSensitive, myId: me.data ?? null, rows: rowsQ.data ?? [] };
}

export type SensitiveSubject = { kind: SensitiveKind; id: string | null | undefined; name?: string | null };

type Props = {
  field: SensitiveField;
  /** The value as already loaded (only used to show the masked form). */
  value: unknown;
  /** Whose detail this is — needed for reveal / request access. Omit to show the mask only. */
  subject?: SensitiveSubject;
  /** A from/to value inside a change-of-details approval request. */
  approval?: { requestId: string; side: "from" | "to" };
  className?: string;
  /** Where the reveal happened (kept in the reveal log). */
  context?: string;
};

/**
 * One way to show a hidden detail everywhere: masked text + eye. The eye reveals through the
 * database (permission checked, every reveal logged) or, without permission, asks for access
 * through the approval engine. Revealed values hide again after a minute.
 */
export function SensitiveValue({ field, value, subject, approval, className, context }: Props) {
  const qc = useQueryClient();
  const { canViewSensitive, myId, rows } = useSensitiveAccess();
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const masked = maskSensitive(field, value);
  if (!masked) return <span className={cn("text-muted-foreground", className)}>—</span>;

  const subjectId = subject?.id ?? null;
  const access = sensitiveAccessFor({
    field,
    kind: subject?.kind ?? "employee",
    subjectId,
    isSelf: !!myId && !!subjectId && subject?.kind !== "recruit" && myId === subjectId,
    canViewSensitive,
    rows,
  });
  const canReveal = !!approval || !!subjectId;
  const label = SENSITIVE_FIELD_LABELS[field];

  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setShown(null);
  };

  const reveal = async () => {
    if (shown !== null) return hide();
    if (access.state === "pending") {
      toast.info(`Your request to see the ${label} is waiting for approval.`);
      return;
    }
    // Employee records: the database also lets a department head see their own department's details
    // (reveal_sensitive_value basis 'department_head'), so try it and fall back to "Request access" when refused.
    if (access.state !== "allowed" && (approval || !subjectId || subject?.kind === "recruit")) {
      setAsking(true);
      return;
    }
    setBusy(true);
    const { data, error } = approval
      ? await db.rpc("reveal_approval_change_value", { _request: approval.requestId, _field: field, _side: approval.side })
      : await db.rpc("reveal_sensitive_value", { _kind: subject?.kind ?? "employee", _id: subjectId, _field: field, _context: context ?? "" });
    setBusy(false);
    if (error) {
      if (error.code === "42501" && subjectId) {
        void qc.invalidateQueries({ queryKey: SENSITIVE_ACCESS_QK });
        setAsking(true);
        return;
      }
      toast.error(error.message);
      return;
    }
    setShown(typeof data === "string" && data ? data : "—");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(null), REHIDE_MS);
  };

  const title =
    shown !== null ? `Hide ${label}`
    : access.state === "allowed" ? `Show ${label} (logged)`
    : access.state === "pending" ? "Access requested — waiting for approval"
    : `Request access to see the ${label}`;

  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 align-middle", className)}>
      <span className="min-w-0 break-all font-mono tabular-nums" data-sensitive={shown !== null ? "shown" : "masked"}>
        {shown ?? masked}
      </span>
      {canReveal && (
        // A span, not a <button>: the eye must keep working inside read-only (disabled) fieldsets.
        <span
          role="button"
          tabIndex={0}
          data-no-confirm="true"
          className={cn(
            "inline-grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:bg-secondary hover:text-accent focus-visible:ring-2 focus-visible:ring-ring",
            busy && "pointer-events-none opacity-60",
          )}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); void reveal(); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); void reveal(); } }}
          aria-label={title}
          aria-disabled={busy || undefined}
          title={title}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
            : shown !== null ? <EyeOff className="h-3.5 w-3.5" />
            : access.state === "pending" ? <Clock className="h-3.5 w-3.5" />
            : access.state === "allowed" ? <Eye className="h-3.5 w-3.5" />
            : <Lock className="h-3.5 w-3.5" />}
        </span>
      )}
      {asking && subjectId && (
        <RequestSensitiveAccessDialog
          field={field}
          subject={{ kind: subject?.kind ?? "employee", id: subjectId, name: subject?.name }}
          lastRefusal={access.state === "rejected" ? access.note : undefined}
          onClose={() => setAsking(false)}
        />
      )}
    </span>
  );
}

/** "Request access": reason required → approval request (workflow employee_sensitive_view). */
export function RequestSensitiveAccessDialog({ field, subject, lastRefusal, onClose }: {
  field: SensitiveField;
  subject: { kind: SensitiveKind; id: string; name?: string | null };
  lastRefusal?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const label = SENSITIVE_FIELD_LABELS[field];
  const submit = async () => {
    if (reason.trim().length < 5) { toast.error("Please say why you need to see this"); return; }
    setBusy(true);
    const { data, error } = await db.rpc("request_sensitive_view", { _kind: subject.kind, _id: subject.id, _field: field, _reason: reason.trim() });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    void logActivity({ module: "Employees", action: "request_sensitive_view", entityType: subject.kind === "recruit" ? "rec_candidates" : "candidate",
      entityId: subject.id, entityLabel: subject.name ?? "", details: { field, request_id: data } });
    toast.success("Request sent. You'll get a notification when it is decided.");
    void qc.invalidateQueries({ queryKey: SENSITIVE_ACCESS_QK });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Request access · {label}</DialogTitle>
          <DialogDescription>
            {subject.name ? `${subject.name}'s ${label.toLowerCase()} is hidden. ` : `This ${label.toLowerCase()} is hidden. `}
            Your request goes to the approvers set in Workflow Manager. If approved, you can see it for {SENSITIVE_GRANT_HOURS} hours; every look is logged.
          </DialogDescription>
        </DialogHeader>
        {lastRefusal !== undefined && (
          <p className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">Your last request was refused{lastRefusal ? `: “${lastRefusal}”` : "."}</p>
        )}
        <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why do you need it? e.g. bank rejected the salary transfer, checking the account number" />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || reason.trim().length < 5} onClick={submit}>{busy ? "Sending…" : "Send request"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Edit-form input for a hidden detail: an existing value shows masked (with the eye) until the
 * user presses "Change" and types a new one, so opening a form never displays the number.
 */
export function SensitiveInput({ field, value, onChange, subject, inputProps, className }: {
  field: SensitiveField;
  value: string;
  onChange: (v: string) => void;
  subject?: SensitiveSubject;
  inputProps?: React.ComponentProps<typeof Input>;
  className?: string;
}) {
  const [initial] = useState(value);
  const hadValue = String(initial ?? "").trim() !== "";
  const [editing, setEditing] = useState(!String(value ?? "").trim());
  // Until the user types, the saved value stays untouched in the form (a blank box never erases it).
  const [touched, setTouched] = useState(false);
  if (!editing) {
    return (
      <div className={cn("flex h-9 min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-muted/30 px-3 text-sm", className)}>
        <SensitiveValue field={field} value={value} subject={subject} context="edit form" />
        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2 text-xs" data-no-confirm="true"
          onClick={() => setEditing(true)}>
          <Pencil className="h-3 w-3" /> Change
        </Button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Input
        {...inputProps}
        className={cn("min-w-0 flex-1", inputProps?.className)}
        placeholder={hadValue && !touched ? `New ${SENSITIVE_FIELD_LABELS[field].toLowerCase()}` : inputProps?.placeholder}
        value={hadValue && !touched ? "" : value ?? ""}
        onChange={(e) => { setTouched(true); onChange(e.target.value); }}
      />
      {hadValue && (
        <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-xs" data-no-confirm="true"
          onClick={() => { if (touched) onChange(String(initial ?? "")); setTouched(false); setEditing(false); }}>
          Keep old
        </Button>
      )}
    </div>
  );
}
