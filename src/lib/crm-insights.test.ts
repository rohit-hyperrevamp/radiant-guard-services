import { describe, expect, it } from "vitest";
import { closingLabel, type ClosingState, currentQuote, journeyAt, nextStep, repPerformance, staleReasons, type LeadLike, type QuoteLike, type StageLike } from "./crm-insights";
import { proposalEmail, proposalTotal, type ProposalDoc } from "./crm-proposal";

const stages: StageLike[] = [
  { key: "new", is_won: false, is_lost: false, sort_order: 10 },
  { key: "contacted", is_won: false, is_lost: false, sort_order: 20 },
  { key: "quote_sent", is_won: false, is_lost: false, sort_order: 40 },
  { key: "won", is_won: true, is_lost: false, sort_order: 90 },
  { key: "lost", is_won: false, is_lost: true, sort_order: 100 },
];
const st = (k: string) => stages.find((s) => s.key === k);
const NOW = new Date("2026-12-12T10:00:00+05:30").getTime();
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const lead = (o: Partial<LeadLike> = {}): LeadLike => ({
  id: "L1", stage_key: "contacted", owner_id: "rep", created_by_candidate: "rep", created_at: daysAgo(20),
  last_activity_at: daysAgo(1), next_follow_up_at: null, won_at: null, lost_at: null, estimated_monthly_value: 0, ...o,
});
const quote = (o: Partial<QuoteLike> = {}): QuoteLike => ({
  id: "Q1", lead_id: "L1", version: 1, status: "draft", sent_at: null, client_response_at: null, updated_at: daysAgo(1), ...o,
});

describe("nextStep", () => {
  it("walks the deal: client, interested, contract and rates, send, answer, leadership", () => {
    const base = { stage: st("contacted"), drafts: [], approval: null };
    const dates = { start_date: "2027-01-01", payroll_window_id: "W1" };
    const made = (lines: { has_rate_card: boolean }[], setup_missing: string[] = [], more: object = dates) => [{ quote_id: "Q1", approval_status: "pending", lines, setup_missing, ...more }];
    const card = [{ has_rate_card: true }];
    const at = (o: object) => { const s = nextStep({ ...base, accepted: true, quotes: [quote()], ...o }); return [s.action, journeyAt(s)]; };
    expect(at({ accepted: false, quotes: [] })).toEqual(["draft", 0]);
    expect(at({ quotes: [] })).toEqual(["draft", 0]);
    // A proposal drafted before its client was made: the client comes first, nothing is lost.
    expect(at({})).toEqual(["draft", 0]);
    expect(at({ accepted: false, drafts: made([]) })).toEqual(["review", 1]);
    // No step is skipped: dates, details and rates are all needed before sending.
    expect(at({ drafts: made(card, [], { start_date: null, payroll_window_id: null }) })).toEqual(["proposal", 2]);
    expect(at({ drafts: made(card, ["Branch"]) })).toEqual(["proposal", 2]);
    expect(at({ drafts: made([]) })).toEqual(["proposal", 2]);
    expect(at({ drafts: made([{ has_rate_card: false }]) })).toEqual(["proposal", 2]);
    expect(at({ drafts: made(card) })).toEqual(["send", 3]);
    expect(at({ quotes: [quote({ status: "sent" })] })).toEqual(["response", 4]);
    expect(at({ quotes: [quote({ status: "changes" })] })).toEqual(["proposal", 2]);
    const accepted = [quote({ status: "signed" })];
    expect(nextStep({ ...base, accepted: true, quotes: accepted }).action).toBe("draft");
    const noCard = [{ quote_id: "Q1", approval_status: "pending", lines: [{ has_rate_card: false }] }];
    expect(nextStep({ ...base, accepted: true, quotes: accepted, drafts: noCard }).title).toBe("Rate card needed");
    const ready = [{ quote_id: "Q1", approval_status: "pending", lines: [{ has_rate_card: true }] }];
    expect(nextStep({ ...base, accepted: true, quotes: accepted, drafts: ready }).action).toBe("submit");
    // Every client detail is filled before the deal goes to leadership (owner 30-Dec).
    const unfinished = [{ quote_id: "Q1", approval_status: "pending", lines: [{ has_rate_card: true }], setup_missing: ["Branch", "GSTIN"] }];
    expect(nextStep({ ...base, accepted: true, quotes: accepted, drafts: unfinished }).action).toBe("finish");
    expect(nextStep({ ...base, accepted: true, quotes: accepted, drafts: unfinished }).hint).toContain("Branch, GSTIN");
    const won = nextStep({ ...base, stage: st("won"), accepted: true, quotes: accepted, drafts: [{ ...unfinished[0], approval_status: "approved" }] });
    expect(won.action).toBe("finish");
    expect(won.title).toBe("Deal won");
    expect(won.hint).toContain("GSTIN");
    // A draft built from an older version does not count.
    expect(nextStep({ ...base, accepted: true, quotes: [quote({ id: "Q2", version: 2, status: "signed" }), quote({ status: "rejected" })], drafts: ready }).action).toBe("draft");
  });

  it("shows waiting / decide while leadership reviews, and closed states", () => {
    const pending = { status: "pending", can_decide: false, created_at: daysAgo(1) };
    expect(nextStep({ stage: st("contacted"), accepted: true, quotes: [], drafts: [], approval: pending }).action).toBe("wait");
    expect(nextStep({ stage: st("contacted"), accepted: true, quotes: [], drafts: [], approval: { ...pending, can_decide: true } }).action).toBe("decide");
    expect(nextStep({ stage: st("won"), accepted: true, quotes: [], drafts: [], approval: null }).action).toBe("none");
    expect(nextStep({ stage: st("lost"), accepted: true, quotes: [], drafts: [], approval: null }).action).toBe("reopen");
  });

  it("picks the newest live version", () => {
    expect(currentQuote([quote({ version: 1, status: "changes" }), quote({ id: "Q2", version: 2 })])?.id).toBe("Q2");
    expect(currentQuote([quote({ version: 3, status: "rejected" }), quote({ id: "Q2", version: 2 })])?.id).toBe("Q2");
  });
});

describe("closingLabel", () => {
  it("says won or not yet, and what a deal waits on", () => {
    const l = (state: ClosingState, details_left: string[] = [], note = "") => { const r = closingLabel({ state, details_left, note }); return `${r.badge} · ${r.text}`; };
    expect(l("won")).toBe("Won · Client is live");
    expect(l("won", ["Branch"])).toBe("Won · Client is live · 1 detail still to fill");
    expect(l("details", ["Branch", "GSTIN"])).toBe("Not yet · 2 client details to fill");
    expect(l("send")).toBe("Not yet · Ready: send to the client");
    expect(l("client")).toBe("Not yet · Waiting for the client's answer");
    expect(l("changes")).toBe("Not yet · Client asked for changes");
    expect(l("leadership")).toBe("Not yet · Waiting for leadership");
    expect(l("sent_back", [], "Price too low")).toBe("Not yet · Sent back: Price too low");
    expect(l("lost")).toBe("Not won · Deal closed as lost");
  });
});

describe("staleReasons", () => {
  it("flags overdue follow-ups, silence, unanswered proposals and unsent acceptances", () => {
    const kinds = (l: LeadLike, q: QuoteLike[] = [], a: { status: string; created_at: string } | null = null) =>
      staleReasons(l, st(l.stage_key), q, a, NOW).map((s) => s.kind);
    expect(kinds(lead())).toEqual([]);
    expect(kinds(lead({ next_follow_up_at: daysAgo(2) }))).toEqual(["follow_up_overdue"]);
    expect(kinds(lead({ last_activity_at: daysAgo(9) }))).toEqual(["no_activity"]);
    expect(kinds(lead(), [quote({ status: "sent", sent_at: daysAgo(4) })])).toEqual(["client_reply_pending"]);
    expect(kinds(lead(), [quote({ status: "sent", sent_at: daysAgo(1) })])).toEqual([]);
    expect(kinds(lead(), [quote({ status: "changes", client_response_at: daysAgo(5) })])).toEqual(["changes_pending"]);
    expect(kinds(lead(), [quote({ status: "signed", client_response_at: daysAgo(3) })])).toEqual(["not_submitted"]);
    expect(kinds(lead(), [quote({ status: "signed", client_response_at: daysAgo(3) })], { status: "pending", created_at: daysAgo(3) })).toEqual(["approval_pending"]);
    expect(kinds(lead({ stage_key: "won", last_activity_at: daysAgo(40) }))).toEqual([]);
  });
});

describe("repPerformance", () => {
  it("counts leads, calls and wins per rep for today, this month and last month", () => {
    const now = new Date(NOW);
    const leads: LeadLike[] = [
      lead({ id: "a", created_at: daysAgo(0), stage_key: "won", won_at: daysAgo(0), estimated_monthly_value: 50000 }),
      lead({ id: "b", created_at: new Date("2026-11-05T10:00:00+05:30").toISOString(), stage_key: "won", won_at: new Date("2026-11-20T10:00:00+05:30").toISOString(), estimated_monthly_value: 30000 }),
      lead({ id: "c", stage_key: "lost", lost_at: daysAgo(2) }),
      lead({ id: "d", owner_id: "rep2", created_by_candidate: "rep2" }),
    ];
    const acts = [
      { lead_id: "a", activity_type: "call", actor_id: "rep", created_at: daysAgo(0) },
      { lead_id: "a", activity_type: "stage_change", actor_id: "rep", created_at: daysAgo(0) },
      { lead_id: "b", activity_type: "meeting", actor_id: "rep", created_at: new Date("2026-11-10T10:00:00+05:30").toISOString() },
    ];
    const s = repPerformance(leads, stages, acts, now).get("rep")!;
    expect(s.created.today).toBe(1);
    expect(s.created.lastMonth).toBe(2); // "b" and "c" (created 20 days ago)
    expect(s.calls).toEqual({ today: 1, month: 1, lastMonth: 1 });
    expect(s.won).toEqual({ today: 1, month: 1, lastMonth: 1 });
    expect(s.wonValue).toEqual({ month: 50000, lastMonth: 30000 });
    expect(s.lostMonth).toBe(1);
    expect(s.conversion).toBe(67);
    expect(s.history.at(-1)).toMatchObject({ month: "2026-12", won: 1, value: 50000 });
    expect(repPerformance(leads, stages, acts, now).get("rep2")!.openLeads).toBe(1);
  });
});

describe("proposal document", () => {
  const doc: ProposalDoc = {
    quoteNo: "P-LEAD1001", version: 2, date: "2026-12-12", validUntil: null, company: "Acme <Pvt>", contactName: "Ravi",
    city: "Pune", notes: "", repName: "Asha",
    lines: [{ designation_label: "Security Guard", site_name: "Gate 1", quantity: 3, shift_hours: 12, billing_rate: 25000.5 }],
  };
  it("writes the standard email with the client's name, every role and the total", () => {
    expect(proposalTotal(doc.lines)).toBe(75001.5);
    const m = proposalEmail(doc);
    expect(m.subject).toBe("Proposal for security services - Acme <Pvt> (P-LEAD1001, revised v2)");
    expect(m.body).toContain("Dear Ravi,");
    expect(m.body).toContain("3 × Security Guard at Gate 1, 12-hour duty: Rs 25,000.50 per person per month");
    expect(m.body).toContain("Total per month (before GST): Rs 75,001.50");
    expect(m.body).not.toMatch(/salary/i);
  });
});
