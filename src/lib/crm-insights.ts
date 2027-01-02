// Pure sales rules shared by the deal page, the sales dashboard and the main-dashboard cards:
// the one next step for a deal, what makes a lead "stale", and per-rep performance.
// No data access here (tested in crm-insights.test.ts).

export type StageLike = { key: string; is_won: boolean; is_lost: boolean; sort_order: number };
export type LeadLike = {
  id: string;
  stage_key: string;
  owner_id: string | null;
  created_by_candidate: string | null;
  created_at: string;
  last_activity_at: string | null;
  next_follow_up_at: string | null;
  won_at: string | null;
  lost_at: string | null;
  estimated_monthly_value: number;
};
export type QuoteLike = {
  id: string;
  lead_id: string;
  version: number;
  status: "draft" | "sent" | "changes" | "signed" | "rejected";
  sent_at: string | null;
  client_response_at: string | null;
  updated_at: string;
};
export type DraftLike = { quote_id: string | null; approval_status: string; lines: { has_rate_card: boolean }[]; setup_missing?: string[]; unit_code?: string | null; start_date?: string | null; payroll_window_id?: string | null };
export type ApprovalLike = { status: string; can_decide: boolean; created_at: string; decision_note?: string } | null;
export type ActivityLike = { lead_id: string; activity_type: string; actor_id: string | null; created_at: string };

const DAY = 86_400_000;

/** Newest proposal version that is still in play (replaced versions ignored). */
export function currentQuote<Q extends QuoteLike>(quotes: Q[]): Q | null {
  return [...quotes].filter((q) => q.status !== "rejected").sort((a, b) => b.version - a.version)[0] ?? null;
}

export type NextAction =
  | "review" | "proposal" | "send" | "response" | "draft" | "finish" | "submit" | "decide" | "wait" | "reopen" | "none";
export type NextStep = { action: NextAction; title: string; hint: string; tone: "act" | "wait" | "done" | "bad" };

const finish = (left: string[], then: string): NextStep => ({
  action: "finish", title: "Fill the client details", tone: "act",
  hint: `${left.length} still needed: ${left.slice(0, 6).map((x) => (x === "GSTIN" ? "GSTIN (or tick “no GST number”)" : x)).join(", ")}${left.length > 6 ? ` and ${left.length - 6} more` : ""}. ${then}`,
});

/** The six steps every prospect goes through, in order. */
export const JOURNEY = ["Client added", "Interested", "Contract and rates", "Sent to client", "Client approved", "Leadership approved"] as const;

/** Which journey step the deal is on (0-5), 6 when all are done, null when it is closed as lost. */
export function journeyAt(step: NextStep): number | null {
  if (step.tone === "done") return JOURNEY.length;
  if (step.title === "Rate card needed") return 2;
  return ({ draft: 0, review: 1, proposal: 2, send: 3, response: 4, finish: 5, submit: 5, wait: 5, decide: 5, none: 6, reopen: null } as const)[step.action];
}

/** The single next thing to do on a deal, in plain words. */
export function nextStep(input: {
  stage: StageLike | undefined;
  /** The sales person has accepted this new lead (crm_review_lead). */
  accepted: boolean;
  quotes: QuoteLike[];
  drafts: DraftLike[];
  approval: ApprovalLike;
}): NextStep {
  const { stage, quotes, drafts, approval } = input;
  const left = [...new Set(drafts.filter((d) => stage?.is_won || d.approval_status === "pending").flatMap((d) => d.setup_missing ?? []))];
  if (stage?.is_won && left.length) {
    return { action: "finish", title: "Deal won", hint: `The client is live. Please fill in: ${left.slice(0, 6).join(", ")}${left.length > 6 ? "…" : ""}.`, tone: "done" };
  }
  if (stage?.is_won) return { action: "none", title: "Deal won", hint: "The contract is live and recruitment has the openings.", tone: "done" };
  if (stage?.is_lost) return { action: "reopen", title: "Deal lost", hint: "Reopen it if the client comes back.", tone: "bad" };
  if (approval?.status === "pending") {
    return approval.can_decide
      ? { action: "decide", title: "Approve this deal", hint: "Check the price and the contract draft, then approve or send it back with a reason.", tone: "act" }
      : { action: "wait", title: "Waiting for leadership", hint: "Leadership is checking the deal. You will get a notice when they decide.", tone: "wait" };
  }
  const q = currentQuote(quotes);
  const made = drafts.filter((d) => d.approval_status === "pending" && (!q || d.quote_id === q.id));
  // The owner's order (31-Dec): organisation and client → interested? → contract and rates → send → answer → leadership.
  if ((!q || q.status === "draft") && made.length === 0) {
    return { action: "draft", title: "Add the organisation and the client", hint: "Choose or create both. They stay switched off until leadership approves.", tone: "act" };
  }
  if (!input.accepted) return { action: "review", title: "Is the client interested?", hint: "Yes: make the contract and rates next. No: write why, and it is closed.", tone: "act" };
  if (!q || q.status === "draft") {
    const need = [
      made.some((d) => d.start_date === null || d.payroll_window_id === null) && "contract dates",
      left.length > 0 && `${left.length} client detail${left.length === 1 ? "" : "s"}`,
      made.some((d) => d.lines.length === 0 || d.lines.some((l) => !l.has_rate_card)) && "people and rates",
    ].filter(Boolean);
    if (need.length) return { action: "proposal", title: "Make the contract and rates", hint: `Still needed: ${need.join(", ")}.`, tone: "act" };
    return { action: "send", title: "Send to the client", hint: "The proposal and the rate structure are ready. Send both by email.", tone: "act" };
  }
  if (q.status === "sent") return { action: "response", title: "Write the client's answer", hint: "Approved: it goes to leadership by itself. Changes: change the rates and send again.", tone: "act" };
  if (q.status === "changes") return { action: "proposal", title: "Make the changes", hint: "Change the rates the client asked about, then send it again. The client and its details stay as they are.", tone: "act" };
  // Client accepted.
  const built = drafts.filter((d) => d.quote_id === q.id && d.approval_status === "pending");
  if (built.length === 0) return { action: "draft", title: "Set up the client", hint: "Choose the start date and payroll window. Radiant makes the client and the contract; then you fill the client details.", tone: "act" };
  if (built.some((d) => d.lines.some((l) => !l.has_rate_card))) {
    return { action: "draft", title: "Rate card needed", hint: "Some roles have no rates yet. Add them here, or ask the contracts team. At the same price the client does not need to approve again.", tone: "act" };
  }
  // Every client detail first, then leadership (owner 30-Dec).
  if (left.length) {
    return finish(left, "Then the deal can go to leadership.");
  }
  const sentBack = approval?.status === "rejected" ? ` Leadership sent it back: “${approval.decision_note ?? ""}”.` : "";
  return { action: "submit", title: "Send to leadership", hint: `Everything is ready for approval.${sentBack}`, tone: "act" };
}

export type ClosingState = "setup" | "rates" | "details" | "send" | "client" | "changes" | "ready" | "sent_back" | "leadership" | "won" | "lost";
export type ClosingDeal = {
  lead_id: string; lead_code: string; company_name: string; owner_id: string | null; owner_name: string | null; monthly_value: number;
  state: ClosingState; details_left: string[]; note: string; since: string | null;
};

/** What the dashboard says about a deal once its client is made: won or not yet, and the one thing it waits on. */
export function closingLabel(d: Pick<ClosingDeal, "state" | "details_left" | "note">): { badge: string; text: string; tone: "won" | "wait" | "act" | "lost" } {
  const n = d.details_left.length;
  switch (d.state) {
    case "won": return { badge: "Won", text: n ? `Client is live · ${n} detail${n === 1 ? "" : "s"} still to fill` : "Client is live", tone: "won" };
    case "lost": return { badge: "Not won", text: "Deal closed as lost", tone: "lost" };
    case "leadership": return { badge: "Not yet", text: "Waiting for leadership", tone: "wait" };
    case "setup": return { badge: "Not yet", text: "Set up the client", tone: "act" };
    case "rates": return { badge: "Not yet", text: "Contract and rates to make", tone: "act" };
    case "send": return { badge: "Not yet", text: "Ready: send to the client", tone: "act" };
    case "client": return { badge: "Not yet", text: "Waiting for the client's answer", tone: "wait" };
    case "changes": return { badge: "Not yet", text: "Client asked for changes", tone: "act" };
    case "details": return { badge: "Not yet", text: `${n} client detail${n === 1 ? "" : "s"} to fill`, tone: "act" };
    case "sent_back": return { badge: "Not yet", text: d.note ? `Sent back: ${d.note}` : "Sent back by leadership", tone: "act" };
    default: return { badge: "Not yet", text: "Ready: send to leadership", tone: "act" };
  }
}

export type StaleKind = "follow_up_overdue" | "no_activity" | "client_reply_pending" | "changes_pending" | "not_submitted" | "approval_pending";
export type StaleItem = { kind: StaleKind; label: string; days: number };

export const STALE_RULES = { noActivityDays: 7, clientReplyDays: 3, changesDays: 3, notSubmittedDays: 2, approvalDays: 2 };

const daysSince = (iso: string | null | undefined, now: number) => (iso ? Math.floor((now - new Date(iso).getTime()) / DAY) : 0);

/** Why an open lead needs attention (empty = fine). */
export function staleReasons(
  lead: LeadLike,
  stage: StageLike | undefined,
  quotes: QuoteLike[],
  approval: { status: string; created_at: string } | null,
  now = Date.now(),
): StaleItem[] {
  if (!stage || stage.is_won || stage.is_lost) return [];
  const out: StaleItem[] = [];
  if (lead.next_follow_up_at && new Date(lead.next_follow_up_at).getTime() < now) {
    const d = Math.max(0, daysSince(lead.next_follow_up_at, now));
    out.push({ kind: "follow_up_overdue", label: d > 0 ? `Follow-up ${d} day${d === 1 ? "" : "s"} late` : "Follow-up due today", days: d });
  }
  const quiet = daysSince(lead.last_activity_at ?? lead.created_at, now);
  if (quiet >= STALE_RULES.noActivityDays) out.push({ kind: "no_activity", label: `No update for ${quiet} days`, days: quiet });
  const q = currentQuote(quotes);
  if (q?.status === "sent") {
    const d = daysSince(q.sent_at, now);
    if (d >= STALE_RULES.clientReplyDays) out.push({ kind: "client_reply_pending", label: `Client answer pending ${d} days`, days: d });
  }
  if (q?.status === "changes") {
    const d = daysSince(q.client_response_at, now);
    if (d >= STALE_RULES.changesDays) out.push({ kind: "changes_pending", label: `Changes asked ${d} days ago`, days: d });
  }
  if (approval?.status === "pending") {
    const d = daysSince(approval.created_at, now);
    if (d >= STALE_RULES.approvalDays) out.push({ kind: "approval_pending", label: `Waiting for approval ${d} days`, days: d });
  } else if (q?.status === "signed") {
    const d = daysSince(q.client_response_at ?? q.updated_at, now);
    if (d >= STALE_RULES.notSubmittedDays) out.push({ kind: "not_submitted", label: `Accepted ${d} days ago, not sent for approval`, days: d });
  }
  return out;
}

export const ALERT_TEXT: Record<StaleKind, string> = {
  follow_up_overdue: "Your follow-up date has passed. Please call the client and update the lead.",
  no_activity: "No update on this lead for a while. Please call the client and log how it went.",
  client_reply_pending: "The client has not answered the proposal. Please follow up.",
  changes_pending: "The client asked for changes. Please send the new proposal.",
  not_submitted: "The client accepted. Please set up the client & contract and send it for approval.",
  approval_pending: "This deal is waiting for approval.",
};

/** "2026-12" for a date, in the browser's time zone. */
export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const CONTACT_KINDS = new Set(["call", "meeting", "site_visit", "whatsapp", "email"]);

export type RepStats = {
  repId: string;
  created: { today: number; month: number; lastMonth: number };
  calls: { today: number; month: number; lastMonth: number };
  won: { today: number; month: number; lastMonth: number };
  wonValue: { month: number; lastMonth: number };
  lostMonth: number;
  openLeads: number;
  /** Won ÷ (won + lost), all time, 0–100; null when nothing closed yet. */
  conversion: number | null;
  history: { month: string; created: number; calls: number; won: number; value: number }[];
};

/** Per-rep numbers: leads created, calls logged, deals won (today / this month / last month), value, conversion. */
export function repPerformance(
  leads: LeadLike[],
  stages: StageLike[],
  activities: ActivityLike[],
  now = new Date(),
  months = 6,
): Map<string, RepStats> {
  const stageOf = new Map(stages.map((s) => [s.key, s]));
  const today = now.toDateString();
  const thisM = monthKey(now);
  const lastM = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const histKeys = Array.from({ length: months }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1)));
  const out = new Map<string, RepStats>();
  const get = (id: string) => {
    let r = out.get(id);
    if (!r) {
      r = {
        repId: id,
        created: { today: 0, month: 0, lastMonth: 0 },
        calls: { today: 0, month: 0, lastMonth: 0 },
        won: { today: 0, month: 0, lastMonth: 0 },
        wonValue: { month: 0, lastMonth: 0 },
        lostMonth: 0,
        openLeads: 0,
        conversion: null,
        history: histKeys.map((month) => ({ month, created: 0, calls: 0, won: 0, value: 0 })),
      };
      out.set(id, r);
    }
    return r;
  };
  const bump = (c: { today: number; month: number; lastMonth: number }, iso: string) => {
    const d = new Date(iso);
    if (d.toDateString() === today) c.today++;
    const k = monthKey(d);
    if (k === thisM) c.month++;
    else if (k === lastM) c.lastMonth++;
  };
  const hist = (r: RepStats, iso: string) => r.history.find((h) => h.month === monthKey(new Date(iso)));
  const closed = new Map<string, { won: number; lost: number }>();
  for (const l of leads) {
    const st = stageOf.get(l.stage_key);
    const creator = l.created_by_candidate ?? l.owner_id;
    if (creator) {
      const r = get(creator);
      bump(r.created, l.created_at);
      const h = hist(r, l.created_at);
      if (h) h.created++;
    }
    if (!l.owner_id) continue;
    const r = get(l.owner_id);
    const c = closed.get(l.owner_id) ?? { won: 0, lost: 0 };
    if (st?.is_won && l.won_at) {
      bump(r.won, l.won_at);
      const k = monthKey(new Date(l.won_at));
      if (k === thisM) r.wonValue.month += Number(l.estimated_monthly_value) || 0;
      if (k === lastM) r.wonValue.lastMonth += Number(l.estimated_monthly_value) || 0;
      const h = hist(r, l.won_at);
      if (h) { h.won++; h.value += Number(l.estimated_monthly_value) || 0; }
      c.won++;
    } else if (st?.is_lost) {
      if (l.lost_at && monthKey(new Date(l.lost_at)) === thisM) r.lostMonth++;
      c.lost++;
    } else {
      r.openLeads++;
    }
    closed.set(l.owner_id, c);
  }
  for (const a of activities) {
    if (!a.actor_id || !CONTACT_KINDS.has(a.activity_type)) continue;
    const r = get(a.actor_id);
    bump(r.calls, a.created_at);
    const h = hist(r, a.created_at);
    if (h) h.calls++;
  }
  for (const [id, c] of closed) {
    const r = out.get(id);
    if (r && c.won + c.lost > 0) r.conversion = Math.round((c.won / (c.won + c.lost)) * 100);
  }
  return out;
}
