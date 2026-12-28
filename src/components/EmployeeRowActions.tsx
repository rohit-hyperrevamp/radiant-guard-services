import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Eye,
  Edit2,
  FileText,
  FileSignature,
  Network,
  MapPin,
  Loader2,
  LogOut, UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmploymentLetters } from "@/components/EmploymentLetters";
import { Switch } from "@/components/ui/switch";
import { RowActionsMenu } from "@/components/RegisterCard";
import { supabase } from "@/integrations/supabase/client";

/**
 * Employee row actions in the register style: the active switch (primary control), one
 * View button, and every other action in one "⋯" menu (edit, letters, exit checklist …).
 */
export function EmployeeRowActions({
  id,
  canEdit,
  editLocked,
  opening,
  hasExit,
  onEdit,
  onSites,
  onPostings,
  onSign,
  onStatus,
  statusLabel,
  statusActive,
  statusDisabled,
  onEnableRehire,
  onView,
  primary,
  onCancelExit,
  onCloseExit,
}: {
  id: string;
  /** The one thing waiting on this row, e.g. "Make regular". */
  primary?: { label: string; onClick: () => void };
  /** Read-only view (preferred). Without it the eye opens the full profile page, which is read-only until Edit. */
  onView?: () => void;
  canEdit: boolean;
  editLocked: boolean;
  opening: boolean;
  hasExit: boolean;
  onEdit: () => void;
  onSites?: () => void;
  onPostings: () => void;
  onSign: (kind: "nda" | "appointment_letter") => void;
  onStatus: () => void;
  statusLabel: string;
  statusActive: boolean;
  statusDisabled?: boolean;
  onEnableRehire?: () => void;
  /** Exit in progress, HR and Recruitment team only. */
  onCancelExit?: () => void;
  onCloseExit?: () => void;
}) {
  const [letters, setLetters] = useState<string | null>(null);
  const navigate = useNavigate();
  return (
    <div className="flex flex-nowrap items-center justify-end gap-1">
      {canEdit && (
        <Switch
          checked={statusActive}
          disabled={statusDisabled}
          onCheckedChange={onStatus}
          title={statusLabel}
          aria-label={statusLabel}
          className="mr-1"
        />
      )}
      {primary && (
        <Button type="button" size="sm" variant="outline" className="mr-1 h-8 rounded-full px-3 text-xs max-md:h-11" disabled={opening} onClick={primary.onClick}>
          {primary.label}
        </Button>
      )}
      {opening && (
        <Loader2
          className="h-4 w-4 animate-spin text-muted-foreground"
          aria-label="Opening editor"
        />
      )}
      {onView ? (
        <Button
          variant="ghost"
          size="icon"
          data-no-pill
          title="View employee"
          aria-label="View employee"
          onClick={onView}
          className="h-8 w-8 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <Eye className="h-4 w-4" />
        </Button>
      ) : (
        <Button
          asChild
          variant="ghost"
          size="icon"
          data-no-pill
          title="View employee profile"
          aria-label="View employee profile"
          className="h-8 w-8 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <Link to="/admin/candidates/$id/details" params={{ id }} search={{ section: "basic" }}>
            <Eye className="h-4 w-4" />
          </Link>
        </Button>
      )}
      <RowActionsMenu
        label="More employee actions"
        actions={[
          {
            label: editLocked ? "Edit (inactive profile is read-only)" : "Edit employee",
            icon: Edit2,
            onClick: onEdit,
            hidden: !canEdit,
            disabled: editLocked || opening,
          },
          {
            label: "Enable approved rehire",
            icon: UserCheck,
            onClick: () => onEnableRehire?.(),
            hidden: !onEnableRehire,
          },
          { label: "Cancel exit", icon: UserCheck, onClick: () => onCancelExit?.(), hidden: !onCancelExit },
          { label: "Close exit now (uniform not back)", icon: LogOut, onClick: () => onCloseExit?.(), hidden: !onCloseExit },
          { label: "Hiring letters", icon: FileText, onClick: () => setLetters("hiring") },
          {
            label: "Confirmation letter",
            icon: FileText,
            onClick: () => setLetters("confirmation"),
          },
          {
            label: "Offboarding documents",
            icon: FileText,
            hidden: !hasExit,
            onClick: () =>
              void navigate({
                to: "/admin/candidates/$id/details",
                params: { id },
                search: { section: "offboarding" },
              }),
          },
          { label: "Client sites", icon: MapPin, onClick: () => onSites?.(), hidden: !onSites },
          {
            label: "Billing type & postings",
            icon: Network,
            onClick: onPostings,
            hidden: !canEdit,
          },
          {
            label: "Sign NDA",
            icon: FileSignature,
            onClick: () => onSign("nda"),
            hidden: !canEdit,
          },
          {
            label: "Sign appointment letter",
            icon: FileSignature,
            onClick: () => onSign("appointment_letter"),
            hidden: !canEdit,
          },
        ]}
      />
      {letters && (
        <EmploymentLetters
          key={letters}
          candidateId={id}
          group={letters}
          initialOpen
          onClose={() => setLetters(null)}
          launcherHidden
        />
      )}
    </div>
  );
}

/** Change an employee's ID through the server-side check (permission, unique, format, audit log). */
export function ChangeEmployeeIdDialog({
  candidateId,
  currentCode,
  name,
  onClose,
  onChanged,
}: {
  candidateId: string;
  currentCode: string;
  name: string;
  onClose: () => void;
  onChanged: (code: string) => void;
}) {
  const [value, setValue] = useState(currentCode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = value.trim().toUpperCase();
  const unchanged = next === currentCode.trim().toUpperCase();
  const save = async () => {
    setError(null);
    if (!/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(next)) {
      setError("Use 1–20 letters, digits or hyphens.");
      return;
    }
    setSaving(true);
    try {
      const { data, error: rpcError } = await supabase.rpc(
        "change_employee_code" as never,
        { _candidate_id: candidateId, _new_code: next } as never,
      );
      if (rpcError) throw rpcError;
      const saved = String((data as unknown as string) ?? next);
      toast.success(`Employee ID changed to ${saved}`);
      onChanged(saved);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : ((e as { message?: string })?.message ?? "Could not change the employee ID"),
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !saving) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change employee ID</DialogTitle>
          <DialogDescription>
            {name ? `${name} · ` : ""}current ID {currentCode || "—"}. The new ID must not be used
            by anyone else. Past payslips keep the ID they were issued with.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !unchanged && !saving) void save();
            }}
            placeholder="New employee ID"
            aria-label="New employee ID"
            className="h-11 rounded-full tabular-nums"
            maxLength={20}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || unchanged || !next}>
            {saving ? (
              <>
                <Loader2 className="animate-spin" /> Saving…
              </>
            ) : (
              "Save ID"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
