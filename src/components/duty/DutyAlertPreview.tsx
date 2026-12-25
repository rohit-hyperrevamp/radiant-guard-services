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
    duty_hours: 8, role: "Security Guard", unit_code: "CLI3296", unit_name: "Alfa Laval (Dapodi)", address: "Dapodi, Pune",
    person: "Ramesh Kumar", person_code: "40017", assigned_by_name: "Deepak Yadav", decline_reason: null, decline_note: null,
    created_at: today.toISOString(), responded_at: null, followed_up: false, candidate_id: "preview", unit_id: "preview", designation_id: null,
    note: "Cover for leave", home_unit_id: null, home_code: "CLI3539", home_name: "Poonawalla Fincorp - Shirpur", last_day: false,
  };
  if (accepted) return <DutyScreen duty={sample} mode="accepted" onClose={() => setAccepted(false)} />;
  return <DutyScreen duty={sample} mode="new" onAccept={() => setAccepted(true)} onDecline={() => {}} onLater={() => {}} />;
}
