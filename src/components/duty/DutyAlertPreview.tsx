import { useState } from "react";
import { DutyScreen } from "@/components/duty/my-duties";
import type { DutyRow } from "@/lib/duty-assignments";

/** Review only (`?preview=duty`): the real duty screen with a sample duty — Accept / Decline save nothing. */
export function DutyAlertPreview() {
  const [accepted, setAccepted] = useState(false);
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const end = new Date(today.getTime() + 2 * 86_400_000);
  const sample: DutyRow = {
    id: "preview", status: accepted ? "accepted" : "pending", duty_date: iso(today), end_date: iso(end), shift: "general", start_time: "09:00",
    duty_hours: 8, role: "Security Guard", unit_code: "CLI0001", unit_name: "Sample Site (Gate 1)", address: "Sample Road, Pune",
    person: "Sample Guard", person_code: "00001", assigned_by_name: "Sample Officer", decline_reason: null, decline_note: null,
    created_at: today.toISOString(), responded_at: null, followed_up: false, candidate_id: "preview", unit_id: "preview", designation_id: null,
    note: "Cover for leave", home_unit_id: null, home_code: "CLI0002", home_name: "Sample Site (Gate 2)", last_day: false,
  };
  if (accepted) return <DutyScreen duty={sample} mode="accepted" onClose={() => setAccepted(false)} />;
  return <DutyScreen duty={sample} mode="new" onAccept={() => setAccepted(true)} onDecline={() => {}} onLater={() => {}} />;
}
