import { formatDate } from "@/lib/format";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import {
  Activity,
  CalendarRange,
  Download,
  Filter,
  Search,
  ShieldAlert,
} from "lucide-react";
import { downloadCsv } from "@/lib/csv-export";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { InsightStrip } from "@/components/viz/InsightStrip";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSessionState } from "@/lib/use-session-state";
import { DataPagination, usePagination } from "@/components/DataPagination";

export const Route = createFileRoute("/admin/system-logs")({
  component: SystemLogsPage,
});

type LogRow = {
  id: string;
  created_at: string;
  module: string;
  action: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  user_phone: string;
  user_id: string | null;
  user_role: string;
  ip_address: string;
  user_agent: string;
  status: string;
  error_message: string;
  details: Record<string, unknown>;
  actor_name?: string;
  actor_designation?: string;
  actor_department?: string;
  actor_employee_code?: string;
  source?: string;
};

type RangePreset = "today" | "yesterday" | "this_month" | "custom";

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function endOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}
function startOfMonth(d: Date) {
  const x = new Date(d);
  x.setDate(1);
  x.setHours(0, 0, 0, 0);
  return x;
}
function fmtIso(d: Date) {
  return d.toISOString().slice(0, 10);
}

function resolveRange(preset: RangePreset, from: string, to: string): { from: Date; to: Date } {
  const now = new Date();
  if (preset === "today") return { from: startOfDay(now), to: endOfDay(now) };
  if (preset === "yesterday") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { from: startOfDay(y), to: endOfDay(y) };
  }
  if (preset === "this_month") return { from: startOfMonth(now), to: endOfDay(now) };
  // custom
  const f = from ? new Date(from + "T00:00:00") : startOfDay(now);
  const t = to ? new Date(to + "T23:59:59.999") : endOfDay(now);
  return { from: f, to: t };
}

const ACTION_COLORS: Record<string, string> = {
  create: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  update: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  delete: "bg-red-500/15 text-red-700 dark:text-red-300",
  enable: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  disable: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  login: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  logout: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
};

function SystemLogsPage() {
  const [preset, setPreset] = useState<RangePreset>("today");
  const [from, setFrom] = useState<string>(fmtIso(new Date()));
  const [to, setTo] = useState<string>(fmtIso(new Date()));
  const [user, setUser] = useState("");
  const [moduleFilter, setModuleFilter] = useSessionState<string>("admin.system-logs:moduleFilter", "all");
  const [actionFilter, setActionFilter] = useSessionState<string>("admin.system-logs:actionFilter", "all");
  const [statusFilter, setStatusFilter] = useSessionState<string>("admin.system-logs:statusFilter", "all");
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<LogRow | null>(null);

  const range = useMemo(() => resolveRange(preset, from, to), [preset, from, to]);

  const { data: logs = [] } = useQuery({
    queryKey: [
      "system_logs",
      range.from.toISOString(),
      range.to.toISOString(),
      user,
      moduleFilter,
      actionFilter,
      statusFilter,
    ],
    queryFn: async (): Promise<LogRow[]> => {
      let q = supabase
        .from("system_logs" as never)
        .select("*")
        .gte("created_at", range.from.toISOString())
        .lte("created_at", range.to.toISOString())
        .order("created_at", { ascending: false })
        .limit(1000);
      if (user.trim()) q = q.ilike("user_phone", `%${user.trim()}%`);
      if (moduleFilter !== "all") q = q.eq("module", moduleFilter);
      if (actionFilter !== "all") q = q.eq("action", actionFilter);
      if (statusFilter !== "all") q = q.eq("status", statusFilter);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as LogRow[];
    },
  });

  const modules = useMemo(
    () => Array.from(new Set(logs.map((l) => l.module))).sort(),
    [logs],
  );
  const actions = useMemo(
    () => Array.from(new Set(logs.map((l) => l.action))).sort(),
    [logs],
  );

  const deferredText = useDeferredValue(text);
  const filtered = useMemo(() => {
    const t = deferredText.trim().toLowerCase();
    if (!t) return logs;
    return rankBySearch(logs, t, (l) => [l.module, l.action, l.entity_label, l.actor_name, l.entity_type, l.user_phone, l.ip_address, l.error_message]);
  }, [logs, deferredText]);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="System Logs"
        description="Audit trail of every action across the platform — auth, edits, toggles, deletes."
        crumbs={[
          { label: "Control Center", to: "/admin/control-center" },
          { label: "System Logs" },
        ]}
        kpis={
          <>
            <PageStat
              label="Log entries"
              value={logs.length.toLocaleString("en-IN")}
              sub={logs.length >= 1000 ? "latest 1,000 in this range" : "in the selected range"}
              active={statusFilter === "all"}
              onClick={() => setStatusFilter("all")}
            />
            {(["success", "failure"] as const).map((st) => (
              <PageStat
                key={st}
                label={st === "success" ? "Success" : "Failure"}
                value={logs.filter((l) => l.status === st).length.toLocaleString("en-IN")}
                active={statusFilter === st}
                onClick={() => setStatusFilter(statusFilter === st ? "all" : st)}
              />
            ))}
          </>
        }
      />
      <InsightStrip
        className="mb-4"
        items={[
          { label: "Modules", value: modules.length.toLocaleString("en-IN"), sub: "with entries in these logs" },
          { label: "Actions", value: actions.length.toLocaleString("en-IN"), sub: "distinct action types" },
          { label: "People", value: new Set(logs.map((l) => l.actor_name || l.user_phone).filter(Boolean)).size.toLocaleString("en-IN"), sub: "who acted" },
        ]}
      />

      <div className="mb-4 grid gap-3 rounded-2xl border border-border bg-card p-4 lg:grid-cols-12">
        <div className="lg:col-span-3">
          <Label className="mb-1.5 block text-xs">Date range</Label>
          <Select value={preset} onValueChange={(v) => setPreset(v as RangePreset)}>
            <SelectTrigger className="h-10">
              <CalendarRange className="mr-2 h-4 w-4 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="yesterday">Yesterday</SelectItem>
              <SelectItem value="this_month">This month</SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {preset === "custom" && (
          <>
            <div className="lg:col-span-2">
              <Label className="mb-1.5 block text-xs">From</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-10" />
            </div>
            <div className="lg:col-span-2">
              <Label className="mb-1.5 block text-xs">To</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-10" />
            </div>
          </>
        )}
        <div className={preset === "custom" ? "lg:col-span-2" : "lg:col-span-3"}>
          <Label className="mb-1.5 block text-xs">User (phone)</Label>
          <Input
            value={user}
            onChange={(e) => setUser(e.target.value)}
            placeholder="e.g. 9876543210"
            className="h-10"
          />
        </div>
        <div className={preset === "custom" ? "lg:col-span-3" : "lg:col-span-3"}>
          <Label className="mb-1.5 block text-xs">Module</Label>
          <Select value={moduleFilter} onValueChange={setModuleFilter}>
            <SelectTrigger className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All modules</SelectItem>
              {modules.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="lg:col-span-3">
          <Label className="mb-1.5 block text-xs">Action</Label>
          <Select value={actionFilter} onValueChange={setActionFilter}>
            <SelectTrigger className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All actions</SelectItem>
              {actions.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="lg:col-span-3">
          <Label className="mb-1.5 block text-xs">Status</Label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="success">Success</SelectItem>
              <SelectItem value="failure">Failure</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="lg:col-span-9">
          <Label className="mb-1.5 block text-xs">Search</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search module, action, entity, user, IP, error…"
              className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30"
            />
          </div>
        </div>
        <div className="flex items-end lg:col-span-3">
          <Button
            variant="outline"
            className="h-10 w-full"
            onClick={() =>
              downloadCsv(
                "system-logs",
                filtered.map((l) => ({
                  When: formatDate(l.created_at, true),
                  Module: l.module,
                  Action: l.action,
                  "Entity Type": l.entity_type,
                  "Entity Label": l.entity_label,
                  "Entity ID": l.entity_id,
                  User: l.user_phone,
                  Role: l.user_role,
                  "Done by": l.actor_name ?? "",
                  Designation: l.actor_designation ?? "",
                  Department: l.actor_department ?? "",
                  IP: l.ip_address,
                  Status: l.status,
                  Error: l.error_message,
                  Details: l.details,
                  "User Agent": l.user_agent,
                })),
              )
            }
            disabled={filtered.length === 0}
          >
            <Download className="mr-2 h-4 w-4" />
            Export
          </Button>
        </div>
      </div>

      <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
        <div className="inline-flex items-center gap-1.5">
          <Filter className="h-3.5 w-3.5" />
          {filtered.length} {filtered.length === 1 ? "entry" : "entries"}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3" data-col="actions">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Changes</th>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">IP</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((l) => (
                <tr
                  key={l.id}
                  className="cursor-pointer hover:bg-secondary/30"
                  onClick={() => setSelected(l)}
                >
                  <td className="whitespace-nowrap px-4 py-3 text-foreground/80">
                    {formatDate(l.created_at, true)}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground">{l.module}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${ACTION_COLORS[l.action] ?? "bg-muted text-muted-foreground"}`}
                    >
                      {l.action}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-foreground/90">
                    {l.entity_label || l.entity_type || "—"}
                  </td>
                  <td className="px-4 py-3 text-foreground/80">
                    <ChangesSummary details={l.details} />
                  </td>
                  <td className="px-4 py-3 text-foreground/80">
                    <div className="font-medium text-foreground">{l.actor_name || l.user_phone || "—"}</div>
                    <div className="text-xs text-muted-foreground">{[l.actor_designation, l.actor_department].filter(Boolean).join(" · ") || l.user_role || ""}</div>
                  </td>
                  <td className="px-4 py-3 text-foreground/70">{l.ip_address || "—"}</td>
                  <td className="px-4 py-3">
                    {l.status === "failure" ? (
                      <Badge variant="destructive" className="gap-1">
                        <ShieldAlert className="h-3 w-3" />
                        failure
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="gap-1">
                        <Activity className="h-3 w-3" />
                        success
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-sm text-muted-foreground">
                    No log entries for this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </div>

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Log entry</DialogTitle>
            <DialogDescription>
              {selected && formatDate(selected.created_at, true)}
            </DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="grid gap-3 text-sm">
              <Field label="Module" value={selected.module} />
              <Field label="Action" value={selected.action} />
              <Field
                label="Entity"
                value={`${selected.entity_type}${selected.entity_label ? ` · ${selected.entity_label}` : ""}${selected.entity_id ? ` (#${selected.entity_id})` : ""}`}
              />
              <Field label="Done by" value={selected.actor_name || "—"} />
              <Field label="Designation / department" value={[selected.actor_designation, selected.actor_department].filter(Boolean).join(" · ") || "—"} />
              <Field label="Employee ID / phone / role" value={`${selected.actor_employee_code || "—"} · ${selected.user_phone || "—"} · ${selected.user_role || "—"}`} />
              <Field label="Recorded by" value={selected.source === "database" ? "System record (automatic)" : "App screen"} />
              <Field label="IP address" value={selected.ip_address || "—"} />
              <Field label="User agent" value={selected.user_agent || "—"} />
              <Field label="Status" value={selected.status} />
              {selected.error_message && (
                <Field label="Error" value={selected.error_message} />
              )}
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Details
                </div>
                <DetailsView details={selected.details} />
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="col-span-2 break-all text-foreground/90">{value}</div>
    </div>
  );
}

function formatScalar(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return v.length > 60 ? v.slice(0, 57) + "…" : v;
  return JSON.stringify(v);
}

type FlatChange = { path: string; from: unknown; to: unknown };

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Try to find a stable label for an object in an array (resource, component, etc.) */
function itemLabel(v: unknown, idx: number): string {
  if (isObj(v)) {
    const o = v as Record<string, unknown>;
    for (const k of ["name", "label", "title", "designation", "code"]) {
      const val = o[k];
      if (typeof val === "string" && val.trim()) return val;
    }
  }
  return `#${idx + 1}`;
}

/** Recursively flatten a diff into human-readable scalar-level changes. */
function flattenDiff(from: unknown, to: unknown, path = ""): FlatChange[] {
  // Equal — nothing
  if (JSON.stringify(from) === JSON.stringify(to)) return [];

  // Both arrays — pair by name/label when possible, else by index
  if (Array.isArray(from) && Array.isArray(to)) {
    const out: FlatChange[] = [];
    const max = Math.max(from.length, to.length);
    // Build label maps
    const keyOf = (v: unknown, i: number) => itemLabel(v, i);
    const fromMap = new Map<string, unknown>();
    from.forEach((v, i) => fromMap.set(keyOf(v, i), v));
    const seen = new Set<string>();
    to.forEach((v, i) => {
      const k = keyOf(v, i);
      seen.add(k);
      const prev = fromMap.has(k) ? fromMap.get(k) : undefined;
      const childPath = path ? `${path} › ${k}` : k;
      if (prev === undefined) {
        out.push({ path: childPath, from: "(added)", to: summarize(v) });
      } else {
        out.push(...flattenDiff(prev, v, childPath));
      }
    });
    from.forEach((v, i) => {
      const k = keyOf(v, i);
      if (!seen.has(k)) {
        const childPath = path ? `${path} › ${k}` : k;
        out.push({ path: childPath, from: summarize(v), to: "(removed)" });
      }
    });
    if (out.length === 0 && from.length !== to.length) {
      out.push({ path: path || "items", from: `${from.length} items`, to: `${to.length} items` });
    }
    return out;
  }

  // Both plain objects — recurse per key
  if (isObj(from) && isObj(to)) {
    const out: FlatChange[] = [];
    const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
    for (const k of keys) {
      // Skip noisy/internal keys
      if (k === "updated_at" || k === "created_at" || k === "id") continue;
      const childPath = path ? `${path} › ${humanKey(k)}` : humanKey(k);
      out.push(...flattenDiff(from[k], to[k], childPath));
    }
    return out;
  }

  // Scalar / mixed — emit single change
  return [{ path: path || "value", from, to }];
}

function humanKey(k: string): string {
  return k.replace(/_/g, " ").replace(/\bid\b/gi, "ID");
}

function summarize(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (Array.isArray(v)) return `[${v.length} items]`;
  if (isObj(v)) {
    const o = v as Record<string, unknown>;
    const lbl = itemLabel(v, 0);
    const amt = typeof o.amount === "number" ? ` ₹${o.amount}` : "";
    return lbl + amt;
  }
  return formatScalar(v);
}

function getFlatChanges(details: Record<string, unknown> | undefined | null): FlatChange[] {
  if (!details) return [];
  const before = (details.before ?? null) as Record<string, unknown> | null;
  const after = (details.after ?? null) as Record<string, unknown> | null;
  if (before || after) return flattenDiff(before, after);
  // Fallback to raw shallow changes
  const changes = (details as { changes?: Record<string, { from: unknown; to: unknown }> }).changes;
  if (changes) {
    return Object.entries(changes).flatMap(([k, v]) => flattenDiff(v.from, v.to, humanKey(k)));
  }
  return [];
}

function ChangesSummary({ details }: { details: Record<string, unknown> }) {
  const flat = getFlatChanges(details);
  if (flat.length === 0) {
    const entries = Object.entries(details ?? {}).filter(
      ([k]) => !["before", "after", "changes"].includes(k),
    );
    if (entries.length === 0) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="text-xs text-muted-foreground">
        {entries.length} field{entries.length === 1 ? "" : "s"}
      </span>
    );
  }
  const shown = flat.slice(0, 2);
  return (
    <div className="flex flex-col gap-0.5 text-[11px]">
      {shown.map((c, i) => (
        <div key={i} className="truncate" title={`${c.path}: ${formatScalar(c.from)} → ${formatScalar(c.to)}`}>
          <span className="font-medium text-foreground/80">{c.path}</span>
          <span className="text-muted-foreground">: {formatScalar(c.from)} → </span>
          <span className="text-foreground">{formatScalar(c.to)}</span>
        </div>
      ))}
      {flat.length > shown.length && (
        <div className="text-muted-foreground">+{flat.length - shown.length} more change{flat.length - shown.length === 1 ? "" : "s"}</div>
      )}
    </div>
  );
}

function DetailsView({ details }: { details: Record<string, unknown> }) {
  const flat = getFlatChanges(details);
  const other = Object.fromEntries(
    Object.entries(details ?? {}).filter(([k]) => !["changes", "before", "after"].includes(k)),
  );
  return (
    <div className="space-y-3">
      {flat.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="ios-table w-full text-xs">
            <thead className="bg-secondary/60 text-left uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">What changed</th>
                <th className="px-3 py-2">From</th>
                <th className="px-3 py-2">To</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {flat.map((c, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 font-medium text-foreground">{c.path}</td>
                  <td className="px-3 py-2 align-top text-muted-foreground">{formatScalar(c.from)}</td>
                  <td className="px-3 py-2 align-top text-foreground">{formatScalar(c.to)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">No field-level changes recorded.</div>
      )}
      {Object.keys(other).length > 0 && (
        <details className="rounded-lg bg-secondary/40 p-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">Raw details</summary>
          <pre className="mt-2 max-h-72 overflow-auto text-[11px] text-foreground/80">
            {JSON.stringify(other, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
