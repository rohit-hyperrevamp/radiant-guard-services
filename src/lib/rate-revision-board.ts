// Dashboard card "Rate revisions & arrears": one plain-words stage per open revision and who acts next.
export type BoardRevision = {
  id: string;
  status: "asked" | "drafting" | "sent" | "changes" | "accepted" | "submitted";
  contract_id: string;
  contract_code: string | null;
  unit_id: string;
  unit_code: string | null;
  unit_name: string;
  effective_from: string | null;
  reason: string;
  updated_at: string;
  created_at: string;
  mine: boolean;
  by: string | null;
  /** "changes" because leadership sent it back (not because the client asked). */
  sent_back?: boolean;
};
export type BoardArrears = {
  unit_id: string;
  unit_code: string | null;
  unit_name: string;
  client_pending: number;
  client_pending_count: number;
  client_next: number;
  invoices_unpaid: number;
  invoices_unpaid_total: number;
  staff_pending: number;
  staff_pending_people: number;
  staff_next: number;
};
export type Stage = { label: string; action: string; tone: "you" | "waiting" };

/** Stage label + button text; "you" when the viewer started it and the next step is theirs. */
export function revisionStage(status: BoardRevision["status"], mine: boolean, sentBack = false): Stage {
  const yours = (label: string, action: string): Stage => (mine ? { label, action, tone: "you" } : { label, action: "Open", tone: "waiting" });
  switch (status) {
    case "asked":
      return { label: "Waiting for leadership to allow", action: "Open", tone: "waiting" };
    case "drafting":
      return yours("Enter the revised rates", "Revise rates");
    case "sent":
      return yours("Waiting for the client's answer", "Client answered?");
    case "changes":
      return yours(sentBack ? "Leadership sent it back" : "Client asked for changes", "Make changes");
    case "accepted":
      return yours("Client accepted — send to leadership", "Send to leadership");
    case "submitted":
      return { label: "Leadership approving", action: "Open", tone: "waiting" };
  }
}
