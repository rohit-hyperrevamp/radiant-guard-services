// "My pending" — everything that waits on the signed-in person, from one RPC
// (`my_pending_items()`, db/prod-migrations/20261212233000_my_pending_items.sql).
// The server decides what is mine (Workflow Manager steps, Access Control
// switches, owner checks); this file only orders and groups the rows, and drops
// notification types the person's Access Control hides — the same rule the
// bell uses (notification-access.ts).

import { notificationModuleKey } from "./notification-access";

export type MyPendingKind =
  | "approval"
  | "interview"
  | "document_review"
  | "document"
  | "task"
  | "sales"
  | "transport"
  | "handover"
  | "presence"
  | "travel"
  | "expense"
  | "rate_revision"
  | "arrears"
  | "contract_edit"
  | "client_query"
  | "sheet_approve"
  | "payroll_process"
  | "bank_file"
  | "delivery"
  | "asset"
  | "notification";

export type MyPendingSeverity = "high" | "normal" | "low";

export type MyPendingItem = {
  kind: MyPendingKind | string;
  item_key: string;
  title: string;
  detail: string | null;
  count: number;
  due_at: string | null;
  since: string | null;
  link: string;
  severity: MyPendingSeverity | string;
  /** Notification type for `notification` rows (module filter); null otherwise. */
  ref: string | null;
};

export type MyPendingGroup = {
  kind: string;
  label: string;
  /** Sum of the rows' counts (people/items waiting), not the number of rows. */
  total: number;
  high: number;
  items: MyPendingItem[];
};

export const MY_PENDING_QK = ["my-pending-items"] as const;

/** Group order = what to do first: decisions others wait on, then my own to-dos, then notices. */
export const MY_PENDING_GROUPS: { kind: string; label: string }[] = [
  { kind: "approval", label: "Approvals waiting on you" },
  { kind: "client_query", label: "Client queries to answer" },
  { kind: "sheet_approve", label: "Attendance to approve" },
  { kind: "payroll_process", label: "Payroll to process" },
  { kind: "bank_file", label: "Salary payment files" },
  { kind: "document_review", label: "Documents to verify" },
  { kind: "interview", label: "Interviews" },
  { kind: "hire_request", label: "Hiring requests" },
  { kind: "presence", label: "Presence checks" },
  { kind: "handover", label: "Uniform hand-over" },
  { kind: "delivery", label: "Uniform deliveries" },
  { kind: "asset", label: "Company items" },
  { kind: "document", label: "My documents" },
  { kind: "task", label: "Tasks" },
  { kind: "sales", label: "Sales" },
  { kind: "rate_revision", label: "Rate revisions" },
  { kind: "contract_edit", label: "Contracts you may edit" },
  { kind: "arrears", label: "Arrears to settle" },
  { kind: "transport", label: "Transport claims" },
  { kind: "travel", label: "Travel claims" },
  { kind: "expense", label: "Bills to attach" },
  { kind: "notification", label: "Unread notifications" },
];

const SEVERITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

const time = (iso: string | null) => (iso ? new Date(iso).getTime() : Number.POSITIVE_INFINITY);

/**
 * Drop notification rows for modules the person cannot open, then group by
 * kind in MY_PENDING_GROUPS order (unknown kinds go last under their own name).
 * Inside a group: urgent first, then oldest / soonest due.
 */
export function groupMyPending(rows: MyPendingItem[], can: (moduleKey: string) => boolean): MyPendingGroup[] {
  const visible = rows.filter((r) => {
    if (r.kind !== "notification") return true;
    const moduleKey = notificationModuleKey(r.ref);
    return !moduleKey || can(moduleKey);
  });
  const byKind = new Map<string, MyPendingItem[]>();
  for (const r of visible) {
    if (!r || !(Number(r.count) > 0)) continue;
    const list = byKind.get(r.kind) ?? [];
    list.push(r);
    byKind.set(r.kind, list);
  }
  const order = [
    ...MY_PENDING_GROUPS,
    ...[...byKind.keys()].filter((k) => !MY_PENDING_GROUPS.some((g) => g.kind === k)).map((k) => ({ kind: k, label: k.replace(/_/g, " ") })),
  ];
  const groups: MyPendingGroup[] = [];
  for (const { kind, label } of order) {
    const items = byKind.get(kind);
    if (!items?.length) continue;
    items.sort(
      (a, b) =>
        (SEVERITY_RANK[a.severity] ?? 1) - (SEVERITY_RANK[b.severity] ?? 1) ||
        Math.min(time(a.due_at), time(a.since)) - Math.min(time(b.due_at), time(b.since)) ||
        a.item_key.localeCompare(b.item_key),
    );
    groups.push({
      kind,
      label,
      total: items.reduce((n, i) => n + Number(i.count || 0), 0),
      high: items.filter((i) => i.severity === "high").reduce((n, i) => n + Number(i.count || 0), 0),
      items,
    });
  }
  return groups;
}

/** Work waiting on me and unread notices are different things: notices are one quiet line, never part of the count. */
export function splitNotices(groups: MyPendingGroup[]): { work: MyPendingGroup[]; unread: number } {
  return {
    work: groups.filter((g) => g.kind !== "notification"),
    unread: groups.filter((g) => g.kind === "notification").reduce((n, g) => n + g.total, 0),
  };
}

/** How late, in words a person can act on: days up to two months, then simply "Overdue". */
export function lateText(days: number): string {
  const d = Math.max(1, Math.round(days));
  return d > 60 ? "Overdue" : `${d}d late`;
}

/** Split a server link ("/admin/x?a=1") into router `to` + `search`; true / false become real switches, as in the address bar. */
export function splitPendingLink(link: string): { to: string; search: Record<string, string | boolean> } {
  const [path, query = ""] = (link || "/admin/dashboard").split("?");
  return { to: path || "/admin/dashboard", search: Object.fromEntries([...new URLSearchParams(query)].map(([k, v]) => [k, v === "true" ? true : v === "false" ? false : v])) };
}
