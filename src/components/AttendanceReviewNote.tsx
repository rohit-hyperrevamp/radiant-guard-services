import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { logActivity } from "@/lib/activity-log";
import { errorText } from "@/lib/form-copy";

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const attendanceReviewNoteKey = (unitId: string, periodStart: string, periodEnd: string) =>
  ["attendance-review-note", unitId, periodStart, periodEnd] as const;

/**
 * Internal note on the period's attendance (attendance_sheets.attendance_review_note): why the portal
 * attendance differs from the client's card or real invoice, or what still needs checking. Shown under the
 * Attendance card on the attendance, payroll and invoice pages; never printed or billed.
 */
export function AttendanceReviewNote({
  unitId,
  periodStart,
  periodEnd,
}: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
}) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const { canAction, isSuperAdmin } = useCurrentPermissions();
  const canEdit =
    isSuperAdmin || canAction("attendance", "mark", "edit") || canAction("attendance", "upload", "edit");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const qk = attendanceReviewNoteKey(unitId, periodStart, periodEnd);
  const q = useQuery({
    queryKey: qk,
    enabled: session && !!unitId && !!periodStart && !!periodEnd,
    queryFn: async () => {
      const { data, error } = await db
        .from("attendance_sheets")
        .select("id, attendance_review_note")
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as { id: string; attendance_review_note: string | null } | null;
    },
  });
  const sheet = q.data;
  if (!sheet) return null;
  const note = sheet.attendance_review_note;

  const save = async (text: string) => {
    const value = text.trim() || null;
    setSaving(true);
    try {
      const res = await db
        .from("attendance_sheets")
        .update({ attendance_review_note: value, attendance_review_note_at: new Date().toISOString() })
        .eq("id", sheet.id)
        .select("id");
      if (res.error) throw res.error;
      if (!res.data?.length) throw new Error("You don't have permission to change this note");
      await logActivity({
        module: "Attendance",
        action: "update",
        entityType: "attendance_sheets",
        entityId: sheet.id,
        entityLabel: `${unitId} · ${periodStart} to ${periodEnd}`,
        details: { field: "Attendance note", note: value },
      });
      await qc.invalidateQueries({ queryKey: qk });
      setEditing(false);
      toast.success(value ? "Note saved" : "Note removed");
    } catch (e) {
      toast.error(errorText(e, "Could not save the note"));
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div className="mt-2 space-y-2 rounded-lg border-2 border-amber-500 bg-amber-50 p-2.5 dark:bg-amber-500/10">
        <label
          htmlFor={`attendance-review-note-${sheet.id}`}
          className="block text-xs font-bold uppercase tracking-wide text-amber-900 dark:text-amber-200"
        >
          Attendance note
        </label>
        <textarea
          id={`attendance-review-note-${sheet.id}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="e.g. Card total says 27 but the day marks count 26 — portal follows the day marks."
          className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-sm"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="h-8" disabled={saving} onClick={() => void save(draft)}>
            {saving ? "Saving…" : "Save note"}
          </Button>
          <Button size="sm" variant="ghost" className="h-8" disabled={saving} onClick={() => setEditing(false)}>
            Cancel
          </Button>
          {note ? (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto h-8 text-destructive"
              disabled={saving}
              onClick={() => void save("")}
            >
              Remove note
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  if (note) {
    return (
      <div
        role="note"
        className="mt-2 flex items-start gap-2 rounded-lg border-2 border-amber-500 bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
      >
        <div className="min-w-0 flex-1 whitespace-pre-wrap">
          <span className="mr-1 font-bold uppercase tracking-wide">Attendance note:</span>
          {note}
        </div>
        {canEdit ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 px-2 text-amber-900 dark:text-amber-200"
            onClick={() => {
              setDraft(note);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        ) : null}
      </div>
    );
  }
  return canEdit ? (
    <Button
      size="sm"
      variant="outline"
      className="mt-2 h-8"
      onClick={() => {
        setDraft("");
        setEditing(true);
      }}
    >
      Add note — attendance
    </Button>
  ) : null;
}
