import { ReadFailed } from "@/components/ReadFailed";
import { RecruiterDashboard } from "@/components/dashboard/RecruiterDashboard";
import { recruiterSide } from "@/lib/recruiter-desk";
import { CardInfo, LateFigureHint } from "@/components/WhyHint";
import { countsInMargin } from "@/lib/margin";
import { LiveMapSection } from '@/components/control-room/ControlRoomRadar';
import { WorkTeamMap } from '@/components/WorkTeamMap';
import { OfflineWait, RecoveryLoader, useErrorRecovery } from "@/components/ErrorRecovery";
import { DASHBOARD_RENEWAL_DAYS } from "@/lib/contract-renewals";
import { DepartmentTeamCard } from '@/components/DepartmentTeamCard';
import { LiveStaffLink } from "@/components/dashboard/LiveStaffLink";
import { AttendanceTodayCard } from "@/components/AttendanceTodayCard";
import { readDashboardFinance } from "@/lib/finance-summary-read";
import { MorningBriefCard } from "@/components/MorningBrief";
import { DutyShortfallCard } from "@/components/DutyShortfallCard";
import { InvoicePaymentBoard } from "@/components/InvoicePaymentBoard";
import { ComplianceBoardCard } from "@/components/ComplianceBoardCard";
import { RateRevisionBoard } from "@/components/RateRevisionBoard";
import { TeamOverview, pfEsicDue } from "@/components/dashboard/TeamOverview";
import { HrMonthCard, useClientPayDates } from "@/components/HrExecutiveDashboard";
import { TileNumber } from "@/components/TileNumber";
import { AdminFieldOfficerUnitsCard } from "@/components/AdminFieldOfficerUnitsCard";
import { AdminEscalationRequestsCard } from "@/components/AdminEscalationRequestsCard";
import { FieldSenseLeaderboards } from "@/components/FieldSenseLeaderboards";
import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import * as React from "react";
import { useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Building2,
  Briefcase,
  ClipboardList,
  Files,
  Fuel,
  PackageOpen,
  Receipt,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Sparkles,
  MapPin,
  Radio,
  Loader2,
  RefreshCw,
  Car,
} from "lucide-react";

import { tileHelpKey, type CardKey } from "@/lib/card-help";
import { PageHeader } from "@/components/PageHeader";
import { DriverHome } from "@/components/DriverHome";
import { OfficeExpensesCard } from "@/components/office-expenses/OfficeExpensesCard";
import { ExpensesCard } from "@/components/ExpensesCard";
import { DeploymentsCard } from "@/components/control-room/DeploymentsRegister";
import { TransportSummaryCard } from "@/components/transport/TransportSummaryCard";
import { useMe } from "@/lib/use-me";
import { useAuth } from "@/lib/auth";
import { supabaseSessionReady, useHasSupabaseSession } from "@/lib/supabase-ready";
import { DocumentFollowupPanel } from "@/components/recruitment/DocumentFollowupPanel";
import { UnitAttendanceCoverage } from "@/components/UnitAttendanceCoverage";
import { DashboardShell } from "@/components/LiveFeed";
import { DashboardBento } from "@/components/DashboardBento";
import { DotMatrix, PillBars, NEGATIVE, PAGE, PAGE_SOFT, SlitBar, SlitDial, SlitRing, SlitStack } from "@/components/viz/Viz";
import { CardGeometry, RingDial } from "@/components/Gauge";
import {
  MyUpcomingInterviewsCard as InterviewsOnlyCard,
  usePendingOnboardingCount,
} from "@/components/recruitment/RecruitmentDashboardCards";
import { Button } from "@/components/ui/button";
import { useCountUp } from "@/hooks/useCountUp";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { fetchExpenseEntries, monthRange, sumAmount } from "@/lib/expense-report";
import { CONTROL_CENTER_ROLES, ROLE_KEYS } from "@/lib/role-keys";
import { InventoryOwnerDashboard } from "@/components/inventory/InventoryOwnerDashboard";
import { dashboardCard, inr as inrWhole } from "@/lib/inventory-api";
import { fmtINR } from "@/lib/payroll-calc";
import { useIsMobile } from "@/hooks/use-mobile";
import { PeopleInsightsCard } from "@/components/PeopleInsightsCard";
import { usePeopleInsights } from "@/lib/people-insights";
import { LiveFieldOfficersCard } from "@/components/LiveFieldOfficersCard";
import { UanFollowUp } from "@/components/UanFollowUp";
import { ContractDesignationFollowUp } from "@/components/ContractDesignationFollowUp";
import {
  useOperationsRadarLive,
} from "@/components/OperationsRadarSummary";
import { OperationsDeployments } from "@/components/OperationsDeployments";
import { OperationsOrgTree } from "@/components/OperationsOrgTree";
import { DepartmentOrgTree } from "@/components/DepartmentOrgTree";
import {
  OperationsClientLocations,
  useOperationsOverview,
  VisitInsightTile,
} from "@/components/OperationsOverview";
import { ClientMeetingsDueCard, MyClientMeetingsCard } from "@/components/radar/ClientMeetingsDue";
import { AdminVisitProgressCard } from "@/components/AdminVisitProgressCard";
import { useOperationsFocus, OPS_PEOPLE_ROLE_KEYS } from "@/lib/ops-scope";
import { useManagerFieldOfficerScope, useOperationalUnitScope } from "@/lib/use-manager-scope";
import { fetchDashboardExtras, fetchDashboardMasterCounts, type DashboardExtras } from "@/lib/dashboard-master-counts";
import { useRegisterPeriods } from "@/lib/use-register-periods";
import { dashboardRegisterSearch, summarizeRegisterStatuses } from "@/lib/register-summary";
import { TasksSummaryTile, useTaskSummary } from "@/components/TasksSummaryTile";
import { CasesSummaryTile, useCaseSummary } from "@/components/CasesSummaryTile";
import { useTeamPeopleOnly, teamBirthdays, teamAnniversaries } from "@/lib/use-team-people";
import { TeamClientsCard } from "@/components/TeamClientsCard";
import { PayrollWindowPeriodPicker } from "@/components/PayrollWindowPeriodPicker";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import { CHARTER_UNITS_LITE_QK, clientSites, fetchCharterUnitsLite, readCharterUnitsSnapshot, unitCoversPeriod } from "@/lib/charter-units";
import { istAddDays, istDate } from "@/lib/dashboard-base";
import { usePayrollWindowSelection } from "@/lib/use-payroll-window-selection";
import { payrollPeriodForMonth } from "@/lib/payroll-period";
import { cn } from "@/lib/utils";
import { useOnlineUserIds } from "@/lib/online-presence";
import { LayoutGrid as FoldIcon } from "lucide-react";
import { PhoneFold } from "@/components/mobile/PhoneFold";
import { DeferredMount, LazyMount, TileSkeleton } from "@/components/DashboardLazy";
import { useLiveFieldOfficers } from "@/components/LiveFieldOfficersCard";
import { useDashboardMoneyRealtime } from "@/lib/dashboard-realtime-hooks";
import { hashIds, readSnapshot, writeSnapshot } from "@/lib/dashboard-snapshot";

type StatusCounts = {
  approved: number;
  pending: number;
  draft: number;
  rejected: number;
  open: number;
  processed: number;
};

import { EmployeeInsightsSection } from "@/components/EmployeeInsightsSection";
import { PendingTracker } from "@/components/PendingTracker";
import { AbsencesCard } from "@/components/duty/AbsencesCard";
import { GuardsToTalkCard } from "@/components/duty/GuardsToTalkCard";
import { RelieverWaitsCard } from "@/components/duty/RelieverWait";
import { MyPendingItems } from "@/components/MyPendingItems";
import { DailyJobs } from "@/components/dashboard/DailyJobs";
import { MyDocumentFollowup } from "@/components/recruitment/MyDocumentFollowup";
import { OpenPositionsCard } from "@/components/recruitment/OpenPositionsCard";
import { HireRequestCard } from "@/components/recruitment/HireRequestCard";
import { ClosingDealsCard, MySalesCard, SalesTeamCard } from "@/components/sales/SalesDashboardCards";
import { ClientContractPortfolioCard } from "@/components/ClientContractPortfolioCard";
import {
  PayrollCoverageCard,
  InvoiceCoverageCard,
  ProfitabilityCard,
  type UnitFinanceRow,
} from "@/components/FinanceCoverage";

function PeopleInsightsSection({
  compact,
  hideLive,
  roleKeys,
}: {
  compact?: boolean;
  hideLive?: boolean;
  roleKeys?: readonly string[];
}) {
  // Compact mode renders only the live card: never run the (slow)
  // people_insights RPC for cards that are not on screen.
  return (
    <div className="flex flex-col gap-4">
      {!hideLive && <LiveFieldOfficersCard />}
      {!compact && (
        <DeferredMount delayMs={SLOW_TILE_DELAY_MS}>
          <PeopleInsightsCards roleKeys={roleKeys} />
        </DeferredMount>
      )}
    </div>
  );
}

function PeopleInsightsCards({ roleKeys }: { roleKeys?: readonly string[] }) {
  const all = usePeopleInsights({ roleKeys });
  const team = useTeamPeopleOnly();
  const isLoading = team.teamOnly ? team.isLoading : all.isLoading;
  const showSixtyPlus = !team.teamOnly && all.showSixtyPlus;
  const birthdays = team.teamOnly ? teamBirthdays(team.people) : all.birthdays;
  const anniversaries = team.teamOnly ? teamAnniversaries(team.people) : all.anniversaries;
  const sixtyPlus = all.sixtyPlus;
  return (
    <>
      <PeopleInsightsCard kind="birthdays" items={birthdays} isLoading={isLoading} />
      <PeopleInsightsCard kind="anniversaries" items={anniversaries} isLoading={isLoading} />
      {showSixtyPlus && (
        <PeopleInsightsCard kind="sixty-plus" items={sixtyPlus} isLoading={isLoading} />
      )}
    </>
  );
}

/** Active field officers — the operations headcount that matters. */
function DashboardErrorState({ error, reset }: import("@tanstack/react-router").ErrorComponentProps) {
  const recovery = useErrorRecovery(error, reset);
  if (recovery === "offline" && typeof navigator !== "undefined" && !navigator.onLine) return <OfflineWait />;
  if (recovery !== "show") return <RecoveryLoader />;
  return (
    <div className="mx-auto max-w-md p-6 text-center">
      <h1 className="text-lg font-semibold">Dashboard could not load</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {(error as Error | undefined)?.message || "Something went wrong while loading your data."}
      </p>
      <Button onClick={() => window.location.reload()} className="mt-5 w-full">
        Try again
      </Button>
    </div>
  );
}

export const Route = createFileRoute("/admin/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard | Radiant Guard Services" },
      {
        name: "description",
        content: "Dashboard overview across operations, attendance, payroll, and invoicing.",
      },
      { property: "og:title", content: "Dashboard | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Dashboard overview across operations, attendance, payroll, and invoicing.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DashboardPage,
  errorComponent: DashboardErrorState,
});

/** Slow RPC tiles start this long after the count tiles have rendered. */
const SLOW_TILE_DELAY_MS = 600;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

type PnLRow = {
  unit_id: string;
  unit_code: string;
  unit_name: string;
  customer_name: string;
  contract_value: number;
  invoice_amount: number;
  /** Gross wages earned from attendance for this payroll window. */
  payroll_cost: number;
  /** Employer-side statutory and contractual costs earned for this window. */
  employer_contribution: number;
  /** Commercial management fee, separate from employer contribution. */
  management_fee: number;
  totals_status?: "ready" | "pending" | "failed";
  totals_reason?: string | null;
  variance: number;
  variance_pct: number;
  /** Today's computed invoice minus the issued final invoice; null = in sync. */
  invoice_sync_gap?: number | null;
  /** Full-month contracted payroll cost (components + ER + benefits) × headcount. */
  committed_payroll: number;
  /** Contracted headcount and employees actually mapped to the unit. */
  committed_strength: number;
  actual_strength: number;
  /** Internal (own-company) unit: cost centre, never billed to a customer. */
  internal: boolean;
  /** Attendance for the window is approved — invoice/payroll can be shown. */
  attendance_approved: boolean;
  period_start: string;
  period_end: string;
  /** Agreement duties vs billed duties; null on totals saved before 17-Dec. */
  committed_duties: number | null;
  billed_duties: number | null;
};

function useNearScreen(onNear: () => void) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const cb = React.useRef(onNear);
  cb.current = onNear;
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      cb.current();
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          cb.current();
          io.disconnect();
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

function FinanceReportBar({
  monthLabel,
  windowLabel,
  monthValue,
  onMonthChange,
  windowOptions,
  windowKey,
  onWindowChange,
  ready,
  noSites,
  fetching,
  hasData,
  error,
  updatedAt,
  onNearScreen,
  onRefresh,
  commercial,
}: {
  commercial: boolean;
  monthLabel: string;
  windowLabel: string;
  monthValue: string;
  onMonthChange: (ym: string) => void;
  windowOptions: React.ComponentProps<typeof PayrollWindowPeriodPicker>["options"];
  windowKey: string;
  onWindowChange: (key: string) => void;
  ready: boolean;
  noSites: boolean;
  fetching: boolean;
  hasData: boolean;
  error: boolean;
  updatedAt: number;
  onNearScreen: () => void;
  onRefresh: () => void;
}) {
  const ref = useNearScreen(onNearScreen);
  const firstLoad = fetching && !hasData;
  const updated =
    hasData && updatedAt
      ? new Date(updatedAt).toLocaleString("en-IN", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        })
      : null;
  return (
    <div ref={ref} className="mb-4 rounded-2xl border border-border bg-card p-4" data-panel>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Finance · {monthLabel} · {windowLabel}
          </div>
          <h2 className="text-base font-semibold">{commercial ? <>Payroll, invoice &amp; profit</> : "Payroll"}<CardInfo k="commercial" /></h2>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {noSites ? (
              <span>No sites fall in this payroll window for {monthLabel}.</span>
            ) : error && !hasData ? (
              <span className="text-destructive">Figures could not load. Press Refresh to try again.</span>
            ) : firstLoad || !ready ? (
              <span>Calculating figures for {monthLabel}…</span>
            ) : updated ? (
              <span>Figures as of {updated}</span>
            ) : (
              <span>Figures load as you scroll here.</span>
            )}
            {fetching && hasData && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> Updating
              </span>
            )}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <PayrollWindowPeriodPicker
            options={windowOptions}
            selectedKey={windowKey}
            onWindowChange={onWindowChange}
          />
          <MonthYearPicker value={monthValue} onChange={onMonthChange} />
          <Button
            variant="outline"
            onClick={onRefresh}
            disabled={!ready || fetching || noSites}
            aria-label="Refresh figures"
          >
            <RefreshCw className={cn("h-4 w-4", fetching && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>
      {firstLoad && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3" aria-hidden>
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      )}
    </div>
  );
}

function DashboardPage() {
  const { user, isReady: authIsReady } = useAuth();
  const hasSession = useHasSupabaseSession();
  const authReady = authIsReady && hasSession;
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const { can, canSub, canWidget, canWidgetGranted, canExplicit, canAction, canReviewDocuments, isLoading: permsLoading, roleKey, isSuperAdmin } = useCurrentPermissions();
  // Notification link "/admin/dashboard?arrears=<site>" opens that client's arrears screen.
  const arrearsParam = useRouterState({ select: (st) => {
    const v = (st.location.search as Record<string, unknown>).arrears;
    return v == null ? null : String(v);
  } });
  const teamRadarScope = useManagerFieldOfficerScope();
  // People-function dashboards close with their own reporting structure, the
  // same way operations closes with its org tree.
  const departmentTree =
    roleKey === ROLE_KEYS.HR ? (
      <DepartmentOrgTree
        title="Human resources"
        departments={["HR"]}
        labels={["HR head", "Managers", "Assistant managers & seniors", "Executives"]}
      />
    ) : roleKey === ROLE_KEYS.FINANCE || roleKey === ROLE_KEYS.ACCOUNTS ? (
      <DepartmentOrgTree
        title="Finance & accounts"
        departments={["Accounts", "Finance"]}
        labels={["Finance leadership", "Managers", "Executives"]}
      />
    ) : null;
  const showInventoryDashboard =
    roleKey === ROLE_KEYS.INVENTORY_MANAGER || roleKey === ROLE_KEYS.INVENTORY;
  // Transport owns fleet and assets only — no payroll window, no leadership
  // snapshot, no client money. Their homepage is vehicles + assets combined.
  const navigate = useNavigate();
  const showTransportDashboard = roleKey === ROLE_KEYS.TRANSPORT;
  // Drivers (transport role + Driver designation) get a mobile-first home:
  // check-in/out, trips to acknowledge, fuel/expense entry — not the fleet console.
  const meProfile = useMe();
  const showDriverDashboard =
    showTransportDashboard && meProfile.designation.trim().toLowerCase() === "driver";
  // HR executives use the same team dashboard as HR (owner 16-Dec): live attendance / payroll status, all clients.
  const showHrExecutiveDashboard = false;
  // HR / Finance team band (owner 16-Dec) on top of the permission-driven dashboard.
  const teamOverview: "hr" | "finance" | null = roleKey === "hr" || roleKey === ROLE_KEYS.HR_EXECUTIVE ? "hr" : roleKey === "finance" || roleKey === "accounts" ? "finance" : null;
  // Payroll team: homepage is the payroll lifecycle for the selected window only.
  const showPayrollDashboard = roleKey === ROLE_KEYS.PAYROLL;
  // Operations focus: Radar access without payroll/invoicing. Their homepage is
  // field deployment, not money.
  const opsFocus = useOperationsFocus();
  const isControlCenter = !!roleKey && CONTROL_CENTER_ROLES.has(roleKey);
  const managerScope = useManagerFieldOfficerScope();
  // The company-wide operations overview (every active unit + today's visits)
  // only feeds the operations / control-centre homepages; everyone else
  // skipped rendering it but still downloaded it every minute.
  const needsOpsOverview = !permsLoading && (opsFocus || isControlCenter);
  const operationsOverviewQ = useOperationsOverview(needsOpsOverview);
  // Live field-officer count: managers need their scoped team read; the
  // company-wide count reuses the "Field officers on duty" card's query.
  const needsScopedRadar = !permsLoading && (opsFocus || isControlCenter || managerScope.isScoped);
  const operationsLiveQ = useOperationsRadarLive(needsScopedRadar);
  const showsLivePeople = canWidget("live_people") && (can("employees") || can("field_sense"));
  const companyLiveQ = useLiveFieldOfficers(
    !permsLoading && !managerScope.isLoading && !needsScopedRadar && showsLivePeople,
  );
  const operationsOverview = operationsOverviewQ.data;
  const liveRows = needsScopedRadar ? operationsLiveQ.data : companyLiveQ.data;
  const liveOfficerCount = new Set((liveRows ?? []).map((row) => row.candidate_id)).size;

  const charterUnitsQ = useQuery({
    // Lite roster: the dashboard needs unit ids/customer/billing fields and
    // counts, never guard names (~0.9 MB instead of ~3.4 MB).
    queryKey: CHARTER_UNITS_LITE_QK,
    queryFn: fetchCharterUnitsLite,
    enabled: authReady && !!user,
    initialData: () => readCharterUnitsSnapshot() ?? undefined,
    placeholderData: (previous) => previous,
    // get_attendance_charter_units takes seconds; the unit list changes rarely
    // and the snapshot above paints instantly, so revalidate at most every 10 min.
    staleTime: 10 * 60_000,
  });
  const registerScope = useOperationalUnitScope();
  // Sheet / payroll-run changes refresh the dashboard's own figures, at most
  // once every 30 s (the shared hook re-downloaded every money page in 5 s).
  useDashboardMoneyRealtime();
  const dashboardUnits = useMemo(() => {
    // Clients only (owner 21-Dec): Radiant's own sites never join client totals.
    const units = clientSites(charterUnitsQ.data?.units ?? []);
    return registerScope.isScoped
      ? units.filter((unit) => registerScope.unitIds.has(unit.id))
      : units;
  }, [charterUnitsQ.data?.units, registerScope.isScoped, registerScope.unitIds]);
  const periodSelection = usePayrollWindowSelection(
    dashboardUnits.map((unit) => unit.id),
    { month, year },
  );
  // Same rule as the registers (unitsCoveringMonth): a site counts only when a contract covers its own
  // period — also dropping contracts that ENDED before it (the late-start check alone kept those, 21-Dec).
  const windowUnitIds = useMemo(() => {
    const byId = new Map(dashboardUnits.map((u) => [u.id, u]));
    return new Set([...periodSelection.unitIdsForWindow].filter((id) => {
      const u = byId.get(id);
      if (!u) return true;
      const p = payrollPeriodForMonth(year, month, periodSelection.windowsByUnit.get(id) ?? null);
      return unitCoversPeriod(u, p.start, p.end);
    }));
  }, [dashboardUnits, periodSelection.unitIdsForWindow, periodSelection.windowsByUnit, year, month]);
  const selectedWindow = periodSelection.selectedWindow;
  const selectedPeriod = selectedWindow ? payrollPeriodForMonth(year, month, selectedWindow) : null;
  const monthStart = selectedPeriod?.start ?? `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const monthEnd =
    selectedPeriod?.end ??
    (() => {
      const d = new Date(year, month + 1, 0);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    })();

  // Phones cannot hold the whole-month profitability computation in memory
  // (it loads every contract, roster and attendance row). Keep the mobile
  // dashboard to the light counts so the app never runs out of memory.
  const lightMode = useIsMobile();

  // Transport and inventory tiles only: vehicles, fuel spend, items. Never holds the page back.
  const extrasSnapshotKey = `extras:${user?.phone ?? ""}:${monthStart}:${monthEnd}`;
  const extrasQuery = useQuery({
    queryKey: ["dashboard-extras-v1", user?.phone, monthStart, monthEnd],
    enabled:
      authReady && !!user && !permsLoading &&
      !showInventoryDashboard &&
      !showTransportDashboard &&
      !showHrExecutiveDashboard &&
      !opsFocus &&
      (can("vehicles") || can("inventory")),
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    initialData: () => readSnapshot<DashboardExtras>(extrasSnapshotKey),
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      await supabaseSessionReady();
      const result = await fetchDashboardExtras(monthStart, monthEnd);
      writeSnapshot(extrasSnapshotKey, result);
      return result;
    },
  });

  const registerPeriods = useRegisterPeriods(
    [...windowUnitIds], year, month, periodSelection.windowsByUnit,
    authReady && !periodSelection.isLoading && !charterUnitsQ.isLoading,
  );
  const lifecycleQuery = registerPeriods.statusesQ;
  const lifecycleCounts = useMemo(() => {
    if (!lifecycleQuery.data) return undefined;
    // Sites whose contract does not cover the window are not open work.
    const outside = registerPeriods.outsideContract;
    const counts = summarizeRegisterStatuses(
      [...windowUnitIds].filter((id) => !outside.has(id)),
      lifecycleQuery.data,
    );
    const moneyCounts = (v: typeof counts.payroll): StatusCounts => ({
      approved: v.approved, pending: v.ready, processed: v.processed, open: v.open, draft: 0, rejected: 0,
    });
    return {
      // `open` follows the register's Open filter, so it already includes sheets sent back;
      // `rejected` says how many of those they are.
      sheetCounts: { approved: counts.attendance.approved, pending: counts.attendance.submitted,
        open: counts.attendance.open, draft: 0, rejected: counts.attendance.rejected, processed: 0 },
      runCounts: moneyCounts(counts.payroll),
      // In-progress invoices (real invoice uploaded, final invoice not generated) are still pending work.
      invoiceCounts: { approved: 0, pending: counts.invoice.ready + counts.invoice.in_progress, processed: counts.invoice.processed, open: counts.invoice.open, draft: 0, rejected: 0 },
    };
  }, [lifecycleQuery.data, windowUnitIds, registerPeriods.outsideContract]);

  // Read small, versioned period aggregates once the section nears the screen.
  // Client coverage comes from the register roster, not the refreshed subset.
  // The hero bento shows payroll / invoice / margin at the top, so finance loads with the page.
  const [financeInView, setFinanceInView] = useState(true);
  const financeAvailable =
    !showInventoryDashboard &&
    !showTransportDashboard &&
    !showPayrollDashboard &&
    !opsFocus &&
    !lightMode &&
    can("payroll") && can("invoice");
  const financeInputsReady =
    authReady && !!user && !permsLoading &&
    !charterUnitsQ.isLoading && !periodSelection.isLoading &&
    registerPeriods.periodsReady &&
    windowUnitIds.size > 0;
  const periodsHash = useMemo(() => {
    let h = 0;
    for (let i = 0; i < registerPeriods.periodKey.length; i++) h = (h * 31 + registerPeriods.periodKey.charCodeAt(i)) | 0;
    return `${registerPeriods.periodKey.length}:${h}`;
  }, [registerPeriods.periodKey]);
  const queryClient = useQueryClient();
  const pnlMonthKey = ["dashboard-pnl-saved-v4", user?.phone, year, month, periodSelection.selectedKey] as const;
  const pnlQuery = useQuery({
    queryKey: [...pnlMonthKey, periodsHash],
    // Revisiting a month this session paints its last figures at once (in memory only, never
    // persisted) while the exact periods resolve and the saved totals revalidate.
    placeholderData: () =>
      queryClient.getQueriesData<Awaited<ReturnType<typeof readDashboardFinance>>>({ queryKey: [...pnlMonthKey] })
        .find(([, data]) => data)?.[1],
    // Phones stay on the light counts: the month P&L is a desktop view.
    // Commercial figures are RBAC-gated: skip the whole computation for roles
    // (e.g. HR) that hold payroll access but no client-commercial access.
    enabled: financeAvailable && financeInputsReady && financeInView,
    // Read versioned aggregate rows only; the source engines run on changed periods in the worker.
    staleTime: 30_000,
    refetchInterval: financeInView ? 60_000 : false,
    gcTime: 30 * 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    retry: 1,
    queryFn: async () => {
      await supabaseSessionReady();
      // Every site over its OWN invoice period (e.g. 21 Aug–20 Sep for 21–20
      // cycles), priced by the invoice engine — the exact calculation of the
      // single-site invoice page, so the two can never disagree.
      const allowedUnitIds = windowUnitIds;
      const unitPeriods = new Map<string, { start: string; end: string }>();
      for (const [unitId, p] of registerPeriods.periods) {
        if (allowedUnitIds.has(unitId)) unitPeriods.set(unitId, { start: p.start, end: p.end });
      }
      return readDashboardFinance(unitPeriods, dashboardUnits);
    },
  });

  // Organization / client / contract totals follow Access Control (owner 20-Dec): whoever
  // views all clients (Organizations → Clients) sees every client counted, even when their
  // attendance/operations reach is a team's sites. Row security still applies in the RPC.
  const seesAllClients = !permsLoading && (isSuperAdmin || canSub("organizations", "unit_manager"));
  const scopedUnitIds = useMemo(
    () => (managerScope.isScoped && !seesAllClients ? [...managerScope.unitIds].sort() : null),
    [managerScope.isScoped, managerScope.unitIds, seesAllClients],
  );
  const mastersSnapshotKey = `masters-v2:${user?.phone ?? ""}:${hashIds(scopedUnitIds)}`;
  const scopedCountsQuery = useQuery({
    queryKey: ["dashboard-counts-masters-v1", user?.phone, scopedUnitIds],
    enabled: authReady && !!user && !permsLoading && !managerScope.isLoading && !showInventoryDashboard && !showTransportDashboard && !showHrExecutiveDashboard,
    // One dashboard_master_counts RPC: keep it for 5 min and paint the last value seen on this
    // device while it revalidates. If it fails, that value stays; without one the tiles show "—".
    retry: 2,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    initialData: () =>
      readSnapshot<Awaited<ReturnType<typeof fetchDashboardMasterCounts>>>(mastersSnapshotKey),
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const result = await fetchDashboardMasterCounts(scopedUnitIds ? new Set(scopedUnitIds) : undefined);
      writeSnapshot(mastersSnapshotKey, result);
      return result;
    },
  });

  // The top tiles wait only for the master counts. Attendance / payroll /
  // invoice tiles show "—" until the register lifecycle (charter units →
  // payroll windows → sheet periods) arrives, instead of holding every tile.
  const isLoading = scopedCountsQuery.isLoading;

  const data = useMemo(() => {
    const masters = scopedCountsQuery.data;
    if (!masters && !scopedCountsQuery.isError) return undefined;
    return {
      orgs: masters?.orgs ?? null,
      units: masters?.units ?? null,
      employees: masters?.employees ?? null,
      contractsActive: masters?.contractsActive ?? null,
      contractsExpiring: masters?.contractsExpiring ?? null,
      vehicles: extrasQuery.data?.vehicles ?? null,
      fuelTotal: extrasQuery.data?.fuelTotal ?? null,
      items: extrasQuery.data?.items ?? null,
      ...(lifecycleCounts ?? { sheetCounts: { approved: 0, pending: 0, open: 0, draft: 0, rejected: 0, processed: 0 }, runCounts: { approved: 0, pending: 0, open: 0, draft: 0, rejected: 0, processed: 0 }, invoiceCounts: { approved: 0, pending: 0, open: 0, draft: 0, rejected: 0, processed: 0 } }),
      pnlRows: pnlQuery.data?.pnlRows ?? ([] as PnLRow[]),
      pnlTotals: pnlQuery.data?.pnlTotals ?? { contract: 0, invoice: 0, payroll: 0, employer: 0 },
    };
  }, [extrasQuery.data, lifecycleCounts, scopedCountsQuery.data, scopedCountsQuery.isError, pnlQuery.data]);

  const isCurrent = now.getFullYear() === year && now.getMonth() === month;

  const pendingOnboarding = usePendingOnboardingCount();
  const teamLive = useTeamLiveCounts();
  const taskSummary = useTaskSummary();
  const caseSummary = useCaseSummary(can("legal_cases"));
  const tiles = useMemo(() => {
    const t: { key: string; module: string; node: React.ReactNode }[] = [];
    if (data && opsFocus) {
      // Operations homepage: organizations, clients, contracts and field
      // officers. No designation follow-up, no employees, no money.
      if (can("organizations"))
        t.push({
          key: "orgs",
          module: "organizations",
          node: (
            <MetricTile
              icon={Building2}
              label="Organizations"
              value={data.orgs}
              accent="rose"
              to="/admin/customers/customer-manager"
            />
          ),
        });
      if (can("organizations"))
        t.push({
          key: "units",
          module: "organizations",
          node: (
            <MetricTile
              icon={Warehouse}
              label="Clients"
              value={data.units}
              accent="cyan"
              to="/admin/customers/unit-manager"
            />
          ),
        });
      if (can("contracts"))
        t.push({
          key: "contracts",
          module: "contracts",
          node: <ContractsTile active={data.contractsActive} expiring={data.contractsExpiring} showRenewals={canWidget("renewals")} />,
        });
      t.push({
        key: "fo",
        module: "field_sense",
        node: (
          <MetricTile
            icon={Users}
            label="Field officers"
            value={operationsOverview ? operationsOverview.fieldOfficers : null}
            accent="lime"
            to="/admin/field-sense/team"
            sub="Tap to see all field officers"
          />
        ),
      });
      t.push({
        key: "fo-live",
        module: "field_sense",
        node: (
          <MetricTile
            icon={Radio}
            label="Live on duty today"
            value={operationsLiveQ.data ? liveOfficerCount : null}
            accent="emerald"
            to="/admin/field-sense"
            sub={operationsOverview ? `of ${operationsOverview.fieldOfficers} field officers` : "Loading…"}
            viz={
              operationsOverview && operationsLiveQ.data ? (
                <SlitBar value={liveOfficerCount} max={Math.max(1, operationsOverview.fieldOfficers)} segments={28} height={10} />
              ) : undefined
            }
          />
        ),
      });
      t.push({
        key: "sites-today",
        module: "field_sense",
        node: (
          <MetricTile
            icon={MapPin}
            label="Sites visited today"
            value={operationsOverview ? operationsOverview.sitesVisitedToday : null}
            accent="sky"
            to="/admin/field-sense"
            sub={operationsOverview ? `of ${operationsOverview.activeSites.toLocaleString("en-IN")} active client sites` : "Distinct active client sites"}
            viz={
              operationsOverview ? (
                <DotMatrix
                  cols={28}
                  rows={2}
                  series={[
                    { label: "Visited today", value: operationsOverview.sitesVisitedToday, color: PAGE },
                    {
                      label: "Not visited yet",
                      value: Math.max(0, operationsOverview.activeSites - operationsOverview.sitesVisitedToday),
                      color: "color-mix(in oklab, var(--foreground) 9%, transparent)",
                    },
                  ]}
                />
              ) : undefined
            }
          />
        ),
      });
      if (teamLive.teamOnly)
        t.push(
          {
            key: "team-live",
            module: "employees",
            node: (
              <MetricTile
                icon={Radio}
                label="Team live now"
                value={teamLive.live}
                accent="emerald"
                to={canSub("dashboard", "w_attendance_today") ? "/admin/live-staff" : undefined}
                sub={`of ${teamLive.total} teammates using the system`}
                viz={<SlitBar value={teamLive.live} max={Math.max(1, teamLive.total)} segments={28} height={10} />}
              />
            ),
          },
          {
            key: "team-in",
            module: "employees",
            node: (
              <MetricTile
                icon={Users}
                label="Team started duty"
                value={teamLive.checkedIn}
                accent="sky"
                to={canSub("dashboard", "w_attendance_today") ? "/admin/live-staff" : undefined}
                sub={`of ${teamLive.total} teammates today`}
                viz={<SlitStack segments={28} height={10} series={[{ label: "Started duty", value: teamLive.checkedIn, color: PAGE }, { label: "Not started", value: Math.max(0, teamLive.total - teamLive.checkedIn), color: "color-mix(in oklab, var(--foreground) 9%, transparent)" }]} />}
              />
            ),
          },
        );
      t.push({
        key: "tasks",
        module: "tasks" as never,
        node: <TasksSummaryTile summary={taskSummary.data ?? null} />,
      });
      if (can("legal_cases"))
        t.push({
          key: "cases",
          module: "legal_cases" as never,
          node: <CasesSummaryTile summary={caseSummary.data ?? null} />,
        });
      return t;
    }
    if (data) {
      if (can("organizations"))
        t.push({
          key: "orgs",
          module: "organizations",
          node: (
            <MetricTile
              icon={Building2}
              label="Organizations"
              value={data.orgs}
              accent="rose"
              to="/admin/customers/customer-manager"
            />
          ),
        });
      if (can("organizations"))
        t.push({
          key: "units",
          module: "organizations",
          node: (
            <MetricTile
              icon={Warehouse}
              label="Clients"
              value={data.units}
              accent="cyan"
              to="/admin/customers/unit-manager"
            />
          ),
        });
      if (can("contracts"))
        t.push({
          key: "contracts",
          module: "contracts",
          node: <ContractsTile active={data.contractsActive} expiring={data.contractsExpiring} showRenewals={canWidget("renewals")} />,
        });
      if (can("contracts"))
        t.push({
          key: "contract-designations",
          module: "contracts",
          // get_missing_contract_designations takes seconds: queue it behind
          // the count tiles instead of competing with them.
          node: (
            <DeferredMount delayMs={SLOW_TILE_DELAY_MS} fallback={<TileSkeleton />}>
              <ContractDesignationFollowUp actionable />
            </DeferredMount>
          ),
        });
      if (can("employees"))
        t.push({
          key: "emp",
          module: "employees",
          node: (
            <MetricTile
              icon={UserPlus}
              label="Employees"
              value={data.employees}
              accent="lime"
              to="/admin/employees"
            />
          ),
        });
      // UAN follow-up is widget-gated only, so executives in every department
      // see it whenever their managers do (Access Control can still hide it).
      t.push({
        key: "uan",
        module: "employees",
        node: (
          <DeferredMount delayMs={SLOW_TILE_DELAY_MS} fallback={<TileSkeleton />}>
            <UanFollowUp />
          </DeferredMount>
        ),
      });
      if (can("vehicles"))
        t.push({
          key: "veh",
          module: "vehicles",
          node: (
            <DualTile
              icon={Car}
              label="Transport"
              primary={data.vehicles}
              primaryLabel="Vehicles in use"
              secondary={data.fuelTotal == null ? "—" : fmtINR(data.fuelTotal)}
              secondaryLabel="Spend this month"
              accent="violet"
              to="/admin/vehicles/inventory"
            />
          ),
        });
      if (can("inventory"))
        t.push({
          key: "inv",
          module: "inventory",
          node: (
            <MetricTile
              icon={PackageOpen}
              label="Inventory SKUs"
              value={data.items}
              accent="amber"
              to="/admin/inventory/stock"
            />
          ),
        });
      // Uniform summary (widget dashboard::w_inventory_summary via widgetOf below).
      if (can("inventory"))
        t.push({
          key: "inventory-summary",
          module: "inventory",
          node: <UniformSummaryTile />,
        });
      if (can("attendance"))
        t.push({
          key: "att",
          module: "attendance",
          node: (
            <StatusTile
              icon={ClipboardList}
              label="Attendance"
              approved={data.sheetCounts.approved}
              pending={data.sheetCounts.pending}
              draft={data.sheetCounts.draft}
              rejected={data.sheetCounts.rejected}
              open={data.sheetCounts.open}
              approvedLabel="Approved"
              pendingLabel="Submitted"
              openLabel="Open"
              accent="emerald"
              viz="dots"
              to="/admin/attendance"
              search={dashboardRegisterSearch(month, year, periodSelection.selectedKey)}
              unavailable={!lifecycleCounts}
            />
          ),
        });
      if (can("payroll"))
        t.push({
          key: "pay",
          module: "payroll",
          node: (
            <StatusTile
              icon={Wallet}
              label="Payroll"
              approved={data.runCounts.processed}
              pending={data.runCounts.pending}
              draft={0}
              rejected={0}
              open={data.runCounts.open}
              middle={{ value: data.runCounts.approved, label: "Approved" }}
              approvedLabel="Processed"
              pendingLabel="Ready"
              openLabel="Open"
              accent="sky"
              to="/admin/payroll"
              search={dashboardRegisterSearch(month, year, periodSelection.selectedKey)}
              unavailable={!lifecycleCounts}
            />
          ),
        });
      if (can("invoice"))
        t.push({
          key: "inv2",
          module: "invoice",
          node: (
            <StatusTile
              icon={Receipt}
              label="Invoicing"
              approved={data.invoiceCounts.processed}
              pending={data.invoiceCounts.pending}
              draft={0}
              rejected={0}
              open={data.invoiceCounts.open}
              approvedLabel="Invoiced"
              pendingLabel="Ready"
              openLabel="Open"
              accent="indigo"
              viz="iso"
              to="/admin/invoice"
              search={dashboardRegisterSearch(month, year, periodSelection.selectedKey)}
              unavailable={!lifecycleCounts}
            />
          ),
        });
      if (pendingOnboarding > 0)
        t.push({
          key: "onb",
          module: "recruitment" as never,
          node: (
            <MetricTile
              icon={UserPlus}
              label="Pending onboarding"
              sub="Set up salary & onboard"
              value={pendingOnboarding}
              accent="rose"
              to="/admin/hr/recruitment/onboarding"
            />
          ),
        });
      t.push({
        key: "tasks",
        module: "tasks" as never,
        node: <TasksSummaryTile summary={taskSummary.data ?? null} />,
      });
      if (can("legal_cases"))
        t.push({
          key: "cases",
          module: "legal_cases" as never,
          node: <CasesSummaryTile summary={caseSummary.data ?? null} />,
        });
    }
    if (!opsFocus && data) {
      // Read order a manager scans in: this period's pipeline first, then the
      // follow-ups that are overdue, then the directory counts.
      // (The panel renders nothing without Recruitment + its widget, so it gets no grid cell then.)
      if (can("recruitment") && canWidget("document_followup") && canReviewDocuments)
        t.push({
          key: "docs",
          module: "employees" as never,
          node: (
            <DeferredMount ready delayMs={SLOW_TILE_DELAY_MS} fallback={<TileSkeleton />}>
              <DocumentFollowupPanel tile />
            </DeferredMount>
          ),
        });
      const ORDER = ["att", "pay", "inv2", "tasks", "contracts", "contract-designations", "uan", "docs", "emp", "units", "orgs", "cases", "onb", "veh", "inv", "inventory-summary"];
      const rank = (k: string) => {
        const i = ORDER.indexOf(k);
        return i < 0 ? ORDER.length : i;
      };
      t.sort((a, b) => rank(a.key) - rank(b.key));
    }
    const widgetOf = (k: string) =>
      ["fo", "fo-live", "sites-today", "most-visited", "least-visited"].includes(k)
        ? "fo"
        : k.replace(/-/g, "_");
    // HR / Finance team band already shows organisations, clients, contracts, employees and the
    // attendance / payroll / invoice status — keep only the follow-up tiles below it (no repeats).
    const teamKeep = new Set(["tasks", "cases", "uan", "contract-designations", "docs", "onb"]);
    return t.filter((x) => canWidget(widgetOf(x.key)) && (!teamOverview || teamKeep.has(x.key)));
  }, [
    teamOverview,
    data,
    month,
    year,
    periodSelection.selectedKey,
    can,
    canWidget,
    canReviewDocuments,
    opsFocus,
    operationsOverview,
    liveOfficerCount,
    pendingOnboarding,
    teamLive,
    taskSummary.data,
    caseSummary.data,
    lifecycleCounts,
    operationsLiveQ.data,
  ]);

  if (permsLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center p-6 text-sm text-muted-foreground">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-foreground/20 border-t-foreground/70" />
      </div>
    );
  }

  // A recruiter of one side (staff or guards) works from the hiring desk: hiring, documents, ID cards, own duty.
  const deskSide = recruiterSide({ isSuperAdmin, can, canAction });
  if (deskSide) return <RecruiterDashboard side={deskSide} candidateId={meProfile.id} />;

  if (!showInventoryDashboard && !showTransportDashboard && !showHrExecutiveDashboard &&
      (registerPeriods.error || (scopedCountsQuery.error && !scopedCountsQuery.data))) {
    return <ReadFailed className="p-6" what="The dashboard counts" onRetry={() => { void queryClient.invalidateQueries(); }} />;
  }

  // The jobs this role does every day, one press away (order by role, visibility by Access Control).
  const jobs = <DailyJobs />;

  if (showPayrollDashboard) {
    // Lifecycle counts only — the zero placeholder must never paint as real 0s.
    const rc = lifecycleCounts?.runCounts;
    return (
      <div data-mobile-dashboard className="w-full min-w-0 px-0 py-1 sm:py-0">
        <div className="space-y-4">
          <PageHeader
            title="Payroll"
            description="Payroll status for the selected payroll window — open, ready for your approval, approved and processed."
            crumbs={[{ label: "Dashboard" }]}
          />
          {jobs}
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 pb-0.5">
            <PayrollWindowPeriodPicker
              options={periodSelection.options}
              selectedKey={periodSelection.selectedKey}
              onWindowChange={periodSelection.selectWindow}
            />
            <MonthYearPicker
              value={`${year}-${String(month + 1).padStart(2, "0")}`}
              onChange={(ym) => {
                const [nextYear, nextMonth] = ym.split("-").map(Number);
                setYear(nextYear);
                setMonth(nextMonth - 1);
                periodSelection.setPeriod(nextYear, nextMonth - 1);
              }}
            />
          </div>
          {rc && (
            <StageHeroCard
              title="Payroll this window"
              to="/admin/payroll"
              search={{ dashboard: true, window: periodSelection.selectedKey, month, year }}
              done={rc.processed}
              total={rc.open + rc.pending + rc.approved + rc.processed}
              doneLabel="Processed"
              rings={[
                { label: "Approved or done", value: rc.approved + rc.processed },
                { label: "Ready for you", value: rc.pending, tone: "warn" },
                { label: "Still open", value: rc.open, tone: "bad" },
              ]}
            />
          )}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <MetricTile
              icon={ClipboardList}
              label="Payroll open"
              sub="Attendance not approved"
              value={rc ? rc.open : null}
              viz={rc ? <SlitBar value={rc.open} max={Math.max(1, rc.open + rc.pending + rc.approved + rc.processed)} segments={26} height={10} color={NEGATIVE} /> : undefined}
              accent="rose"
              to="/admin/payroll"
              search={{ dashboard: true, window: periodSelection.selectedKey, month, year, status: "open" }}
            />
            <MetricTile
              icon={Wallet}
              label="Payroll ready"
              sub="Awaiting your approval"
              value={rc ? rc.pending : null}
              viz={rc ? <SlitBar value={rc.pending} max={Math.max(1, rc.open + rc.pending + rc.approved + rc.processed)} segments={26} height={10} /> : undefined}
              accent="amber"
              to="/admin/payroll"
              search={{ dashboard: true, window: periodSelection.selectedKey, month, year, status: "ready" }}
            />
            <MetricTile
              icon={Sparkles}
              label="Payroll approved"
              sub="Awaiting processing"
              value={rc ? rc.approved : null}
              viz={rc ? <SlitBar value={rc.approved} max={Math.max(1, rc.open + rc.pending + rc.approved + rc.processed)} segments={26} height={10} /> : undefined}
              accent="sky"
              to="/admin/payroll"
              search={{ dashboard: true, window: periodSelection.selectedKey, month, year, status: "approved" }}
            />
            <MetricTile
              icon={Receipt}
              label="Payroll processed"
              sub="Done"
              value={rc ? rc.processed : null}
              viz={rc ? <SlitBar value={rc.processed} max={Math.max(1, rc.open + rc.pending + rc.approved + rc.processed)} segments={26} height={10} /> : undefined}
              accent="emerald"
              to="/admin/payroll"
              search={{ dashboard: true, window: periodSelection.selectedKey, month, year, status: "processed" }}
            />
          </div>
          <MyPendingAndInterviews />
          <DepartmentTeamCard />
          {can("office_expenses") && canWidget("office_expenses") && <div className="my-4"><OfficeExpensesCard /></div>}
          <HireRequestCard />
        </div>
      </div>
    );
  }


  if (showDriverDashboard) {
    return (
      <DashboardShell>
        <div data-mobile-dashboard className="w-full min-w-0 px-0 py-1 sm:py-0">
          <DriverHome />
          <MyPendingItems className="mt-3 sm:mt-4" />
        </div>
      </DashboardShell>
    );
  }

  const seesAllExpenses = can("office_expenses") && canSub("vehicles", "expense_manager") && canWidget("expenses");

  if (showTransportDashboard) {
    return (
      <div className="px-0 py-1 sm:py-0">
        <DashboardShell
          rightExtras={
            <>
              {/* Team side panel: my team's birthdays and work anniversaries, like every staff dashboard. */}
              <PeopleInsightsSection hideLive />
            </>
          }
        >
          <PageHeader
            title="Transport & Assets"
            description="Vehicles, drivers and assets in one view — vehicles in use, running spend, insurance / PUC renewals, asset value and loans."
            crumbs={[{ label: "Dashboard" }]}
          />
          <div className="mb-4">{jobs}</div>
          {/* The drivers first: that is the manager's day. Fleet and asset totals follow. */}
          <WorkTeamMap mode="transport" />
          <TransportFleetAssetsTiles />
          <div className="my-4"><MyPendingAndInterviews /></div>
          {canWidget("transport") && <div className="my-4"><TransportSummaryCard /></div>}
          {can("office_expenses") && canWidget("office_expenses") && <div className="my-4"><OfficeExpensesCard /></div>}
          {/* My Team first (drivers I lead + Transport department, view only), then requests to Recruitment — no hiring hub, no onboarding here. */}
          <DepartmentTeamCard />
          <HireRequestCard defaultDesignation="Driver" />
          <AttendanceTodayCard />
        </DashboardShell>
      </div>
    );
  }

  if (showInventoryDashboard) {
    return (
      <div className="px-0 py-1 sm:py-0">
        <DashboardShell>
          <PageHeader
            title="Inventory Dashboard"
            description="Live inventory overview with stock value, quantities, procurement, transfers, and issuances."
            crumbs={[{ label: "Dashboard" }]}
          />
          <InventoryOwnerDashboard />
          <div className="my-4"><MyPendingAndInterviews /></div>
          <DepartmentTeamCard />
          {can("office_expenses") && canWidget("office_expenses") && <div className="my-4"><OfficeExpensesCard /></div>}
          <HireRequestCard />
        </DashboardShell>
      </div>
    );
  }

  if (roleKey === ROLE_KEYS.ACCOUNTS) {
    return (
      <DashboardShell>
        <div data-mobile-dashboard className="w-full min-w-0 px-0 py-1 sm:py-0">
          <div className="space-y-4">
            <PageHeader
              title="Attendance tracker"
              description="Your sites with an active contract — which have attendance and which have none."
              crumbs={[{ label: "Dashboard" }]}
            />
            {jobs}
            <UnitAttendanceCoverage />
            <MyPendingAndInterviews />
            <DepartmentTeamCard />
            {can("office_expenses") && canWidget("office_expenses") && <div className="my-4"><OfficeExpensesCard /></div>}
            <HireRequestCard />
          </div>
        </div>
      </DashboardShell>
    );
  }

  if (isControlCenter) {
    return (
      <DashboardShell>
        <div data-mobile-dashboard className="w-full min-w-0 px-0 py-1 sm:py-0">
          <div className="space-y-3 sm:space-y-4">
            <PageHeader
              title="Radar"
              description="Live field officers, site-visit progress, and field officer deployment."
              crumbs={[{ label: "Dashboard" }]}
            />
            {/* Owner (13-Dec): the field officer list leads the Radar dashboard, the map follows. */}
            <LiveFieldOfficersCard />
            <ClientMeetingsDueCard />
            <LiveMapSection />
            <MyPendingAndInterviews />
            <DepartmentTeamCard />
            {can("office_expenses") && canWidget("office_expenses") && <div className="my-4"><OfficeExpensesCard /></div>}
            <HireRequestCard />
            <LazyMount minHeight={320}>
              {/* Stacked, not side by side: the long officer roster would stretch the visit card
                  into an empty panel. */}
              <div className="grid grid-cols-1 gap-3 sm:gap-4">
                <AdminVisitProgressCard />
                <AdminFieldOfficerUnitsCard />
              </div>
            </LazyMount>
            <LazyMount minHeight={200}><AdminEscalationRequestsCard /></LazyMount>
            <LazyMount minHeight={280}><FieldSenseLeaderboards /></LazyMount>
            <LazyMount minHeight={240}><OperationsClientLocations data={operationsOverview} /></LazyMount>
            <LazyMount minHeight={240}><OperationsDeployments /></LazyMount>
            <LazyMount minHeight={240}><OperationsOrgTree /></LazyMount>
          </div>
        </div>
      </DashboardShell>
    );
  }

  // RBAC: commercial figures never reach the render tree for roles without
  // invoicing access — payroll-only roles (HR) get payroll columns zeroed of
  // any client-billing data, so no profit can be derived from what renders.
  // Invoice money and profit appear on a dashboard only with the Access Control switch
  // dashboard::w_commercial (on for Leadership only by default) on top of Invoice access.
  const canSeeCommercial = can("invoice") && canWidget("commercial");
  // DocumentFollowupPanel renders nothing without these, so it must not hold a grid cell.
  const showDocsTile = can("recruitment") && canWidget("document_followup") && canReviewDocuments;
  // Column spans that close every row of the tile grid at each breakpoint (2 / 3 / 4 columns),
  // whatever subset of tiles this person's permissions leave visible.
  const tileSpans = closeTileRows(
    [
      ...tiles.map((t, i) => heroTone(t.key, i, opsFocus) === "ink"),
      ...(opsFocus && showDocsTile ? [false] : []),
    ],
    // Tiles that read well when a row hands them spare columns (hero panels, the tasks rings).
    tiles.map((t, i) => heroTone(t.key, i, opsFocus) !== "glass" || t.key === "tasks"),
  );
  // Super Admin and Leadership asked to drop the heavy "Deployments by client
  // site" list from their dashboards.
  const hideDeployments = roleKey === ROLE_KEYS.SUPER_ADMIN || roleKey === ROLE_KEYS.LEADERSHIP;
  const charterByUnitId = new Map(dashboardUnits.map((u) => [u.id, u]));
  const bentoFinance = pnlQuery.data
    ? (data?.pnlRows ?? [])
        .filter((r) => r.totals_status === "ready" && !r.internal)
        .reduce(
          (t, r) => ({
            committedPayroll: t.committedPayroll + Number(r.committed_payroll ?? 0),
            actualPayroll: t.actualPayroll + Number(r.payroll_cost ?? 0),
            committedInvoice: t.committedInvoice + (canSeeCommercial ? Number(r.contract_value ?? 0) : 0),
            actualInvoice: t.actualInvoice + (canSeeCommercial ? Number(r.invoice_amount ?? 0) : 0),
            employer: t.employer + Number(r.employer_contribution ?? 0),
          }),
          { committedPayroll: 0, actualPayroll: 0, committedInvoice: 0, actualInvoice: 0, employer: 0 },
        )
    : null;
  // Profit Margin counts only client sites that are ready (attendance approved, invoiced or not) —
  // exactly the rows Client Profitability lists, so both show the same margin.
  const marginFinance =
    pnlQuery.data && lifecycleQuery.data
      ? (data?.pnlRows ?? [])
          .filter((r) => r.totals_status === "ready" && !r.internal && countsInMargin(lifecycleQuery.data?.get(r.unit_id)?.invoice))
          .reduce(
            (t, r) => ({
              committedPayroll: t.committedPayroll + Number(r.committed_payroll ?? 0),
              actualPayroll: t.actualPayroll + Number(r.payroll_cost ?? 0),
              committedInvoice: t.committedInvoice + (canSeeCommercial ? Number(r.contract_value ?? 0) : 0),
              actualInvoice: t.actualInvoice + (canSeeCommercial ? Number(r.invoice_amount ?? 0) : 0),
              employer: t.employer + Number(r.employer_contribution ?? 0),
            }),
            { committedPayroll: 0, actualPayroll: 0, committedInvoice: 0, actualInvoice: 0, employer: 0 },
          )
      : null;
  const financeRows: UnitFinanceRow[] = (data?.pnlRows ?? []).map((r) => ({
    unit_id: r.unit_id,
    unit_code: r.unit_code,
    unit_name: r.unit_name,
    customer_name: r.customer_name,
    customer_id: charterByUnitId.get(r.unit_id)?.customer_id || undefined,
    billing_state: charterByUnitId.get(r.unit_id)?.billing_state ?? null,
    billing_city: charterByUnitId.get(r.unit_id)?.billing_city ?? null,
    internal: r.internal,
    committed_strength: r.committed_strength,
    actual_strength: r.actual_strength,
    committed_payroll: r.committed_payroll,
    actual_payroll: r.payroll_cost,
    actual_employer_contribution: r.employer_contribution,
    actual_management_fee: r.management_fee ?? 0,
    committed_invoice: canSeeCommercial ? r.contract_value : 0,
    actual_invoice: canSeeCommercial ? r.invoice_amount : 0,
    invoice_sync_gap: canSeeCommercial ? r.invoice_sync_gap ?? null : null,
    attendance_open: !r.attendance_approved,
    invoice_ready: countsInMargin(lifecycleQuery.data?.get(r.unit_id)?.invoice),
    totals_pending: r.totals_status !== "ready",
    totals_error: r.totals_status === "failed",
    totals_reason: r.totals_reason ?? null,
  }));

  // Tiles use the page's full width (four roomy columns, nothing empty beside them); Operations and the
  // HR / Finance dashboards keep them next to the activity rail, which their own cards balance.
  // Columns follow the tile area's own width (container query), not the screen.
  const tilesBesideRail = opsFocus || teamOverview;
  const tilesGrid = (
    <div className="@container">
      <div className="grid auto-rows-[minmax(124px,auto)] grid-cols-1 min-[480px]:grid-cols-2 items-stretch gap-3 sm:auto-rows-[minmax(172px,auto)] sm:gap-4 @xl:grid-cols-3 @5xl:grid-cols-4">
        {isLoading
          ? closeTileRows(Array(6).fill(false)).map((span, i) => (
              <div
                key={i}
                className={`tile h-[124px] animate-pulse sm:h-[172px] ${span}`}
              />
            ))
          : tiles.map((t, i) => (
              <TileHelpContext.Provider key={t.key} value={tileHelpKey(t.key)}>
              <TileToneContext.Provider value={heroTone(t.key, i, opsFocus)}>
              <motion.div
                className={`flex min-w-0 flex-col [&>*]:flex-1 [&>div]:flex [&>div]:flex-col [&>div>*]:flex-1 ${tileSpans[i] ?? ""}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.42, delay: i * 0.045, ease: [0.22, 1, 0.36, 1] }}
              >
                {t.node}
              </motion.div>
              </TileToneContext.Provider>
              </TileHelpContext.Provider>
            ))}
        {/* document_followup_summary is the slowest read on the page; on the
            main dashboard it is a deferred tile inside the ordered list. */}
        {opsFocus && showDocsTile && (
          <div className={`flex min-w-0 flex-col [&>*]:flex-1 [&>div]:flex [&>div]:flex-col [&>div>*]:flex-1 ${tileSpans[tiles.length] ?? ""}`}>
            <DeferredMount ready={!isLoading} delayMs={SLOW_TILE_DELAY_MS} fallback={<TileSkeleton />}>
              <DocumentFollowupPanel tile />
            </DeferredMount>
          </div>
        )}
      </div>
      </div>
  );

  return (
    <div data-mobile-dashboard className="w-full min-w-0 px-0 py-1 sm:py-0">
      <div className="mb-3 space-y-3 sm:mb-4 sm:space-y-4">
          {/* Overview header (reference: "Welcome back" title on the canvas, pill controls on the right) */}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-0 sm:px-1">
            <div className="min-w-0 shrink-0">
              <h1 className="whitespace-nowrap font-display text-[26px] font-medium leading-[1.1] tracking-[-0.02em] text-foreground sm:text-[30px]">
                {teamOverview === "hr" ? "HR Overview" : teamOverview === "finance" ? "Finance Overview" : roleKey === "sales" ? "Sales Overview" : "Operations Overview"}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
                <span>Overview</span>
                <ChevronRight className="h-3.5 w-3.5" />
                <span className="text-foreground">{MONTH_NAMES[month]} {year}</span>
                {isCurrent && (
                  <span className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-semibold text-ink-foreground">
                    Current
                  </span>
                )}
              </div>
            </div>
            <div data-period-controls className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
                <PayrollWindowPeriodPicker
                  options={periodSelection.options}
                  selectedKey={periodSelection.selectedKey}
                  onWindowChange={periodSelection.selectWindow}
                />
                <MonthYearPicker
                  className="rounded-full"
                  value={`${year}-${String(month + 1).padStart(2, "0")}`}
                  onChange={(ym) => {
                    const [nextYear, nextMonth] = ym.split("-").map(Number);
                    setYear(nextYear);
                    setMonth(nextMonth - 1);
                    periodSelection.setPeriod(nextYear, nextMonth - 1);
                  }}
                />
            </div>
          </div>

          {jobs}
          {teamOverview && <TeamOverview team={teamOverview} waiting={!(data && lifecycleCounts) && !lifecycleQuery.isError && !scopedCountsQuery.isError && (can("attendance") || can("payroll") || (teamOverview === "finance" && can("invoice")))} stages={data && lifecycleCounts ? { sheet: can("attendance") ? data.sheetCounts : null, run: can("payroll") ? data.runCounts : null, invoice: can("invoice") ? data.invoiceCounts : null } : null} monthLabel={`${MONTH_NAMES[month].slice(0, 3)} ${year}`} period={{ window: periodSelection.selectedKey, month, year }} />}
          {!opsFocus && !teamOverview && (
            <DashboardBento
              monthLabel={`${MONTH_NAMES[month].slice(0, 3)} ${year}`}
              loading={!lifecycleCounts && !lifecycleQuery.isError && (windowUnitIds.size > 0 || charterUnitsQ.isLoading || periodSelection.isLoading) && (can("attendance") || can("payroll") || can("invoice"))}
              sheet={can("attendance") ? (lifecycleCounts?.sheetCounts ?? null) : null}
              run={can("payroll") ? (lifecycleCounts?.runCounts ?? null) : null}
              invoice={can("invoice") ? (lifecycleCounts?.invoiceCounts ?? null) : null}
              // The Employees tile below carries the headcount. Without Employees access the database counts only the
              // viewer's own record, so a headcount here read "1" and its link was refused.
              employees={null}
              contractsActive={data?.contractsActive ?? null}
              renewals={data && can("contracts") && canWidget("renewals") && data.contractsExpiring ? data.contractsExpiring.length : null}
              finance={bentoFinance}
              marginFinance={marginFinance}
              showInvoice={canSeeCommercial}
              showFinance={financeAvailable && (can("payroll") || can("invoice"))}
              showPayroll={can("payroll")}
            />
          )}
          {/* Pending sits mid-page, right under the overview bento — never above it. */}
          {!opsFocus && <MyPendingAndInterviews />}
          {/* Leadership sees all spending high on the page (owner 31-Dec), not at the end of a long phone page. */}
          {seesAllExpenses && <LazyMount minHeight={240}><ExpensesCard /></LazyMount>}
          {roleKey === ROLE_KEYS.LEADERSHIP || isSuperAdmin ? <LazyMount minHeight={200}><DeploymentsCard onOpen={(id) => void navigate({ to: "/admin/field-sense/deployments", search: { id } as never })} /></LazyMount> : null}
          <MorningBriefCard />
          {!opsFocus && can("invoice") && (canSeeCommercial || canAction("invoice", "finalise", "edit")) && canWidget("invoice_payments") && <LazyMount minHeight={260}><InvoicePaymentBoard /></LazyMount>}
          {canWidget("pending_approvals") && (
            <PendingTracker hideWhenEmpty limit={4}
              // What waits on me is already in "My pending"; leadership keeps the whole company list.
              filter={isSuperAdmin || roleKey === ROLE_KEYS.LEADERSHIP ? undefined : waitsOnOthers}
              title={isSuperAdmin || roleKey === ROLE_KEYS.LEADERSHIP ? "Waiting across the company" : "Waiting on people"} />
          )}
          {canWidgetGranted("compliance") && <LazyMount minHeight={300}><ComplianceBoardCard key={`${year}-${month}`} ym={`${year}-${String(month + 1).padStart(2, "0")}`} /></LazyMount>}
          {canWidget("rate_revisions") && (can("contracts") || can("invoice") || can("payroll")) && (
            <RateRevisionBoard openArrears={arrearsParam} />
          )}
      </div>
      <DashboardShell
        rightExtras={
          <>
            {canWidget("live_people") && (can("employees") || can("field_sense")) && (
              <LivePeopleCard liveOfficers={liveOfficerCount} compact />
            )}
            {!canWidget("people_insights") || teamOverview ? null : opsFocus ? (
              <div className="max-h-[420px] overflow-y-auto rounded-[var(--r-card)]">
                <PeopleInsightsSection hideLive roleKeys={OPS_PEOPLE_ROLE_KEYS} />
              </div>
            ) : can("employees") ? (
              <div className="max-h-[420px] overflow-y-auto rounded-[var(--r-card)]">
                <PeopleInsightsSection compact hideLive={roleKey === "hr"} />
              </div>
            ) : null}
          </>
        }
        fullWidthBelow={
          <>
            {!tilesBesideRail && tilesGrid}
            <PhoneFold id="dash-more" title="More for the team" hint="Open posts, my team, people, costs" icon={FoldIcon} enabled={!!teamOverview || opsFocus}>
            {/* Below the fold: each card mounts (and fetches) only as it
                scrolls near the viewport. */}
            {canWidget("open_positions") && <LazyMount minHeight={120}><OpenPositionsCard /></LazyMount>}
            {can("sales_marketing") && canWidget("sales_closing") && <LazyMount minHeight={120}><ClosingDealsCard mine /></LazyMount>}
            {can("sales_marketing") && canWidget("sales_mine") && <LazyMount minHeight={120}><MySalesCard /></LazyMount>}
            {can("sales_marketing") && canWidget("sales") && <LazyMount minHeight={120}><SalesTeamCard /></LazyMount>}
            <LazyMount minHeight={120}><DepartmentTeamCard /></LazyMount>
            <LazyMount minHeight={120}><HireRequestCard /></LazyMount>
            {canWidget("team_clients") && <LazyMount minHeight={240}><TeamClientsCard /></LazyMount>}
            {/* Transport for leadership: a small card mid-page, never at the top. */}
            {can("vehicles") && canWidget("transport") && <LazyMount minHeight={160}><TransportSummaryCard /></LazyMount>}
            {/* Whoever sees office and transport money has the one card higher up; the office alone keeps its own card here. */}
            {!seesAllExpenses && can("office_expenses") && canWidget("office_expenses") && <LazyMount minHeight={240}><OfficeExpensesCard /></LazyMount>}
            {opsFocus ? (
              <>
                {canWidget("radar") && (
                  <>
                    <LazyMount minHeight={560}><LiveMapSection /></LazyMount>
                    <LazyMount minHeight={240}><AdminVisitProgressCard /></LazyMount>
                    <LazyMount minHeight={240}><OperationsClientLocations data={operationsOverview} /></LazyMount>
                    {!hideDeployments && <LazyMount minHeight={240}><OperationsDeployments /></LazyMount>}
                  </>
                )}
                {canWidget("org_tree") && <LazyMount minHeight={240}><OperationsOrgTree /></LazyMount>}
              </>
            ) : (
              <>
                {canWidget("radar") &&
                  canWidget("team_clients") &&
                  teamRadarScope.isScoped &&
                  teamRadarScope.fieldOfficerIds.size > 0 && <LazyMount minHeight={560}><LiveMapSection /></LazyMount>}
                {!hideDeployments && canExplicit("dashboard", "w_fo_mapping") && <LazyMount minHeight={240}><OperationsDeployments teamOnly /></LazyMount>}
                {!isLoading && data && (
                  <>
                    {can("employees") && canWidget("employee_insights") && (
                      <LazyMount minHeight={320}>
                        <EmployeeInsightsSection
                          showRecruitment={can("recruitment") || roleKey === ROLE_KEYS.LEADERSHIP}
                          showHiring={isSuperAdmin || can("recruitment") || canSub("employees", "joiners") || roleKey === ROLE_KEYS.LEADERSHIP}
                        />
                      </LazyMount>
                    )}
                    {can("contracts") && canWidget("contract_portfolio") && (
                      <LazyMount minHeight={280}><ClientContractPortfolioCard /></LazyMount>
                    )}
                    {financeAvailable &&
                      ((can("payroll") && canWidget("payroll_coverage")) ||
                        (canSeeCommercial &&
                          (canWidget("invoice_coverage") || canWidget("profitability")))) && (
                        <FinanceReportBar
                          commercial={canSeeCommercial}
                          monthLabel={`${MONTH_NAMES[month]} ${year}`}
                          windowLabel={
                            periodSelection.options.find(
                              (o) => o.key === periodSelection.selectedKey,
                            )?.label ?? "All payroll windows"
                          }
                          monthValue={`${year}-${String(month + 1).padStart(2, "0")}`}
                          onMonthChange={(ym) => {
                            const [nextYear, nextMonth] = ym.split("-").map(Number);
                            setYear(nextYear);
                            setMonth(nextMonth - 1);
                            periodSelection.setPeriod(nextYear, nextMonth - 1);
                          }}
                          windowOptions={periodSelection.options}
                          windowKey={periodSelection.selectedKey}
                          onWindowChange={periodSelection.selectWindow}
                          ready={financeInputsReady}
                          noSites={
                            !charterUnitsQ.isLoading &&
                            !periodSelection.isLoading &&
                            windowUnitIds.size === 0
                          }
                          fetching={pnlQuery.isFetching}
                          hasData={!!pnlQuery.data}
                          error={!!pnlQuery.error}
                          updatedAt={pnlQuery.dataUpdatedAt}
                          onNearScreen={() => setFinanceInView(true)}
                          onRefresh={() => void pnlQuery.refetch()}
                        />
                      )}
                    {pnlQuery.data &&
                      ((can("payroll") && canWidget("payroll_coverage")) ||
                        (canSeeCommercial && canWidget("invoice_coverage"))) && (
                        <div className={cn("grid grid-cols-1 gap-3 sm:gap-4", can("payroll") && canWidget("payroll_coverage") && canSeeCommercial && canWidget("invoice_coverage") && "xl:grid-cols-2")}>
                          {can("payroll") && canWidget("payroll_coverage") && <PayrollCoverageCard rows={financeRows} />}
                          {canSeeCommercial && canWidget("invoice_coverage") && <InvoiceCoverageCard rows={financeRows} />}
                        </div>
                      )}
                    {pnlQuery.data && can("invoice") && canWidget("duty_shortfall") && (
                      <DutyShortfallCard rows={(data?.pnlRows ?? []).map((r) => ({ ...r, totals_status: r.totals_status ?? "pending" }))} monthLabel={`${MONTH_NAMES[month]} ${year}`} />
                    )}
                    {pnlQuery.data && canSeeCommercial && canWidget("profitability") && (
                      <>
                        <ProfitabilityCard rows={financeRows} />
                      </>
                    )}
                    {canWidget("org_tree") && departmentTree && <LazyMount minHeight={240}>{departmentTree}</LazyMount>}
                  </>
                )}
              </>
            )}
            </PhoneFold>
          </>
        }
      >
        {opsFocus &&
          !isLoading &&
          data &&
          lifecycleCounts &&
          canWidget("readiness") &&
          (can("attendance") || can("payroll") || can("invoice")) && (
            <ReadinessCard
              sheet={can("attendance") ? data.sheetCounts : null}
              run={can("payroll") ? data.runCounts : null}
              invoice={can("invoice") ? data.invoiceCounts : null}
            />
          )}
        {/* What is happening today comes straight after the month overview, beside the activity
            rail, with the person's own documents card next to it (never at the top). */}
        {!opsFocus && !teamOverview && <TodayAndDocumentsRow />}
        {tilesBesideRail && tilesGrid}
        {/* Operations has no overview cards above, so pending comes after its tiles (never at the top). */}
        {/* Operations managers visit clients too (owner 31-Dec): their own due clients, then their officers'. */}
        {roleKey === "operations_manager" && meProfile?.id && <MyClientMeetingsCard candidateId={meProfile.id} />}
        {opsFocus && can("field_sense") && <ClientMeetingsDueCard />}
        {opsFocus && <MyPendingAndInterviews />}
        {/* Operations: today's attendance sits under the tiles (beside the activity rail), so the
            left column never leaves a hole next to a long rail. */}
        {opsFocus && <LazyMount minHeight={120}><TodayAndDocumentsRow /></LazyMount>}
        {/* HR / Finance: office-staff birthdays & anniversaries fill the column beside the rail. */}
        {teamOverview && <OfficeStaffMoments />}

        {/* P&L renders full-width below the shell via fullWidthBelow */}
      </DashboardShell>
    </div>
  );
}

/** One hero card: a segmented half dial for the finished share of a stage and rings for the rest. */
function StageHeroCard({
  title,
  to,
  search,
  done,
  total,
  doneLabel,
  rings,
}: {
  title: string;
  to: string;
  search?: Record<string, unknown>;
  done: number;
  total: number;
  doneLabel: string;
  rings: Array<{ label: string; value: number; tone?: "good" | "warn" | "bad" | "brand" }>;
}) {
  return (
    <Link
      to={to}
      search={search as never}
      className="relative grid min-w-0 items-center gap-4 overflow-hidden rounded-[var(--r-card)] bg-card p-4 transition-transform hover:-translate-y-0.5 sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)] sm:gap-6 sm:p-6"
    >
      <CardGeometry />
      <div className="relative mx-auto w-full max-w-[240px]">
        <SlitDial value={done} max={Math.max(1, total)} segments={24} label={doneLabel}>
          <div className="display-num text-[28px] leading-none text-foreground">
            {total > 0 ? `${Math.round((100 * done) / total)}%` : "—"}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {doneLabel} · {done.toLocaleString("en-IN")} of {total.toLocaleString("en-IN")} sites
          </div>
        </SlitDial>
      </div>
      <div className="relative min-w-0">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-normal text-foreground">{title}<CardInfo k="stage_payroll" /></h2>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground ring-1 ring-border">
            <ArrowUpRight className="h-4 w-4" />
          </span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-4">
          {rings.map((r) => (
            <RingDial
              key={r.label}
              value={r.value}
              max={Math.max(1, total)}
              tone={r.tone ?? "good"}
              size={72}
              thickness={8}
              display={r.value.toLocaleString("en-IN")}
              label={r.label}
              className="w-full"
            />
          ))}
        </div>
      </div>
    </Link>
  );
}

/**
 * Spans for the dashboard tile grid so no row ends with an empty cell. Rows are filled in
 * order (no dense packing); a row that cannot be filled gives its spare columns to a tile
 * that reads well wide (a hero tile or a chart tile, see `wide`), else to its last tile.
 * Ink hero tiles are 2 wide on phones (2 cols) and wide screens (4 cols), 1 wide at 3 columns.
 */
function closeTileRows(isInk: boolean[], wide: boolean[] = []): string[] {
  const BASE = ["", "col-span-1", "col-span-2"];
  const XL = ["", "@xl:col-span-1", "@xl:col-span-2", "@xl:col-span-3"];
  const WIDE = ["", "@5xl:col-span-1", "@5xl:col-span-2", "@5xl:col-span-3", "@5xl:col-span-4"];
  const fit = (spans: number[], cols: number) => {
    const out = spans.map((n) => Math.min(n, cols));
    const close = (row: number[], spare: number) => {
      if (spare <= 0 || row.length === 0) return;
      const preferred = [...row].reverse().find((i) => wide[i]);
      out[preferred ?? row[row.length - 1]] += spare;
    };
    let row: number[] = [];
    let used = 0;
    out.forEach((n, i) => {
      if (used > 0 && used + n > cols) {
        close(row, cols - used);
        row = [];
        used = 0;
      }
      row.push(i);
      used += n;
      if (used === cols) {
        row = [];
        used = 0;
      }
    });
    close(row, cols - used);
    return out;
  };
  const base = fit(isInk.map((ink) => (ink ? 2 : 1)), 2);
  const xl = fit(isInk.map(() => 1), 3);
  const wideCols = fit(isInk.map((ink) => (ink ? 2 : 1)), 4);
  return isInk.map((_, i) => `${BASE[base[i]]} ${XL[xl[i]]} ${WIDE[wideCols[i]]}`);
}

/**
 * Today's attendance (hero gauge) beside the signed-in person's documents card. Flex row:
 * either card may be hidden (permission / nothing pending) and the other then fills the row,
 * so the bento never shows a blank cell. Phones stack them.
 */
function TodayAndDocumentsRow() {
  // Company-wide live attendance follows the "Live now" switch (off for HR / Finance — they see My Attendance only).
  const { canWidget } = useCurrentPermissions();
  const showToday = canWidget("live_people");
  return (
    <div className="@container [&:has(>div:empty)]:hidden">
      <div className="flex min-w-0 flex-col gap-3 empty:hidden sm:gap-4 @4xl:flex-row @4xl:items-stretch">
        {showToday && <AttendanceTodayCard className="@4xl:flex-[3]" />}
        <MyDocumentFollowup variant="feature" className={showToday ? "@4xl:max-w-none @4xl:flex-[2]" : "@4xl:max-w-none @4xl:flex-1"} />
      </div>
    </div>
  );
}

/** Hero tones: Employees (ink) and Clients (blue) on the main dashboard; the first two tiles on the ops view. */
function heroTone(key: string, index: number, ops: boolean): "ink" | "brand" | "glass" {
  if (ops) return index === 0 ? "ink" : index === 1 ? "brand" : "glass";
  return key === "emp" ? "ink" : key === "units" ? "brand" : "glass";
}

/* -------------------- Readiness & live people -------------------- */

function ReadinessCard({
  sheet,
  run,
  invoice,
}: {
  sheet: StatusCounts | null;
  run: StatusCounts | null;
  invoice: StatusCounts | null;
}) {
  const rows: { label: string; doneLabel: string; done: number; open: number; to: string }[] = [];
  if (sheet)
    rows.push({
      label: "Attendance",
      doneLabel: "Approved",
      done: sheet.approved,
      // Sheets waiting for approval are not approved yet: they count as open, never left out.
      open: sheet.open + sheet.pending,
      to: "/admin/attendance",
    });
  if (run)
    rows.push({
      label: "Payroll",
      doneLabel: "Ready",
      done: run.pending + run.approved + run.processed,
      open: run.open,
      to: "/admin/payroll",
    });
  if (invoice)
    rows.push({
      label: "Invoices",
      doneLabel: "Ready",
      done: invoice.pending + invoice.processed,
      open: invoice.open,
      to: "/admin/invoice",
    });
  return (
    <section aria-label="Readiness" className="@container relative overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-5">
      <CardGeometry />
      <h2 className="relative mb-3 text-lg font-normal text-foreground">Ready vs open — this period<CardInfo k="readiness" /></h2>
      <div className={`relative grid gap-2 sm:gap-3 ${rows.length === 3 ? "grid-cols-3" : rows.length === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
        {rows.map((r) => {
          const total = r.done + r.open;
          const pct = total > 0 ? Math.round((100 * r.done) / total) : 0;
          return (
            <Link
              key={r.label}
              to={r.to}
              className="flex min-w-0 flex-col items-center gap-2 rounded-[var(--r-inner)] bg-secondary/60 p-3 text-center transition-colors hover:bg-secondary @2xl:flex-row @2xl:gap-3 @2xl:text-left"
            >
              <SlitRing
                size={60}
                segments={32}
                className="shrink-0"
                series={
                  total > 0
                    ? [
                        { label: r.doneLabel, value: r.done, color: PAGE },
                        { label: "Open", value: r.open, color: NEGATIVE },
                      ]
                    : undefined
                }
              >
                <span className="text-[12px] font-medium tabular-nums text-foreground">{pct}%</span>
              </SlitRing>
              <div className="w-full min-w-0 flex-1">
                <div className="text-xs text-muted-foreground">{r.label}</div>
                <div className="mt-1 grid grid-cols-1 gap-1 @md:grid-cols-2 @md:gap-2">
                  <div className="min-w-0">
                    <div className="display-num text-[18px] leading-none text-foreground @2xl:text-[22px]">{r.done.toLocaleString("en-IN")}</div>
                    <div className="mt-1 flex items-center justify-center gap-1 text-[11px] text-muted-foreground @2xl:justify-start">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: PAGE }} />
                      {r.doneLabel}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="display-num text-[18px] leading-none @2xl:text-[22px]" style={{ color: r.open > 0 ? NEGATIVE : undefined }}>
                      {r.open.toLocaleString("en-IN")}
                    </div>
                    <div className="mt-1 flex items-center justify-center gap-1 text-[11px] text-muted-foreground @2xl:justify-start">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: NEGATIVE }} />
                      Open
                    </div>
                  </div>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

type NonbillableLiveRow = { user_id: string | null; candidate_id: string; check_in_at: string | null };

/**
 * One shared read of nonbillable_live_status for every dashboard card (the
 * team tiles and the "Live now" card used to fetch it under separate keys).
 * Filtering to the team happens in the browser, so the key is not per-team.
 */
function useNonbillableLiveStatus(enabled = true) {
  return useQuery({
    queryKey: ["dashboard-nonbillable-live"],
    enabled,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async (): Promise<NonbillableLiveRow[]> => {
      const { data, error } = await supabase.rpc("nonbillable_live_status" as never);
      if (error) throw error;
      return (data ?? []) as NonbillableLiveRow[];
    },
  });
}

/** Live / checked-in counts for the signed-in manager's own team (team-only dashboards). */
function useTeamLiveCounts() {
  const online = useOnlineUserIds();
  const team = useTeamPeopleOnly();
  const q = useNonbillableLiveStatus(team.teamOnly && team.ids.size > 0);
  const rows = (q.data ?? []).filter((r) => team.ids.has(r.candidate_id));
  return {
    teamOnly: team.teamOnly,
    total: team.ids.size,
    live: rows.filter((r) => r.user_id && online.has(r.user_id)).length,
    checkedIn: rows.filter((r) => r.check_in_at).length,
  };
}

function LivePeopleCard({
  liveOfficers,
  compact = false,
}: {
  liveOfficers: number;
  compact?: boolean;
}) {
  const online = useOnlineUserIds();
  const team = useTeamPeopleOnly();
  const staffQ = useNonbillableLiveStatus();
  const staffIds = (staffQ.data ?? [])
    .filter((r) => !team.teamOnly || team.ids.has(r.candidate_id))
    .map((r) => r.user_id)
    .filter(Boolean) as string[];
  const staffLive = staffIds.filter((id) => online.has(id)).length;
  const staffTotal = staffIds.length;
  const box = compact
    ? "flex min-w-0 flex-col gap-1.5 rounded-[var(--r-inner)] bg-secondary/60 p-2.5 text-[11px] transition-colors hover:bg-secondary"
    : "flex min-w-0 flex-col gap-2 rounded-[var(--r-inner)] bg-secondary/60 p-3 transition-colors hover:bg-secondary";
  const figure = compact ? "display-num text-lg leading-none text-foreground" : "display-num text-2xl leading-none text-foreground";
  return (
    <section
      aria-label="Live now"
      className={
        compact
          ? "grid grid-cols-2 gap-2 rounded-[var(--r-card)] bg-card p-2.5"
          : "grid gap-3 rounded-[var(--r-card)] bg-card p-4 sm:grid-cols-2"
      }
    >
      <Link to="/admin/field-sense" className={box}>
        <div className="text-xs text-muted-foreground">Field officers live<CardInfo k="live_people" /></div>
        <div className="flex items-center justify-between gap-2">
          <div className={figure}>{liveOfficers}</div>
          <span className="relative flex h-2 w-2" aria-hidden>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:hidden" style={{ background: PAGE }} />
            <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: PAGE }} />
          </span>
        </div>
        <div className="text-[11px] leading-snug text-muted-foreground">On duty right now</div>
      </Link>
      <LiveStaffLink status="all" className={box}>
        <div className="text-xs text-muted-foreground">
          {team.teamOnly ? "My team live" : "Radiant staff live"}
        </div>
        <div className={figure}>
          {staffQ.error ? "—" : staffQ.isLoading ? "…" : staffLive}
          <span className="ml-1 text-sm font-normal text-muted-foreground">
            / {staffTotal || "—"}
          </span>
        </div>
        {!staffQ.error && !staffQ.isLoading && staffTotal > 0 ? (
          <SlitBar value={staffLive} max={staffTotal} segments={18} height={8} />
        ) : (
          <div className="text-[11px] leading-snug text-muted-foreground">Using the system right now</div>
        )}
      </LiveStaffLink>
    </section>
  );
}

/* -------------------- Tiles — neutral card with subtle accent -------------------- */

type Accent = "rose" | "cyan" | "lime" | "violet" | "amber" | "emerald" | "sky" | "indigo";


const ACCENT_BAR: Record<Accent, string> = {
  rose: "bg-rose-500",
  cyan: "bg-cyan-500",
  lime: "bg-lime-500",
  violet: "bg-violet-500",
  amber: "bg-amber-500",
  emerald: "bg-emerald-500",
  sky: "bg-sky-500",
  indigo: "bg-indigo-500",
};


/** Hero tone for the lead tiles (reference: one ink panel, one Radiant-blue panel). */
type TileTone = "glass" | "ink" | "brand";
const TileToneContext = React.createContext<TileTone>("glass");
/** The "What is this?" text of the tile being drawn. */
const TileHelpContext = React.createContext<CardKey | undefined>(undefined);

/** Re-theme everything inside a hero tile by overriding the semantic colour variables. */
const HERO_VARS = {
  "--foreground": "oklch(0.99 0 0)",
  "--muted-foreground": "oklch(1 0 0 / 0.68)",
  "--card": "oklch(1 0 0 / 0.14)",
  "--border": "oklch(1 0 0 / 0.18)",
  // Round arrow button on hero cards is solid white (reference "Join Class" / report card).
  "--chip-bg": "#ffffff",
  "--chip-fg": "#111111",
} as React.CSSProperties;

function Shell({
  children,
  to,
  search,
  accent = "indigo",
}: {
  children: React.ReactNode;
  /** Left out when the person may not open that page: the figure shows, the tile is not a link. */
  to?: string;
  search?: Record<string, unknown>;
  accent?: Accent;
}) {
  const scope = useManagerFieldOfficerScope();
  const scopedSearch = scope.isScoped && !search?.dashboard ? { ...(search ?? {}), mine: 1 } : search;
  const tone = React.useContext(TileToneContext);
  void accent;
  const surface =
    tone === "ink" ? "glass-ink" : tone === "brand" ? "glass-brand" : "tile";
  const style = tone === "glass" ? undefined : HERO_VARS;
  const box = `dashboard-summary-tile group relative flex h-full min-h-[124px] min-w-0 flex-col overflow-hidden ${surface} p-3 sm:min-h-[172px] sm:p-5`;
  const inner = (
    <>
      {tone !== "glass" && (
        // Soft 3D shapes, as on the reference's dark and blue cards.
        <span aria-hidden className="pointer-events-none absolute inset-0">
          <span className="absolute -right-12 -top-14 h-44 w-44 rounded-full bg-gradient-to-br from-white/25 via-white/5 to-transparent" />
          <span className="absolute right-10 top-12 h-24 w-24 rotate-12 rounded-[var(--r-outer)] bg-gradient-to-br from-white/20 to-white/[0.03]" />
        </span>
      )}
      {children}
    </>
  );
  if (!to) return <div style={style} className={box}>{inner}</div>;
  return (
    <Link to={to} search={scopedSearch as never} style={style} className={`${box} transition-all duration-200 hover:-translate-y-0.5`}>
      {inner}
    </Link>
  );
}

const waitsOnOthers = (i: { mine_to_act: boolean }) => !i.mine_to_act;

/** Under every role's overview: "My pending" (dashboard::w_my_pending) then my upcoming interviews. */
function MyPendingAndInterviews() {
  return (
    <div className="space-y-3 empty:hidden sm:space-y-4">
      <RelieverWaitsCard whenAsked />
      <AbsencesCard whenAsked />
      <GuardsToTalkCard whenAsked />
      <MyPendingItems />
      <InterviewsOnlyCard />
    </div>
  );
}

function TileHeader({
  Icon,
  accent,
  label,
  sub,
  ring,
}: {
  Icon?: React.ComponentType<{ className?: string }>;
  accent: Accent;
  label: string;
  sub?: string;
  /** Completion ring shown in place of the arrow chip from sm up (the whole tile is the link). */
  ring?: { done: number; total: number };
}) {
  void Icon;
  void accent;
  const help = React.useContext(TileHelpContext);
  return (
    <div className="relative flex items-start justify-between gap-2 sm:gap-3">
      <div className="min-w-0">
        <TileNumber
          variant="label"
          className="dashboard-tile-title font-display text-[13px] font-medium leading-tight text-foreground sm:text-[15px]"
          after={help && <CardInfo k={help} />}
        >
          {label}
        </TileNumber>
        {sub && (
          <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground sm:mt-1">
            {sub}
          </div>
        )}
      </div>
      {ring && (
        <RingDial
          value={ring.done}
          max={Math.max(1, ring.total)}
          tone="auto"
          size={52}
          thickness={6}
          display={ring.total > 0 ? `${Math.round((100 * ring.done) / ring.total)}%` : "—"}
          valueClassName="text-[11px]"
          className="hidden shrink-0 sm:inline-flex"
        />
      )}
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--chip-bg,var(--card))] text-[var(--chip-fg,var(--foreground))] ring-1 ring-border transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 sm:h-10 sm:w-10${ring ? " sm:hidden" : ""}`}>
        <ArrowUpRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
      </span>
    </div>
  );
}

function TileLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative mt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
      {children}
    </div>
  );
}

function MetricTile({
  icon,
  label,
  value,
  to,
  search,
  accent = "indigo",
  sub,
  viz,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  /** Optional chart of a real ratio behind the figure (live / total, visited / active…). */
  viz?: React.ReactNode;
  /** null = still loading or unavailable → shows "—", never a false 0. */
  value: number | null;
  accent?: Accent;
  to?: string;
  search?: Record<string, unknown>;
  sub?: string;
}) {
  const counted = useCountUp(value ?? 0);
  const display = value == null ? "—" : counted;
  void icon;
  return (
    <Shell to={to} search={search} accent={accent}>
      <TileHeader accent={accent} label={label} sub={sub} />
      <div className="relative mt-auto flex flex-wrap items-end justify-between gap-2">
        <TileNumber className="min-w-0 whitespace-nowrap display-num text-[28px] text-foreground sm:text-[38px] xl:text-[42px]">
          {display}
        </TileNumber>
        {value == null && <LateFigureHint label={label} className="mb-1.5 mr-auto" />}
      </div>
      {viz && <div className="relative">{viz}</div>}
    </Shell>
  );
}

/** Uniform card: stock, requests, low stock, on the way (value only with the See costs grant). */
function UniformSummaryTile() {
  const hasSession = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["inv", "dashboard-card"],
    enabled: hasSession,
    queryFn: dashboardCard,
    staleTime: 60_000,
  });
  const c = q.data ?? null;
  const facts: { label: string; value: string }[] = [
    { label: "Requests", value: c ? c.open_requests.toLocaleString("en-IN") : "—" },
    { label: "Low stock", value: c ? c.low_stock.toLocaleString("en-IN") : "—" },
    { label: "On the way", value: c ? c.in_transit.toLocaleString("en-IN") : "—" },
  ];
  return (
    <Shell to="/admin/inventory" accent="amber">
      <TileHeader accent="amber" label="Uniform" sub={c?.stock_value != null ? `Stock worth ${inrWhole(c.stock_value)}` : "Pieces in stock"} />
      <div className="relative mt-auto min-w-0">
        <TileNumber className="min-w-0 whitespace-nowrap display-num text-[28px] text-foreground sm:text-[38px] xl:text-[42px]">
          {c ? Number(c.stock_pieces).toLocaleString("en-IN") : "—"}
        </TileNumber>
        <div className="mt-2 grid min-w-0 grid-cols-3 gap-2">
          {facts.map((f) => (
            <div key={f.label} className="min-w-0">
              <div className="truncate text-[11px] text-muted-foreground">{f.label}</div>
              <TileNumber className="font-display text-sm font-medium text-foreground">{f.value}</TileNumber>
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

function DualTile({
  icon,
  label,
  primary,
  primaryLabel,
  secondary,
  secondaryLabel,
  to,
  accent = "violet",
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  /** null = still loading or unavailable. */
  primary: number | null;
  primaryLabel: string;
  secondary: string;
  secondaryLabel: string;
  accent?: Accent;
  to: string;
}) {
  const counted = useCountUp(primary ?? 0);
  const display = primary == null ? "—" : counted;
  return (
    <Shell to={to} accent={accent}>
      <TileHeader accent={accent} label={label} sub={primaryLabel} />
      {primary == null && <LateFigureHint label={label} className="absolute right-3 top-3" />}
      <div className="relative mt-auto grid min-w-0 grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-end gap-2">
        <TileNumber className="min-w-0 whitespace-nowrap display-num text-[28px] text-foreground sm:text-[38px] xl:text-[42px]">
          {display}
        </TileNumber>
        <div className="dashboard-tile-secondary min-w-0 flex flex-col items-end text-right">
          <span className="w-full leading-tight text-[11px] tracking-normal text-muted-foreground">
            {secondaryLabel}
          </span>
          <span className="mt-0.5 flex w-full min-w-0 items-center gap-1 font-display text-xs font-medium text-foreground sm:text-sm">
            <Fuel className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <TileNumber>{secondary}</TileNumber>
          </span>
        </div>
      </div>
    </Shell>
  );
}

/** Status colours shared by the tile charts and their legend dots (strong → light). */
const STATUS_COLORS = [
  PAGE,
  `color-mix(in oklab, ${PAGE} 72%, ${PAGE_SOFT})`,
  `color-mix(in oklab, ${PAGE} 45%, ${PAGE_SOFT})`,
  `color-mix(in oklab, ${PAGE_SOFT} 85%, var(--foreground) 6%)`,
];

function StatusTile({
  icon,
  label,
  approved,
  pending,
  draft,
  rejected,
  open,
  approvedLabel = "Approved",
  pendingLabel = "Pending",
  openLabel = "Open",
  middle,
  to,
  search,
  accent = "emerald",
  unavailable = false,
  viz = "slits",
}: {
  /** True while counts load or failed: every figure shows "—" instead of 0. */
  unavailable?: boolean;
  middle?: { value: number; label: string };
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  approved: number;
  pending: number;
  draft: number;
  rejected: number;
  open?: number;
  accent?: Accent;
  approvedLabel?: string;
  pendingLabel?: string;
  openLabel?: string;
  to: string;
  search?: Record<string, unknown>;
  /** Chart shape, so neighbouring stage tiles read differently at a glance. */
  viz?: "slits" | "dots" | "iso";
}) {
  void icon;
  void draft;
  const parts = [
    { l: approvedLabel, v: approved },
    ...(middle ? [{ l: middle.label, v: middle.value }] : []),
    { l: pendingLabel, v: pending },
    // `open` includes the sheets sent back (register rule), so they are taken out of it here.
    ...(rejected > 0 ? [{ l: "Sent back", v: rejected }] : []),
    ...(open != null ? [{ l: openLabel, v: Math.max(0, open - rejected) }] : []),
  ].map((x, i, all) => ({ ...x, c: i === all.length - 1 && open != null ? STATUS_COLORS[3] : STATUS_COLORS[i] }));
  const cols = parts.length;
  const total = parts.reduce((sum, x) => sum + x.v, 0);
  const pct = total > 0 ? Math.round((100 * approved) / total) : 0;
  const series = parts.map((x) => ({ label: x.l, value: unavailable ? 0 : x.v, color: x.c }));
  return (
    <Shell to={to} search={search} accent={accent}>
      <TileHeader accent={accent} label={label} sub={unavailable ? "Loading…" : `${pct}% ${approvedLabel.toLowerCase()}`} />
      {unavailable && <LateFigureHint label={label} className="absolute right-3 top-3" />}
      <div className="relative mt-auto space-y-2.5 pt-2">
        {viz === "dots" ? (
          <DotMatrix series={series} cols={30} rows={3} />
        ) : viz === "iso" ? (
          <PillBars series={series} height={64} showLabels={false} />
        ) : (
          <SlitStack series={series} segments={30} height={12} label={`${label}: ${parts.map((x) => `${x.v} ${x.l}`).join(", ")}`} />
        )}
        <div className={`dashboard-tile-breakdown grid min-w-0 gap-x-3 gap-y-1.5 ${cols === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
          {parts.map((x) => (
            <div key={x.l} className={cn("min-w-0", cols === 4 && "flex items-center justify-between gap-2")}>
              <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: x.c }} />
                <span className="truncate">{x.l}</span>
              </div>
              <TileNumber className={cn("display-num whitespace-nowrap text-foreground", cols === 4 ? "w-auto shrink-0 text-[14px] sm:text-[15px]" : "text-[17px] sm:text-[20px]")}>
                {unavailable ? "—" : x.v.toLocaleString("en-IN")}
              </TileNumber>
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

function ContractsTile({
  active,
  expiring: expiringAll,
  showRenewals = true,
}: {
  /** null = still loading or unavailable. */
  active: number | null;
  /** dashboard::w_renewals — off for teams that do not renew contracts (no renewal count or wording). */
  showRenewals?: boolean;
  expiring: Array<{ id: string; contract_code: string | null; end_date: string | null }> | null;
}) {
  const expiring = showRenewals ? (expiringAll ?? []) : [];
  const soonest = expiring[0];
  const counted = useCountUp(active ?? 0);
  const display = active == null ? "—" : counted;
  const hasExpiring = expiring.length > 0;
  const alertText = !showRenewals || !expiringAll
    ? ""
    : hasExpiring
      ? `${expiring.length} agreement renewal${expiring.length === 1 ? "" : "s"} in 60d`
      : "No agreement renewals in 60d";
  const alertTone = hasExpiring
    ? "border-amber-200/70 bg-amber-50 text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-300"
    : "border-emerald-200/70 bg-emerald-50 text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-500/10 dark:text-emerald-300";
  return (
    <Shell to="/admin/contracts/client-contracts" search={hasExpiring ? { renewals: DASHBOARD_RENEWAL_DAYS } : undefined} accent="amber">
      <TileHeader accent="amber" label="Contracts" sub="Active client contracts" />
      {active == null && <LateFigureHint label="Contracts" className="absolute right-3 top-3" />}
      <div className="relative mt-3 flex flex-col gap-1.5" title={hasExpiring && soonest?.end_date ? `Soonest: ${soonest.end_date}` : alertText}>
        <DotMatrix
          cols={28}
          rows={2}
          series={[
            { label: "Agreement renewals due", value: expiring.length, color: "var(--warning, oklch(0.76 0.15 75))" },
            { label: "Active", value: Math.max(0, (active ?? 0) - expiring.length), color: PAGE },
          ]}
        />
      </div>
      <div className="relative mt-auto flex items-end justify-between gap-3">
        <TileNumber className="display-num min-w-0 whitespace-nowrap text-[28px] text-foreground sm:text-[38px] xl:text-[42px]">
          {display}
        </TileNumber>
        {alertText && <span className={`mb-1 min-w-0 max-w-[50%] text-right text-[11px] font-medium leading-tight ${hasExpiring ? "text-warning" : "text-success"}`}>{alertText}</span>}
      </div>
    </Shell>
  );
}

/* -------------------- Transport: fleet + assets combined -------------------- */

type FleetAssetsSnapshot = {
  vehicles: number;
  vehicleSpend: number;
  insuranceDue: number;
  pucDue: number;
  properties: number;
  propertyValue: number;
  assetSpend: number;
  loanOutstanding: number;
};

function TransportFleetAssetsTiles() {
  const { canSub, isLoading: permsLoading } = useCurrentPermissions();
  const scope = { office: false, transport: canSub("vehicles", "expense_manager"), service: canSub("vehicles", "service_manager"), insurance: canSub("vehicles", "insurance_manager"), fastag: canSub("vehicles", "fastag_manager") };
  const q = useQuery<FleetAssetsSnapshot>({
    queryKey: ["transport-fleet-assets", scope],
    enabled: !permsLoading,
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
    retry: 2,
    queryFn: async () => {
      // India calendar days (UTC "today" lags until 05:30 IST).
      const todayStr = istDate();
      const horizonStr = istAddDays(todayStr, 30);
      const monthStart = `${todayStr.slice(0, 8)}01`;

      const [veh, spend, ins, puc, props, expenses, loans] = await Promise.all([
        supabase.from("vehicles").select("id", { count: "exact", head: true }).eq("enabled", true),
        // Same entries as Transport Expenses, so the tile and the page always agree.
        fetchExpenseEntries(monthStart, monthRange(todayStr.slice(0, 7))[1], scope),
        supabase
          .from("vehicle_insurances")
          .select("id", { count: "exact", head: true })
          .eq("enabled", true)
          .lte("end_date", horizonStr),
        supabase
          .from("vehicle_pucs")
          .select("id", { count: "exact", head: true })
          .eq("enabled", true)
          .lte("expiry_date", horizonStr),
        supabase.from("properties").select("current_value,purchase_value").eq("enabled", true),
        supabase.from("property_expenses").select("amount").eq("enabled", true).gte("expense_date", monthStart).lte("expense_date", todayStr),
        supabase.from("property_loans").select("outstanding_amount").eq("enabled", true),
      ]);

      // A failed read must show "Try again", never a real-looking 0.
      for (const r of [veh, ins, puc, props, expenses, loans]) if (r.error) throw r.error;

      const sum = (rows: Array<Record<string, unknown>> | null, key: string) =>
        (rows ?? []).reduce((acc, row) => acc + Number(row[key] ?? 0), 0);

      const propertyRows = (props.data ?? []) as Array<{
        current_value: number | null;
        purchase_value: number | null;
      }>;

      return {
        vehicles: veh.count ?? 0,
        vehicleSpend: sumAmount(spend),
        insuranceDue: ins.count ?? 0,
        pucDue: puc.count ?? 0,
        properties: propertyRows.length,
        propertyValue: propertyRows.reduce(
          (acc, p) => acc + Number(p.current_value ?? p.purchase_value ?? 0),
          0,
        ),
        assetSpend: sum(expenses.data as Array<Record<string, unknown>> | null, "amount"),
        loanOutstanding: sum(
          loans.data as Array<Record<string, unknown>> | null,
          "outstanding_amount",
        ),
      };
    },
  });

  if (q.isLoading) {
    return (
      <div className="grid auto-rows-[minmax(124px,auto)] grid-cols-1 min-[480px]:grid-cols-2 gap-3 sm:auto-rows-[minmax(172px,auto)] sm:gap-4 md:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="tile h-[124px] animate-pulse sm:h-[172px]"
          />
        ))}
      </div>
    );
  }

  if (q.error) {
    return (
      <div className="rounded-2xl border border-destructive/30 bg-card p-6">
        <p className="text-sm font-medium text-destructive">
          Transport and asset totals could not load.
        </p>
        <Button className="mt-3" variant="outline" onClick={() => void q.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const d = q.data as FleetAssetsSnapshot;

  return (
    <div className="grid auto-rows-[minmax(124px,auto)] grid-cols-1 min-[480px]:grid-cols-2 items-stretch gap-3 sm:auto-rows-[minmax(172px,auto)] sm:gap-4 md:grid-cols-3">
      <DualTile
        icon={Car}
        label="Vehicles"
        primary={d.vehicles}
        primaryLabel="In use"
        secondary={fmtINR(d.vehicleSpend)}
        secondaryLabel="Spend this month"
        accent="violet"
        to="/admin/vehicles/inventory"
      />
      <MetricTile
        icon={Fuel}
        label="Insurance renewals"
        value={d.insuranceDue}
        accent="rose"
        to="/admin/vehicles/insurances"
        sub="Expired or due in 30 days"
      />
      <MetricTile
        icon={ClipboardList}
        label="PUC renewals"
        value={d.pucDue}
        accent="amber"
        to="/admin/vehicles/pucs"
        sub="Expired or due in 30 days"
      />
      <DualTile
        icon={Building2}
        label="Assets"
        primary={d.properties}
        primaryLabel="On book"
        secondary={fmtINR(d.propertyValue)}
        secondaryLabel="Current value"
        accent="cyan"
        to="/admin/assets/inventory"
      />
      <MetricTile
        icon={Receipt}
        label="Asset spend"
        value={Math.round(d.assetSpend)}
        accent="emerald"
        to="/admin/assets/expense-manager"
        sub="This month"
      />
      <MetricTile
        icon={Wallet}
        label="Loan outstanding"
        value={Math.round(d.loanOutstanding)}
        accent="sky"
        to="/admin/assets/loan-manager"
        sub="Across asset loans"
      />
    </div>
  );
}


/** Birthdays and work anniversaries of office staff only (owner 16-Dec) — side by side. */
function OfficeStaffMoments() {
  const p = usePeopleInsights({ roleKeys: OFFICE_STAFF });
  return (
    // Birthdays beside "This month" (pay dates, PF/ESIC, set-up gaps); anniversaries only once someone
    // has one, full width so every row closes. The rail keeps just Activity, so no column leaves a hole.
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col [&>*]:flex-1">
        <PeopleInsightsCard kind="birthdays" title="Office Birthdays" items={p.birthdays} isLoading={p.isLoading} />
      </div>
      <div className="flex min-w-0 flex-col [&>*]:flex-1">
        <HrMonthCard due={pfEsicDue()} />
      </div>
      {!p.isLoading && p.anniversaries.length > 0 && (
        <div className="lg:col-span-2">
          <PeopleInsightsCard kind="anniversaries" items={p.anniversaries} isLoading={false} />
        </div>
      )}
    </div>
  );
}
/** people_insights sentinel: non-billable (office) designations, not guards / field officers. */
const OFFICE_STAFF = ["__office"] as const;
