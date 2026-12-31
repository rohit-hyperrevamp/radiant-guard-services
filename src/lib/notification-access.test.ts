import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filterNotificationsByAccess, isPersonalNoticeLink, notificationModuleKey } from "./notification-access";

/** Every notice type the database sends → the module that must be open to see it (null = always seen). */
const TYPES: Record<string, string | null> = {
  own_night_route: null, "night_route:approve": "field_sense", "night_route:accepted": "field_sense", "night_route:declined": "field_sense", "night_route:noanswer": "field_sense", "night_route:site": "field_sense", "night_route:urgent": "field_sense", "night_route:closed": "field_sense",
  own_visit_request: null, "field_visit:accepted": "field_sense", "field_visit:declined": "field_sense", "field_visit:cancelled": "field_sense", "field_visit:completed": "field_sense",
  "client_meeting:due": "field_sense",
  own_deployment: null, own_deployment_cancelled: null, "deployment:accepted": "field_sense", "deployment:declined": "field_sense", "deployment:done": "field_sense", "deployment:noanswer": "field_sense",
  temporary_days: null, temporary_ending: null, document_followup: null,
  login_new_device: null, // the person's own account
  // the person's own item, or sent to one named person
  "attendance_due:": "attendance", "attendance_due:late": "attendance", own_payroll_rejected: null,
  own_uniform: null, own_id_card: null, own_uniform_request: null, own_document: null, own_exit_update: null, own_hire_request: null, own_exit_request: null, own_proposal_sent: null,
  rehire_request_pending: null, rehire_request_progress: null, rehire_request_completed: null, rehire_request_rejected: null,
  candidate_approved_for_fo: null, candidate_issuance_pending: null, candidate_rejected: null, welcome_onboarded: null, client_query: null, new_site: null,
  "approval:": null, "approval:no_approver": null, own_request_waiting: null, "revised_rates:allowed": null, "revised_rates:approved": null, "revised_rates:sent": null,
  duty_assigned: null, duty_accepted: null, duty_declined: null, duty_cancelled: null, duty_last_day: null, duty_finished: null,
  reliever_wait: null, shift_absence: null, shift_absence_reply: null, presence_check: null, presence_check_: null, presence_check_not_proper: null, presence_check_moved_away: null, presence_check_nudge: null,
  own_duty_closed: null, own_vehicle: null, vehicles_assignment: "vehicles",
  driver_trip: null, driver_trip_cancelled: null, driver_expense_: null,
  driver_fastag_acknowledged: null, driver_fastag_cancelled: null, driver_fastag_recharged: null,
  held_asset_issued: null, held_asset_returned: null, new_team_member: null, document_submitted: null,
  interview_assigned: null, interview_accepted: null, interview_declined: null, interview_unassigned: null, interview_cancelled: null, interview_result: null,
  "task:assigned": null, "task:acknowledged": null, "task:due_soon": null, "task:overdue": null, "task:reassigned": null, "task:watching": null, "task:rescheduled": null, "task:comment": null,
  "task:extension_requested": null, "task:extension_approved": null, "task:extension_rejected": null, "task:completed": null,
  "task:reopen": null, "task:cancel": null, "task:submitted": null, "task:accepted": null,
  "legal_hearing:": null, "case_hearing:set": null, "case_hearing:": null,
  // a team's work: only people who can open the module
  document_review: "employees",
  inventory_issuances: "inventory", inventory_requests: "inventory", inventory_transfers: "inventory", inventory_stock: "inventory",
  inventory_cap: "inventory", inventory_purchase_orders: "inventory", inventory_goods_receipts: "inventory", inventory_demands: "inventory",
  recruitment: "recruitment", crm_lead: "sales_marketing", crm_alert: "sales_marketing",
  "contract_expiry:": "contracts", invoice_pending_weekly: "invoice",
  vehicles_expiry_: "vehicles", vehicles_trip_: "vehicles", vehicles_trip_unanswered: "vehicles", vehicles_trip_started: "vehicles", vehicles_trip_reached: "vehicles", vehicles_fastag_recharge: "vehicles", vehicles_expense_submitted: "vehicles", vehicles_expense_travel_submitted: "vehicles",
};

/** Split "a, f(b, c), 'd,e'" on its outer commas; stops at the closing bracket or the end of the statement. */
function args(text: string, max: number): string[] {
  const out: string[] = [];
  let depth = 0, quote = false, cur = "";
  for (const ch of text) {
    if (quote) { cur += ch; if (ch === "'") quote = false; continue; }
    if (ch === "'") { quote = true; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") { if (depth === 0) break; depth--; }
    if ((ch === "," && depth === 0) || ch === ";") { out.push(cur); cur = ""; if (ch === ";" || out.length >= max) return out; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
const literals = (sql: string) => [...sql.matchAll(/(?:^|THEN|ELSE)\s*'([a-z_]+(?::[a-z_]*)?)'/gi)].map((m) => m[1]!);

function typesSentByTheDatabase(): Map<string, string> {
  const found = new Map<string, string>();
  for (const dir of ["db/prod-migrations", "supabase/migrations"]) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
      const sql = readFileSync(`${dir}/${file}`, "utf8").replace(/--[^\n]*/g, "");
      // helper(user, TYPE, …) and task_notify(user, task, TYPE, …)
      for (const m of sql.matchAll(/\b(inv_notify|rec_notify|transport_notify|crm_notify_user|task_notify|task_notify_all)\s*\(/g)) {
        const at = m[1] === "task_notify" ? 2 : 1;
        for (const t of literals((args(sql.slice(m.index! + m[0].length, m.index! + 1500), at + 1)[at] ?? "").trim())) found.set(t, file);
      }
      for (const m of sql.matchAll(/insert\s+into\s+(?:public\.)?notifications\s*\(([^)]*)\)\s*(?:values\s*\(|select\s+(?:distinct\s+)?)/gi)) {
        const at = m[1]!.split(",").map((c) => c.trim()).indexOf("type");
        for (const t of literals((args(sql.slice(m.index! + m[0].length, m.index! + m[0].length + 1500), at + 1)[at] ?? "").trim())) found.set(t, file);
      }
    }
  }
  return found;
}

describe("notice access", () => {
  it("knows every type the database sends", () => {
    const sent = typesSentByTheDatabase();
    expect(sent.size).toBeGreaterThan(30);
    expect([...sent].filter(([t]) => !(t in TYPES))).toEqual([]);
  });
  it("puts each type behind the right module", () => {
    for (const [type, module] of Object.entries(TYPES)) expect([type, notificationModuleKey(type)]).toEqual([type, module]);
  });
  it("shows notices about a person's own item to people without the module", () => {
    const own = [
      { type: "inventory_issuances", link: "/admin/my-inventory" },
      { type: "document_review", link: "/admin/profile" },
      { type: "recruitment", link: "/admin/dashboard" },
      { type: "rehire_request_rejected", link: "/admin/hr/joiners?rehire=1" },
      { type: "own_uniform", link: "/admin/my-inventory" },
    ];
    expect(filterNotificationsByAccess(own, () => false)).toEqual(own);
    expect(filterNotificationsByAccess([{ type: "inventory_issuances", link: "/admin/inventory/issuances" }], () => false)).toEqual([]);
  });
  it("treats only personal pages as personal", () => {
    expect(isPersonalNoticeLink("/admin/profile?tab=documents")).toBe(true);
    expect(isPersonalNoticeLink("/admin/dashboard/")).toBe(true);
    expect(isPersonalNoticeLink("/admin/profiles")).toBe(false);
    expect(isPersonalNoticeLink("")).toBe(false);
  });
});
