import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Eye,
  Edit2,
  MoreHorizontal,
  FileText,
  FileSignature,
  Network,
  MapPin,
  Loader2,
  Hash,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { supabase } from "@/integrations/supabase/client";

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
  employeeCode,
  employeeName,
  canChangeId,
  onIdChanged,
}: {
  id: string;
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
  /** Current Employee ID; with `canChangeId` the menu offers "Change employee ID". */
  employeeCode?: string | null;
  employeeName?: string | null;
  canChangeId?: boolean;
  onIdChanged?: (newCode: string) => void;
}) {
  const [letters, setLetters] = useState<string | null>(null);
  const [idOpen, setIdOpen] = useState(false);
  return (
    <div className="flex flex-nowrap items-center justify-end gap-1.5">
      {canEdit && (
        <Switch
          checked={statusActive}
          disabled={statusDisabled}
          onCheckedChange={onStatus}
          title={statusLabel}
          aria-label={statusLabel}
        />
      )}
      <Button
        asChild
        variant="secondary"
        size="icon"
        title="View employee profile"
        aria-label="View employee profile"
      >
        <Link to="/admin/candidates/$id/details" params={{ id }} search={{ section: "basic" }}>
          <Eye />
        </Link>
      </Button>
      {canEdit && (
        <Button
          variant="outline"
          size="icon"
          title={editLocked ? "Inactive profile is read-only" : "Edit employee"}
          aria-label="Edit employee"
          disabled={editLocked || opening}
          onClick={onEdit}
        >
          {opening ? <Loader2 className="animate-spin" /> : <Edit2 />}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            title="More employee actions"
            aria-label="More employee actions"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {onEnableRehire && (
            <DropdownMenuItem onSelect={onEnableRehire}>Enable approved rehire</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setLetters("hiring")}>
            <FileText />
            Hiring letters
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setLetters("confirmation")}>
            <FileText />
            Confirmation letter
          </DropdownMenuItem>
          {hasExit && (
            <DropdownMenuItem asChild>
              <Link
                to="/admin/candidates/$id/details"
                params={{ id }}
                search={{ section: "offboarding" }}
              >
                <FileText />
                Offboarding documents
              </Link>
            </DropdownMenuItem>
          )}
          {onSites && (
            <DropdownMenuItem onSelect={onSites}>
              <MapPin />
              Client sites
            </DropdownMenuItem>
          )}
          {canChangeId && (
            <DropdownMenuItem onSelect={() => setIdOpen(true)}>
              <Hash />
              Change employee ID
            </DropdownMenuItem>
          )}
          {canEdit && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onPostings}>
                <Network />
                Billing type & postings
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onSign("nda")}>
                <FileSignature />
                Sign NDA
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onSign("appointment_letter")}>
                <FileSignature />
                Sign appointment letter
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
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
      {idOpen && (
        <ChangeEmployeeIdDialog
          candidateId={id}
          currentCode={employeeCode ?? ""}
          name={employeeName ?? ""}
          onClose={() => setIdOpen(false)}
          onChanged={(code) => {
            setIdOpen(false);
            onIdChanged?.(code);
          }}
        />
      )}
    </div>
  );
}

/** Change an employee's ID through the server-side check (permission, unique, format, audit log). */
function ChangeEmployeeIdDialog({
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
