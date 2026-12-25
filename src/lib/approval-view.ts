// Words and rules the Approvals page shares: one word per outcome ("Send back", never "Reject").

export const APPROVAL_STATUS_LABEL: Record<string, string> = {
  pending: "Waiting", approved: "Approved", rejected: "Sent back", cancelled: "Withdrawn",
};
export const approvalStatusLabel = (status: string) => APPROVAL_STATUS_LABEL[status] ?? status;

const EVENT_LABEL: Record<string, string> = { submitted: "Sent", nudged: "Reminded", rejected: "Sent back", cancelled: "Withdrawn", approved: "Approved" };
export const approvalEventLabel = (action: string) => EVENT_LABEL[action] ?? action.replace(/_/g, " ");

/** Line shown when someone opens a request that no longer needs a decision; null while it waits. */
export function alreadyDecidedLine(r: { status: string; decided_at: string | null }, by?: string | null): string | null {
  if (r.status === "pending") return null;
  const when = r.decided_at ? new Date(r.decided_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
  const what = r.status === "cancelled" ? "Withdrawn" : `Already decided: ${approvalStatusLabel(r.status).toLowerCase()}`;
  return [what, by ? `by ${by}` : null, when ? `on ${when}` : null].filter(Boolean).join(" ");
}

/** What pressing a waiting row does: requests decided on this page open here, the rest open their own page. */
export function opensHere(i: { kind: string; link: string }): boolean {
  return i.kind === "approval" && !i.link.startsWith("/admin/hr/joiners");
}
