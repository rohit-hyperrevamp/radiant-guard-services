// Uniform Manager — the only way the app changes stock.
//
// Every stock change is a SECURITY DEFINER RPC that runs in one transaction,
// checks Access Control, locks rows, refuses negative stock and is idempotent
// (pass the same `request_key` on retry / double click). Never insert into
// inv_stock_movements or update inv_issuances / inv_transfers from the
// browser — API writes to those tables are revoked.
//
// Purchase prices, cost and margin need the explicit Access Control switch
// inventory::view_costs (`useCanViewCosts`); the database hides them otherwise.

import { formatMoney } from "@/lib/format";
import { todayIST } from "@/lib/contract-renewals";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";

export type HolderType = "warehouse" | "branch" | "field_officer";
export type PlaceType = HolderType | "guard" | "defective" | "scrap";

export const PLACE_LABEL: Record<PlaceType, string> = {
  warehouse: "HQ store",
  branch: "Branch",
  field_officer: "Field officer",
  guard: "Guard",
  defective: "Damaged stock",
  scrap: "Written off",
};

/** One key per user action; reuse it when the same action is retried. */
export function newRequestKey(): string {
  return crypto.randomUUID();
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(cleanDbError(error.message));
  return data as T;
}

/** Database messages are written for people; strip Postgres prefixes. */
export function cleanDbError(message: string): string {
  return String(message ?? "Something went wrong")
    .replace(/^ERROR:\s*/i, "")
    .replace(/\s*CONTEXT:.*$/s, "")
    .trim();
}

/** Can this person see purchase prices, cost and margin? (explicit grant only) */
export function useCanViewCosts(): boolean {
  const { canExplicit } = useCurrentPermissions();
  return canExplicit("inventory", "view_costs");
}

// ------------------------------------------------------------------ lines --
export type QtyLine = { item_id: string; size_value?: string; qty: number };

// --------------------------------------------------------------- transfers --
export type TransferSend = {
  request_key: string;
  source_type: HolderType;
  source_id: string;
  destination_type: HolderType;
  destination_id: string;
  lines: QtyLine[];
  vehicle_number?: string;
  driver_name?: string;
  driver_phone?: string;
  notes?: string;
  transport_cost?: number | null;
  request_id?: string | null;
};
export const sendTransfer = (p: TransferSend) => rpc<string>("inv_transfer_send", { _p: p });

export type ReceiveLine = { line_id: string; accepted_qty: number; rejected_qty: number; reject_reason?: string };
export const receiveTransfer = (transferId: string, lines: ReceiveLine[], notes = "") =>
  rpc<string>("inv_transfer_receive", { _transfer_id: transferId, _lines: lines, _notes: notes });
export const cancelTransfer = (transferId: string, reason: string) =>
  rpc<string>("inv_transfer_cancel", { _transfer_id: transferId, _reason: reason });
export const branchRequirement = (branchId: string) =>
  rpc<{ active_guards: number; field_officers: number; stock_pieces: number } | null>("inv_branch_requirement", { _branch_id: branchId });

/** Reasons a receiver can pick. "Damaged"/"Torn" go to the sender's damaged shelf, "Missing" is written off. */
export const TRANSFER_REJECT_REASONS = [
  "Damaged / torn",
  "Wrong size",
  "Wrong item",
  "Missing (not in the parcel)",
  "Not needed",
] as const;

/** Where rejected transfer stock ends up (mirrors inv_transfer_receive). */
export function transferRejectTarget(reason: string): "sender" | "sender_damaged" | "written_off" {
  const r = reason.trim().toLowerCase();
  if (r.startsWith("missing")) return "written_off";
  if (r.includes("damag") || r.includes("defect") || r.includes("torn")) return "sender_damaged";
  return "sender";
}

// ---------------------------------------------------------- guard hand-over --
export type ReturnReason = "size_small" | "size_large" | "torn" | "defective" | "missing" | "other";
export const RETURN_REASONS: { value: ReturnReason; label: string; goesTo: string }[] = [
  { value: "size_small", label: "Size too small", goesTo: "Back to stock" },
  { value: "size_large", label: "Size too large", goesTo: "Back to stock" },
  { value: "torn", label: "Torn / damaged", goesTo: "Damaged stock" },
  { value: "defective", label: "Defective (bad stitching, colour…)", goesTo: "Damaged stock" },
  { value: "missing", label: "Item missing (lost)", goesTo: "Written off" },
  { value: "other", label: "Other (write a note)", goesTo: "Back to stock" },
];
export function returnReasonLabel(v: string): string {
  return RETURN_REASONS.find((r) => r.value === v)?.label ?? v;
}

export type HandoverStart = {
  request_key: string;
  guard_id: string;
  holder_type: HolderType;
  holder_id: string;
  give?: QtyLine[];
  take_back?: (QtyLine & { reason: ReturnReason; note?: string })[];
  notes?: string;
  request_id?: string | null;
};
export const startHandover = (p: HandoverStart) => rpc<string>("inv_guard_handover_start", { _p: p });
/** What the guard pays when he gives something back (the same rule makes the deduction). */
export type ExchangePreview = { charged: boolean; new_value: number; old_value: number; pays: number };
export const exchangePreview = (guardId: string, give: QtyLine[], back: (QtyLine & { reason: string })[]) =>
  rpc<ExchangePreview>("inv_exchange_preview", { _guard: guardId, _give: give, _back: back });
export type VerifyResult = { ok: boolean; error?: string; attempts_left?: number; already?: boolean; given?: string; returned?: string };
export const verifyHandover = (batchId: string, code: string) =>
  rpc<VerifyResult>("inv_guard_handover_verify", { _batch_id: batchId, _code: code });
export const cancelHandover = (batchId: string, reason = "") =>
  rpc<string>("inv_guard_handover_cancel", { _batch_id: batchId, _reason: reason });
/** Guard only: a fresh 6-digit code (old one stops working). */
export const myHandoverCode = (batchId: string) =>
  rpc<{ code: string; expires_at: string }>("inv_my_handover_code", { _batch_id: batchId });

export type BatchLine = { kind: "issue" | "return"; item_id: string; item_name: string; colour: string; size_value: string; qty: number; reason: string; issue_price: number | null };
export type HandoverBatch = {
  batch_id: string; guard_id: string; guard_name: string; holder_type: HolderType; holder_id: string; holder_name: string;
  status: "waiting" | "completed" | "cancelled"; created_at: string; code_shown: boolean; lines: BatchLine[];
};
export const handoverBatch = (batchId: string) => rpc<HandoverBatch | null>("inv_handover_batch", { _batch_id: batchId });

export type GuardHit = { id: string; full_name: string; employee_code: string; unit_name: string | null; mobile_last4: string | null };
export const searchGuards = (q: string) => rpc<GuardHit[]>("inv_guard_search", { _q: q });

export type Holding = { item_id: string; item_name: string; colour: string; size_value: string; qty: number };
export type HistoryRow = { at: string; number: string; kind: string; status?: string; item_name: string; size_value: string; qty: number; reason: string; from?: string };
export type GuardCounter = {
  guard: { id: string; full_name: string; employee_code: string; status: string; unit_name: string | null; client_name: string | null;
    uniform_included: boolean | null; first_kit_pending: boolean; field_officer: string | null };
  holdings: Holding[];
  pending: string[];
  history: HistoryRow[];
};
export const guardCounter = (guardId: string) => rpc<GuardCounter>("inv_guard_counter", { _guard: guardId });

export type MyUniform = {
  me: { id: string; kind: "guard" | "field_officer"; name: string };
  holdings: Holding[];
  pending: HandoverBatch[];
  history: HistoryRow[];
} | null;
export const myUniform = () => rpc<MyUniform>("inv_my_uniform");

export const collectFromPerson = (p: {
  request_key: string; person_id: string; holder_type: HolderType; holder_id: string; notes?: string;
  lines: (QtyLine & { condition: "good" | "damaged" | "missing" })[];
}) => rpc<string>("inv_collect_from_person", { _p: p });

export const defectiveAction = (holderId: string, itemId: string, size: string, qty: number, action: "repaired" | "write_off", note = "") =>
  rpc<string>("inv_defective_action", { _holder_id: holderId, _item: itemId, _size: size, _qty: qty, _action: action, _note: note });

export const returnToVendor = (p: {
  request_key: string; vendor_id: string; warehouse_id: string; po_id?: string | null; from_stock: "defective" | "good";
  challan_number: string; reason: string; notes?: string; lines: QtyLine[];
}) => rpc<string>("inv_return_to_vendor", { _p: p });

export const adjustStock = (p: {
  location_type: PlaceType; location_id: string; reason: string; lines: { item_id: string; size_value?: string; qty_change: number }[];
}) => rpc<number>("inv_adjust_stock", { _p: p });

// ---------------------------------------------------------- purchase orders --
export type PoSchedule = { due_date: string | null; qty: number; note?: string };
export type PoLineInput = { item_id: string; size_value?: string; ordered_qty: number; unit_price?: number | null; tax_percent?: number | null; schedules: PoSchedule[] };
export const savePo = (p: { id?: string | null; vendor_id: string; warehouse_id?: string | null; expected_date?: string | null; notes?: string; lines: PoLineInput[] }) =>
  rpc<string>("inv_po_save", { _p: p });
export const submitPo = (poId: string) => rpc<string>("inv_po_submit", { _po_id: poId });
export type PoDecision = { can_decide: boolean; why?: string; total?: number | null; lines?: { name: string; size: string; qty: number; price: number | null; tax: number | null; total: number | null }[] };
export const poDecision = (poId: string) => rpc<PoDecision | null>("inv_po_decision", { _po_id: poId });
export const decidePo = (poId: string, approve: boolean, reason = "") => rpc<string>("inv_po_decide", { _po_id: poId, _approve: approve, _reason: reason });
export const closePo = (poId: string, reason: string) => rpc<string>("inv_po_close", { _po_id: poId, _reason: reason });
export const receivePo = (poId: string, p: {
  request_key: string; challan_number: string; invoice_number?: string; vehicle_number?: string; receipt_date?: string; notes?: string;
  lines: { po_line_id: string; accepted_qty: number; rejected_qty: number; reject_reason?: string }[];
}) => rpc<string>("inv_po_receive", { _po_id: poId, _p: p });

export type PoTimeline = {
  po: { id: string; po_number: string; status: string; po_date: string; created_at: string; expected_date: string | null; notes: string;
    close_reason: string; closed_at: string | null; approval_status: string; rejection_reason: string; vendor_id: string; vendor_name: string;
    vendor_state: string; warehouse_id: string; warehouse_name: string; created_by_name: string | null;
    money: { subtotal: number; tax_total: number; grand_total: number } | null; extra_costs: number | null };
  lines: { id: string; item_id: string; item_name: string; colour: string; size_value: string; ordered_qty: number; received_qty: number;
    accepted_qty: number; rejected_qty: number; pending_qty: number; unit_price: number | null; tax_percent: number | null; line_total: number | null }[];
  schedules: { id: string; po_line_id: string; due_date: string | null; qty: number; note: string; sort_order: number }[];
  receipts: { id: string; grn_number: string; receipt_date: string; received_at: string | null; challan_number: string; invoice_number: string;
    vehicle_number: string; notes: string;
    lines: { po_line_id: string; item_id: string; size_value: string; accepted_qty: number; rejected_qty: number; reject_reason: string }[] }[];
};
export const poTimeline = (poId: string) => rpc<PoTimeline | null>("inv_po_timeline", { _po_id: poId });

/** Split a quantity into n deliveries as evenly as possible (first ones larger). */
export function splitEvenly(total: number, parts: number): number[] {
  const n = Math.max(1, Math.floor(parts));
  const whole = Math.max(0, Math.floor(total));
  const base = Math.floor(whole / n);
  const extra = whole - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

export type TrancheStatus = { id: string; po_line_id: string; due_date: string | null; qty: number; delivered: number; state: "done" | "part" | "due" | "late" };

/**
 * Which planned deliveries are done: accepted quantity fills each line's
 * tranches in date order (first planned, first filled).
 */
export function trancheProgress(
  schedules: PoTimeline["schedules"],
  lines: Pick<PoTimeline["lines"][number], "id" | "accepted_qty">[],
  today: string = todayIST(),
): TrancheStatus[] {
  const left = new Map(lines.map((l) => [l.id, Number(l.accepted_qty) || 0]));
  const sorted = [...schedules].sort((a, b) =>
    (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31") || a.sort_order - b.sort_order);
  return sorted.map((s) => {
    const avail = left.get(s.po_line_id) ?? 0;
    const delivered = Math.min(avail, Number(s.qty));
    left.set(s.po_line_id, avail - delivered);
    const state: TrancheStatus["state"] = delivered >= Number(s.qty) ? "done"
      : delivered > 0 ? "part"
      : s.due_date && s.due_date < today ? "late" : "due";
    return { id: s.id, po_line_id: s.po_line_id, due_date: s.due_date, qty: Number(s.qty), delivered, state };
  });
}

/** Cheapest vendor per item/size from rate-card rows (size row beats the product-wide row). */
export function bestVendorPrices<T extends { vendor_id: string; item_id: string; size_value: string; unit_price: number; tax_percent: number }>(
  cards: T[], itemId: string, size: string,
): { vendor_id: string; unit_price: number; tax_percent: number; landed: number }[] {
  const byVendor = new Map<string, T>();
  for (const c of cards) {
    if (c.item_id !== itemId || (c.size_value !== size && c.size_value !== "")) continue;
    const cur = byVendor.get(c.vendor_id);
    if (!cur || (cur.size_value === "" && c.size_value === size)) byVendor.set(c.vendor_id, c);
  }
  return Array.from(byVendor.values())
    .map((c) => ({ vendor_id: c.vendor_id, unit_price: Number(c.unit_price), tax_percent: Number(c.tax_percent),
      landed: Math.round(Number(c.unit_price) * (1 + Number(c.tax_percent) / 100) * 100) / 100 }))
    .sort((a, b) => a.landed - b.landed);
}

// ---------------------------------------------------------------- requests --
export type RequestRow = {
  id: string; request_number: string; status: "open" | "on_the_way" | "fulfilled" | "rejected" | "cancelled"; reason: string; note: string;
  created_at: string; closed_at: string | null; closed_note: string; po_id: string | null; po_number: string | null;
  requester_type: "guard" | "field_officer" | "branch"; requester_id: string; requester_name: string;
  holder_type: HolderType; holder_id: string; holder_name: string; can_act: boolean; can_forward: boolean;
  lines: { item_id: string; item_name: string; colour: string; size_value: string; qty: number; holder_has: number }[];
  events: { at: string; action: string; note: string; holder_name: string | null }[];
};
export const listRequests = (box: "mine" | "inbox" | "all", status: "active" | "closed" | "all" = "active") =>
  rpc<RequestRow[]>("inv_request_list", { _box: box, _status: status, _limit: 200 });
export const createRequest = (p: { request_key: string; reason: string; note?: string; branch_id?: string | null; lines: QtyLine[] }) =>
  rpc<string>("inv_request_create", { _p: p });
export const forwardRequest = (id: string, note = "") => rpc<string>("inv_request_forward", { _id: id, _note: note });
export const sendStockForRequest = (id: string, p: { request_key: string; vehicle_number?: string; driver_name?: string; driver_phone?: string; notes?: string }) =>
  rpc<string>("inv_request_send_stock", { _id: id, _p: p });
export const linkRequestPo = (id: string, poId: string) => rpc<void>("inv_request_link_po", { _id: id, _po_id: poId });
export const closeRequest = (id: string, action: "reject" | "cancel", note = "") =>
  rpc<string>("inv_request_close", { _id: id, _action: action, _note: note });

export const REQUEST_REASONS = [
  { value: "new_joiner", label: "New joiner — first uniform" },
  { value: "torn", label: "Old one is torn / worn out" },
  { value: "size", label: "Wrong size" },
  { value: "lost", label: "Lost" },
  { value: "other", label: "Other" },
] as const;

export const REQUEST_STATUS_LABEL: Record<RequestRow["status"], string> = {
  open: "Waiting",
  on_the_way: "On the way",
  fulfilled: "Done",
  rejected: "Not approved",
  cancelled: "Cancelled",
};

/** Auto-suggest: can the current holder fulfil every line from own stock? */
export function requestSuggestion(r: Pick<RequestRow, "lines" | "can_forward" | "requester_type">): "give" | "send" | "forward" | "order" {
  const enough = r.lines.every((l) => Number(l.holder_has) >= Number(l.qty));
  if (enough) return r.requester_type === "guard" ? "give" : "send";
  return r.can_forward ? "forward" : "order";
}

export const REQUEST_EVENT_LABEL: Record<string, string> = {
  raised: "Asked",
  forwarded: "Sent up to",
  stock_sent: "Stock sent to",
  stock_arrived: "Stock arrived at",
  stock_called_back: "Stock called back",
  stock_not_received: "Nothing accepted",
  po_raised: "Ordered from vendor",
  fulfilled: "Done",
  rejected: "Not approved",
  cancelled: "Cancelled",
};

// ------------------------------------------------------------ reports etc. --
export type TrackingRow = {
  id: string; at: string; type: string; place_type: PlaceType; place_id: string; place: string | null; item_id: string; item_name: string;
  colour: string; size_value: string; qty: number; notes: string; reference_type: string; reference_id: string | null; document: string;
  value: number | null;
};
export const tracking = (p: { from?: string; to?: string; holder_type?: PlaceType | null; holder_id?: string | null; item_id?: string | null; limit?: number; offset?: number }) =>
  rpc<{ total: number; rows: TrackingRow[] }>("inv_tracking", { _p: p });

export type HolderSummaryRow = { id: string; name: string | null; received: number; sent: number; on_hand: number; last_at: string | null; value_received: number | null; value_on_hand: number | null };
export const holderSummary = (type: PlaceType, from: string, to: string) =>
  rpc<HolderSummaryRow[]>("inv_holder_summary", { _type: type, _from: from, _to: to });

export type MoneySummary = {
  from: string; to: string; purchase_cost: number; purchased_qty: number; issue_value: number; cost_of_issued: number; issued_qty: number;
  transport: number; other: number; vendor_returns: number; margin: number; stock_value: Record<string, number>;
  by_branch: { id: string | null; name: string; issue_value: number; cost: number; transport: number; margin: number }[];
  by_giver: { type: string; id: string; name: string | null; issue_value: number; cost: number; margin: number; qty: number }[];
  by_employee: { id: string; name: string | null; issue_value: number; cost: number; qty: number }[];
};
export const moneySummary = (from: string, to: string) => rpc<MoneySummary>("inv_money_summary", { _from: from, _to: to });

export type DashboardCard = {
  /** true when counts are limited to the person's own branches / team. */
  scoped?: boolean;
  stock_pieces: number; hq_pieces: number | null; stock_value: number | null; damaged_pieces: number; low_stock: number;
  open_requests: number; waiting_handovers: number; in_transit: number; open_pos: number;
} | null;
export const dashboardCard = () => rpc<DashboardCard>("inv_dashboard_card");

/** Places the signed-in person may move stock out of (decided by the server). */
export type MyPlace = { location_type: HolderType; location_id: string; label: string; sub: string | null; is_default: boolean };
export const placesICanActFor = (sub: "transfers" | "issuances" | "collections" | "stock_report" = "transfers") =>
  rpc<MyPlace[]>("inv_places_i_can_act_for", { _sub: sub });

/** Recent guard hand-overs / take-backs / collections, with names filled in by the server. */
export type HandoverHistoryRow = {
  id: string; issuance_number: string; kind: "issue" | "return" | "collection"; status: string;
  source_type: string; source_id: string; destination_type: string; destination_id: string;
  batch_id: string | null; created_at: string; acknowledged_at: string | null; cancel_reason: string | null;
  source_label: string | null; destination_label: string | null;
  inv_issuance_lines: { item_id: string; size_value: string; qty: number; return_reason: string | null }[] | null;
};
export const recentHandovers = (limit = 200) => rpc<HandoverHistoryRow[]>("inv_recent_handovers", { _limit: limit });

/** What a person still holds (exit checklist "Not returned"). */
export type PersonHolding = { item_id: string; item_name: string; colour: string | null; size_value: string; qty: number; issue_price: number | null };
export const personHoldings = (personId: string) => rpc<PersonHolding[]>("inv_person_holdings", { _person: personId });
export const lowStockRows = () =>
  rpc<{ item_id: string; item_name: string; size_value: string; qty: number; reorder_level: number }[]>("inv_low_stock_rows");
export const itemCostList = () =>
  rpc<{ item_id: string; standard_cost: number; last_purchase_price: number | null; last_purchase_vendor_id: string | null; last_purchase_at: string | null }[]>("inv_item_cost_list");

/** Plain-words names for ledger movement types. */
export const MOVEMENT_LABEL: Record<string, string> = {
  PO_RECEIPT: "Delivery from vendor",
  TRANSFER_OUT: "Sent",
  TRANSFER_IN: "Received",
  TRANSFER_REJECTED: "Rejected — came back",
  TRANSFER_CANCELLED: "Transfer called back",
  ISSUE_GUARD_OUT: "Given to guard",
  ISSUE_GUARD_IN: "Received from issuer",
  GUARD_RETURN_OUT: "Returned by guard",
  GUARD_RETURN_IN: "Return received",
  COLLECTION_OUT: "Collected on exit",
  COLLECTION_IN: "Collected on exit",
  EARLIER_HOLDING: "Held before system",
  DEFECTIVE_OUT: "Damaged stock cleared",
  REPAIRED_IN: "Repaired — back to stock",
  WRITE_OFF: "Written off",
  VENDOR_RETURN: "Sent back to vendor",
  ADJUSTMENT: "Stock count / opening",
  STOCK_CORRECTION: "Stock correction",
};
export function movementLabel(t: string): string {
  return MOVEMENT_LABEL[t] ?? t.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

/** "Shirt · Blue" style product name. */
export function productName(name: string, colour?: string | null): string {
  const c = (colour ?? "").trim();
  return c && !name.toLowerCase().includes(c.toLowerCase()) ? `${name} · ${c}` : name;
}

export function inr(n: number | null | undefined): string {
  return formatMoney(Number(n ?? 0));
}

// ------------------------------------------------------- distribution --
/** State-wise distribution (owner 21-Dec): one feed `inv_distribution` — states, or one state's full chain. */
export type DistDoc = { no: string; date: string; status: string; qty: number; received: number; value: number; cost: number | null; items: string };
export type DistGuard = { id: string; name: string | null; code: string | null; unit: string | null; qty: number; value: number; status: "received" | "waiting"; last: string; docs: DistDoc[] };
export type DistOfficer = { id: string; name: string | null; code: string | null; qty: number; value: number; given_qty: number; docs: DistDoc[]; guards: DistGuard[] };
export type DistWithout = { id: string; name: string | null; code: string | null; unit: string | null; waiting: boolean };
export type DistBranch = {
  id: string; name: string; sent_qty: number; received_qty: number; value: number; cost: number | null; shipments: DistDoc[];
  field_officers: DistOfficer[]; direct_guards: DistGuard[]; guards_total: number; without_count: number; without: DistWithout[];
};
export type DistState = {
  state: string; branches: number; branches_sent: number; sent_qty: number; received_qty: number; value: number; cost: number | null;
  fo_count: number; fo_qty: number; guard_qty: number; guard_value: number; guards_received: number; guards_waiting: number;
  guards_total: number; guards_without: number;
};
export async function distributionStates(from: string | null, to: string | null): Promise<{ can_costs: boolean; states: DistState[] }> {
  const { data, error } = await supabase.rpc("inv_distribution" as never, { _p: { from, to } } as never);
  if (error) throw new Error(cleanDbError(error.message));
  return data as unknown as { can_costs: boolean; states: DistState[] };
}
export async function distributionState(state: string, from: string | null, to: string | null): Promise<{ state: string; can_costs: boolean; branches: DistBranch[] }> {
  const { data, error } = await supabase.rpc("inv_distribution" as never, { _p: { state, from, to } } as never);
  if (error) throw new Error(cleanDbError(error.message));
  return data as unknown as { state: string; can_costs: boolean; branches: DistBranch[] };
}
