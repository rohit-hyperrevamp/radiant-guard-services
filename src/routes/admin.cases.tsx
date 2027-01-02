import { FormField } from "@/components/FormField";
import { todayIST } from "@/lib/contract-renewals";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { CalendarClock, ChevronDown, Download, Plus, Search, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchSelect } from "@/components/SearchSelect";
import { EmployeePicker } from "@/components/EmployeePicker";
import { confirmAction } from "@/components/ConfirmProvider";
import { supabase } from "@/integrations/supabase/client";
import { useFileViewer } from "@/components/FileViewer";
import { useCurrentPermissions } from "@/lib/rbac";
import { logActivity } from "@/lib/activity-log";
import { cn } from "@/lib/utils";
import { NamedDocumentsPicker, SavedDocumentRow } from "@/components/NamedDocuments";
import { documentPath, downloadDocument, type PendingDocument } from "@/lib/named-documents";
import { prepareUpload, withUploadRetry } from "@/lib/robust-upload";
import { PriorityBadge } from "@/components/PriorityBadge";
import { CreatableSelect } from "@/components/CreatableSelect";
import { CourtHistory, courtOptions } from "@/components/legal/CourtHistory";
import { HearingDiary } from "@/components/legal/HearingDiary";
import { CaseMoney } from "@/components/legal/CaseMoney";
import { EmployeeSummaryDialog, EmployeeSummaryTab } from "@/components/legal/EmployeeSummary";
import { AdvocatesTab } from "@/components/legal/AdvocatesTab";
import { PartyHistoryTab } from "@/components/legal/PartyHistoryTab";
import { NoticesTab } from "@/components/legal/NoticesTab";
import { useSessionState } from "@/lib/use-session-state";
import {
  ensureAdvocate,
  ensureCourt,
  ensureParty,
  LEGAL_MASTERS_KEY,
  noticeReplyDue,
  useLegalMasters,
  useLegalNotices,
} from "@/lib/legal";
import { errorText } from "@/lib/form-copy";
import { rankBySearch } from "@/lib/search-match";
import { downloadCsv } from "@/lib/csv-export";

export const Route = createFileRoute("/admin/cases")({
  head: () => ({
    meta: [
      { title: "Case Desk | Radiant Guard Services" },
      {
        name: "description",
        content: "Log and track legal cases, hearings, penalties and documents.",
      },
      { property: "og:title", content: "Case Desk | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Log and track legal cases, hearings, penalties and documents.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): { view?: "upcoming" | "notices"; case?: string; new?: true } => ({
    view: s.view === "upcoming" || s.view === "notices" ? s.view : undefined,
    // Dashboard "New case": the form is already open.
    new: s.new === true || s.new === "true" ? true : undefined,
    case: typeof s.case === "string" ? s.case : undefined,
  }),
  component: CaseDesk,
});

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Case = {
  id: string;
  case_number: string;
  title: string;
  case_type_id: string | null;
  status: string;
  priority: string;
  description: string;
  employee_id: string | null;
  unit_id: string | null;
  opposing_party: string | null;
  court_or_authority: string | null;
  reference_no: string | null;
  filed_on: string | null;
  next_hearing_on: string | null;
  next_hearing_time?: string | null;
  amount_involved: number | null;
  owner_id: string | null;
  filed_by_id?: string | null;
  party_id?: string | null;
  party_name?: string | null;
  customer_id?: string | null;
  state?: string | null;
  advocate_id?: string | null;
  representative_id?: string | null;
  outcome: string | null;
  closed_at?: string | null;
  created_at: string;
  updated_at: string;
};
const STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-accent/15 text-accent" },
  in_progress: { label: "In progress", cls: "bg-primary/10 text-primary" },
  on_hold: { label: "On hold", cls: "bg-secondary text-foreground" },
  closed: { label: "Closed", cls: "bg-primary/20 text-primary" },
};
const PRIORITY = ["low", "medium", "high", "critical"];
const d = (v?: string | null) => (v ? format(new Date(v), "dd MMM yyyy") : "—");
const daysTo = (v: string) => {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return Math.round((new Date(v + "T00:00:00").getTime() - t.getTime()) / 86400000);
};
const tm = (t?: string | null) => (t ? format(new Date(`2000-01-01T${t}`), "h:mm a") : "");
function Countdown({
  date,
  time,
  closed,
}: {
  date: string | null;
  time?: string | null;
  closed?: boolean;
}) {
  if (!date || closed) return null;
  const n = daysTo(date);
  const label =
    n < 0 ? `${-n}d overdue` : n === 0 ? "Today" : n === 1 ? "Tomorrow" : `in ${n} days`;
  const cls =
    n < 0
      ? "bg-destructive/15 text-destructive"
      : n <= 3
        ? "bg-destructive/10 text-destructive"
        : n <= 7
          ? "bg-accent/15 text-accent"
          : "bg-muted text-muted-foreground";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
        cls,
      )}
    >
      <CalendarClock className="h-3 w-3" />
      {label}
      {time ? ` · ${tm(time)}` : ""}
    </span>
  );
}

function useLookups() {
  return useQuery({
    queryKey: ["case-lookups"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [t, p, u] = await Promise.all([
        db.from("legal_case_types").select("id,name,is_active").order("sort_order"),
        db.from("departments").select("id").eq("name", "Legal").maybeSingle(),
        (async () => {
          const out: { id: string; name: string; unit_code: string | null; state: string | null; customer_id: string | null; active: boolean }[] = [];
          for (let from = 0; from < 10000; from += 1000) {
            const { data } = await db
              .from("units")
              .select("id,name,code,client_state,billing_state,customer_id,status")
              .order("name")
              .range(from, from + 999);
            out.push(
              ...(
                (data ?? []) as {
                  id: string;
                  name: string;
                  code: string | null;
                  client_state: string | null;
                  billing_state: string | null;
                  customer_id: string | null;
                  status: string | null;
                }[]
              ).map((u) => ({
                id: u.id,
                name: u.name,
                unit_code: u.code,
                state: u.client_state || u.billing_state || null,
                customer_id: u.customer_id,
                active: u.status === "active",
              })),
            );
            if ((data ?? []).length < 1000) break;
          }
          return { data: out };
        })(),
      ]);
      const legal = p.data?.id
        ? await db
            .from("candidates")
            .select("id,full_name,employee_code")
            .eq("department_id", p.data.id)
            .in("status", ["active", "approved"])
            .order("full_name")
        : { data: [] };
      return {
        types: (t.data ?? []) as { id: string; name: string; is_active: boolean }[],
        legalTeam: (legal.data ?? []) as {
          id: string;
          full_name: string;
          employee_code: string | null;
        }[],
        units: u.data,
      };
    },
  });
}

function CaseDesk() {
  const { can, canSwitch, canExport } = useCurrentPermissions();
  const canEdit = can("legal_cases", "edit");
  const qc = useQueryClient();
  const [tab, setTab] = useSessionState("admin.cases:tab", "cases");
  const [summaryId, setSummaryId] = useState("");
  const tabs = [
    { key: "cases", label: "Cases", on: true },
    { key: "notices", label: "Legal notices", on: canSwitch("legal_cases", "legal_notices") },
    { key: "advocates", label: "Advocates", on: canSwitch("legal_cases", "advocates") },
    { key: "history", label: "Party history", on: canSwitch("legal_cases", "party_history") },
    { key: "employee", label: "Employee summary", on: canSwitch("legal_cases", "employee_summary") },
  ].filter((t) => t.on);
  const [status, setStatus] = useSessionState("admin.cases:status", "all");
  const [type, setType] = useState("all");
  const [prio, setPrio] = useState("all");
  const [q, setQ] = useSessionState("admin.cases:q", "");
  const [stateF, setStateF] = useState("all");
  const [courtF, setCourtF] = useState("all");
  const [partyF, setPartyF] = useState("all");
  const [refQ, setRefQ] = useState("");
  const [attention, setAttention] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const search = Route.useSearch();
  // A link that names what to show opens that tab, whatever was open last time.
  useEffect(() => {
    if (search.view === "notices") setTab("notices");
    else if (search.view === "upcoming" || search.new) setTab("cases");
  }, [search.view, search.new, setTab]);
  const [upcoming, setUpcoming] = useState(search.view === "upcoming");
  const [sort, setSort] = useState(search.view === "upcoming" ? "hearing" : "updated");
  const [editing, setEditing] = useState<Partial<Case> | null>(search.new && canEdit ? { status: "open", priority: "medium" } : null);
  const [openId, setOpenId] = useState<string | null>(search.case ?? null);
  // A notice about a case opens it also when Case Desk is already on screen.
  useEffect(() => {
    if (search.case) setOpenId(search.case);
  }, [search.case]);
  const lk = useLookups();
  const [noticeF, setNoticeF] = useSessionState("admin.cases:notice", "all");
  const [advF, setAdvF] = useSessionState("admin.cases:adv", "all");
  const noticesQ = useLegalNotices(tabs.some((t) => t.key === "notices" || t.key === "history" || t.key === "employee"));
  const masters = useLegalMasters();
  const casesQ = useQuery({
    queryKey: ["legal-cases"],
    queryFn: async () => {
      const { data, error } = await db
        .from("legal_cases")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as Case[];
    },
  });
  const caseIds = useMemo(
    () =>
      Array.from(
        new Set(
          (casesQ.data ?? [])
            .flatMap((c) => [c.employee_id, c.owner_id, c.filed_by_id, c.representative_id])
            .concat((noticesQ.data ?? []).map((n) => n.employee_id))
            .filter(Boolean) as string[],
        ),
      ).sort(),
    [casesQ.data, noticesQ.data],
  );
  const namesQ = useQuery({
    queryKey: ["case-people", caseIds.join(",")],
    enabled: caseIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const m = new Map<string, string>();
      for (let i = 0; i < caseIds.length; i += 150) {
        const { data } = await db
          .from("candidates")
          .select("id,full_name")
          .in("id", caseIds.slice(i, i + 150));
        for (const r of (data ?? []) as { id: string; full_name: string }[])
          m.set(r.id, r.full_name);
      }
      return m;
    },
  });
  const typeName = (id: string | null) => lk.data?.types.find((t) => t.id === id)?.name ?? "—";
  const personName = (id: string | null) =>
    id
      ? (namesQ.data?.get(id) ?? lk.data?.legalTeam.find((p) => p.id === id)?.full_name ?? "—")
      : "—";
  const unitName = (id: string | null) => lk.data?.units.find((u) => u.id === id)?.name ?? "—";
  const histQ = useQuery({
    queryKey: ["legal-case-courts-all"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await db
        .from("legal_case_courts")
        .select("case_id,court_name,reference_no")
        .limit(10000);
      const m = new Map<string, string>();
      for (const r of (data ?? []) as { case_id: string; court_name: string | null; reference_no: string | null }[])
        m.set(r.case_id, `${m.get(r.case_id) ?? ""} ${r.court_name ?? ""} ${r.reference_no ?? ""}`);
      return m;
    },
  });
  const deferredQ = useDeferredValue(q);
  const rows = useMemo(() => {
    const s = deferredQ.trim().toLowerCase();
    const PR: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const out = (casesQ.data ?? []).filter(
      (c) =>
        (!upcoming ||
          (c.status !== "closed" && !!c.next_hearing_on && daysTo(c.next_hearing_on) >= 0)) &&
        (!attention ||
          (c.status !== "closed" && (!c.next_hearing_on || daysTo(c.next_hearing_on) < 0))) &&
        (status === "all" || c.status === status) &&
        (prio === "all" || c.priority === prio) &&
        (type === "all" || c.case_type_id === type) &&
        (stateF === "all" || (c.state || "Not set") === stateF) &&
        (courtF === "all" || c.court_or_authority === courtF) &&
        (partyF === "all" || (c.party_name || c.opposing_party) === partyF) &&
        (!refQ.trim() ||
          `${c.reference_no ?? ""} ${histQ.data?.get(c.id) ?? ""}`.toLowerCase().includes(refQ.trim().toLowerCase())),
    );
    // Searching: best matches on top (case no. / title / party), open cases before closed — sort choice applies when not searching.
    if (s)
      return rankBySearch(
        out,
        s,
        (c) => [
          c.case_number,
          c.title,
          c.party_name,
          c.opposing_party,
          c.reference_no,
          typeName(c.case_type_id),
          c.court_or_authority,
          personName(c.employee_id),
          unitName(c.unit_id),
          c.state,
          histQ.data?.get(c.id),
        ],
        (c) => (c.status === "closed" ? 1 : 0),
      );
    if (sort === "hearing")
      out.sort(
        (a, b) =>
          (a.next_hearing_on ?? "9999").localeCompare(b.next_hearing_on ?? "9999") ||
          (a.next_hearing_time ?? "").localeCompare(b.next_hearing_time ?? ""),
      );
    else if (sort === "priority") out.sort((a, b) => (PR[a.priority] ?? 9) - (PR[b.priority] ?? 9));
    else if (sort === "created") out.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casesQ.data, status, prio, type, deferredQ, lk.data, upcoming, sort, stateF, courtF, partyF, refQ, attention, histQ.data]);
  const uniq = (xs: (string | null | undefined)[]) =>
    Array.from(new Set(xs.filter(Boolean) as string[])).sort((a, b) => a.localeCompare(b));
  const stateCounts = useMemo(() => {
    const m = new Map<string, { total: number; open: number }>();
    for (const c of casesQ.data ?? []) {
      const k = c.state || "Not set";
      const v = m.get(k) ?? { total: 0, open: 0 };
      v.total++;
      if (c.status !== "closed") v.open++;
      m.set(k, v);
    }
    return Array.from(m.entries()).sort((a, b) => b[1].total - a[1].total);
  }, [casesQ.data]);
  const anyFilter =
    status !== "all" || prio !== "all" || type !== "all" || stateF !== "all" || courtF !== "all" ||
    partyF !== "all" || !!refQ || !!q || upcoming || attention;
  const clearFilters = () => {
    setStatus("all"); setPrio("all"); setType("all"); setStateF("all"); setCourtF("all");
    setPartyF("all"); setRefQ(""); setQ(""); setUpcoming(false); setAttention(false);
  };
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["legal-cases"] });
    qc.invalidateQueries({ queryKey: ["case-summary"] });
  };

  const allCases = casesQ.data ?? [];
  const upcomingCount = allCases.filter(
    (c) => c.status !== "closed" && c.next_hearing_on && daysTo(c.next_hearing_on) >= 0,
  ).length;
  const needsDateCount = allCases.filter(
    (c) => c.status !== "closed" && (!c.next_hearing_on || daysTo(c.next_hearing_on) < 0),
  ).length;
  const moreFilterCount =
    (type !== "all" ? 1 : 0) + (stateF !== "all" ? 1 : 0) + (courtF !== "all" ? 1 : 0) +
    (partyF !== "all" ? 1 : 0) + (refQ ? 1 : 0);
  const stateTotals = new Map(stateCounts.map(([k, v]) => [k, v.total]));
  // Tiles for the other Case Desk sections.
  const notices = noticesQ.data ?? [];
  const monthStart = format(new Date(), "yyyy-MM-01");
  const overdueNotices = notices.filter((n) => (noticeReplyDue(n)?.days ?? 1) < 0).length;
  const advocates = masters.data?.advocates ?? [];
  const openCaseAdvocates = new Set(
    allCases.filter((c) => c.status !== "closed" && c.advocate_id).map((c) => c.advocate_id as string),
  );
  const openWithoutAdvocate = allCases.filter((c) => c.status !== "closed" && !c.advocate_id).length;
  const partyStats = (() => {
    const m = new Map<string, { n: number; open: boolean }>();
    const add = (raw: string | null | undefined, open: boolean) => {
      const k = (raw ?? "").trim().toLowerCase();
      if (!k || k === "—") return;
      const v = m.get(k) ?? { n: 0, open: false };
      v.n++;
      v.open ||= open;
      m.set(k, v);
    };
    for (const c of allCases) {
      add(c.party_name, c.status !== "closed");
      add(c.opposing_party, c.status !== "closed");
    }
    for (const n of notices) add(n.to_name, false);
    const vs = Array.from(m.values());
    return { total: vs.length, withOpen: vs.filter((v) => v.open).length, repeat: vs.filter((v) => v.n > 1).length };
  })();
  const employeeStats = (() => {
    const withCase = allCases.filter((c) => c.employee_id);
    const people = new Set([...withCase.map((c) => c.employee_id), ...notices.map((n) => n.employee_id)].filter(Boolean));
    return {
      people: people.size,
      open: new Set(withCase.filter((c) => c.status !== "closed").map((c) => c.employee_id)).size,
      cases: withCase.length,
    };
  })();
  // Export exactly the list on screen (filters + sort) — doubles as a printable cause list with "Sort: Next case date".
  const exportRows = () =>
    downloadCsv(
      `case-desk-${format(new Date(), "yyyy-MM-dd")}`,
      rows.map((c) => ({
        case_number: c.case_number,
        title: c.title,
        type: typeName(c.case_type_id),
        status: STATUS[c.status]?.label ?? c.status,
        priority: c.priority[0]?.toUpperCase() + c.priority.slice(1),
        party: c.party_name || "",
        opposite_party: c.opposing_party || "",
        employee: c.employee_id ? personName(c.employee_id) : "",
        site: c.unit_id ? unitName(c.unit_id) : "",
        state: c.state || "",
        court: c.court_or_authority || "",
        reference_no: c.reference_no || "",
        filed_on: c.filed_on ? d(c.filed_on) : "",
        next_date: c.status !== "closed" && c.next_hearing_on ? d(c.next_hearing_on) : "",
        next_time: c.status !== "closed" ? tm(c.next_hearing_time) : "",
        amount: c.amount_involved ?? "",
        handled_by: c.owner_id ? personName(c.owner_id) : "",
        outcome: c.outcome || "",
      })),
      [
        { key: "case_number", header: "Case no." },
        { key: "title", header: "Title" },
        { key: "type", header: "Type" },
        { key: "status", header: "Status" },
        { key: "priority", header: "Priority" },
        { key: "party", header: "Client / party" },
        { key: "opposite_party", header: "Opposite party" },
        { key: "employee", header: "Employee" },
        { key: "site", header: "Site" },
        { key: "state", header: "State" },
        { key: "court", header: "Court / authority" },
        { key: "reference_no", header: "Reference no." },
        { key: "filed_on", header: "Filed on" },
        { key: "next_date", header: "Next case date" },
        { key: "next_time", header: "Time" },
        { key: "amount", header: "Amount (Rs.)" },
        { key: "handled_by", header: "Handled by" },
        { key: "outcome", header: "Outcome" },
      ],
    );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Case Desk"
        description="Every legal case, hearing, penalty and its documents in one place."
        crumbs={[{ label: "Case Desk" }]}
        actions={
          canEdit && tab === "cases" ? (
            <Button onClick={() => setEditing({ status: "open", priority: "medium" })}>
              <Plus className="mr-1 h-4 w-4" />
              New case
            </Button>
          ) : undefined
        }
        kpis={
          tab === "cases" ? (
            <>
              <PageStat
                label="Total cases"
                value={allCases.length}
                sub={`${allCases.filter((c) => c.status !== "closed").length} not closed`}
                active={status === "all" && prio === "all" && !upcoming && !attention}
                onClick={clearFilters}
              />
              <PageStat
                label="Upcoming dates"
                value={upcomingCount}
                icon={CalendarClock}
                active={upcoming}
                onClick={() => {
                  const on = !upcoming;
                  setUpcoming(on);
                  if (on) {
                    setAttention(false);
                    setSort("hearing");
                  }
                }}
              />
              <PageStat
                label="Needs next date"
                value={needsDateCount}
                tone="warning"
                active={attention}
                onClick={() => {
                  if (!attention) setUpcoming(false);
                  setAttention(!attention);
                }}
              />
            </>
          ) : tab === "notices" ? (
            <>
              <PageStat
                label="Legal notices"
                value={notices.length}
                sub={`${notices.filter((n) => n.notice_date >= monthStart).length} this month`}
                active={noticeF === "all"}
                onClick={() => setNoticeF("all")}
              />
              <PageStat label="Drafts" value={notices.filter((n) => n.status === "draft").length} active={noticeF === "draft"} onClick={() => setNoticeF(noticeF === "draft" ? "all" : "draft")} />
              <PageStat
                label="Awaiting reply"
                value={notices.filter((n) => n.status === "sent").length}
                active={noticeF === "sent"}
                onClick={() => setNoticeF(noticeF === "sent" ? "all" : "sent")}
              />
              <PageStat
                label="Reply overdue"
                value={overdueNotices}
                tone={overdueNotices ? "destructive" : "default"}
                active={noticeF === "due"}
                onClick={() => setNoticeF(noticeF === "due" ? "all" : "due")}
              />
            </>
          ) : tab === "advocates" ? (
            <>
              <PageStat
                label="Advocates"
                value={advocates.length}
                sub={`${advocates.filter((a) => a.is_active).length} active`}
                active={advF === "all"}
                onClick={() => setAdvF("all")}
              />
              <PageStat
                label="Our advocates"
                value={advocates.filter((a) => a.is_active && a.kind === "in_house").length}
                active={advF === "in_house"}
                onClick={() => setAdvF(advF === "in_house" ? "all" : "in_house")}
              />
              <PageStat
                label="Retainers"
                value={advocates.filter((a) => a.is_active && a.kind === "retainer").length}
                active={advF === "retainer"}
                onClick={() => setAdvF(advF === "retainer" ? "all" : "retainer")}
              />
              <PageStat label="On open cases" value={openCaseAdvocates.size} sub={`${openWithoutAdvocate} open cases without one`} />
            </>
          ) : tab === "history" ? (
            <>
              <PageStat label="Parties on record" value={partyStats.total} sub="clients, opposite parties, notice recipients" />
              <PageStat label="With open cases" value={partyStats.withOpen} />
              <PageStat label="Repeat parties" value={partyStats.repeat} sub="2 or more cases / notices" />
              <PageStat label="Notices sent" value={notices.filter((n) => n.status !== "draft").length} />
            </>
          ) : tab === "employee" ? (
            <>
              <PageStat label="Employees in cases" value={employeeStats.people} sub="named on a case or notice" />
              <PageStat label="With open cases" value={employeeStats.open} />
              <PageStat label="Cases naming an employee" value={employeeStats.cases} sub={`of ${allCases.length} cases`} />
              <PageStat label="Notices to employees" value={notices.filter((n) => n.employee_id).length} />
            </>
          ) : undefined
        }
      />
      {tabs.length > 1 && (
        <RegisterTabs
          label="Case Desk sections"
          value={tab}
          onChange={setTab}
          items={tabs.map((t) => ({ value: t.key, label: t.label }))}
        />
      )}
      {tab === "notices" && (
        <NoticesTab
          canEdit={canEdit}
          canDelete={can("legal_cases", "delete")}
          statusF={noticeF}
          onStatusF={setNoticeF}
          cases={(casesQ.data ?? []).map((c) => ({ id: c.id, case_number: c.case_number, title: c.title }))}
        />
      )}
      {tab === "advocates" && (
        <AdvocatesTab canEdit={canEdit} kindF={advF} onKindF={setAdvF} openCaseAdvocates={openCaseAdvocates} />
      )}
      {tab === "history" && <PartyHistoryTab onOpenCase={(id) => setOpenId(id)} cases={allCases} notices={notices} />}
      {tab === "employee" && (
        <EmployeeSummaryTab
          value={summaryId}
          onChange={setSummaryId}
          cases={allCases}
          notices={notices}
          personName={personName}
        />
      )}
      {tab === "cases" && (
      <RegisterCard
        title="Cases"
        subtitle={
          casesQ.isLoading
            ? "Loading cases…"
            : Object.entries(STATUS)
                .map(([k, x]) => `${allCases.filter((c) => c.status === k).length} ${x.label.toLowerCase()}`)
                .join(" · ")
        }
        tabs={
          <RegisterTabs
            label="Case status"
            value={status}
            onChange={setStatus}
            items={[
              { value: "all", label: "All", count: allCases.length },
              ...Object.entries(STATUS).map(([k, x]) => ({
                value: k,
                label: x.label,
                count: allCases.filter((c) => c.status === k).length,
              })),
            ]}
          />
        }
        filters={
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <SearchSelect
                className="w-full rounded-full sm:w-44"
                value={prio}
                onChange={setPrio}
                options={[
                  { value: "all", label: "All priorities" },
                  ...PRIORITY.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) })),
                ]}
              />
              <SearchSelect
                className="w-full rounded-full sm:w-56"
                value={sort}
                onChange={setSort}
                options={[
                  { value: "updated", label: "Sort: Recently updated" },
                  { value: "hearing", label: "Sort: Next case date" },
                  { value: "priority", label: "Sort: Priority" },
                  { value: "created", label: "Sort: Newest first" },
                ]}
              />
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-full"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen(!moreOpen)}
              >
                <SlidersHorizontal className="mr-1.5 h-4 w-4" />
                More filters
                {moreFilterCount > 0 && (
                  <span className="ml-1.5 rounded-full bg-accent px-1.5 text-[11px] tabular-nums text-white">
                    {moreFilterCount}
                  </span>
                )}
                <ChevronDown className={cn("ml-1 h-4 w-4 transition-transform", moreOpen && "rotate-180")} />
              </Button>
              {anyFilter && (
                <Button variant="ghost" size="sm" className="rounded-full" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
              {canExport("legal_cases") && rows.length > 0 && (
                <Button type="button" variant="outline" className="h-10 rounded-full sm:ml-auto" onClick={exportRows}>
                  <Download className="mr-1.5 h-4 w-4" />
                  Export
                </Button>
              )}
            </div>
            {moreOpen && (
              <div className="grid gap-2 rounded-[var(--r-card)] bg-secondary/50 p-3 sm:grid-cols-2 lg:grid-cols-3">
                <SearchSelect
                  value={type}
                  onChange={setType}
                  options={[
                    { value: "all", label: "All case types" },
                    ...(lk.data?.types ?? []).map((t) => ({ value: t.id, label: t.name })),
                  ]}
                />
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    placeholder="Reference no. (incl. old courts)"
                    aria-label="Reference number"
                    value={refQ}
                    onChange={(e) => setRefQ(e.target.value)}
                  />
                </div>
                <SearchSelect
                  value={stateF}
                  onChange={setStateF}
                  options={[
                    { value: "all", label: "All states" },
                    ...uniq((casesQ.data ?? []).map((c) => c.state || "Not set")).map((v) => ({
                      value: v,
                      label: `${v} (${stateTotals.get(v) ?? 0})`,
                    })),
                  ]}
                />
                <SearchSelect
                  value={courtF}
                  onChange={setCourtF}
                  options={[
                    { value: "all", label: "All courts" },
                    ...uniq((casesQ.data ?? []).map((c) => c.court_or_authority)).map((v) => ({ value: v, label: v })),
                  ]}
                />
                <SearchSelect
                  value={partyF}
                  onChange={setPartyF}
                  options={[
                    { value: "all", label: "All clients / parties" },
                    ...uniq((casesQ.data ?? []).map((c) => c.party_name || c.opposing_party)).map((v) => ({ value: v, label: v })),
                  ]}
                />
              </div>
            )}
          </div>
        }
        search={
          <RegisterSearch
            value={q}
            onChange={setQ}
            placeholder="Search case name, category, party, employee, client…"
            className="sm:w-96"
          />
        }
        count={`Showing ${rows.length} of ${allCases.length}`}
      >
        {rows.map((c) => (
          <button
            key={c.id}
            type="button"
            data-panel="true"
            onClick={() => setOpenId(c.id)}
            className="flex w-full flex-col gap-2 border-b border-border px-4 py-3 text-left transition-colors last:border-0 hover:bg-secondary/60 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
          >
            <div className="min-w-0 flex-1">
              <RegisterNameCell
                name={c.title}
                avatarText={c.party_name || c.opposing_party || c.title}
                secondary={
                  <>
                    {c.case_number} · {typeName(c.case_type_id)} ·{" "}
                    {c.party_name || (c.employee_id ? personName(c.employee_id) : unitName(c.unit_id))}
                    {c.court_or_authority ? ` · ${c.court_or_authority}` : ""}
                    {c.status === "closed"
                      ? c.closed_at
                        ? ` · Closed ${d(c.closed_at)}`
                        : ""
                      : ` · Next date ${c.next_hearing_on ? d(c.next_hearing_on) : "not set"}${c.next_hearing_time && c.next_hearing_on ? ` ${tm(c.next_hearing_time)}` : ""}`}
                  </>
                }
              />
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-12 sm:pl-0">
              <Countdown
                date={c.next_hearing_on}
                time={c.next_hearing_time}
                closed={c.status === "closed"}
              />
              {(c.priority === "high" || c.priority === "critical") && <PriorityBadge p={c.priority} />}
              <span
                className={cn(
                  "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                  STATUS[c.status]?.cls,
                )}
              >
                {STATUS[c.status]?.label}
              </span>
            </div>
          </button>
        ))}
        {!casesQ.isLoading && rows.length === 0 && (
          <div className="p-8 text-center text-sm text-muted-foreground">No cases found.</div>
        )}
        {casesQ.isLoading && <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>}
      </RegisterCard>
      )}
      {editing && (
        <CaseForm
          initial={editing}
          lk={lk.data}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {openId &&
        (() => {
          const c = casesQ.data?.find((x) => x.id === openId);
          return c ? (
            <CaseDetail
              c={c}
              canEdit={canEdit}
              canDelete={can("legal_cases", "delete")}
              typeName={typeName}
              personName={personName}
              unitName={unitName}
              onEdit={() => {
                setEditing(c);
                setOpenId(null);
              }}
              onClose={() => setOpenId(null)}
              onChanged={refresh}
            />
          ) : null;
        })()}
    </div>
  );
}

async function saveCaseDocument(caseId: string, doc: PendingDocument) {
  const { blob, contentType } = await prepareUpload(doc.file);
  const path = documentPath(caseId, doc.title, doc.file.name);
  await withUploadRetry(async () => {
    const { error } = await supabase.storage.from("legal-docs").upload(path, blob, { contentType });
    if (error) throw error;
  });
  const { error } = await db
    .from("legal_case_documents")
    .insert({ case_id: caseId, path, file_name: doc.file.name, title: doc.title.trim() });
  if (error) {
    await supabase.storage.from("legal-docs").remove([path]);
    throw error;
  }
  void logActivity({
    module: "Case Desk",
    action: "create",
    entityType: "legal_case_document",
    entityId: caseId,
    entityLabel: doc.title.trim(),
  });
}

/** Only what was changed on this form: a hearing date or status someone else saved meanwhile stays. */
function changedFields<T extends { title: string; status: string; closed_at: string | null; next_hearing_on: unknown; next_hearing_time: unknown }>(initial: Partial<Case>, next: T): Partial<T> {
  const before = initial as Record<string, unknown>;
  const out: Record<string, unknown> = { title: next.title };
  for (const [k, v] of Object.entries(next)) if ((before[k] ?? null) !== (v === "" && before[k] == null ? null : v)) out[k] = v;
  if (next.status === initial.status) delete out.closed_at;
  if ("next_hearing_on" in out || "next_hearing_time" in out) Object.assign(out, { next_hearing_on: next.next_hearing_on, next_hearing_time: next.next_hearing_time });
  return out as Partial<T>;
}

function CaseForm({
  initial,
  lk,
  onClose,
  onSaved,
}: {
  initial: Partial<Case>;
  lk?: ReturnType<typeof useLookups>["data"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState<Partial<Case>>(initial);
  const m = useLegalMasters();
  const qc = useQueryClient();
  const [typedParty, setTypedParty] = useState<string | null>(null);
  const [typedAdvocate, setTypedAdvocate] = useState<string | null>(null);
  const [typedCourt, setTypedCourt] = useState<string | null>(null);
  const [documents, setDocuments] = useState<PendingDocument[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Case, v: unknown) => setF((p) => ({ ...p, [k]: v === "" ? null : v }));
  /** As last saved: trying again after a failed document must not write the history twice. */
  const base = useRef<Partial<Case>>(initial);
  const save = async () => {
    if (!f.title?.trim()) return toast.error("Enter a case title");
    if (f.amount_involved != null && !(Number(f.amount_involved) >= 0))
      return toast.error("Amount involved cannot be negative");
    if (f.next_hearing_time && !f.next_hearing_on) return toast.error("Choose the next case date for this time");
    if (documents.some((doc) => !doc.title.trim()))
      return toast.error("Enter a name for every document");
    if (
      !(await confirmAction({
        title: f.id ? "Save changes to this case?" : "Create this case?",
        confirmText: "Yes, save",
        cancelText: "Keep editing",
      }))
    )
      return;
    setBusy(true);
    let party_id = f.party_id ?? null;
    let advocate_id = f.advocate_id ?? null;
    try {
      if (typedParty) party_id = await ensureParty(typedParty, { state: f.state ?? "" });
      if (typedAdvocate) advocate_id = await ensureAdvocate(typedAdvocate);
      if (typedCourt) await ensureCourt(typedCourt, f.state ?? "");
      if (typedParty || typedAdvocate || typedCourt) qc.invalidateQueries({ queryKey: LEGAL_MASTERS_KEY });
    } catch (e) {
      setBusy(false);
      return toast.error(errorText(e));
    }
    const advocateName =
      typedAdvocate ?? m.data?.advocates.find((a) => a.id === advocate_id)?.name ?? null;
    const payload = {
      title: f.title.trim(),
      party_id,
      party_name: f.party_name ?? null,
      customer_id: f.customer_id ?? null,
      state: f.state ?? null,
      advocate_id,
      representative_id: f.representative_id ?? null,
      case_type_id: f.case_type_id ?? null,
      status: f.status ?? "open",
      priority: f.priority ?? "medium",
      description: f.description ?? "",
      employee_id: f.employee_id ?? null,
      unit_id: f.unit_id ?? null,
      opposing_party: f.opposing_party ?? null,
      court_or_authority: f.court_or_authority ?? null,
      reference_no: f.reference_no ?? null,
      filed_on: f.filed_on ?? null,
      next_hearing_on: f.next_hearing_on || null,
      next_hearing_time: f.next_hearing_on ? f.next_hearing_time || null : null,
      amount_involved: f.amount_involved ?? null,
      owner_id: f.owner_id ?? null,
      filed_by_id: f.filed_by_id ?? null,
      outcome: f.outcome ?? null,
      // Keep the original closing date when a closed case is only re-edited.
      closed_at:
        f.status === "closed"
          ? base.current.status === "closed" && base.current.closed_at
            ? base.current.closed_at
            : new Date().toISOString()
          : null,
    };
    const res = f.id
      ? await db
          .from("legal_cases")
          .update(changedFields(base.current, payload))
          .eq("id", f.id)
          .select("id,case_number")
          .single()
      : await db.from("legal_cases").insert(payload).select("id,case_number").single();
    if (res.error) {
      setBusy(false);
      return toast.error(res.error.message);
    }
    setF((previous) => ({ ...previous, id: res.data.id, case_number: res.data.case_number, party_id, advocate_id }));
    // History rows first, so a failed document upload can never skip them.
    const followUps: { error: unknown }[] = [];
    if (!f.id && payload.court_or_authority)
      followUps.push(await db.from("legal_case_courts").insert({
        case_id: res.data.id,
        court_name: payload.court_or_authority,
        reference_no: payload.reference_no,
        state: payload.state,
        from_date: payload.filed_on,
        note: "Original filing",
        is_current: true,
      }));
    if (advocate_id && advocate_id !== (base.current.advocate_id ?? null)) {
      const today = todayIST();
      if (f.id)
        followUps.push(
          await db
            .from("legal_case_advocate_log")
            .update({ to_date: today })
            .eq("case_id", res.data.id)
            .is("to_date", null),
        );
      followUps.push(
        await db.from("legal_case_advocate_log").insert({
          case_id: res.data.id,
          advocate_id,
          advocate_name: advocateName ?? "Advocate",
          from_date: today,
        }),
      );
      if (f.id)
        followUps.push(
          await db.from("legal_case_notes").insert({
            case_id: res.data.id,
            kind: "advocate",
            note: `Advocate changed to ${advocateName}`,
          }),
        );
    }
    if (f.id && base.current.status !== payload.status)
      followUps.push(
        await db.from("legal_case_notes").insert({
          case_id: f.id,
          kind: "status",
          note: `Status changed to ${STATUS[payload.status].label}`,
        }),
      );
    if (!f.id && payload.next_hearing_on)
      followUps.push(
        await db.from("legal_case_notes").insert({
          case_id: res.data.id,
          kind: "hearing",
          note: `Next case date set to ${d(payload.next_hearing_on)}${payload.next_hearing_time ? ` at ${tm(payload.next_hearing_time)}` : ""}`,
        }),
      );
    else if (f.id && (base.current.next_hearing_on ?? null) !== payload.next_hearing_on)
      followUps.push(
        await db.from("legal_case_notes").insert({
          case_id: f.id,
          kind: "hearing",
          note: payload.next_hearing_on
            ? `Next case date set to ${d(payload.next_hearing_on)}${payload.next_hearing_time ? ` at ${tm(payload.next_hearing_time)}` : ""}`
            : "Next case date cleared",
        }),
      );
    base.current = { ...base.current, ...payload, id: res.data.id } as Partial<Case>;
    const failedFollowUp = followUps.find((r) => r.error);
    try {
      for (const doc of documents) {
        await saveCaseDocument(res.data.id, doc);
        setDocuments((remaining) => remaining.filter((item) => item.id !== doc.id));
      }
    } catch (error) {
      setBusy(false);
      onSaved();
      return toast.error(`Case saved, but a document could not be saved: ${errorText(error)}`);
    }
    setBusy(false);
    if (failedFollowUp) toast.warning(`Case saved, but its history could not be fully updated: ${errorText(failedFollowUp.error)}`);
    void logActivity({
      module: "Case Desk",
      action: f.id ? "update" : "create",
      entityType: "legal_case",
      entityId: res.data.id,
      entityLabel: `${res.data.case_number} ${payload.title}`,
      details: payload,
    });
    toast.success(f.id ? "Case updated" : `Case ${res.data.case_number} created`);
    onSaved();
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] sm:max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{f.id ? `Edit ${f.case_number}` : "New case"}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormField label="Case title" required>
              <Input value={f.title ?? ""} onChange={(e) => set("title", e.target.value)} />
            </FormField>
          </div>
          <FormField label="Case type">
            <SearchSelect
              value={f.case_type_id ?? ""}
              onChange={(v) => set("case_type_id", v)}
              placeholder="Select type"
              options={(lk?.types ?? [])
                .filter((t) => t.is_active || t.id === f.case_type_id)
                .map((t) => ({ value: t.id, label: t.name }))}
            />
          </FormField>
          <FormField label="Status">
            <SearchSelect
              value={f.status ?? "open"}
              onChange={(v) => set("status", v)}
              options={Object.entries(STATUS).map(([v, s]) => ({ value: v, label: s.label }))}
            />
          </FormField>
          <FormField label="Priority">
            <SearchSelect
              value={f.priority ?? "medium"}
              onChange={(v) => set("priority", v)}
              options={PRIORITY.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))}
            />
          </FormField>
          <FormField label="Filed by (Legal team)">
            <SearchSelect
              value={f.filed_by_id ?? ""}
              onChange={(v) => set("filed_by_id", v)}
              placeholder="Select team member"
              options={(lk?.legalTeam ?? []).map((p) => ({
                value: p.id,
                label: p.full_name,
                hint: p.employee_code ?? undefined,
              }))}
            />
          </FormField>
          <FormField label="Handled by">
            <EmployeePicker
              value={f.owner_id ?? ""}
              onChange={(v) => set("owner_id", v)}
              placeholder="Select person"
            />
          </FormField>
          <FormField label="Employee involved">
            <EmployeePicker
              value={f.employee_id ?? ""}
              onChange={(v) => set("employee_id", v)}
              placeholder="Search any employee or guard"
            />
          </FormField>
          <FormField label="Client / party (ours, saved, or type a new name)">
            <CreatableSelect
              value={f.customer_id ? `c:${f.customer_id}` : f.party_id ? `p:${f.party_id}` : ""}
              label={typedParty ?? f.party_name ?? null}
              options={[
                ...(m.data?.customers ?? []).map((c) => ({
                  value: `c:${c.id}`,
                  label: c.name,
                  hint: `Our client${c.code ? ` · ${c.code}` : ""}${c.billing_state ? ` · ${c.billing_state}` : ""}`,
                })),
                ...(m.data?.parties ?? []).map((p) => ({
                  value: `p:${p.id}`,
                  label: p.name,
                  hint: `Saved party${p.state ? ` · ${p.state}` : ""}`,
                })),
              ]}
              onChange={(v) => {
                setTypedParty(null);
                if (!v) return setF((p) => ({ ...p, customer_id: null, party_id: null, party_name: null }));
                const [kind, id] = v.split(":");
                if (kind === "c") {
                  const c = m.data?.customers.find((x) => x.id === id);
                  setF((p) => ({
                    ...p,
                    customer_id: id,
                    party_id: null,
                    party_name: c?.name ?? null,
                    state: c?.billing_state || p.state || null,
                  }));
                } else {
                  const pt = m.data?.parties.find((x) => x.id === id);
                  setF((p) => ({
                    ...p,
                    party_id: id,
                    customer_id: null,
                    party_name: pt?.name ?? null,
                    state: pt?.state || p.state || null,
                  }));
                }
              }}
              onCreate={(t) => {
                setTypedParty(t);
                setF((p) => ({ ...p, customer_id: null, party_id: null, party_name: t }));
              }}
            />
          </FormField>
          <FormField label="State">
            <SearchSelect
              value={f.state ?? ""}
              onChange={(v) => set("state", v)}
              placeholder="Fills from client, or choose"
              options={(m.data?.states ?? []).map((x) => ({ value: x, label: x }))}
            />
          </FormField>
          <FormField label="Advocate / retainer filing the case">
            <CreatableSelect
              value={f.advocate_id ?? ""}
              label={typedAdvocate}
              placeholder="Select or type a new advocate"
              options={(m.data?.advocates ?? [])
                .filter((a) => a.is_active || a.id === f.advocate_id)
                .map((a) => ({
                  value: a.id,
                  label: a.name,
                  hint: [a.kind === "in_house" ? "Our advocate" : "Retainer", a.firm, a.phone].filter(Boolean).join(" · "),
                }))}
              onChange={(v) => {
                setTypedAdvocate(null);
                set("advocate_id", v);
              }}
              onCreate={(t) => {
                setTypedAdvocate(t);
                set("advocate_id", null);
              }}
            />
          </FormField>
          <FormField label="Representative (our team member)">
            <EmployeePicker
              value={f.representative_id ?? ""}
              onChange={(v) => set("representative_id", v)}
              placeholder="Any team member or Field Officer"
              activeOnly
            />
          </FormField>
          <FormField label="Site">
            <SearchSelect
              value={f.unit_id ?? ""}
              onChange={(v) => {
                const u = lk?.units.find((x) => x.id === v);
                setF((p) => ({
                  ...p,
                  unit_id: v || null,
                  state: p.state || u?.state || null,
                  customer_id: p.customer_id || p.party_id || p.party_name ? p.customer_id : (u?.customer_id ?? null),
                  party_name:
                    p.party_name ||
                    (u?.customer_id ? (m.data?.customers.find((c) => c.id === u.customer_id)?.name ?? null) : null),
                }));
              }}
              placeholder="Optional"
              options={(lk?.units ?? []).filter((u) => u.active || u.id === f.unit_id).map((u) => ({
                value: u.id,
                label: u.name,
                hint: u.unit_code ?? undefined,
              }))}
            />
          </FormField>
          <FormField label="Opposite party">
            <Input
              value={f.opposing_party ?? ""}
              onChange={(e) => set("opposing_party", e.target.value)}
            />
          </FormField>
          {f.id ? (
            <div className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground sm:col-span-2">
              Court: <b className="text-foreground">{f.court_or_authority || "—"}</b> · Ref.{" "}
              <b className="text-foreground">{f.reference_no || "—"}</b>. To change court or reference number, open the
              case and use “Change court / new reference” so the history is kept.
            </div>
          ) : (
            <>
              <FormField label="Court / authority">
                <CreatableSelect
                  value={m.data?.courts.find((c) => c.name === f.court_or_authority)?.id ?? ""}
                  label={f.court_or_authority ?? null}
                  options={courtOptions(m.data?.courts ?? [])}
                  placeholder="Search any court in India or type"
                  onChange={(v) => {
                    const c = m.data?.courts.find((x) => x.id === v);
                    setTypedCourt(null);
                    setF((p) => ({ ...p, court_or_authority: c?.name ?? null, state: p.state || c?.state || null }));
                  }}
                  onCreate={(t) => {
                    setTypedCourt(t);
                    set("court_or_authority", t);
                  }}
                />
              </FormField>
              <FormField label="Reference / case no.">
                <Input value={f.reference_no ?? ""} onChange={(e) => set("reference_no", e.target.value)} />
              </FormField>
            </>
          )}
          <FormField label="Amount involved (₹)">
            <Input
              type="number"
              value={f.amount_involved ?? ""}
              onChange={(e) =>
                set("amount_involved", e.target.value === "" ? null : Number(e.target.value))
              }
            />
          </FormField>
          <FormField label="Filed / received on">
            <Input
              type="date"
              value={f.filed_on ?? ""}
              onChange={(e) => set("filed_on", e.target.value)}
            />
          </FormField>
          <FormField label="Next case date">
            <Input
              type="date"
              value={f.next_hearing_on ?? ""}
              onChange={(e) => set("next_hearing_on", e.target.value)}
            />
          </FormField>
          <FormField label="Time" optional>
            <Input
              type="time"
              value={f.next_hearing_time?.slice(0, 5) ?? ""}
              onChange={(e) => set("next_hearing_time", e.target.value)}
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Details">
              <Textarea
                rows={4}
                value={f.description ?? ""}
                onChange={(e) => set("description", e.target.value)}
              />
            </FormField>
          </div>
          <div className="sm:col-span-2">
            <FormField label="Outcome / resolution">
              <Textarea
                rows={2}
                value={f.outcome ?? ""}
                onChange={(e) => set("outcome", e.target.value)}
              />
            </FormField>
          </div>
        </div>
        <NamedDocumentsPicker value={documents} onChange={setDocuments} disabled={busy} />
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button data-no-confirm="true" disabled={busy} onClick={save}>
            {busy ? "Saving…" : "Save case"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CaseDetail({
  c,
  canEdit,
  canDelete,
  typeName,
  personName,
  unitName,
  onEdit,
  onClose,
  onChanged,
}: {
  c: Case;
  canEdit: boolean;
  canDelete: boolean;
  typeName: (id: string | null) => string;
  personName: (id: string | null) => string;
  unitName: (id: string | null) => string;
  onEdit: () => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const [section, setSection] = useState("overview");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const extra = useQuery({
    queryKey: ["legal-case", c.id],
    queryFn: async () => {
      const [docs, notes] = await Promise.all([
        db
          .from("legal_case_documents")
          .select("*")
          .eq("case_id", c.id)
          .order("created_at", { ascending: false }),
        db
          .from("legal_case_notes")
          .select("*")
          .eq("case_id", c.id)
          .order("created_at", { ascending: false }),
      ]);
      if (docs.error) throw docs.error;
      if (notes.error) throw notes.error;
      const noteRows = (notes.data ?? []) as {
        id: string;
        kind: string;
        note: string;
        author_id: string | null;
        created_at: string;
      }[];
      // Note authors are whoever wrote them — not always people already named on the case.
      const authorIds = Array.from(new Set(noteRows.map((n) => n.author_id).filter(Boolean))) as string[];
      const authors = new Map<string, string>();
      if (authorIds.length) {
        const { data } = await db.from("candidates").select("id,full_name").in("id", authorIds);
        for (const r of (data ?? []) as { id: string; full_name: string }[]) authors.set(r.id, r.full_name);
      }
      return {
        docs: (docs.data ?? []) as {
          id: string;
          path: string;
          file_name: string;
          title: string | null;
          uploaded_by: string | null;
          created_at: string;
        }[],
        notes: noteRows,
        authors,
      };
    },
  });
  const reload = () => qc.invalidateQueries({ queryKey: ["legal-case", c.id] });
  const [pending, setPending] = useState<PendingDocument[]>([]);
  const [nextDate, setNextDate] = useState(c.next_hearing_on ?? "");
  const [nextTime, setNextTime] = useState(c.next_hearing_time?.slice(0, 5) ?? "");
  // The hearing diary and court history can move the date too — keep this box in step with the saved case.
  useEffect(() => {
    setNextDate(c.next_hearing_on ?? "");
    setNextTime(c.next_hearing_time?.slice(0, 5) ?? "");
  }, [c.next_hearing_on, c.next_hearing_time]);
  const dateChanged =
    nextDate !== (c.next_hearing_on ?? "") || (nextDate && nextTime !== (c.next_hearing_time?.slice(0, 5) ?? ""));
  const saveNext = async () => {
    if (nextTime && !nextDate) return toast.error("Choose the date for this time");
    if (
      !(await confirmAction({
        title: "Save the next case date?",
        description: nextDate
          ? `${d(nextDate)}${nextTime ? ` at ${tm(nextTime)}` : ""} — Legal and Leadership will be notified.`
          : "The next case date will be cleared.",
        confirmText: "Yes, save",
        cancelText: "Keep editing",
      }))
    )
      return;
    const { error } = await db
      .from("legal_cases")
      .update({
        next_hearing_on: nextDate || null,
        next_hearing_time: nextDate ? nextTime || null : null,
      })
      .eq("id", c.id);
    if (error) return toast.error(error.message);
    await db.from("legal_case_notes").insert({
      case_id: c.id,
      kind: "hearing",
      note: nextDate
        ? `Next case date set to ${d(nextDate)}${nextTime ? ` at ${tm(nextTime)}` : ""}`
        : "Next case date cleared",
    });
    void logActivity({
      module: "Case Desk",
      action: "update",
      entityType: "legal_case",
      entityId: c.id,
      entityLabel: c.case_number,
      details: { next_hearing_on: nextDate, next_hearing_time: nextTime },
    });
    toast.success(nextDate ? "Next case date saved; Legal and Leadership are notified" : "Next case date cleared");
    onChanged();
    reload();
  };
  const upload = async () => {
    if (!pending.length) return;
    if (pending.some((x) => !x.title.trim())) return toast.error("Enter a name for every document");
    if (
      !(await confirmAction({
        title: "Save these documents to the case?",
        confirmText: "Save documents",
      }))
    )
      return;
    setBusy(true);
    try {
      for (const doc of pending) {
        await saveCaseDocument(c.id, doc);
        setPending((remaining) => remaining.filter((item) => item.id !== doc.id));
      }
      toast.success("Documents saved");
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
      reload();
    }
  };
  const removeDoc = async (doc: { id: string; path: string; title: string | null; file_name: string }) => {
    if (
      !(await confirmAction({
        title: `Delete "${doc.title || doc.file_name}"?`,
        description: "The file is removed from this case and cannot be recovered.",
        confirmText: "Delete document",
        destructive: true,
      }))
    )
      return;
    const { error } = await db.from("legal_case_documents").delete().eq("id", doc.id);
    if (error) return toast.error(error.message);
    await supabase.storage.from("legal-docs").remove([doc.path]);
    void logActivity({
      module: "Case Desk",
      action: "delete",
      entityType: "legal_case_document",
      entityId: c.id,
      entityLabel: `${c.case_number} · ${doc.title || doc.file_name}`,
    });
    toast.success("Document deleted");
    reload();
  };
  const viewFile = useFileViewer();
  const { canSwitch } = useCurrentPermissions();
  const lm = useLegalMasters();
  const [showSummary, setShowSummary] = useState(false);
  const advLog = useQuery({
    queryKey: ["legal-case-advocates", c.id],
    queryFn: async () => {
      const { data } = await db
        .from("legal_case_advocate_log")
        .select("id,advocate_name,from_date,to_date")
        .eq("case_id", c.id)
        .order("from_date", { ascending: false });
      return (data ?? []) as { id: string; advocate_name: string; from_date: string; to_date: string | null }[];
    },
  });
  const advocate = lm.data?.advocates.find((a) => a.id === c.advocate_id);
  const openDoc = async (path: string, name: string, filename: string, download = false) => {
    const { data, error } = await supabase.storage.from("legal-docs").createSignedUrl(path, 3600);
    if (error || !data) return toast.error("Could not open file");
    if (download) {
      try {
        await downloadDocument(data.signedUrl, filename);
      } catch (error) {
        toast.error(errorText(error, "Download failed"));
      }
    } else viewFile({ url: data.signedUrl, name: `${name} · ${filename}` });
  };
  const addNote = async () => {
    if (!note.trim()) return;
    const { error } = await db.from("legal_case_notes").insert({ case_id: c.id, note: note.trim() });
    if (error) return toast.error(error.message);
    setNote("");
    toast.success("Update added");
    reload();
  };
  const setStatus = async (s: string) => {
    if (
      !(await confirmAction({
        title: `Change status to "${STATUS[s].label}"?`,
        description:
          s === "closed"
            ? "Reminders stop for a closed case. Record the outcome with “Edit details” if it isn't written yet."
            : undefined,
        confirmText: "Yes, change",
        cancelText: "Keep as is",
      }))
    )
      return;
    const { error } = await db
      .from("legal_cases")
      .update({ status: s, closed_at: s === "closed" ? new Date().toISOString() : null })
      .eq("id", c.id);
    if (error) return toast.error(error.message);
    await db
      .from("legal_case_notes")
      .insert({ case_id: c.id, kind: "status", note: `Status changed to ${STATUS[s].label}` });
    void logActivity({
      module: "Case Desk",
      action: "update",
      entityType: "legal_case",
      entityId: c.id,
      entityLabel: c.case_number,
      details: { status: s },
    });
    onChanged();
    reload();
  };
  const del = async () => {
    if (
      !(await confirmAction({
        title: `Delete case ${c.case_number}?`,
        description:
          "Its hearings, court history, money entries, timeline and documents are deleted too. This cannot be undone — closing the case keeps the record.",
        confirmText: "Delete case",
        destructive: true,
      }))
    )
      return;
    const paths = (extra.data?.docs ?? []).map((x) => x.path);
    const { error } = await db.from("legal_cases").delete().eq("id", c.id);
    if (error) return toast.error(error.message);
    if (paths.length) await supabase.storage.from("legal-docs").remove(paths);
    void logActivity({
      module: "Case Desk",
      action: "delete",
      entityType: "legal_case",
      entityId: c.id,
      entityLabel: `${c.case_number} ${c.title}`,
    });
    toast.success(`Case ${c.case_number} deleted`);
    onChanged();
    onClose();
  };
  const closed = c.status === "closed";
  const people: Array<[string, string]> = [
    ["Filed by", personName(c.filed_by_id ?? null)],
    ["Handled by", personName(c.owner_id)],
    ["Representative", personName(c.representative_id ?? null)],
    [
      "Advocate",
      advocate
        ? `${advocate.name}${advocate.kind === "retainer" ? " (retainer)" : ""}${advocate.phone ? ` · ${advocate.phone}` : ""}`
        : "—",
    ],
  ];
  const facts: Array<[string, string]> = [
    ["Type", typeName(c.case_type_id)],
    ["Client / party", c.party_name ?? "—"],
    ["Opposite party", c.opposing_party ?? "—"],
    ["Employee", personName(c.employee_id)],
    ["Site", unitName(c.unit_id)],
    ["State", c.state ?? "—"],
    ["Court / authority", c.court_or_authority ?? "—"],
    ["Reference no.", c.reference_no ?? "—"],
    ["Amount", c.amount_involved != null ? `₹${Number(c.amount_involved).toLocaleString("en-IN")}` : "—"],
    ["Filed on", d(c.filed_on)],
    ...(closed ? ([["Closed on", d(c.closed_at)]] as Array<[string, string]>) : []),
    ["Last updated", d(c.updated_at)],
  ];
  const docs = extra.data?.docs ?? [];
  const notes = extra.data?.notes ?? [];
  const author = (id: string | null) => (id ? (extra.data?.authors.get(id) ?? personName(id)) : "System");
  const Facts = ({ title, items }: { title: string; items: Array<[string, string]> }) => (
    <div className="rounded-2xl bg-secondary/50 p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-3">
        {items.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="capitalize-first break-words font-medium text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader className="space-y-2 text-left">
          <div className="flex flex-wrap items-center gap-1.5 pr-6 text-xs text-muted-foreground">
            <span className="font-medium tabular-nums">{c.case_number}</span>
            <span>·</span>
            <span>{typeName(c.case_type_id)}</span>
            <PriorityBadge p={c.priority} />
            <Countdown date={c.next_hearing_on} time={c.next_hearing_time} closed={closed} />
          </div>
          <DialogTitle className="pr-6 text-lg leading-snug">{c.title}</DialogTitle>
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Case status">
            {Object.entries(STATUS).map(([k, s]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={c.status === k}
                disabled={!canEdit || c.status === k}
                onClick={() => setStatus(k)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-border transition-colors disabled:cursor-default",
                  c.status === k
                    ? cn(s.cls, "font-semibold ring-2 ring-foreground/25")
                    : "text-muted-foreground enabled:hover:bg-muted",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        </DialogHeader>
        <RegisterTabs
          label="Case sections"
          value={section}
          onChange={setSection}
          items={[
            { value: "overview", label: "Overview" },
            { value: "hearings", label: "Hearings" },
            { value: "court", label: "Court" },
            { value: "money", label: "Money" },
            { value: "documents", label: "Documents", count: docs.length },
            { value: "timeline", label: "Timeline", count: notes.length },
          ]}
        />
        <div className="space-y-4 text-sm">
          {section === "overview" && (
            <>
              {canEdit && !closed && (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border p-3">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <CalendarClock className="h-4 w-4 text-primary" />
                    Next case date
                  </div>
                  <Input
                    type="date"
                    aria-label="Next case date"
                    className="h-9 w-40"
                    value={nextDate}
                    onChange={(e) => setNextDate(e.target.value)}
                  />
                  <Input
                    type="time"
                    aria-label="Time"
                    className="h-9 w-28"
                    value={nextTime}
                    onChange={(e) => setNextTime(e.target.value)}
                  />
                  <Button size="sm" data-no-confirm="true" disabled={!dateChanged} onClick={saveNext}>
                    Save date
                  </Button>
                  <span className="text-[11px] text-muted-foreground sm:ml-auto">
                    After a hearing, record it under Hearings — its next date moves here.
                  </span>
                </div>
              )}
              <Facts title="Case" items={facts} />
              <Facts title="People" items={people} />
              {c.employee_id && canSwitch("legal_cases", "employee_summary") && (
                <Button size="sm" variant="outline" onClick={() => setShowSummary(true)}>
                  View employee summary — {personName(c.employee_id)}
                </Button>
              )}
              {c.description && (
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Details</div>
                  <p className="whitespace-pre-wrap">{c.description}</p>
                </div>
              )}
              {c.outcome ? (
                <p className="whitespace-pre-wrap rounded-2xl bg-primary/5 p-3 text-xs">
                  <b>Outcome:</b> {c.outcome}
                </p>
              ) : (
                closed && (
                  <p className="rounded-2xl bg-accent/10 p-3 text-xs text-accent">
                    This case is closed but no outcome is written yet.
                    {canEdit ? " Use “Edit details” to record it." : ""}
                  </p>
                )
              )}
              {(advLog.data?.length ?? 0) > 0 && (
                <div className="rounded-2xl border border-border p-3 text-xs">
                  <div className="mb-1 text-sm font-medium">Advocate history</div>
                  {advLog.data!.map((l) => (
                    <div key={l.id}>
                      {l.advocate_name} · {d(l.from_date)} – {l.to_date ? d(l.to_date) : "now"}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {showSummary && c.employee_id && (
            <EmployeeSummaryDialog candidateId={c.employee_id} onClose={() => setShowSummary(false)} />
          )}
          {section === "court" && (
            <CourtHistory
              caseId={c.id}
              caseNumber={c.case_number}
              caseState={c.state ?? null}
              canEdit={canEdit}
              onChanged={() => {
                onChanged();
                reload();
              }}
            />
          )}
          {section === "hearings" && (
            <HearingDiary
              caseId={c.id}
              caseNumber={c.case_number}
              court={c.court_or_authority}
              hearingOn={c.next_hearing_on}
              hearingTime={c.next_hearing_time ?? null}
              canEdit={canEdit}
              canDelete={canDelete}
              onChanged={() => {
                onChanged();
                reload();
              }}
            />
          )}
          {section === "money" && (
            <CaseMoney caseId={c.id} caseNumber={c.case_number} canEdit={canEdit} canDelete={canDelete} />
          )}
          {section === "documents" && (
            <div>
              {canEdit && <NamedDocumentsPicker value={pending} onChange={setPending} disabled={busy} />}
              {pending.length > 0 && (
                <div className="mt-3 flex justify-end">
                  <Button size="sm" disabled={busy} data-no-confirm="true" onClick={upload}>
                    {busy ? "Saving…" : "Save documents"}
                  </Button>
                </div>
              )}
              <div className="space-y-1">
                {docs.map((doc) => (
                  <SavedDocumentRow
                    key={doc.id}
                    title={doc.title || doc.file_name}
                    filename={doc.file_name}
                    date={d(doc.created_at)}
                    onView={() => void openDoc(doc.path, doc.title || doc.file_name, doc.file_name)}
                    onDownload={() => void openDoc(doc.path, doc.title || doc.file_name, doc.file_name, true)}
                    onDelete={canDelete ? () => void removeDoc(doc) : undefined}
                  />
                ))}
                {!extra.isLoading && docs.length === 0 && (
                  <div className="py-6 text-center text-xs text-muted-foreground">No documents yet.</div>
                )}
              </div>
            </div>
          )}
          {section === "timeline" && (
            <div>
              {canEdit && (
                <form
                  className="mb-3 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void addNote();
                  }}
                >
                  <Input
                    placeholder="Add an update, call note, instruction…"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                  <Button type="submit" size="sm" className="h-10" data-confirm-title="Add this update to the case?" disabled={!note.trim()}>
                    Add
                  </Button>
                </form>
              )}
              <ol className="relative space-y-3 border-l border-border pl-4">
                {notes.map((n) => (
                  <li key={n.id} className="relative text-xs">
                    <span
                      className={cn(
                        "absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-2 ring-background",
                        n.kind === "status"
                          ? "bg-primary"
                          : n.kind === "hearing"
                            ? "bg-accent"
                            : n.kind === "court"
                              ? "bg-primary/50"
                              : "bg-muted-foreground/50",
                      )}
                    />
                    <div className="text-foreground">{n.note}</div>
                    <div className="text-muted-foreground">
                      {author(n.author_id)} · {format(new Date(n.created_at), "dd MMM yyyy, h:mm a")}
                    </div>
                  </li>
                ))}
                {!extra.isLoading && notes.length === 0 && (
                  <li className="text-xs text-muted-foreground">Nothing recorded yet.</li>
                )}
              </ol>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {canDelete ? (
            <Button variant="ghost" className="text-destructive hover:text-destructive" data-no-confirm="true" onClick={del}>
              Delete case
            </Button>
          ) : (
            <span />
          )}
          {canEdit && (
            <Button variant="outline" onClick={onEdit}>
              Edit details
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
