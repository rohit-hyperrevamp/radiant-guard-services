// Decide whether a notification should navigate to its deep link on click,
// or open an in-place detail popup. Action-required / workflow notifications
// redirect; audit-style informational updates open the popup so the user can
// read the details without leaving their current context.

// Explicit full-type overrides (highest priority).
const REDIRECT_TYPES = new Set<string>([
  "candidate_pending_approval",
  "rehire_request_pending",
  "rehire_request_progress",
  "rehire_request_completed",
  "rehire_request_rejected",
  "candidate_issuance_pending",
  "candidate_approved",
  "candidate_rejected",
  "attendance_pending_approval",
  "attendance_approved",
  "attendance_rejected",
  // Hand-offs and reminders: straight to the sheet, or to the list when several sites are in one notice.
  "attendance_submitted",
  "payroll_pending",
  "invoice_pending",
  "payroll_ready",
  "payroll_pending_approval",
  // Interviews: tap opens the interview / candidate straight away.
  "interview_assigned",
  "interview_accepted",
  "interview_declined",
  "interview_unassigned",
  "interview_cancelled",
  "interview_result",
]);

// Action verbs (the part after the last `:` in the type) that indicate a
// workflow step requiring the user to go to the entity page.
const REDIRECT_ACTIONS = new Set<string>([
  "submit",
  "submit_for_approval",
  "approve",
  "reject",
  "reopen",
  "pending_approval",
  "offboard",
  "reactivate",
  "dispatch",
  "receive",
  "acknowledge",
  "acknowledge_otp",
  "sign",
  "post",
  "issue",
  "auto-expire",
  "auto_expire",
  "expire",
  "renew",
  "send_for_payroll",
  "send_for_invoice",
  "upload_attendance_excel",
  "upload_attendance_image_(ocr)",
  "clear_all_entries",
  "cancel",
  "close",
]);

export function shouldRedirect(type: string | null | undefined): boolean {
  if (!type) return false;
  const t = type.toLowerCase();
  if (REDIRECT_TYPES.has(t)) return true;
  if (t.startsWith("contract_expiry") || t.startsWith("attendance_due")) return true;
  // Transport notices always open the exact trip / expense / request.
  if (t.startsWith("vehicles_") || t.startsWith("driver_trip") || t.startsWith("driver_expense") || t.startsWith("driver_fastag")) return true;
  if (t === "client_query" || t === "new_site" || t.startsWith("task:") || t.startsWith("own_")) return true;
  if (t.startsWith("approval:")) return true;
  const action = t.includes(":") ? t.split(":").pop()! : t;
  return REDIRECT_ACTIONS.has(action);
}
