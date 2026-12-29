import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmAction } from "@/components/ConfirmProvider";
import { errorText } from "@/lib/form-copy";
import { formatDate } from "@/lib/format";
import { accessState, addDays, fetchTemporaryAccess, MAX_TEMPORARY_DAYS, setTemporaryAccess, todayInIndia } from "@/lib/temporary-access";

/** A temporary guard's app days: how long they still run, add days, or stop the app now. Attendance and pay stay as they are. */
export function TemporaryAccessCard({ candidateId, mobile }: { candidateId: string; mobile: string }) {
  const qc = useQueryClient();
  const key = ["temporary-access", candidateId];
  const q = useQuery({ queryKey: key, queryFn: () => fetchTemporaryAccess(candidateId), retry: 1 });
  const [date, setDate] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!q.data) return null;
  const { access, canSet } = q.data;
  const today = todayInIndia();
  const { state, daysLeft } = accessState(access, today);
  if (state === "none" && !canSet) return null;
  const line = {
    none: "No app access. Give days to open the app for this guard.",
    stopped: `Stopped. Was open until ${formatDate(access?.ends_on)}.`,
    over: `Ended on ${formatDate(access?.ends_on)}.`,
    upcoming: `Opens on ${formatDate(access?.starts_on)}, last day ${formatDate(access?.ends_on)}.`,
    on: `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left. Last day ${formatDate(access?.ends_on)}.`,
  }[state];
  const open = state === "on" || state === "upcoming";
  const save = async (endsOn: string | null) => {
    if (!endsOn && !(await confirmAction({ title: "Stop the app now?", description: "The guard is logged out and cannot log in. Attendance and pay do not change.", confirmText: "Yes, stop it", cancelText: "Go back" }))) return;
    setBusy(true);
    try {
      await setTemporaryAccess(candidateId, endsOn);
      toast.success(endsOn ? `App open until ${formatDate(endsOn)}` : "App stopped for this guard");
      setEditing(false);
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(errorText(e, "Could not change the days"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-3">
        <CalendarClock className={open ? "h-5 w-5 text-emerald-600 dark:text-emerald-400" : "h-5 w-5 text-muted-foreground"} />
        <div className="min-w-0 flex-1 basis-48"><p className="text-sm font-semibold">Temporary guard app</p><p className="text-sm text-muted-foreground">{line}</p></div>
        {canSet && !editing && (
          <div className="flex gap-2">
            {/^\d{10}$/.test(mobile) ? <Button size="sm" variant="outline" data-no-confirm="true" onClick={() => { setDate(open ? access!.ends_on : addDays(today, 6)); setEditing(true); }}>{open ? "Change last day" : "Give days"}</Button>
              : <span className="text-xs text-muted-foreground">Add the mobile number first</span>}
            {open && <Button size="sm" variant="destructive" data-no-confirm="true" disabled={busy} onClick={() => void save(null)}>Stop app</Button>}
          </div>
        )}
      </div>
      {editing && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (date) void save(date); }}>
          <label className="grid gap-1 text-xs font-medium">New last day<Input type="date" className="h-11 w-44" value={date} min={today} max={addDays(today, MAX_TEMPORARY_DAYS)} onChange={(e) => setDate(e.target.value)} /></label>
          <Button type="submit" className="h-11" data-no-confirm="true" disabled={busy || !date}>{busy && <Loader2 className="animate-spin" />} Save</Button>
          <Button type="button" variant="ghost" className="h-11" onClick={() => setEditing(false)}>Cancel</Button>
        </form>
      )}
    </div>
  );
}
