import { CorrectionApproval } from "@/components/AttendanceCorrection";
import { formatDate, formatMoney } from "@/lib/format";
import { reopenOpens, type ReopenTarget } from "@/lib/period-reopen";
import { autoAttachFormVii } from "@/lib/company-documents";
import { useCurrentPermissions } from "@/lib/rbac";
import { ContractOverview, approvalContractIds } from "@/components/sales/ContractOverview";
import { RevisionApprovalSummary, RevisionAskSummary } from "@/components/sales/RevisionApprovalSummary";
import { cn } from "@/lib/utils";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Undo2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { logActivity } from "@/lib/activity-log";
import { Link } from "@tanstack/react-router";
import { PendingTracker, PENDING_QK, usePendingOverview, type PendingItem } from "@/components/PendingTracker";
import { alreadyDecidedLine, approvalEventLabel, approvalStatusLabel, opensHere } from "@/lib/approval-view";
import { fetchMasters, inr } from "@/lib/recruitment";
import { inrExact } from "@/lib/crm";
import { SensitiveValue } from "@/components/SensitiveValue";
import { openFileInViewer } from "@/components/FileViewer";
import { sensitiveFieldOf, SENSITIVE_GRANT_HOURS, type SensitiveField, type SensitiveKind } from "@/lib/sensitive";

type Search = { request?: string };
export const Route = createFileRoute("/admin/approvals")({
  validateSearch: (s: Record<string, unknown>): Search => ({ request: typeof s.request === "string" ? s.request : undefined }),
  head: () => ({ meta: [
    { title: "Approvals — Radiant Guard Services" },
    { name: "description", content: "Review employee change and absence termination approval requests." },
    { property: "og:title", content: "Approvals — Radiant Guard Services" },
    { property: "og:description", content: "Review configurable employee approval workflows." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: ApprovalsPage,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type Req = {
  id: string; workflow_key: string; entity_id: string | null; title: string; reason: string;
  payload: {
    changes?: Record<string, { from: unknown; to: unknown }>; offer?: Record<string, unknown>; rec_candidate_id?: string;
    // employee_sensitive_view: which hidden detail of whom
    kind?: SensitiveKind; field?: string; field_label?: string; employee_name?: string; employee_code?: string; hours?: number;
  };
  requested_by: string | null; status: string; current_step: number; decided_by: string | null;
  decision_note: string; decided_at: string | null; created_at: string;
};
type Ev = { id: string; actor_id: string | null; step_order: number | null; action: string; note: string; created_at: string };
type Person = { id: string; full_name: string; employee_code: string | null; designation: string; department: string };

const FIELD_LABELS: Record<string, string> = {
  full_name: "Full name", date_of_birth: "Date of birth", aadhaar_number: "Aadhaar number", pan_number: "PAN number",
  bank_account_holder: "Account holder", bank_account_number: "Bank account number", bank_ifsc: "IFSC", bank_name: "Bank name",
  bank_branch: "Bank branch", bank_account_type: "Account type", aadhaar_image_url: "Aadhaar photo (front)",
  aadhaar_back_image_url: "Aadhaar photo (back)", pan_image_url: "PAN photo",
};
const STATUS_CLS: Record<string, string> = {
  pending: "bg-accent text-accent-foreground", approved: "bg-primary text-primary-foreground",
  rejected: "bg-destructive text-destructive-foreground", cancelled: "bg-muted text-muted-foreground",
};
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

function ApprovalsPage() {
  const { isSuperAdmin, isLoading: permsLoading } = useCurrentPermissions();
  // Anyone who approves a step, has asked for something, or oversees approvals.
  const allowed = useQuery({ queryKey: ["approvals-access"], enabled: !permsLoading && !isSuperAdmin,
    queryFn: async () => {
      const { data, error } = await db.rpc("current_user_has_approvals");
      if (error) throw error;
      return data === true;
    },
  });
  if (permsLoading || (!isSuperAdmin && allowed.isPending)) return null;
  if (!isSuperAdmin && allowed.isError) return <div className="flex flex-wrap items-center gap-3 p-6 text-sm text-muted-foreground">Could not read your approvals.<Button size="sm" variant="outline" onClick={() => void allowed.refetch()}>Try again</Button></div>;
  if (!isSuperAdmin && !allowed.data) return <div className="p-6 text-sm text-muted-foreground">Nothing needs your approval, and you have no requests.</div>;
  return <ApprovalsInner />;
}

function ApprovalsInner() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"todo" | "others" | "mine" | "all">("todo");
  // The open request lives in the address, so a notice opens it even while this page is already open.
  const openId = search.request;
  const setOpenId = (id?: string) => void navigate({ to: "/admin/approvals", search: { request: id }, replace: !id });
  const pendingQ = usePendingOverview();

  const meQ = useQuery({
    queryKey: ["approvals-me"],
    queryFn: async () => {
      const [c, all] = await Promise.all([db.rpc("current_user_candidate_id"), db.rpc("current_user_sees_all_approvals")]);
      return { me: (c.data as string) ?? null, all: !!all.data };
    },
  });
  const reqQ = useQuery({
    queryKey: ["approval-requests"],
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await db.from("approval_requests").select("*").order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return (data ?? []) as Req[];
    },
  });
  const stepsQ = useQuery({
    queryKey: ["approval-steps"],
    queryFn: async () => {
      const { data } = await db.from("workflow_steps").select("id,step_order,name,is_active,workflow_definitions!inner(key,name)");
      return (data ?? []) as Array<{ id: string; step_order: number; name: string; is_active: boolean; workflow_definitions: { key: string; name: string } }>;
    },
  });
  const inList = (reqQ.data ?? []).find((r) => r.id === openId);
  // An older request than the latest 500 is fetched on its own.
  const oneQ = useQuery({
    queryKey: ["approval-request", openId],
    enabled: !!openId && !!reqQ.data && !inList,
    queryFn: async () => {
      if (!/^[0-9a-f-]{36}$/i.test(openId!)) return null;
      const { data, error } = await db.from("approval_requests").select("*").eq("id", openId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Req | null;
    },
  });
  const current = inList ?? oneQ.data ?? undefined;
  const ids = useMemo(() => {
    const s = new Set<string>();
    for (const r of [...(oneQ.data ? [oneQ.data] : []), ...(reqQ.data ?? [])]) { if (r.requested_by) s.add(r.requested_by); if (r.entity_id) s.add(r.entity_id); if (r.decided_by) s.add(r.decided_by); }
    return [...s];
  }, [reqQ.data, oneQ.data]);
  const peopleQ = useQuery({
    queryKey: ["approval-people", ids.join(",")],
    enabled: ids.length > 0,
    queryFn: async () => {
      // candidates has no foreign key to designations, so an embedded designations(name)
      // made the whole query fail and every request showed "Requested by —". departments needs the
      // FK hint: departments.head_candidate_id is a second link and makes a bare embed ambiguous (PGRST201).
      const parts = await Promise.all(Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) =>
        db.from("candidates").select("id,full_name,employee_code,designation_id,departments!candidates_department_id_fkey(name)").in("id", ids.slice(i * 200, (i + 1) * 200))));
      const failed = parts.find((p) => p.error);
      if (failed) throw failed.error;
      const rows = parts.flatMap((p) => p.data ?? []) as Array<{ id: string; full_name: string; employee_code: string | null; designation_id: string | null; departments?: { name: string } | null }>;
      const desigIds = [...new Set(rows.map((p) => p.designation_id).filter((x): x is string => !!x))];
      const desig = new Map<string, string>();
      if (desigIds.length) {
        const { data: ds } = await db.from("designations").select("id,name").in("id", desigIds);
        for (const d of (ds ?? []) as Array<{ id: string; name: string }>) desig.set(d.id, d.name);
      }
      return new Map(rows.map((p) => [p.id, { id: p.id, full_name: p.full_name, employee_code: p.employee_code, designation: (p.designation_id && desig.get(p.designation_id)) || "", department: p.departments?.name ?? "" } as Person]));
    },
  });
  const person = (id?: string | null) => (id ? peopleQ.data?.get(id) : undefined);
  const wfName = (k: string) => stepsQ.data?.find((s) => s.workflow_definitions.key === k)?.workflow_definitions.name ?? k.replace(/_/g, " ");
  const stepName = (k: string, o: number) => stepsQ.data?.find((s) => s.workflow_definitions.key === k && s.step_order === o)?.name ?? `Step ${o}`;
  const waiting = pendingQ.data ?? [];
  // Who may decide is the server's answer (the step's approvers); seeing every request is not deciding it.
  const canDecideQ = useQuery({
    queryKey: ["approval-can-decide", current?.id, current?.status, current?.current_step],
    enabled: current?.status === "pending",
    queryFn: async () => {
      const { data, error } = await db.rpc("approval_can_decide", { _id: current!.id });
      if (error) throw error;
      return data === true;
    },
  });
  const canAct = (r: Req) => r.status === "pending"
    && (canDecideQ.data ?? waiting.some((i) => i.kind === "approval" && i.id === r.id && i.mine_to_act));

  const all = reqQ.data ?? [];
  const mine = all.filter((r) => r.requested_by === meQ.data?.me);
  const todoCount = waiting.filter((i) => i.mine_to_act).length;
  const othersCount = waiting.length - todoCount;
  const rows = tab === "mine" ? mine : all;
  const tabs: [typeof tab, string][] = [
    ["todo", `Waiting for me (${todoCount})`], ["others", `Waiting on others (${othersCount})`],
    ["mine", `My requests (${mine.length})`], ["all", `All (${all.length})`],
  ];
  const openHere = (i: PendingItem) => { if (!opensHere(i)) return false; setOpenId(i.id); return true; };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approvals"
        description="Requests that need a decision. Who approves each step is set in Control Center → Workflow Manager."
        kpis={
          <>
            <PageStat
              label="Requests"
              value={reqQ.isLoading ? "…" : all.length.toLocaleString("en-IN")}
              sub={all.length >= 500 ? "latest 500 requests" : "all requests you can see"}
            />
            {(["pending", "approved", "rejected", "cancelled"] as const).map((st) => (
              <PageStat
                key={st}
                label={approvalStatusLabel(st)}
                value={reqQ.isLoading ? "…" : all.filter((r) => r.status === st).length.toLocaleString("en-IN")}
              />
            ))}
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        {tabs.map(([k, l]) => (
          <Button key={k} size="sm" variant={tab === k ? "default" : "outline"} onClick={() => setTab(k)}>{l}</Button>
        ))}
      </div>
      {tab === "todo" || tab === "others" ? (
        <PendingTracker key={tab} title={tab === "todo" ? "Waiting for me" : "Waiting on others"} limit={20} onOpen={openHere}
          filter={tab === "todo" ? WAITS_ON_ME : WAITS_ON_OTHERS}
          emptyText={tab === "todo" ? "Nothing is waiting for you." : "Nothing is waiting on anyone else."} />
      ) : (
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">{reqQ.isLoading ? "Loading…" : "Nothing here."}</div>
        ) : rows.map((r) => {
          const by = person(r.requested_by);
          return (
            <button key={r.id} onClick={() => setOpenId(r.id)} className="flex w-full items-start justify-between gap-3 border-b border-border px-4 py-3 text-left last:border-0 hover:bg-secondary/40">
              <div className="min-w-0">
                <div className="font-medium text-foreground">{r.title}</div>
                <div className="text-xs text-muted-foreground">
                  {wfName(r.workflow_key)}{by?.full_name ? ` · by ${by.full_name}` : ""}{by?.department ? ` (${[by.designation, by.department].filter(Boolean).join(", ")})` : ""} · {formatDate(r.created_at, true)}
                </div>
                <div className="mt-1 text-xs text-foreground/70">
                  {r.workflow_key === "employee_sensitive_view"
                    ? `See ${r.payload?.field_label ?? r.payload?.field ?? "detail"} · ${r.payload?.hours ?? SENSITIVE_GRANT_HOURS} h`
                    : Object.keys(r.payload?.changes ?? {}).map((k) => FIELD_LABELS[k] ?? k).join(", ")}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[r.status] ?? ""}`}>{approvalStatusLabel(r.status)}</span>
                {r.status === "pending" && <span className="text-xs text-muted-foreground">{stepName(r.workflow_key, r.current_step)}</span>}
              </div>
            </button>
          );
        })}
      </div>
      )}
      {openId && !current && reqQ.data && !oneQ.isFetching && (
        <Dialog open onOpenChange={(o) => !o && setOpenId(undefined)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{oneQ.isError ? "Could not open this request" : "Not found"}</DialogTitle>
              <DialogDescription>{oneQ.isError ? "Check the internet and try again." : "This request does not exist, or it is not one you can open."}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              {oneQ.isError && <Button onClick={() => void oneQ.refetch()}>Try again</Button>}
              <Button variant="outline" onClick={() => setOpenId(undefined)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {current && (
        <RequestDialog key={current.id} req={current} canAct={canAct(current)} isRequester={current.requested_by === meQ.data?.me}
          person={person} wfName={wfName} stepName={stepName}
          onClose={() => setOpenId(undefined)} onChanged={() => { void qc.invalidateQueries({ queryKey: ["approval-requests"] }); void qc.invalidateQueries({ queryKey: ["approval-request"] }); }} />
      )}
    </div>
  );
}

const WAITS_ON_ME = (i: PendingItem) => i.mine_to_act;
const WAITS_ON_OTHERS = (i: PendingItem) => !i.mine_to_act;

function RequestDialog({ req: r, canAct, isRequester, person, wfName, stepName, onClose, onChanged }: {
  req: Req; canAct: boolean; isRequester: boolean; person: (id?: string | null) => Person | undefined;
  wfName: (k: string) => string; stepName: (k: string, o: number) => string; onClose: () => void; onChanged: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [sendingBack, setSendingBack] = useState(false);
  const navigate = useNavigate();
  const qcDialog = useQueryClient();
  const evQ = useQuery({
    queryKey: ["approval-events", r.id, r.status, r.current_step],
    queryFn: async () => {
      const { data } = await db.from("approval_request_events").select("*").eq("request_id", r.id).order("created_at");
      return (data ?? []) as Ev[];
    },
  });
  // Approvers who acted on this request may not be among the names already loaded.
  const missingActors = [...new Set((evQ.data ?? []).map((e) => e.actor_id).filter((id): id is string => !!id && !person(id)))];
  const actorsQ = useQuery({
    queryKey: ["approval-event-actors", missingActors.join(",")],
    enabled: missingActors.length > 0,
    queryFn: async () => {
      const { data } = await db.from("candidates").select("id,full_name").in("id", missingActors);
      return new Map(((data ?? []) as Array<{ id: string; full_name: string }>).map((p) => [p.id, p.full_name]));
    },
  });
  const actorName = (id?: string | null) => (id ? person(id)?.full_name ?? actorsQ.data?.get(id) : undefined);
  const by = person(r.requested_by);
  const target = person(r.entity_id);
  const stepsQ = useQuery({
    queryKey: ["approval-wf-steps", r.workflow_key],
    queryFn: async () => {
      const { data } = await db.from("workflow_steps").select("step_order,is_active,workflow_definitions!inner(key)").eq("workflow_definitions.key", r.workflow_key);
      return ((data ?? []) as Array<{ step_order: number; is_active: boolean }>).filter((s) => s.is_active).map((s) => s.step_order);
    },
  });
  const isLastStep = r.current_step >= Math.max(r.current_step, ...(stepsQ.data ?? []));
  const finalJoinerStep = r.workflow_key === "employee_onboarding" && isLastStep;
  // The last joiner approval happens on the joiner itself (it issues the employee ID): go straight there.
  const goToJoiner = finalJoinerStep && canAct && stepsQ.isSuccess && !!r.entity_id;
  useEffect(() => {
    if (goToJoiner) void navigate({ to: "/admin/hr/joiners", search: { review: r.entity_id } as never, replace: true });
  }, [goToJoiner, navigate, r.entity_id]);
  const decided = alreadyDecidedLine(r, actorName(r.decided_by));
  const decide = async (decision: "approve" | "reject" | "cancel") => {
    setBusy(true);
    const { data, error } = await db.rpc("approval_decide", { _id: r.id, _decision: decision, _note: note.trim() });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    void logActivity({ module: "Approvals", action: decision, entityType: "approval_request", entityId: r.id, entityLabel: r.title, details: { note: note.trim(), result: data } });
    // A hired applicant is an employee now, and a temporary person has a new ID: make the ID card and Form VII.
    if (data === "approved" && r.workflow_key === "temporary_regularise" && r.entity_id) autoAttachFormVii(r.entity_id, { force: true });
    if (data === "approved" && r.workflow_key === "recruitment_onboarding") {
      void db.from("rec_onboarding_requests").select("employee_candidate_id").eq("id", r.entity_id).maybeSingle()
        .then(({ data: hired }: { data: { employee_candidate_id: string | null } | null }) => {
          if (hired?.employee_candidate_id) autoAttachFormVii(hired.employee_candidate_id);
        });
    }
    toast.success(data === "next_step" ? "Approved — sent to the next approver" : data === "approved" ? "Approved" : data === "cancelled" ? "Withdrawn" : "Sent back");
    void qcDialog.invalidateQueries({ queryKey: PENDING_QK });
    onChanged(); onClose();
  };
  // Contract approvals (deal, rate revision, edit access) open full screen with the whole overview.
  const wide = OVERVIEW_WORKFLOWS.includes(r.workflow_key);
  const overview = wide ? approvalContractIds(r) : null;
  if (goToJoiner) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent {...(wide ? { "data-workspace": "" } : {})} className={wide ? "max-h-[94vh] overflow-y-auto" : "max-h-[90vh] overflow-y-auto sm:max-w-2xl"}>
        <DialogHeader>
          <DialogTitle>{r.title}</DialogTitle>
          <DialogDescription>{wfName(r.workflow_key)} · {r.status === "pending" ? `Waiting at: ${stepName(r.workflow_key, r.current_step)}` : approvalStatusLabel(r.status)}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          {decided && <p className="rounded-xl bg-secondary/60 px-3 py-2 font-medium">{decided}{r.decision_note ? ` — “${r.decision_note}”` : ""}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl bg-secondary/50 p-3">
              <div className="text-xs text-muted-foreground">Requested by</div>
              <div className="font-medium">{by?.full_name ?? "—"} {by?.employee_code ? `(${by.employee_code})` : ""}</div>
              <div className="text-xs text-muted-foreground">{[by?.designation, by?.department].filter(Boolean).join(" · ")}</div>
            </div>
            {r.workflow_key !== "contract_rate_backdate" && r.workflow_key !== "period_reopen" && r.workflow_key !== "attendance_correction" && !wide && (target?.full_name || r.payload?.employee_name) && <div className="rounded-xl bg-secondary/50 p-3">
              <div className="text-xs text-muted-foreground">For employee</div>
              <div className="font-medium">{target?.full_name ?? r.payload?.employee_name ?? "—"} {target?.employee_code ? `(${target.employee_code})` : r.payload?.employee_code ? `(${r.payload.employee_code})` : ""}</div>
              <div className="text-xs text-muted-foreground">{[target?.designation, target?.department].filter(Boolean).join(" · ")}</div>
            </div>}
          </div>
          {r.workflow_key === "contract_rate_revision_access" ? <RevisionAskSummary payload={r.payload} reason={r.reason} />
            : r.workflow_key === "contract_rate_revision_approval" ? <RevisionApprovalSummary payload={r.payload} reason={r.reason} />
            : r.reason && <div><span className="text-muted-foreground">{r.workflow_key === "contract_rate_backdate" ? "Reason: " : "Note: "}</span>{r.reason}</div>}
          {r.workflow_key === "period_reopen" && <ReopenSummary payload={r.payload as ReopenPayload} approved={r.status === "approved"} />}
          {r.workflow_key === "attendance_correction" && <CorrectionApproval payload={r.payload as Record<string, unknown> | null} canAct={canAct} />}
          {r.workflow_key === "contract_rate_backdate" && <RateChangeSummary payload={r.payload} />}
          {r.workflow_key === "recruitment_onboarding" && <OfferSummary req={r} />}
          {r.workflow_key === "sales_deal_approval" && <DealSummary payload={r.payload} entityId={r.entity_id} />}
          {overview ? (
            <ContractOverview ids={overview.ids} revisionId={overview.revisionId}
              showDraft={r.workflow_key === "contract_rate_revision_approval"} />
          ) : null}
          {r.workflow_key === "employee_onboarding" && r.entity_id && (
            <Link to="/admin/hr/joiners" search={{ review: r.entity_id } as never} className="text-sm font-medium text-accent hover:underline">
              Open the joiner's full details →
            </Link>
          )}
          {r.workflow_key === "temporary_regularise" && r.entity_id && (
            <Link to="/admin/employees" search={{ review: r.entity_id } as never} className="text-sm font-medium text-accent hover:underline">
              Open this person's full details →
            </Link>
          )}
          {r.workflow_key === "employee_sensitive_view" && <SensitiveViewSummary req={r} isRequester={isRequester} />}
          {Object.keys(r.payload?.changes ?? {}).length > 0 && (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr><th className="py-1 text-left">Field</th><th className="text-left">Now</th><th className="text-left">Change to</th></tr></thead>
              <tbody>
                {Object.entries(r.payload?.changes ?? {}).map(([k, v]) => {
                  // Aadhaar / PAN / bank / DOB stay masked here too; the eye reveals (logged) or asks for access.
                  const hidden = sensitiveFieldOf(k);
                  const cell = (side: "from" | "to") => hidden
                    ? <SensitiveValue field={hidden} value={v[side]} approval={{ requestId: r.id, side }} context="approval"
                        subject={r.entity_id ? { kind: "employee", id: r.entity_id, name: target?.full_name ?? null } : undefined} />
                    : show(v[side]);
                  return (
                    <tr key={k} className="border-t border-border">
                      <td className="py-1.5 font-medium">{FIELD_LABELS[k] ?? k}</td>
                      <td className="text-muted-foreground">{cell("from")}</td>
                      <td className="font-medium text-foreground">{cell("to")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Timeline</div>
            <ul className="space-y-1">
              {(evQ.data ?? []).map((e) => (
                <li key={e.id} className="text-xs"><Badge variant="secondary" className="mr-2">{approvalEventLabel(e.action)}</Badge>
                  {actorName(e.actor_id) ?? "Someone"} · {formatDate(e.created_at, true)}{e.note ? ` — “${e.note}”` : ""}</li>
              ))}
            </ul>
          </div>
          {(canAct || (isRequester && r.status === "pending")) && (
            <label className="grid gap-1 text-xs text-muted-foreground">
              {sendingBack ? "Reason (required)" : "Message (optional)"}
              <Textarea key={String(sendingBack)} autoFocus={sendingBack} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder={sendingBack ? "What needs to change?" : undefined} className="text-sm text-foreground" />
            </label>
          )}
        </div>
        <DialogFooter className={cn("flex-wrap gap-2", wide && "sticky bottom-0 -mx-6 -mb-6 border-t border-border bg-card px-6 py-3")}>
          {sendingBack ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setSendingBack(false)}>Cancel</Button>
              <Button disabled={busy || !note.trim()} onClick={() => decide("reject")} className="gap-1"><Undo2 className="h-4 w-4" /> Send back</Button>
            </>
          ) : (
            <>
              {isRequester && r.status === "pending" && <Button variant="ghost" disabled={busy} onClick={() => decide("cancel")}>Withdraw</Button>}
              {canAct && <Button variant="outline" data-no-confirm="true" disabled={busy} onClick={() => setSendingBack(true)} className="gap-1"><Undo2 className="h-4 w-4" /> Send back</Button>}
              {canAct && !finalJoinerStep && <Button disabled={busy} onClick={() => decide("approve")} className="gap-1"><CheckCircle2 className="h-4 w-4" /> {isLastStep ? (r.workflow_key === "recruitment_onboarding" ? "Approve & onboard" : "Approve") : "Approve · send to next step"}</Button>}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ReopenPayload = { target?: ReopenTarget; unit_id?: string; unit_code?: string; unit_name?: string; period_start?: string; period_end?: string; invoice_no?: string; amount?: number; tds?: number; received_on?: string };

/** Reopen request: which site and period, and exactly what one approval opens. */
function ReopenSummary({ payload: p, approved }: { payload: ReopenPayload; approved: boolean }) {
  const target = p.target ?? "invoice";
  const to = target === "attendance" ? "/admin/attendance/$unitId" : target === "payroll" ? "/admin/payroll/$unitId" : "/admin/invoice/$unitId";
  return (
    <div className="space-y-3 rounded-xl border border-border/60 p-3">
      <div>
        <div className="font-medium">{p.unit_name ?? "—"} {p.unit_code ? <span className="text-muted-foreground">({p.unit_code})</span> : null}</div>
        <div className="text-xs text-muted-foreground">
          {target === "payment" ? `${inrExact(Number(p.amount) || 0)}${p.tds ? ` + TDS ${inrExact(Number(p.tds))}` : ""} received on ${p.received_on ?? "—"} · invoice ${p.invoice_no ?? "—"}` : `${p.period_start ?? ""} to ${p.period_end ?? ""}`}
        </div>
      </div>
      <div>
        <div className="mb-1 text-xs text-muted-foreground">{approved ? "Opened" : "If you approve, this opens"}</div>
        <ol className="space-y-1">{reopenOpens(target, p.invoice_no).map((s, i) => <li key={s} className="flex gap-2"><span className="tabular-nums text-muted-foreground">{i + 1}.</span>{s}</li>)}</ol>
      </div>
      {p.unit_id && p.period_start ? (
        <Link to={to} params={{ unitId: p.unit_id }} search={{ start: p.period_start, end: p.period_end } as never} className="text-sm font-medium text-accent hover:underline">Open the page →</Link>
      ) : null}
    </div>
  );
}

/** A "see hidden detail" request: what, whose, why — and, once approved, the requester's eye. */
function SensitiveViewSummary({ req, isRequester }: { req: Req; isRequester: boolean }) {
  const p = req.payload ?? {};
  const field = (p.field ? sensitiveFieldOf(p.field) : null) as SensitiveField | null;
  const hours = p.hours ?? SENSITIVE_GRANT_HOURS;
  const expires = req.decided_at ? new Date(new Date(req.decided_at).getTime() + hours * 3_600_000) : null;
  const active = req.status === "approved" && !!expires && expires.getTime() > Date.now();
  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div><div className="text-[11px] text-muted-foreground">Detail asked for</div><div className="text-sm font-medium">{p.field_label ?? p.field ?? "—"}</div></div>
        <div><div className="text-[11px] text-muted-foreground">Of</div><div className="truncate text-sm font-medium">{p.employee_name ?? "—"}{p.employee_code ? ` (${p.employee_code})` : ""}</div></div>
        <div className="col-span-2 sm:col-span-1"><div className="text-[11px] text-muted-foreground">Open for</div><div className="text-sm font-medium">{hours} hours after approval</div></div>
      </div>
      {req.status === "approved" && expires && (
        <p className="text-xs text-muted-foreground">{active ? `Open until ${formatDate(expires, true)}.` : `Expired on ${formatDate(expires, true)}.`} Every look is logged.</p>
      )}
      {isRequester && active && field && req.entity_id && (
        <div className="flex items-center gap-2 rounded-lg bg-secondary/50 px-3 py-2 text-sm">
          <span className="text-muted-foreground">{p.field_label ?? field}:</span>
          {/* Placeholder only: the real value comes from the server when the eye is pressed. */}
          <SensitiveValue field={field} value="XXXXXXXXXXXX" subject={{ kind: p.kind ?? "employee", id: req.entity_id, name: p.employee_name ?? null }} context="approved request" />
        </div>
      )}
    </div>
  );
}

/** The offer a recruiter sent: pay, joining date, role and who the person reports to. */
function OfferSummary({ req }: { req: Req }) {
  const o = (req.payload?.offer ?? {}) as Record<string, string | number | undefined>;
  const mq = useQuery({ queryKey: ["rec", "masters"], queryFn: fetchMasters, staleTime: 600_000 });
  const mgrQ = useQuery({
    queryKey: ["approval-offer-mgr", o.reports_to],
    enabled: !!o.reports_to,
    queryFn: async () => ((await db.from("candidates").select("full_name").eq("id", String(o.reports_to)).maybeSingle()).data as { full_name?: string } | null)?.full_name ?? "—",
  });
  // A guard's offer carries the client site the person will work at: the approver must see it.
  const siteQ = useQuery({
    queryKey: ["approval-offer-site", o.unit_id],
    enabled: !!o.unit_id,
    queryFn: async () => (await db.from("units").select("name, code").eq("id", String(o.unit_id)).maybeSingle()).data as { name?: string; code?: string } | null,
  });
  const nm = (list: { id: string; name: string }[] | undefined, id?: unknown): string => (id ? list?.find((x) => x.id === id)?.name : undefined) || "—";
  const cells: [string, string][] = [
    ["Monthly CTC", inr(Number(o.monthly_ctc) || 0)], ["Monthly gross", Number(o.monthly_gross) ? inr(Number(o.monthly_gross)) : "—"],
    ["Joining", formatDate(o.joining_date ? String(o.joining_date) : null)], ["Designation", nm(mq.data?.designations, o.designation_id)],
    ["Department", nm(mq.data?.departments, o.department_id)], ["Reports to", o.reports_to ? String(mgrQ.data ?? "…") : "—"],
    ["App role", o.role_key ? String(o.role_key).replace(/_/g, " ") : "—"],
    ...(o.unit_id ? [["Works at", siteQ.data?.name ? `${siteQ.data.name} (${siteQ.data.code})` : siteQ.isPending ? "…" : "—"] as [string, string]] : []),
  ];
  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {cells.map(([k, v]) => <div key={k}><div className="text-[11px] text-muted-foreground">{k}</div><div className="truncate text-sm font-medium">{v}</div></div>)}
      </div>
      {req.payload?.rec_candidate_id && (
        <Link to="/admin/hr/recruitment/candidates/$recId" params={{ recId: req.payload.rec_candidate_id }} className="text-sm font-medium text-accent hover:underline">
          Open candidate — interviews, ratings, resume and documents →
        </Link>
      )}
    </div>
  );
}

const OVERVIEW_WORKFLOWS = ["sales_deal_approval", "contract_rate_revision_approval", "contract_rate_revision_access", "contract_edit_access"];

type DealPayload = {
  company?: string; lead_code?: string; quote_no?: string; version?: number; monthly_total?: number;
  lines?: { designation: string; site: string; quantity: number; shift_hours: number; billing_rate: number }[];
  contracts?: { prospect_code: string; site: string }[];
};

/** Sales deal: what the client accepted and which contract drafts go live on approval. */
type RateChangePayload = {
  label?: string; from?: string; to?: string; first_open?: string; closed_reason?: string; proof_path?: string;
  arrears?: { period_start: string; period_end: string; old_amount: number; new_amount: number; amount: number }[];
  arrears_total?: number; rate?: { gross?: number };
  pay_arrears?: { candidate_id: string; employee_code?: string; full_name?: string; period_start: string; amount: number; net: number }[];
  pay_arrears_total?: number; pay_arrears_net?: number;
};

/** Closed-month rate change: what changes, from when, the frozen arrears and the proof. */
function RateChangeSummary({ payload }: { payload: unknown }) {
  const p = (payload ?? {}) as RateChangePayload;
  const forward = p.first_open && p.to && p.first_open <= p.to;
  async function openProof() {
    if (!p.proof_path) return;
    const { data, error } = await supabase.storage.from("contract-copies").createSignedUrl(p.proof_path, 300);
    if (error || !data?.signedUrl) return toast.error(error?.message ?? "Could not open the proof");
    const name = p.proof_path.split("/").pop() ?? "proof";
    if (!openFileInViewer({ url: data.signedUrl, name })) window.open(data.signedUrl, "_blank", "noopener");
  }
  return (
    <div className="grid gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
      <div className="font-medium">{p.label || "Contract designation"} · new rate requested from {formatDate(p.from)} till {formatDate(p.to)}</div>
      <div className="text-xs text-muted-foreground">{p.closed_reason}</div>
      <ul className="list-disc pl-4 text-xs">
        <li>Closed months keep the amount already invoiced and paid.</li>
        <li>{forward ? <>On approval the new rate starts from <b>{formatDate(p.first_open)}</b>.</> : <>Only closed months are in this range — approval creates arrears only.</>}</li>
        <li>The arrears below are shown on the next invoice for finance to add.</li>
        <li>Staff arrears (the extra pay owed to the guards for those months) go to the payroll page as “Arrears to pay”.</li>
      </ul>
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground"><tr><th className="py-1 text-left">Month</th><th className="text-right">Invoice now</th><th className="text-right">With new rate</th><th className="text-right">Arrears</th></tr></thead>
        <tbody>
          {(p.arrears ?? []).map((a) => (
            <tr key={a.period_start} className="border-t border-border">
              <td className="py-1">{formatDate(a.period_start)} – {formatDate(a.period_end)}</td>
              <td className="text-right tabular-nums">{formatMoney(a.old_amount)}</td>
              <td className="text-right tabular-nums">{formatMoney(a.new_amount)}</td>
              <td className="text-right font-semibold tabular-nums">{formatMoney(a.amount)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-border font-semibold"><td colSpan={3} className="py-1">Total arrears (before GST)</td><td className="text-right tabular-nums">{formatMoney(p.arrears_total ?? 0)}</td></tr>
        </tbody>
      </table>
      {(p.pay_arrears ?? []).length > 0 && (
        <details className="rounded-lg border border-border bg-card/60 p-2 text-sm">
          <summary className="cursor-pointer font-medium">
            Staff arrears: {(p.pay_arrears ?? []).length} people · gross {formatMoney(p.pay_arrears_total ?? 0)} · take-home {formatMoney(p.pay_arrears_net ?? 0)}
          </summary>
          <ul className="mt-1 space-y-0.5 text-xs">
            {(p.pay_arrears ?? []).map((a) => (
              <li key={`${a.candidate_id}-${a.period_start}`} className="flex justify-between gap-2">
                <span>{a.employee_code ? `${a.employee_code} · ` : ""}{a.full_name ?? ""} · {formatDate(a.period_start)}</span>
                <span className="tabular-nums">{formatMoney(a.amount)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {p.proof_path && <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => void openProof()}>View proof</Button>}
    </div>
  );
}

function DealSummary({ payload, entityId }: { payload: unknown; entityId: string | null }) {
  const p = (payload ?? {}) as DealPayload;
  return (
    <div className="grid gap-2 rounded-xl bg-secondary/50 p-3">
      <div className="font-medium">{p.company} · {p.lead_code} · proposal {p.quote_no} v{p.version}</div>
      <ul className="text-xs text-muted-foreground">
        {(p.lines ?? []).map((l, i) => (
          <li key={i}>{l.quantity} × {l.designation}{l.site ? ` at ${l.site}` : ""} · {l.shift_hours} h · {inrExact(l.billing_rate)} per person / month</li>
        ))}
      </ul>
      <div className="text-sm">Total <b>{inrExact(p.monthly_total ?? 0)}</b> per month · drafts {(p.contracts ?? []).map((c) => c.prospect_code).join(", ") || "—"}</div>
      <p className="text-xs text-muted-foreground">Approving makes the client, site and contract live, marks the deal Won and sends the job openings to recruitment.</p>
      {entityId && (
        <Link to="/admin/sales/prospects/$leadId" params={{ leadId: entityId }} className="text-sm font-medium text-accent hover:underline">
          Open the deal →
        </Link>
      )}
    </div>
  );
}
