// Sales & Marketing CRM data layer (leads, calls, proposals, contract drafts, approvals, alerts).
// Row security (`current_user_can_crm()` + own leads, or sales_marketing::view_all) decides what is
// read; every multi-step write is one database RPC (crm_*), so nothing is half-saved.
import { supabase } from "@/integrations/supabase/client";
import { contractMonthlyBilling } from "@/lib/contract-rate-display";
import { isBillingAddOn } from "@/lib/contract-billing-addons";

// The CRM tables are newer than the generated client types; use a loose handle.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const crmDb = supabase as unknown as { from: (table: string) => any };

export const CRM_MODULE = "Sales & Marketing";

export type CrmStage = {
  key: string;
  label: string;
  sort_order: number;
  probability: number;
  is_won: boolean;
  is_lost: boolean;
  is_active: boolean;
  phase: "lead" | "pipeline" | "closed";
};

export type CrmLead = {
  id: string;
  lead_code: string;
  company_name: string;
  customer_id: string | null;
  unit_id: string | null;
  contact_name: string;
  contact_title: string;
  contact_phone: string;
  contact_email: string;
  source: string;
  industry: string;
  service_type: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  gstin: string;
  stage_key: string;
  owner_id: string | null;
  owner_name: string;
  estimated_monthly_value: number;
  probability: number | null;
  expected_close_date: string | null;
  next_follow_up_at: string | null;
  lost_reason: string;
  notes: string;
  converted_contract_id: string | null;
  converted_at: string | null;
  stage_changed_at: string;
  created_by: string | null;
  created_by_candidate: string | null;
  last_activity_at: string | null;
  won_at: string | null;
  lost_at: string | null;
  approval_request_id: string | null;
  submitted_at: string | null;
  /** When the sales person accepted this lead; empty = still to be reviewed. */
  accepted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CrmActivity = {
  id: string;
  lead_id: string;
  activity_type: string;
  outcome: string;
  subject: string;
  details: string;
  scheduled_at: string | null;
  next_follow_up_at: string | null;
  completed: boolean;
  created_by_name: string;
  actor_id: string | null;
  created_at: string;
};

export type CrmRequirement = {
  id: string;
  lead_id: string;
  designation_id: string | null;
  designation_label: string;
  quantity: number;
  shift_hours: number;
  site_name: string;
  notes: string;
};

export type QuoteStatus = "draft" | "sent" | "changes" | "signed" | "rejected";

export type CrmQuote = {
  id: string;
  lead_id: string;
  quote_no: string;
  version: number;
  status: QuoteStatus;
  valid_until: string | null;
  notes: string;
  total_monthly: number;
  sent_at: string | null;
  sent_to: string;
  sent_via: string;
  signed_at: string | null;
  client_response_at: string | null;
  client_response_note: string;
  /** The documents that went to the client with this version. */
  sent_files?: { path: string; name: string }[];
  created_at: string;
  updated_at: string;
};

/** Saved rate card copied from an existing contract line (amounts as the contract editor stored them). */
export type RateStructure = {
  components: { name?: unknown; amount?: unknown }[];
  benefits?: { name?: unknown; amount?: unknown }[];
  employerContributions?: { name?: unknown; amount?: unknown }[];
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
  sourceLabel?: string;
  /** Built in the proposal with the contract role editor: the full contract_resources row (billing + salary),
   *  copied into the contract exactly as built (crm_build_contract_draft). */
  resource?: Record<string, unknown>;
};

export type CrmQuoteLine = {
  id: string;
  quote_id: string;
  designation_id: string | null;
  designation_label: string;
  quantity: number;
  shift_hours: number;
  paid_days: number;
  gross_salary: number;
  billing_rate: number;
  site_name: string;
  notes: string;
  sort_order: number;
  structure: RateStructure | null;
  source_resource_id: string | null;
};

export type CrmAlert = {
  id: string;
  lead_id: string;
  kind: string;
  message: string;
  sent_by: string | null;
  sent_to: string | null;
  created_at: string;
  acknowledged_at: string | null;
  ack_note: string;
  company_name?: string | null;
};

export type CrmMe = {
  candidate_id: string | null;
  full_name: string | null;
  can_crm: boolean;
  view_all: boolean;
  can_delete: boolean;
  can_edit: boolean;
};

export type DraftLine = {
  id: string;
  designation: string | null;
  quantity: number;
  shift_hours: number;
  components: { name?: unknown; amount?: unknown }[];
  benefits: { name?: unknown; amount?: unknown }[];
  employer_contributions: { name?: unknown; amount?: unknown }[];
  round_off_final: boolean;
  round_off_totals: Record<string, boolean>;
  has_rate_card: boolean;
};

export type DealDraft = {
  contract_id: string;
  prospect_code: string | null;
  contract_code: string | null;
  approval_status: string;
  status: string;
  record_type: string;
  start_date: string | null;
  end_date: string | null;
  payroll_window_id: string | null;
  gst_option: string | null;
  billing_type_id: string | null;
  service_type_id: string | null;
  unit_id: string | null;
  unit_code: string | null;
  unit_name: string | null;
  unit_status: string | null;
  customer_id: string | null;
  customer_name: string | null;
  site_name: string;
  quote_id: string | null;
  /** What the new client site still needs before the deal can go to leadership (empty = complete / existing site). */
  setup_missing?: string[];
  lines: DraftLine[];
};

export type DealApproval = {
  id: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  step: string | null;
  created_at: string;
  decided_at: string | null;
  decision_note: string;
  reason: string;
  requested_by_me: boolean;
  decided_by: string | null;
  waiting_on: string[] | null;
  can_decide: boolean;
};

export type DealState = { drafts: DealDraft[]; approval: DealApproval | null };

export type PersonOption = { id: string; full_name: string; employee_code: string; designation: string | null };

export const LEAD_SOURCES = ["Referral", "Website", "Cold Call", "Email Campaign", "Tender", "Existing Client", "Walk-in", "Other"];

/** What the rep did. */
export const ACTIVITY_KINDS: { value: string; label: string }[] = [
  { value: "call", label: "Phone call" },
  { value: "meeting", label: "Meeting" },
  { value: "site_visit", label: "Site visit" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "Email" },
  { value: "note", label: "Just a note" },
];

/** How it went. `saysYes` = the client is interested, so nobody is asked that again. `needsDate` = the next call/meeting date is required; `needsNote` = say why. */
export const OUTCOMES: { value: string; label: string; needsDate?: boolean; needsNote?: boolean; moves?: string; saysYes?: boolean }[] = [
  { value: "interested", label: "Interested", moves: "Contacted", saysYes: true },
  { value: "call_back", label: "Call back later", needsDate: true },
  { value: "meeting_fixed", label: "Meeting / visit fixed", needsDate: true, moves: "Meeting / Survey" },
  { value: "wants_proposal", label: "Wants a proposal", moves: "Meeting / Survey", saysYes: true },
  { value: "negotiating", label: "Discussing price", moves: "Negotiation", saysYes: true },
  { value: "no_answer", label: "No answer" },
  { value: "not_interested", label: "Not interested", needsNote: true, moves: "Lost" },
  { value: "other", label: "Something else" },
];

export const QUOTE_LABEL: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent to client",
  changes: "Client asked for changes",
  signed: "Client accepted",
  rejected: "Replaced",
};

export const QUOTE_TONE: Record<QuoteStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  sent: "bg-primary/15 text-primary",
  changes: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  signed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  rejected: "bg-muted text-muted-foreground line-through",
};

export const QK = {
  me: ["crm", "me"] as const,
  stages: ["crm", "stages"] as const,
  leads: ["crm", "leads"] as const,
  lead: (id: string) => ["crm", "lead", id] as const,
  activities: (id: string) => ["crm", "activities", id] as const,
  recentActivities: ["crm", "activities-recent"] as const,
  requirements: (id: string) => ["crm", "requirements", id] as const,
  quotes: ["crm", "quotes"] as const,
  leadQuotes: (id: string) => ["crm", "quotes", id] as const,
  quoteLines: (id: string) => ["crm", "quote-lines", id] as const,
  lostReasons: ["crm", "lost-reasons"] as const,
  owners: ["crm", "owners"] as const,
  alerts: ["crm", "alerts"] as const,
  leadAlerts: (id: string) => ["crm", "alerts", id] as const,
  deal: (id: string) => ["crm", "deal", id] as const,
  designations: ["crm", "designations"] as const,
};

function unwrap<T>(res: { data: unknown; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as T;
}

/** Calls a crm_* RPC; database messages are already written for the user. */
const running = new Map<string, Promise<unknown>>();
/** The same call pressed twice while the first is still running (a double click) is sent once; both get its answer. */
export function crmRpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const key = `${fn} ${JSON.stringify(args)}`;
  // Only steps that write: a read asked again after a save must not get the answer from before it.
  const writes = /submit|accept|response|save|create|alert|ask_rate|set_stage|log_activity|mark|review|update/.test(fn);
  const same = writes ? running.get(key) : undefined;
  if (same) return same as Promise<T>;
  const call = (async () => {
    const { data, error } = await supabase.rpc(fn as never, args as never);
    if (error) throw new Error(error.message);
    return data as T;
  })().finally(() => running.delete(key));
  if (writes) running.set(key, call);
  return call;
}

async function fetchPaged<T>(build: (from: number, to: number) => Promise<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = unwrap<T[]>(await build(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function fetchMe(): Promise<CrmMe> {
  return (await crmRpc<CrmMe>("crm_me")) ?? { candidate_id: null, full_name: null, can_crm: false, view_all: false, can_delete: false, can_edit: false };
}
export async function fetchStages(): Promise<CrmStage[]> {
  return unwrap<CrmStage[]>(await crmDb.from("crm_stages").select("*").eq("is_active", true).order("sort_order"));
}
/** All stages incl. retired ones, so old rows still show a label. */
export async function fetchAllStages(): Promise<CrmStage[]> {
  return unwrap<CrmStage[]>(await crmDb.from("crm_stages").select("*").order("sort_order"));
}
export async function fetchLostReasons(): Promise<{ id: string; label: string }[]> {
  return unwrap(await crmDb.from("crm_lost_reasons").select("id,label").eq("is_active", true).order("sort_order"));
}
export async function fetchLeads(): Promise<CrmLead[]> {
  return fetchPaged<CrmLead>((from, to) => crmDb.from("crm_leads").select("*").order("created_at", { ascending: false }).order("id").range(from, to));
}
export async function fetchLead(id: string): Promise<CrmLead | null> {
  const res = await crmDb.from("crm_leads").select("*").eq("id", id).maybeSingle();
  if (res.error) throw new Error(res.error.message);
  return (res.data as CrmLead) ?? null;
}
export async function fetchActivities(leadId: string): Promise<CrmActivity[]> {
  return unwrap(await crmDb.from("crm_activities").select("*").eq("lead_id", leadId).order("created_at", { ascending: false }));
}
/** Activity rows (no text) since a date, for performance numbers. */
export async function fetchActivitiesSince(sinceIso: string): Promise<Pick<CrmActivity, "id" | "lead_id" | "activity_type" | "actor_id" | "created_at">[]> {
  return fetchPaged((from, to) =>
    crmDb.from("crm_activities").select("id,lead_id,activity_type,actor_id,created_at").gte("created_at", sinceIso).order("created_at").order("id").range(from, to));
}
export async function fetchRequirements(leadId: string): Promise<CrmRequirement[]> {
  return unwrap(await crmDb.from("crm_lead_requirements").select("*").eq("lead_id", leadId).order("created_at"));
}
export async function fetchQuotes(leadId?: string): Promise<CrmQuote[]> {
  if (leadId) return unwrap(await crmDb.from("crm_quotes").select("*").eq("lead_id", leadId).order("version", { ascending: false }));
  return fetchPaged<CrmQuote>((from, to) => crmDb.from("crm_quotes").select("*").order("created_at", { ascending: false }).order("id").range(from, to));
}
export async function fetchQuoteLines(quoteId: string): Promise<CrmQuoteLine[]> {
  return unwrap(await crmDb.from("crm_quote_lines").select("*").eq("quote_id", quoteId).order("sort_order"));
}
export async function fetchAlerts(leadId?: string): Promise<CrmAlert[]> {
  let q = crmDb.from("crm_alerts").select("*, crm_leads(company_name)").order("created_at", { ascending: false }).limit(500);
  if (leadId) q = q.eq("lead_id", leadId);
  const rows = unwrap<(CrmAlert & { crm_leads?: { company_name: string } | null })[]>(await q);
  return rows.map(({ crm_leads, ...a }) => ({ ...a, company_name: crm_leads?.company_name ?? null }));
}
export async function fetchOwners(): Promise<PersonOption[]> {
  return (await crmRpc<PersonOption[]>("crm_owner_options")) ?? [];
}
export async function fetchDealState(leadId: string): Promise<DealState> {
  return (await crmRpc<DealState>("crm_deal_state", { _lead: leadId })) ?? { drafts: [], approval: null };
}
export async function fetchDesignations(): Promise<{ id: string; name: string; billable: boolean }[]> {
  return unwrap(await crmDb.from("designations").select("id,name,billable").eq("enabled", true).order("name"));
}

export function stageTone(stage: CrmStage | undefined): string {
  if (!stage) return "bg-muted text-muted-foreground";
  if (stage.is_won) return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (stage.is_lost) return "bg-destructive/15 text-destructive";
  if (stage.sort_order >= 40) return "bg-primary/15 text-primary";
  if (stage.sort_order >= 30) return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return "bg-secondary text-secondary-foreground";
}

export function inr(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  return "₹" + v.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

/** Rates and contract money: exact to the paisa (₹487.50), plain rupees when there are no paise (₹26,000). */
export function inrExact(n: number | null | undefined): string {
  const v = Math.round((Number(n ?? 0) || 0) * 100) / 100;
  return "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
}

export function leadProbability(lead: CrmLead, stages: CrmStage[]): number {
  if (lead.probability != null) return lead.probability;
  return stages.find((s) => s.key === lead.stage_key)?.probability ?? 0;
}

export function quoteLineMonthly(l: Pick<CrmQuoteLine, "quantity" | "billing_rate">): number {
  return Number(l.quantity || 0) * Number(l.billing_rate || 0);
}

export function fmtDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return withTime
    ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Monthly billing and gross per person of a saved contract rate card, through the contract
 * helper (same totals the contract editor, invoices and finance use) — never re-priced here.
 */
export function structureRates(s: RateStructure): { billing: number; gross: number } {
  const sum = (lines: { amount?: unknown }[] = []) => lines.reduce((t, l) => t + (Number(l.amount) || 0), 0);
  const gross = sum(s.components) + sum((s.benefits ?? []).filter((l) => !isBillingAddOn(l)));
  return { billing: contractMonthlyBilling(s), gross: Math.round(gross * 100) / 100 };
}

export type RateTemplate = {
  resource_id: string;
  contract_code: string | null;
  unit_code: string | null;
  unit_name: string | null;
  shift_hours: number;
  components: { name?: unknown; amount?: unknown }[];
  benefits: { name?: unknown; amount?: unknown }[];
  employer_contributions: { name?: unknown; amount?: unknown }[];
  round_off_final: boolean;
  round_off_totals: Record<string, boolean>;
  payroll_day_base: string | null;
  billing_day_base: string | null;
};

export function templateStructure(t: RateTemplate): RateStructure {
  return {
    components: t.components ?? [], benefits: t.benefits ?? [], employerContributions: t.employer_contributions ?? [],
    roundOffFinal: !!t.round_off_final, roundOffTotals: t.round_off_totals ?? {},
    sourceLabel: [t.contract_code, t.unit_code, t.unit_name].filter(Boolean).join(" · "),
  };
}

/** A prospect's current proposal = its newest version that is not a retired draft (one rule for list, filter and dashboard). */
export function latestQuoteByLead(quotes: CrmQuote[]): Map<string, CrmQuote> {
  const m = new Map<string, CrmQuote>();
  for (const q of quotes) {
    if (q.status === "rejected") continue;
    const cur = m.get(q.lead_id);
    if (!cur || q.version > cur.version) m.set(q.lead_id, q);
  }
  return m;
}
export type ProposalFilter = "any" | "none" | "draft" | "sent" | "changes" | "signed";
export const PROPOSAL_FILTERS: { value: ProposalFilter; label: string }[] = [
  { value: "any", label: "Any proposal status" },
  { value: "none", label: "No proposal yet" },
  { value: "draft", label: "Proposal drafted" },
  { value: "sent", label: "Waiting on client" },
  { value: "changes", label: "Client asked for changes" },
  { value: "signed", label: "Client accepted" },
];
