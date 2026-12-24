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
export type DraftLike = { quote_id: string | null; approval_status: string; lines: { has_rate_card: boolean }[]; setup_missing?: string[]; unit_code?: string | null };
export type ApprovalLike = { status: string; can_decide: boolean; created_at: string; decision_note?: string } | null;
export type ActivityLike = { lead_id: string; activity_type: string; actor_id: string | null; created_at: string };

const DAY = 86_400_000;

/** Newest proposal version that is still in play (replaced versions ignored). */
export function currentQuote<Q extends QuoteLike>(quotes: Q[]): Q | null {
  return [...quotes].filter((q) => q.status !== "rejected").sort((a, b) => b.version - a.version)[0] ?? null;
}

export type NextAction =
  | "log" | "proposal" | "send" | "response" | "draft" | "finish" | "submit" | "decide" | "wait" | "reopen" | "none";
export type NextStep = { action: NextAction; title: string; hint: string; tone: "act" | "wait" | "done" | "bad" };

/** The single next thing to do on a deal, in plain words. */
export function nextStep(input: {
  stage: StageLike | undefined;
  hasCalls: boolean;
  quotes: QuoteLike[];
  drafts: DraftLike[];
  approval: ApprovalLike;
}): NextStep {
  const { stage, quotes, drafts, approval } = input;
  if (stage?.is_won) return { action: "none", title: "Deal won", hint: "The contract is live and recruitment has the openings.", tone: "done" };
  if (stage?.is_lost) return { action: "reopen", title: "Deal lost", hint: "Reopen it if the client comes back.", tone: "bad" };
  if (approval?.status === "pending") {
    return approval.can_decide
      ? { action: "decide", title: "Approve this deal", hint: "Check the price and the contract draft, then approve or send it back with a reason.", tone: "act" }
      : { action: "wait", title: "Waiting for leadership", hint: "Leadership is checking the deal. You will get a notice when they decide.", tone: "wait" };
  }
  const q = currentQuote(quotes);
  if (!q) {
    return input.hasCalls
      ? { action: "proposal", title: "Make the proposal", hint: "Add each designation, headcount, shift and monthly rate.", tone: "act" }
      : { action: "log", title: "Call the client", hint: "After the call, write down how it went.", tone: "act" };
  }
  if (q.status === "draft") return { action: "send", title: "Send the proposal", hint: "Download the PDF and email it to the client.", tone: "act" };
  if (q.status === "sent") return { action: "response", title: "Write the client's answer", hint: "Did the client accept, or ask for changes?", tone: "act" };
  if (q.status === "changes") return { action: "proposal", title: "Change the proposal", hint: "Make the changes the client asked for and send it again.", tone: "act" };
  // Client accepted.
  const built = drafts.filter((d) => d.quote_id === q.id && d.approval_status === "pending");
  if (built.length === 0) return { action: "draft", title: "Set up client & contract", hint: "Step by step: organisation (pick or create), client site (pick or create), contract dates — rates come from the accepted proposal.", tone: "act" };
  if (built.some((d) => d.lines.some((l) => !l.has_rate_card))) {
    return { action: "draft", title: "Rate card needed", hint: "Some designations have no rate card yet. The contracts team fills it in Client Contracts, or price the line from an existing contract.", tone: "wait" };
  }
  // New client sites must be filled in (client form) before leadership sees the deal (owner 15-Dec).
  const unfinished = built.filter((d) => (d.setup_missing?.length ?? 0) > 0);
  if (unfinished.length) {
    const items = [...new Set(unfinished.flatMap((d) => d.setup_missing ?? []))];
    const n = unfinished.reduce((t, d) => t + (d.setup_missing?.length ?? 0), 0);
    return {
      action: "finish", title: "Finish client details",
      hint: `${n} detail${n === 1 ? "" : "s"} still needed before leadership can approve: ${items.slice(0, 6).join(", ")}${items.length > 6 ? "…" : ""}.`,
      tone: "act",
    };
  }
  const sentBack = approval?.status === "rejected" ? ` Leadership sent it back: “${approval.decision_note ?? ""}”.` : "";
  return { action: "submit", title: "Send to leadership", hint: `Everything is ready for approval.${sentBack}`, tone: "act" };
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
