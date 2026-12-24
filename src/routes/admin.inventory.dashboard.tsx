import { TileNumber } from "@/components/TileNumber";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Users,
  Building2,
  ShieldCheck,
  IndianRupee,
  ShoppingCart,
  TrendingUp,
  TrendingDown,
  ArrowRight,
  Boxes,
  Truck,
  Wallet,
  Warehouse,
  PackageOpen,
  ClipboardList,
  UserPlus,
  FileText,
  Bell,
  Clock,
  ClipboardCheck,
  Zap,
} from "lucide-react";
import { useCurrentPermissions } from "@/lib/rbac";
import { useUserBranchScope } from "@/lib/use-user-branch-scope";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { dashboardCard, itemCostList, useCanViewCosts } from "@/lib/inventory-api";

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/supabase-batch";
import { istDate } from "@/lib/dashboard-base";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CardFill, CardGrid, EmptyBlock, HeroBento, HeroGaugeCard, KpiTile, SignatureCard } from "@/components/ModuleDashKit";
import { PillBars, WaveChart } from "@/components/viz/Viz";
import { RegisterNameCell } from "@/components/RegisterCard";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

// Owner Dashboard is now merged into the /admin/inventory hub.
// This route redirects there so any old links / bookmarks keep working.
export const Route = createFileRoute("/admin/inventory/dashboard")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/inventory" });
  },
  component: () => null,
});

type Balance = {
  location_type: string;
  location_id: string;
  item_id: string;
  size_value: string;
  qty: number;
};
type Item = {
  id: string;
  item_code: string;
  name: string;
  default_reorder_level: number;
  is_sized: boolean;
  enabled?: boolean;
  /** Internal price charged to staff (not secret). Purchase cost lives in inv_item_costs. */
  standard_issue_price: number | null;
  category_id: string | null;
};
type Category = { id: string; name: string };
type ItemSize = { item_id: string; size_value: string; reorder_level: number; enabled?: boolean };
type Vendor = { id: string; name: string; vendor_code: string; city: string };
type PO = {
  id: string;
  po_number: string;
  vendor_id: string;
  status: string;
  po_date: string;
  /** From inv_po_money — cost viewers only, else 0. */
  grand_total: number;
  destination_warehouse_id: string | null;
  created_at: string;
};
type Cand = {
  id: string;
  full_name: string;
  employee_code: string;
  role_key: string;
  designation_id: string | null;
};
type Branch = { id: string; name: string; code: string };
type Designation = { id: string; name: string };
type GRN = {
  id: string;
  receipt_date: string;
  po_id: string | null;
  vendor_id: string | null;
  status: string;
  branch_id: string | null;
  created_at: string;
};

type ScopedMovement = {
  id: string;
  status: string;
  source_type: string;
  source_id: string;
  destination_type: string;
  destination_id: string;
  created_at: string;
};
/** Uniform request (inv_requests): waits at its current holder until filled. */
type Demand = {
  id: string;
  status: string;
  holder_type: string;
  holder_id: string;
  requester_type: string;
  requester_id: string;
  created_at: string;
};

const OPEN_PO = ["draft", "pending_approval", "approved", "partial", "open", "partially_received"];

type Range = "this_month" | "last_month" | "last_quarter" | "custom";

const RANGE_LABEL: Record<Range, string> = {
  this_month: "This month",
  last_month: "Last month",
  last_quarter: "Last quarter",
  custom: "Custom",
};

type AnyQuery = ReturnType<ReturnType<typeof supabase.from>["select"]>;

/**
 * Page a whole table (ordered by id) past PostgREST's 1,000-row cap — stock
 * balances, candidates and movement history all exceed it, so totals and
 * stock value came out too low. Shape matches a Supabase result.
 */
async function readAllRows(
  table: string,
  columns: string,
  refine?: (q: AnyQuery) => AnyQuery,
): Promise<{ data: unknown[]; error: null }> {
  const data = await fetchAllPages<unknown>((from, to) => {
    const base = supabase.from(table as never).select(columns) as unknown as AnyQuery;
    return (refine ? refine(base) : base).order("id", { ascending: true }).range(from, to);
  });
  return { data, error: null };
}

function rangeWindow(
  r: Range,
  cf?: string,
  ct?: string,
): { from: Date; to: Date; prevFrom: Date; prevTo: Date; days: number } {
  const now = new Date();
  let from: Date;
  let to: Date;
  if (r === "this_month") {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
    to = new Date();
  } else if (r === "last_month") {
    from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    to = new Date(now.getFullYear(), now.getMonth(), 0);
  } else if (r === "last_quarter") {
    const q = Math.floor(now.getMonth() / 3);
    if (q === 0) {
      from = new Date(now.getFullYear() - 1, 9, 1);
      to = new Date(now.getFullYear() - 1, 12, 0);
    } else {
      from = new Date(now.getFullYear(), (q - 1) * 3, 1);
      to = new Date(now.getFullYear(), q * 3, 0);
    }
  } else {
    from = cf ? new Date(cf + "T00:00:00") : new Date(now.getFullYear(), now.getMonth(), 1);
    to = ct ? new Date(ct + "T23:59:59.999") : new Date();
  }
  from.setHours(0, 0, 0, 0);
  to.setHours(23, 59, 59, 999);
  const days = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 86400000) + 1);
  const prevTo = new Date(from);
  prevTo.setMilliseconds(-1);
  const prevFrom = new Date(prevTo);
  prevFrom.setDate(prevTo.getDate() - days + 1);
  prevFrom.setHours(0, 0, 0, 0);
  return { from, to, prevFrom, prevTo, days };
}

const inr = (n: number) =>
  "₹" +
  (Math.abs(n) >= 1e7
    ? (n / 1e7).toFixed(2) + " Cr"
    : Math.abs(n) >= 1e5
      ? (n / 1e5).toFixed(2) + " L"
      : n.toLocaleString("en-IN", { maximumFractionDigits: 0 }));

export function InventoryOwnerDashboard() {
  const scope = useUserBranchScope();
  const hasSession = useHasSupabaseSession();
  const canCosts = useCanViewCosts();
  const [range, setRange] = useState<Range>("this_month");
  // India calendar dates: toISOString() shifted the month start to the previous day.
  const [customFrom, setCustomFrom] = useState<string>(() => `${istDate().slice(0, 8)}01`);
  const [customTo, setCustomTo] = useState<string>(() => istDate());
  const [warehouseFilter, setWarehouseFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [q, setQ] = useState("");

  const w = useMemo(() => rangeWindow(range, customFrom, customTo), [range, customFrom, customTo]);

  // Field officers mapped to the scoped branch (for branch-scoped users)
  const scopeAssignmentsQ = useQuery({
    queryKey: ["dash2", "scope-assignments", scope.branchId],
    enabled: scope.isScoped && !!scope.branchId,
    queryFn: async () => {
      const { data } = await supabase
        .from("employee_scope_assignments" as never)
        .select("candidate_id,scope_type,scope_id")
        .eq("scope_type", "branch")
        .eq("scope_id", scope.branchId as string);
      return (data as unknown as { candidate_id: string }[]) ?? [];
    },
  });
  const allowedFoIds = useMemo(
    () => new Set((scopeAssignmentsQ.data ?? []).map((a) => a.candidate_id)),
    [scopeAssignmentsQ.data],
  );

  // ===== queries =====
  const balancesQ = useQuery({
    queryKey: ["dash2", "balances"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_stock_balances", "location_type,location_id,item_id,size_value,qty");
      if (error) throw error;
      return (data as unknown as Balance[]) ?? [];
    },
  });
  const itemsQ = useQuery({
    queryKey: ["dash2", "items"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_items", "id,item_code,name,default_reorder_level,is_sized,standard_issue_price,category_id,enabled");
      if (error) throw error;
      return (data as unknown as Item[]) ?? [];
    },
  });
  const catsQ = useQuery({
    queryKey: ["dash2", "cats"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_item_categories", "id,name");
      if (error) throw error;
      return (data as unknown as Category[]) ?? [];
    },
  });
  const sizesQ = useQuery({
    queryKey: ["dash2", "sizes"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_item_sizes", "item_id,size_value,reorder_level,enabled");
      if (error) throw error;
      return (data as unknown as ItemSize[]) ?? [];
    },
  });
  const vendorsQ = useQuery({
    queryKey: ["dash2", "vendors"],
    enabled: !scope.isLoading && !scope.isScoped,
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_vendors", "id,name,vendor_code,city");
      if (error) throw error;
      return (data as unknown as Vendor[]) ?? [];
    },
  });
  const poQ = useQuery({
    queryKey: ["dash2", "pos"],
    enabled: !scope.isLoading && !scope.isScoped,
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_purchase_orders", "id,po_number,vendor_id,status,po_date,destination_warehouse_id,created_at");
      if (error) throw error;
      return (data as unknown as Omit<PO, "grand_total">[]) ?? [];
    },
  });
  // PO money and item purchase cost: explicit "See costs" grant only.
  const poMoneyQ = useQuery({
    queryKey: ["dash2", "po-money"],
    enabled: hasSession && canCosts && !scope.isLoading && !scope.isScoped,
    queryFn: async () => {
      const { data } = await supabase.from("inv_po_money" as never).select("po_id,grand_total").range(0, 9999);
      return (data as unknown as { po_id: string; grand_total: number }[]) ?? [];
    },
  });
  const itemCostsQ = useQuery({
    queryKey: ["inv", "item-costs"],
    enabled: hasSession && canCosts,
    queryFn: itemCostList,
  });
  const todayQ = useQuery({
    queryKey: ["inv", "dashboard-card"],
    enabled: hasSession,
    queryFn: dashboardCard,
  });
  const candsQ = useQuery({
    queryKey: ["dash2", "cands"],
    queryFn: async () => {
      const { data, error } = await readAllRows("candidates", "id,full_name,employee_code,role_key,designation_id", (q) => q.in("status",["approved","active"]));
      if (error) throw error;
      return (data as unknown as Cand[]) ?? [];
    },
  });
  const desigQ = useQuery({
    queryKey: ["dash2", "desig"],
    queryFn: async () => {
      const { data, error } = await readAllRows("designations", "id,name");
      if (error) throw error;
      return (data as unknown as Designation[]) ?? [];
    },
  });
  const branchesQ = useQuery({
    queryKey: ["dash2", "branches"],
    queryFn: async () => {
      const { data, error } = await readAllRows("branches", "id,name,code");
      if (error) throw error;
      return (data as unknown as Branch[]) ?? [];
    },
  });
  const grnQ = useQuery({
    queryKey: ["dash2", "grns"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_goods_receipts", "id,receipt_date,po_id,vendor_id,status,branch_id,created_at");
      if (error) throw error;
      return (data as unknown as GRN[]) ?? [];
    },
  });
  const whsQ = useQuery({
    queryKey: ["dash2", "whs"],
    enabled: !scope.isLoading && !scope.isScoped,
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_warehouses", "id,name,warehouse_code,is_default,enabled,created_at");
      if (error) throw error;
      return (data as unknown as { id: string; name: string; warehouse_code: string; is_default?: boolean; enabled?: boolean; created_at?: string }[]) ?? [];
    },
  });
  const transfersQ = useQuery({
    queryKey: ["dash2", "transfers"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_transfers", "id,status,source_type,source_id,destination_type,destination_id,created_at");
      if (error) throw error;
      return (data as unknown as ScopedMovement[]) ?? [];
    },
  });
  const transferLinesQ = useQuery({
    queryKey: ["dash2", "transfer-lines"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_transfer_lines", "transfer_id,item_id,size_value,dispatched_qty,received_qty");
      if (error) throw error;
      return (
        (data as unknown as {
          transfer_id: string;
          item_id: string;
          size_value: string;
          dispatched_qty: number;
          received_qty: number;
        }[]) ?? []
      );
    },
  });
  const issuancesQ = useQuery({
    queryKey: ["dash2", "issuances"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_issuances", "id,status,source_type,source_id,destination_type,destination_id,created_at");
      if (error) throw error;
      return (data as unknown as ScopedMovement[]) ?? [];
    },
  });
  const demandsQ = useQuery({
    queryKey: ["dash2", "requests"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_requests", "id,status,holder_type,holder_id,requester_type,requester_id,created_at", (q) => q.in("status", ["open", "on_the_way"]));
      if (error) throw error;
      return (data as unknown as Demand[]) ?? [];
    },
  });
  const capsQ = useQuery({
    queryKey: ["dash2", "caps"],
    queryFn: async () => {
      const { data, error } = await readAllRows("inv_caps", "scope_type,scope_id,min_value,max_value");
      if (error) throw error;
      return (
        (data as unknown as {
          scope_type: "branch" | "field_officer";
          scope_id: string | null;
          min_value: number;
          max_value: number;
        }[]) ?? []
      );
    },
  });

  const itemsRaw = itemsQ.data ?? [];
  const cats = catsQ.data ?? [];
  const sizes = sizesQ.data ?? [];
  const balancesRaw = balancesQ.data ?? [];
  const vendorsRaw = vendorsQ.data ?? [];
  const poMoney = useMemo(() => new Map((poMoneyQ.data ?? []).map((m) => [m.po_id, Number(m.grand_total || 0)])), [poMoneyQ.data]);
  const posRaw: PO[] = useMemo(() => (poQ.data ?? []).map((p) => ({ ...p, grand_total: poMoney.get(p.id) ?? 0 })), [poQ.data, poMoney]);
  const costMap = useMemo(() => new Map((itemCostsQ.data ?? []).map((c) => [c.item_id, Number(c.standard_cost || 0)])), [itemCostsQ.data]);
  /** Purchase cost per piece (0 without the See costs grant — money is then hidden). */
  const costOf = (itemId: string) => costMap.get(itemId) ?? 0;
  const cands = candsQ.data ?? [];
  const desigs = desigQ.data ?? [];
  const branchesRaw = branchesQ.data ?? [];
  const grnsRaw = grnQ.data ?? [];

  const whsRaw = whsQ.data ?? [];
  const transfersRaw = transfersQ.data ?? [];
  const issuancesRaw = issuancesQ.data ?? [];
  const demandsRaw = demandsQ.data ?? [];
  const canUseScopedData = !scope.isScoped || (!!scope.branchId && !scopeAssignmentsQ.isLoading);

  // ===== Branch-scope hard-filter =====
  // When the user is locked to a single branch, strip everything that does
  // not belong to that branch (or its mapped field officers).
  const items = itemsRaw;
  const balances = useMemo(() => {
    if (!scope.isScoped || !scope.branchId) return balancesRaw;
    return balancesRaw.filter(
      (b) =>
        (b.location_type === "branch" && b.location_id === scope.branchId) ||
        ((b.location_type === "field_officer" || b.location_type === "guard") &&
          allowedFoIds.has(b.location_id)),
    );
  }, [balancesRaw, scope.isScoped, scope.branchId, allowedFoIds]);
  const vendors = scope.isScoped ? [] : vendorsRaw;
  const pos = scope.isScoped ? [] : posRaw;
  const grns = useMemo(() => {
    if (!scope.isScoped || !scope.branchId) return grnsRaw;
    return grnsRaw.filter((g) => g.branch_id === scope.branchId);
  }, [grnsRaw, scope.isScoped, scope.branchId]);
  const whs = scope.isScoped ? [] : whsRaw;
  const branches = useMemo(
    () =>
      scope.isScoped && scope.branchId
        ? branchesRaw.filter((b) => b.id === scope.branchId)
        : branchesRaw,
    [branchesRaw, scope.isScoped, scope.branchId],
  );
  const transfers = useMemo(() => {
    if (!scope.isScoped || !scope.branchId) return transfersRaw;
    if (!canUseScopedData) return [];
    return transfersRaw.filter(
      (t) =>
        (t.source_type === "branch" && t.source_id === scope.branchId) ||
        (t.destination_type === "branch" && t.destination_id === scope.branchId) ||
        ((t.source_type === "field_officer" || t.source_type === "guard") &&
          allowedFoIds.has(t.source_id)) ||
        ((t.destination_type === "field_officer" || t.destination_type === "guard") &&
          allowedFoIds.has(t.destination_id)),
    );
  }, [transfersRaw, scope.isScoped, scope.branchId, canUseScopedData, allowedFoIds]);
  const issuances = useMemo(() => {
    if (!scope.isScoped || !scope.branchId) return issuancesRaw;
    if (!canUseScopedData) return [];
    return issuancesRaw.filter(
      (i) =>
        (i.source_type === "branch" && i.source_id === scope.branchId) ||
        (i.destination_type === "branch" && i.destination_id === scope.branchId) ||
        ((i.source_type === "field_officer" || i.source_type === "guard") &&
          allowedFoIds.has(i.source_id)) ||
        ((i.destination_type === "field_officer" || i.destination_type === "guard") &&
          allowedFoIds.has(i.destination_id)),
    );
  }, [issuancesRaw, scope.isScoped, scope.branchId, canUseScopedData, allowedFoIds]);
  const demands = useMemo(() => {
    if (!scope.isScoped || !scope.branchId) return demandsRaw;
    if (!canUseScopedData) return [];
    return demandsRaw.filter(
      (d) =>
        (d.holder_type === "branch" && d.holder_id === scope.branchId) ||
        (d.requester_type === "branch" && d.requester_id === scope.branchId) ||
        (d.holder_type === "field_officer" && allowedFoIds.has(d.holder_id)) ||
        (d.requester_type === "field_officer" && allowedFoIds.has(d.requester_id)),
    );
  }, [demandsRaw, scope.isScoped, scope.branchId, canUseScopedData, allowedFoIds]);

  const { canSub } = useCurrentPermissions();

  const totalStockQty = useMemo(
    () => balances.reduce((s, b) => s + Math.max(0, Number(b.qty || 0)), 0),
    [balances],
  );

  const poSplit = useMemo(() => {
    const open = pos.filter((p) => OPEN_PO.includes(p.status)).length;
    const closed = pos.filter((p) => ["received", "closed"].includes(p.status)).length;
    return { total: pos.length, open, closed };
  }, [pos]);
  const grnSplit = useMemo(() => {
    const received = grns.filter((g) => g.status === "received" || g.status === "draft").length;
    const posted = grns.filter((g) => g.status === "posted").length;
    return { total: grns.length, received, posted };
  }, [grns]);
  const transferSplit = useMemo(() => {
    const inTransit = transfers.filter((t) =>
      ["in_transit", "dispatched"].includes(t.status),
    ).length;
    const ack = transfers.filter((t) => ["completed", "received"].includes(t.status)).length;
    return { total: transfers.length, inTransit, ack };
  }, [transfers]);
  const issuanceSplit = useMemo(() => {
    const issued = issuances.filter((i) => i.status === "issued").length;
    const ack = issuances.filter((i) => i.status === "completed").length;
    return { total: issuances.length, issued, ack };
  }, [issuances]);

  // ====== Live Notifications / Pending Actions ======
  // SLA in days — anything older than this counts as "delayed".
  const SLA_DAYS = 3;
  const now = Date.now();
  const ageDays = (iso: string | null | undefined) =>
    iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86400000)) : 0;
  const ageBreakdown = <T extends { created_at: string }>(rows: T[]) => {
    let breached = 0;
    let oldest = 0;
    for (const r of rows) {
      const a = ageDays(r.created_at);
      if (a > SLA_DAYS) breached += 1;
      if (a > oldest) oldest = a;
    }
    return { breached, oldest };
  };
  const notifications = useMemo(() => {
    const openPOsAll = pos.filter((p) => OPEN_PO.includes(p.status));
    const pendingDemands = demands.filter((d) => d.status === "open" || d.status === "on_the_way");
    const pendingGRNs = grns.filter((g) => g.status === "received" || g.status === "draft");
    const inTransit = transfers.filter((t) => ["in_transit", "dispatched"].includes(t.status));
    const pendingAck = issuances.filter((i) => i.status === "issued");
    return [
      {
        key: "demands",
        label: "Requests waiting",
        hint: "Asked, not yet filled",
        to: "/admin/inventory/demands",
        icon: ClipboardList,
        accent: "text-accent",
        count: pendingDemands.length,
        ...ageBreakdown(pendingDemands),
      },
      ...(!scope.isScoped
        ? [
            {
              key: "pos",
              label: "Open purchase orders",
              hint: "Not fully delivered",
              to: "/admin/inventory/purchase-orders",
              icon: FileText,
              accent: "text-accent",
              count: openPOsAll.length,
              ...ageBreakdown(openPOsAll),
            },
          ]
        : []),
      {
        key: "grns",
        label: "Deliveries not finished",
        hint: "Received but not posted",
        to: "/admin/inventory/goods-receipts",
        icon: ClipboardCheck,
        accent: "text-accent",
        count: pendingGRNs.length,
        ...ageBreakdown(pendingGRNs),
      },
      {
        key: "transfers",
        label: "On the way",
        hint: "Sent, not yet received",
        to: "/admin/inventory/transfers",
        icon: Truck,
        accent: "text-accent",
        count: inTransit.length,
        ...ageBreakdown(inTransit),
      },
      {
        key: "issuances",
        label: "Waiting for guard's code",
        hint: "Given, guard has not confirmed",
        to: "/admin/inventory/issuances",
        icon: UserPlus,
        accent: "text-accent",
        count: pendingAck.length,
        ...ageBreakdown(pendingAck),
      },
    ];
  }, [pos, demands, grns, transfers, issuances, scope.isScoped]);
  const totalPending = notifications.reduce((s, n) => s + n.count, 0);
  const totalBreached = notifications.reduce((s, n) => s + n.breached, 0);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const candMap = useMemo(() => new Map(cands.map((c) => [c.id, c])), [cands]);
  const desigMap = useMemo(() => new Map(desigs.map((d) => [d.id, d])), [desigs]);
  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const catMap = useMemo(() => new Map(cats.map((c) => [c.id, c.name])), [cats]);

  // Items respecting category filter
  const itemPasses = (id: string) => {
    if (categoryFilter === "all") return true;
    return itemMap.get(id)?.category_id === categoryFilter;
  };
  const balPasses = (b: Balance) => {
    if (!itemPasses(b.item_id)) return false;
    if (warehouseFilter === "all") return true;
    if (warehouseFilter.startsWith("branch:")) {
      return b.location_type === "branch" && b.location_id === warehouseFilter.slice(7);
    }
    return b.location_type === "warehouse" && b.location_id === warehouseFilter;
  };

  // In-transit transfers (dispatched but not yet received) still belong to
  // the organisation — count them toward stock value so the KPI matches
  // what the warehouse actually shipped.
  const transferLines = transferLinesQ.data ?? [];
  const inTransitTransferIds = useMemo(
    () =>
      new Set(
        transfers.filter((t) => ["in_transit", "dispatched"].includes(t.status)).map((t) => t.id),
      ),
    [transfers],
  );
  const transferById = useMemo(() => new Map(transfers.map((t) => [t.id, t])), [transfers]);
  const transferLinePasses = (l: { transfer_id: string; item_id: string }) => {
    if (!itemPasses(l.item_id)) return false;
    if (warehouseFilter === "all") return true;
    const t = transferById.get(l.transfer_id);
    if (!t) return false;
    if (warehouseFilter.startsWith("branch:")) {
      const id = warehouseFilter.slice(7);
      return (
        (t.source_type === "branch" && t.source_id === id) ||
        (t.destination_type === "branch" && t.destination_id === id)
      );
    }
    return (
      (t.source_type === "warehouse" && t.source_id === warehouseFilter) ||
      (t.destination_type === "warehouse" && t.destination_id === warehouseFilter)
    );
  };

  // ===== KPIs =====
  const stockValue = useMemo(() => {
    let v = 0;
    for (const b of balances) {
      if (!balPasses(b)) continue;
      const it = itemMap.get(b.item_id);
      if (!it) continue;
      v += Number(b.qty) * costOf(it.id);
    }
    for (const l of transferLines) {
      if (!inTransitTransferIds.has(l.transfer_id)) continue;
      if (!transferLinePasses(l)) continue;
      const it = itemMap.get(l.item_id);
      if (!it) continue;
      const outstanding = Math.max(0, Number(l.dispatched_qty || 0) - Number(l.received_qty || 0));
      v += outstanding * costOf(it.id);
    }
    return v;
  }, [
    balances,
    itemMap,
    costMap,
    categoryFilter,
    warehouseFilter,
    transferLines,
    inTransitTransferIds,
    transferById,
  ]);

  // ===== Inventory Caps =====
  const caps = capsQ.data ?? [];
  const capLookup = useMemo(() => {
    const branchDefault = caps.find((c) => c.scope_type === "branch" && !c.scope_id) ?? null;
    const foDefault = caps.find((c) => c.scope_type === "field_officer" && !c.scope_id) ?? null;
    const overrides = new Map<string, { min_value: number; max_value: number }>();
    for (const c of caps) if (c.scope_id) overrides.set(`${c.scope_type}:${c.scope_id}`, c);
    return { branchDefault, foDefault, overrides };
  }, [caps]);
  const getCap = (kind: "branch" | "field_officer", id: string) => {
    const ov = capLookup.overrides.get(`${kind}:${id}`);
    const def = kind === "branch" ? capLookup.branchDefault : capLookup.foDefault;
    return { min: ov?.min_value ?? def?.min_value ?? 0, max: ov?.max_value ?? def?.max_value ?? 0 };
  };
  // Value at a specific location, at the internal issue price (matches the Caps page and the daily cap alerts).
  const locValue = (locType: "branch" | "field_officer" | "guard", locId: string) => {
    let v = 0;
    for (const b of balancesRaw) {
      if (b.location_type !== locType || b.location_id !== locId) continue;
      const it = itemMap.get(b.item_id);
      if (!it) continue;
      v += Math.max(0, Number(b.qty)) * Number(it.standard_issue_price || 0);
    }
    return v;
  };
  // Branch-limited user's cap (field officers use their own field dashboard).
  const myCap = useMemo(() => {
    if (scope.isScoped && scope.branchId) {
      const { min, max } = getCap("branch", scope.branchId);
      return { kind: "branch" as const, max, min, used: locValue("branch", scope.branchId) };
    }
    return null;
  }, [
    scope.isScoped,
    scope.branchId,
    caps,
    balancesRaw,
    itemMap,
  ]);

  // For admin (non-scoped) — find branches/FOs at or beyond min threshold
  const capAlerts = useMemo(() => {
    if (scope.isScoped)
      return [] as {
        kind: "branch" | "field_officer";
        id: string;
        name: string;
        used: number;
        min: number;
        max: number;
        status: "amber" | "red";
      }[];
    const rows: {
      kind: "branch" | "field_officer";
      id: string;
      name: string;
      used: number;
      min: number;
      max: number;
      status: "amber" | "red";
    }[] = [];
    for (const b of branchesRaw) {
      const { min, max } = getCap("branch", b.id);
      if (max <= 0 && min <= 0) continue;
      const used = locValue("branch", b.id);
      const status: "amber" | "red" | null =
        max > 0 && used >= max ? "red" : min > 0 && used >= min ? "amber" : null;
      if (status)
        rows.push({
          kind: "branch",
          id: b.id,
          name: b.code ? `${b.code} – ${b.name}` : b.name,
          used,
          min,
          max,
          status,
        });
    }
    // Officers holding stock (holder type comes from the stock place, not a role name).
    const officerIds = new Set(balancesRaw.filter((b) => b.location_type === "field_officer" && Number(b.qty) > 0).map((b) => b.location_id));
    for (const id of officerIds) {
      const c = candMap.get(id) ?? { id, full_name: "Field officer", employee_code: "" };
      const { min, max } = getCap("field_officer", c.id);
      if (max <= 0 && min <= 0) continue;
      const used = locValue("field_officer", c.id);
      const status: "amber" | "red" | null =
        max > 0 && used >= max ? "red" : min > 0 && used >= min ? "amber" : null;
      if (status)
        rows.push({
          kind: "field_officer",
          id: c.id,
          name: `${c.full_name}${c.employee_code ? ` · ${c.employee_code}` : ""}`,
          used,
          min,
          max,
          status,
        });
    }
    return rows.sort((a, b) =>
      a.status === b.status ? b.used - a.used : a.status === "red" ? -1 : 1,
    );
  }, [scope.isScoped, branchesRaw, cands, caps, balancesRaw, itemMap]);

  const inPeriod = (d: string | Date) => {
    const x = new Date(d);
    return x >= w.from && x <= w.to;
  };
  const inPrevPeriod = (d: string | Date) => {
    const x = new Date(d);
    return x >= w.prevFrom && x <= w.prevTo;
  };

  const spendCur = useMemo(
    () =>
      pos.filter((p) => inPeriod(p.po_date)).reduce((s, p) => s + Number(p.grand_total || 0), 0),
    [pos, w],
  );
  const spendPrev = useMemo(
    () =>
      pos
        .filter((p) => inPrevPeriod(p.po_date))
        .reduce((s, p) => s + Number(p.grand_total || 0), 0),
    [pos, w],
  );
  const posInPeriod = useMemo(() => pos.filter((p) => inPeriod(p.po_date)).length, [pos, w]);
  const posPrev = useMemo(() => pos.filter((p) => inPrevPeriod(p.po_date)).length, [pos, w]);
  const grnsInPeriod = useMemo(
    () => grns.filter((g) => inPeriod(g.receipt_date)).length,
    [grns, w],
  );
  const grnsPrev = useMemo(
    () => grns.filter((g) => inPrevPeriod(g.receipt_date)).length,
    [grns, w],
  );
  const openPOs = pos.filter((p) => OPEN_PO.includes(p.status)).length;

  // Low stock — the same rule as the server (inv_low_stock_rows: daily alerts and the
  // Command Center's "Low stock at HQ"): one place — the chosen warehouse/branch, else HQ —
  // every enabled size with a reorder level (the size's own, else the item default),
  // sizes with no stock record yet included. One rule, so the two counts always agree.
  const hqId = useMemo(
    () =>
      [...whsRaw]
        .filter((w) => w.is_default && w.enabled !== false)
        .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))[0]?.id ?? "",
    [whsRaw],
  );
  const lowStock = useMemo(() => {
    let lt = "warehouse";
    let lid = hqId;
    if (warehouseFilter.startsWith("branch:")) {
      lt = "branch";
      lid = warehouseFilter.slice(7);
    } else if (warehouseFilter !== "all") lid = warehouseFilter;
    if (!lid) return [];
    const qtyAt = new Map<string, number>();
    for (const b of balances) {
      if (b.location_type !== lt || b.location_id !== lid) continue;
      const key = `${b.item_id}|${b.size_value}`;
      qtyAt.set(key, (qtyAt.get(key) ?? 0) + Number(b.qty ?? 0));
    }
    const sizesByItem = new Map<string, ItemSize[]>();
    for (const sz of sizes) {
      if (sz.enabled === false) continue;
      const list = sizesByItem.get(sz.item_id) ?? [];
      list.push(sz);
      sizesByItem.set(sz.item_id, list);
    }
    const rows: { item: Item; size_value: string; qty: number; reorder: number }[] = [];
    for (const item of items) {
      if (item.enabled === false || !itemPasses(item.id)) continue;
      const itemDefault = Number(item.default_reorder_level) || 0;
      const own = sizesByItem.get(item.id) ?? [];
      const lines = own.length
        ? own.map((sz) => ({ size: sz.size_value ?? "", reorder: Number(sz.reorder_level) > 0 ? Number(sz.reorder_level) : itemDefault }))
        : item.is_sized
          ? []
          : [{ size: "", reorder: itemDefault }];
      for (const l of lines) {
        const qty = qtyAt.get(`${item.id}|${l.size}`) ?? 0;
        if (l.reorder > 0 && qty <= l.reorder) rows.push({ item, size_value: l.size, qty, reorder: l.reorder });
      }
    }
    return rows.sort((a, b) => a.qty / Math.max(1, a.reorder) - b.qty / Math.max(1, b.reorder));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balances, sizes, items, hqId, categoryFilter, warehouseFilter]);

  // Stock health (dashboard dial): reorder-tracked warehouse + branch lines, grouped exactly
  // like lowStock above; healthy = above its reorder level.
  const stockTracked = useMemo(() => {
    const grouped = new Map<string, number>();
    for (const b of balances) {
      if (!balPasses(b)) continue;
      if (b.location_type !== "warehouse" && b.location_type !== "branch") continue;
      const key = `${b.item_id}|${b.size_value}`;
      grouped.set(key, (grouped.get(key) ?? 0) + Number(b.qty ?? 0));
    }
    const sizeMap = new Map(sizes.map((s) => [`${s.item_id}|${s.size_value}`, s.reorder_level]));
    let tracked = 0;
    for (const [key] of grouped) {
      const item = itemMap.get(key.split("|")[0]);
      if (!item) continue;
      const reorder = sizeMap.get(key) ?? item.default_reorder_level;
      if (reorder > 0) tracked += 1;
    }
    return tracked;
  }, [balances, sizes, itemMap, categoryFilter, warehouseFilter]);
  const healthyLines = Math.max(0, stockTracked - lowStock.length);
  const criticalLines = lowStock.filter((r) => r.qty / Math.max(1, r.reorder) < 0.25).length;



  // Spend over time (chart)
  const spendSeries = useMemo(() => {
    const buckets = new Map<string, { date: string; spend: number; orders: number }>();
    const days = Math.max(1, Math.ceil((w.to.getTime() - w.from.getTime()) / 86400000) + 1);
    for (let i = 0; i < days; i++) {
      const d = new Date(w.from);
      d.setDate(w.from.getDate() + i);
      // Local calendar day (toISOString() would shift IST midnight to the previous day).
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      buckets.set(k, { date: k, spend: 0, orders: 0 });
    }
    for (const p of pos) {
      if (!inPeriod(p.po_date)) continue;
      const k = String(p.po_date).slice(0, 10);
      const cur = buckets.get(k);
      if (cur) {
        cur.spend += Number(p.grand_total || 0);
        cur.orders += 1;
      }
    }
    return Array.from(buckets.values());
  }, [pos, w]);


  // Category split
  const catSplit = useMemo(() => {
    const tally = new Map<string, number>();
    for (const b of balances) {
      if (!balPasses(b)) continue;
      const it = itemMap.get(b.item_id);
      if (!it) continue;
      const cName = (it.category_id && catMap.get(it.category_id)) || "Uncategorised";
      // Value at purchase cost for cost viewers; pieces for everyone else.
      tally.set(cName, (tally.get(cName) ?? 0) + Number(b.qty) * (canCosts ? costOf(it.id) : 1));
    }
    return Array.from(tally.entries()).map(([name, value]) => ({ name, value }));
  }, [balances, itemMap, catMap, categoryFilter, warehouseFilter, canCosts, costMap]);

  // Holdings — per location, with item breakdown
  type HoldingLine = {
    item_id: string;
    item_name: string;
    item_code: string;
    size_value: string;
    qty: number;
    value: number;
  };
  type HoldingEntry = { id: string; qty: number; value: number; lines: HoldingLine[] };
  const buildHoldings = (locType: string): HoldingEntry[] => {
    const byLoc = new Map<string, Map<string, HoldingLine>>();
    for (const b of balances) {
      if (b.location_type !== locType) continue;
      if (!itemPasses(b.item_id)) continue;
      if (Number(b.qty) <= 0) continue;
      const it = itemMap.get(b.item_id);
      if (!it) continue;
      const key = `${b.item_id}|${b.size_value}`;
      const m = byLoc.get(b.location_id) ?? new Map<string, HoldingLine>();
      const cur = m.get(key) ?? {
        item_id: b.item_id,
        item_name: it.name,
        item_code: it.item_code,
        size_value: b.size_value,
        qty: 0,
        value: 0,
      };
      cur.qty += Number(b.qty);
      cur.value += Number(b.qty) * costOf(b.item_id);
      m.set(key, cur);
      byLoc.set(b.location_id, m);
    }
    return Array.from(byLoc.entries())
      .map(([id, m]) => {
        const lines = Array.from(m.values()).sort((a, b) => b.qty - a.qty);
        return {
          id,
          qty: lines.reduce((s, l) => s + l.qty, 0),
          value: lines.reduce((s, l) => s + l.value, 0),
          lines,
        };
      })
      .sort((a, b) => b.qty - a.qty);
  };
  const guardHoldings = useMemo(
    () => buildHoldings("guard"),
    [balances, itemMap, costMap, categoryFilter, warehouseFilter],
  );
  const foHoldings = useMemo(
    () => buildHoldings("field_officer"),
    [balances, itemMap, costMap, categoryFilter, warehouseFilter],
  );
  const branchHoldings = useMemo(
    () => buildHoldings("branch"),
    [balances, itemMap, costMap, categoryFilter, warehouseFilter],
  );


  const filter = (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());
  const branchDashboardLoading = scope.isLoading || (scope.isScoped && scopeAssignmentsQ.isLoading);

  return (
    <div data-mobile-dashboard className="space-y-3 sm:space-y-4">
      <ScopeBanner />
      {branchDashboardLoading ? (
        <div className="flex min-h-[32vh] items-center justify-center rounded-[var(--r-card)] bg-card text-sm text-muted-foreground">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-foreground/20 border-t-foreground/70" />
        </div>
      ) : (
        <>
          <TodayStrip card={todayQ.data ?? null} loading={todayQ.isLoading} />

          {/* Filter row: search, location, category, period (one scrollable pill row) */}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className="h-10 w-full rounded-full sm:w-[220px]"
            />
            {scope.isScoped ? (
              <div className="flex h-10 min-w-0 max-w-full items-center truncate rounded-full bg-secondary px-4 text-[13px] text-muted-foreground">
                <span className="truncate">
                  Branch: {scope.branchLabel || branches[0]?.name || "Assigned branch"}
                </span>
              </div>
            ) : (
              <Select value={warehouseFilter} onValueChange={setWarehouseFilter}>
                <SelectTrigger className="h-10 min-w-0 flex-1 sm:w-[260px] sm:flex-none [&>span]:truncate">
                  <SelectValue placeholder="Warehouse / Branch" />
                </SelectTrigger>
                <SelectContent className="max-h-[320px]">
                  <SelectItem value="all">
                    All warehouses and branches ({whs.length + branches.length})
                  </SelectItem>
                  {whs.length > 0 && (
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Warehouses
                    </div>
                  )}
                  {whs.map((wh) => (
                    <SelectItem key={wh.id} value={wh.id}>
                      {wh.name}
                    </SelectItem>
                  ))}
                  {branches.length > 0 && (
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Branches
                    </div>
                  )}
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={`branch:${b.id}`}>
                      {b.name}
                      {b.code ? ` (${b.code})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="h-10 min-w-0 flex-1 sm:w-[180px] sm:flex-none [&>span]:truncate">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {cats.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              {range === "custom" && (
                <>
                  <Input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-full sm:w-[150px] sm:flex-none"
                  />
                  <Input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-full sm:w-[150px] sm:flex-none"
                  />
                </>
              )}
              <div
                className="scrollbar-hide flex w-full min-w-0 gap-1 overflow-x-auto rounded-full bg-secondary p-1 sm:w-auto"
                role="tablist"
                aria-label="Period"
              >
                {(Object.keys(RANGE_LABEL) as Range[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={range === r}
                    data-no-pill
                    onClick={() => setRange(r)}
                    className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] transition-colors ${range === r ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {RANGE_LABEL[r]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {(() => {
            const loadingStock = balancesQ.isLoading || itemsQ.isLoading;
            const capHero = scope.isScoped && myCap && myCap.max > 0;
            const capPct = myCap && myCap.max > 0 ? Math.round((myCap.used / myCap.max) * 100) : 0;
            const heroCard = capHero && myCap ? (
              <HeroGaugeCard
                title="Branch stock against cap"
                subtitle={`${capPct}% of cap${myCap.used >= myCap.max ? " · CAP REACHED" : myCap.min > 0 && myCap.used >= myCap.min ? " · nearing cap" : ""}`}
                value={myCap.used}
                max={myCap.max}
                tone="auto"
                invert
                gaugeLabel="Cap used"
                caption={`${inr(myCap.used)} of ${inr(myCap.max)}`}
                loading={loadingStock}
                to="/admin/inventory/stock"
                facts={[
                  { label: "Pending actions", value: totalPending.toLocaleString("en-IN"), tone: totalPending > 0 ? "warn" : undefined },
                  { label: `Past ${SLA_DAYS}-day SLA`, value: totalBreached.toLocaleString("en-IN"), tone: totalBreached > 0 ? "bad" : "good" },
                  { label: "Low stock lines", value: lowStock.length.toLocaleString("en-IN"), tone: lowStock.length > 0 ? "bad" : undefined, to: "/admin/inventory/stock" },
                  canCosts ? { label: "Stock value", value: inr(stockValue) } : { label: "Damaged pieces", value: (todayQ.data?.damaged_pieces ?? 0).toLocaleString("en-IN") },
                ]}
              />
            ) : (
              <HeroGaugeCard
                title="Stock health"
                subtitle={
                  stockTracked > 0
                    ? "Warehouse + branch lines above their reorder level"
                    : "Set reorder levels on items to track stock health"
                }
                value={healthyLines}
                max={Math.max(1, stockTracked)}
                tone="auto"
                gaugeLabel="Above reorder"
                display={stockTracked === 0 ? "—" : undefined}
                caption={`${healthyLines.toLocaleString("en-IN")} of ${stockTracked.toLocaleString("en-IN")} lines`}
                loading={loadingStock}
                to="/admin/inventory/stock"
                facts={[
                  { label: "Low stock lines", value: lowStock.length.toLocaleString("en-IN"), tone: lowStock.length > 0 ? "bad" : "good", to: "/admin/inventory/stock" },
                  { label: "Critical (<25% of reorder)", value: criticalLines.toLocaleString("en-IN"), tone: criticalLines > 0 ? "bad" : undefined, to: "/admin/inventory/stock" },
                  { label: `Past ${SLA_DAYS}-day SLA`, value: totalBreached.toLocaleString("en-IN"), tone: totalBreached > 0 ? "bad" : "good" },
                  scope.isScoped
                    ? { label: "Held (at issue price)", value: inr(myCap ? myCap.used : 0) }
                    : { label: "Open POs", value: openPOs.toLocaleString("en-IN"), to: "/admin/inventory/purchase-orders" },
                ]}
              />
            );
            const pendingRing =
              totalPending > 0
                ? { value: totalPending - totalBreached, max: totalPending, tone: "auto" as const, label: "Within SLA" }
                : undefined;
            return scope.isScoped ? (
              <HeroBento hero={heroCard}>
                <KpiTile
                  tone="ink"
                  label="Branch Stock"
                  sub="In branch holding"
                  value={branchHoldings.reduce((s, r) => s + r.qty, 0).toLocaleString("en-IN")}
                  to="/admin/inventory/stock"
                />
                <KpiTile
                  tone="brand"
                  label="Field Officer Stock"
                  sub="Mapped to your branch"
                  value={foHoldings.reduce((s, r) => s + r.qty, 0).toLocaleString("en-IN")}
                  to="/admin/inventory/stock"
                />
                <KpiTile
                  label="Guard Stock"
                  sub="Under your branch chain"
                  value={guardHoldings.reduce((s, r) => s + r.qty, 0).toLocaleString("en-IN")}
                  to="/admin/inventory/stock"
                />
                <KpiTile
                  tone={totalBreached > 0 ? "bad" : "plain"}
                  label="Pending actions"
                  sub={totalBreached > 0 ? `${totalBreached} past ${SLA_DAYS}-day SLA` : "Across the inventory pipeline"}
                  value={totalPending.toLocaleString("en-IN")}
                  ring={pendingRing}
                />
              </HeroBento>
            ) : (
              <HeroBento hero={heroCard}>
                {canCosts ? (
                  <KpiTile
                    tone="ink"
                    label="Stock value"
                    sub="On hand + on the way, at purchase cost"
                    value={inr(stockValue)}
                  />
                ) : (
                  <KpiTile
                    tone="ink"
                    label="Pieces in stock"
                    sub="HQ, branches and field officers"
                    value={(todayQ.data?.stock_pieces ?? totalStockQty).toLocaleString("en-IN")}
                    to="/admin/inventory/stock"
                  />
                )}
                <KpiTile
                  tone="brand"
                  label="Pending actions"
                  sub={totalBreached > 0 ? `${totalBreached} past ${SLA_DAYS}-day SLA` : "Across the inventory pipeline"}
                  value={totalPending.toLocaleString("en-IN")}
                  ring={pendingRing}
                />
                {canCosts ? (
                  <KpiTile
                    label={`PO spend · ${RANGE_LABEL[range].toLowerCase()}`}
                    sub={`${posInPeriod} POs · prev ${inr(spendPrev)}`}
                    value={inr(spendCur)}
                    to="/admin/inventory/purchase-orders"
                  />
                ) : (
                  <KpiTile
                    label={`Purchase orders · ${RANGE_LABEL[range].toLowerCase()}`}
                    sub={`${openPOs} still open`}
                    value={posInPeriod.toLocaleString("en-IN")}
                    to="/admin/inventory/purchase-orders"
                  />
                )}
                {canSub("inventory", "item_master") && (
                  <KpiTile
                    label="Products"
                    sub={[
                      canSub("inventory", "vendors") ? `${vendors.length} vendors` : null,
                      canSub("inventory", "warehouses") ? `${whs.length} warehouses` : null,
                      canSub("inventory", "stock_report") ? `${branches.length} branches` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    value={items.length.toLocaleString("en-IN")}
                    to="/admin/inventory/items"
                  />
                )}
              </HeroBento>
            );
          })()}

          {/* Signature: stock as pill columns by category, then PO spend waves (or who holds the stock) */}
          {(() => {
            const catRows = catSplit
              .filter((c) => c.value > 0)
              .sort((a, b) => b.value - a.value)
              .slice(0, 7)
              .map((c) => ({ label: c.name, value: c.value, display: canCosts ? inr(c.value) : c.value.toLocaleString("en-IN") }));
            const holdRows = [
              { label: "Branches", value: branchHoldings.reduce((t, r) => t + r.qty, 0) },
              { label: "Field officers", value: foHoldings.reduce((t, r) => t + r.qty, 0) },
              { label: "Guards", value: guardHoldings.reduce((t, r) => t + r.qty, 0) },
            ];
            const periodSpend = spendSeries.reduce((t, d) => t + d.spend, 0);
            const periodOrders = spendSeries.reduce((t, d) => t + d.orders, 0);
            return (
              <CardGrid>
                <SignatureCard
                  title="Stock by category"
                  subtitle={canCosts ? "Value on hand at purchase cost" : "Pieces on hand"}
                  icon={Boxes}
                  right={
                    <Link to="/admin/inventory/stock" className="flex items-center gap-1 text-[13px] text-accent hover:underline">
                      View stock <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  }
                  empty={
                    balancesQ.isLoading || itemsQ.isLoading
                      ? "Loading stock…"
                      : catRows.length === 0
                        ? "No stock on hand for this selection."
                        : undefined
                  }
                  chart={<PillBars series={catRows} height={170} />}
                  legend={catRows}
                />
                {scope.isScoped || !canCosts ? (
                  <SignatureCard
                    title="Who holds the stock"
                    subtitle={scope.isScoped ? "Units in hand under your branch" : "Units in hand outside HQ"}
                    icon={Users}
                    empty={holdRows.every((r) => r.value === 0) ? "Nothing in hand." : undefined}
                    chart={<PillBars series={holdRows} height={170} />}
                    legend={holdRows}
                  />
                ) : (
                  <SignatureCard
                    title={`PO spend · ${RANGE_LABEL[range].toLowerCase()}`}
                    subtitle={`${periodOrders.toLocaleString("en-IN")} POs · ${inr(periodSpend)}`}
                    icon={ShoppingCart}
                    right={
                      <Link to="/admin/inventory/purchase-orders" className="flex items-center gap-1 text-[13px] text-accent hover:underline">
                        Orders <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    }
                    empty={poQ.isLoading ? "Loading orders…" : periodOrders === 0 ? "No purchase orders in this period." : undefined}
                    chart={
                      <WaveChart
                        series={spendSeries.map((d) => ({ label: d.date, value: d.spend }))}
                        className="h-[130px] sm:h-[160px]"
                      />
                    }
                    legend={[
                      { label: "Spend", value: periodSpend, display: inr(periodSpend) },
                      { label: "Orders", value: periodOrders },
                    ]}
                  />
                )}
              </CardGrid>
            );
          })()}

          {/* Lists: pending actions (SLA) beside the reorder alerts */}
          <CardGrid>
          {/* Live Notifications — pending actions across the inventory pipeline */}
          <Panel
            title="Live Notifications"
            subtitle={
              totalPending === 0 ? (
                "All caught up — nothing pending."
              ) : (
                <>
                  {totalPending} pending action{totalPending !== 1 ? "s" : ""}
                  {totalBreached > 0 && (
                    <>
                      {" · "}
                      <span className="font-medium text-destructive">
                        {totalBreached} past SLA ({SLA_DAYS}d)
                      </span>
                    </>
                  )}
                  {" · "}SLA {SLA_DAYS} days
                </>
              )
            }
            right={
              scope.isScoped ? (
                <Button asChild size="sm" className="h-9 shrink-0 rounded-full px-3 text-[13px]">
                  <Link to="/admin/inventory/demands">
                    <Zap className="h-3.5 w-3.5" />
                    Ask for stock
                  </Link>
                </Button>
              ) : (
                <Button asChild size="sm" className="h-9 shrink-0 rounded-full px-3 text-[13px]">
                  <Link to="/admin/inventory/purchase-orders" search={{ new: "1" } as never}>
                    <Zap className="h-3.5 w-3.5" />
                    <span className="sm:hidden">New PO</span>
                    <span className="hidden sm:inline">Raise Purchase Order</span>
                  </Link>
                </Button>
              )
            }
          >
            <div className="overflow-hidden rounded-[var(--r-inner)] border border-border">
              {notifications.map(({ key, ...n }) => (
                <NotifTile key={key} {...n} sla={SLA_DAYS} />
              ))}
            </div>
          </Panel>
            {!scope.isScoped && (
            <Panel
              title="Low Stock Alerts"
              subtitle="Warehouse + branch combined"
              right={
                <Link
                  to="/admin/inventory/stock"
                  className="flex items-center gap-1 text-[13px] text-accent hover:underline"
                >
                  View stock <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              }
            >
              {lowStock.length === 0 ? (
                <Empty>Healthy — no items at reorder.</Empty>
              ) : (
                <DataTable head={["Item", "Size", "On Hand", "Reorder", ""]}>
                  {lowStock
                    .filter((r) => filter(r.item.name) || filter(r.item.item_code))
                    .slice(0, 12)
                    .map((r, i) => {
                      const ratio = r.qty / Math.max(1, r.reorder);
                      return (
                        <tr key={i} className="border-t border-border">
                          <td className="px-4 py-2.5" data-label="Item">
                            <RegisterNameCell name={r.item.name} secondary={r.item.item_code} />
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground" data-label="Size">
                            {r.size_value || "—"}
                          </td>
                          <td className="px-4 py-2.5 font-medium tabular-nums" data-label="On Hand">
                            {r.qty}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-muted-foreground" data-label="Reorder">
                            {r.reorder}
                          </td>
                          <td className="px-4 py-2.5" data-label="Status">
                            <Badge variant={ratio < 0.25 ? "destructive" : "secondary"}>
                              {ratio < 0.25 ? "Critical" : "Low"}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                </DataTable>
              )}
            </Panel>
            )}
          </CardGrid>

          {/* Inventory Cap Alerts — visible to non-scoped admins (super admin / inventory manager) */}
          {!scope.isScoped && capAlerts.length > 0 && (
            <Panel
              title="Inventory Cap Alerts"
              subtitle={`${capAlerts.filter((a) => a.status === "red").length} cap reached · ${capAlerts.filter((a) => a.status === "amber").length} nearing cap · valued at issue price`}
              right={
                <Link
                  to="/admin/inventory/caps"
                  className="flex items-center gap-1 text-[13px] text-accent hover:underline"
                >
                  Manage caps <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              }
            >
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {capAlerts.slice(0, 12).map((a) => {
                  const pct = a.max > 0 ? Math.min(100, Math.round((a.used / a.max) * 100)) : 0;
                  const barCls = a.status === "red" ? "bg-destructive" : "bg-warning";
                  return (
                    <div
                      key={`${a.kind}:${a.id}`}
                      className="rounded-[var(--r-inner)] border border-border p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-foreground">
                            {a.name}
                          </div>
                          <div className="text-[12px] text-muted-foreground">
                            {a.kind === "branch" ? "Branch" : "Field Officer"}
                          </div>
                        </div>
                        <Badge variant={a.status === "red" ? "destructive" : "secondary"}>
                          {a.status === "red" ? "Cap reached" : "Nearing"}
                        </Badge>
                      </div>
                      <div className="mt-2 flex items-baseline justify-between text-xs">
                        <span className="font-medium tabular-nums">
                          {inr(a.used)}{" "}
                          <span className="font-normal text-muted-foreground">/ {inr(a.max)}</span>
                        </span>
                        <span className="tabular-nums text-muted-foreground">{pct}%</span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                        <div className={`stripes h-full rounded-full ${barCls}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}

          {/* Holdings — who holds what, click for breakdown */}
          <CardGrid>
            <HoldingsCard
              title="Branch Holdings"
              icon={Building2}
              accent="text-accent"
              showValue={canCosts}
              rows={branchHoldings.map((r) => {
                const b = branchMap.get(r.id);
                return {
                  name: b ? `${b.code} · ${b.name}` : r.id.slice(0, 8),
                  meta: `${r.lines.length} line${r.lines.length !== 1 ? "s" : ""}`,
                  qty: r.qty,
                  value: r.value,
                  lines: r.lines,
                };
              })}
            />
            <HoldingsCard
              title="Field Officers"
              icon={Users}
              accent="text-accent"
              showValue={canCosts}
              rows={foHoldings.map((r) => {
                const c = candMap.get(r.id);
                return {
                  name: c?.full_name ?? r.id.slice(0, 8),
                  meta: `${c?.employee_code ?? ""} · ${desigMap.get(c?.designation_id ?? "")?.name ?? "Field Officer"}`,
                  qty: r.qty,
                  value: r.value,
                  lines: r.lines,
                };
              })}
            />
            <HoldingsCard
              title="Guards"
              icon={ShieldCheck}
              accent="text-accent"
              showValue={canCosts}
              rows={guardHoldings.map((r) => {
                const c = candMap.get(r.id);
                return {
                  name: c?.full_name ?? r.id.slice(0, 8),
                  meta: `${c?.employee_code ?? ""} · ${desigMap.get(c?.designation_id ?? "")?.name ?? "Guard"}`,
                  qty: r.qty,
                  value: r.value,
                  lines: r.lines,
                };
              })}
            />
          </CardGrid>

        </>
      )}
    </div>
  );
}

// ============= helpers =============
function delta(cur: number, prev: number) {
  if (prev === 0) return cur === 0 ? 0 : 100;
  return ((cur - prev) / prev) * 100;
}

const PIE_COLORS = [
  "hsl(var(--primary))",
  "hsl(220 70% 60%)",
  "hsl(160 70% 45%)",
  "hsl(280 70% 60%)",
  "hsl(30 90% 55%)",
  "hsl(340 75% 55%)",
];

function Kpi({
  label,
  value,
  delta,
  icon: Icon,
  tint,
  iconClass,
  hint,
  to,
}: {
  label: string;
  value: string;
  delta?: number;
  icon: React.ComponentType<{ className?: string }>;
  tint: string;
  iconClass: string;
  hint?: string;
  to?: string;
}) {
  const up = (delta ?? 0) >= 0;
  const body = (
    <div
      className={`relative overflow-hidden rounded-xl border border-border bg-gradient-to-br ${tint} p-2.5 sm:rounded-2xl sm:p-4`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs sm:tracking-wider">
            {label}
          </div>
          <TileNumber className="mt-1 whitespace-nowrap font-display text-xl font-bold sm:mt-2 sm:text-2xl">
            {value}
          </TileNumber>
          {delta !== undefined ? (
            <div
              className={`mt-1 flex items-center gap-1 text-[11px] font-medium sm:text-xs ${up ? "text-emerald-600" : "text-rose-600"}`}
            >
              {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
              {Math.abs(delta).toFixed(0)}% vs prev period
            </div>
          ) : hint ? (
            <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground sm:text-xs">
              {hint}
            </div>
          ) : null}
        </div>
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-background/60 backdrop-blur sm:h-9 sm:w-9 ${iconClass}`}
        >
          <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </div>
      </div>
    </div>
  );
  if (to)
    return (
      <Link to={to} className="block">
        {body}
      </Link>
    );
  return body;
}

function Panel({
  title,
  subtitle,
  right,
  children,
  className = "",
}: {
  title: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`flex h-full min-w-0 flex-col rounded-[var(--r-card)] bg-card p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[15px] font-medium leading-tight text-foreground sm:text-base">{title}</h2>
          {subtitle && <p className="mt-1 text-[13px] text-muted-foreground">{subtitle}</p>}
        </div>
        {right}
      </div>
      <div className="flex min-w-0 flex-1 flex-col [&:has([data-empty])>[data-card-fill]]:hidden">
        {children}
        <CardFill />
      </div>
    </section>
  );
}

type HoldingRow = {
  name: string;
  meta: string;
  qty: number;
  value: number;
  lines: {
    item_id: string;
    item_name: string;
    item_code: string;
    size_value: string;
    qty: number;
    value: number;
  }[];
};

function HoldingsCard({
  title,
  icon: Icon,
  accent,
  rows,
  showValue,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  rows: HoldingRow[];
  showValue: boolean;
}) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const total = rows.reduce((s, r) => s + r.qty, 0);
  const active = openIdx !== null ? rows[openIdx] : null;
  return (
    <Panel
      title={title}
      subtitle={`${rows.length} holders · ${total.toLocaleString("en-IN")} units`}
    >
      {rows.length === 0 ? (
        <Empty>Nothing in hand.</Empty>
      ) : (
        <div className="overflow-hidden rounded-[var(--r-inner)] border border-border">
          {rows.slice(0, 6).map((r, i) => (
            <button
              key={i}
              type="button"
              data-no-pill
              onClick={() => setOpenIdx(i)}
              className="flex w-full items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-left transition-colors first:border-t-0 hover:bg-secondary/70"
            >
              <RegisterNameCell name={r.name} secondary={r.meta} />
              <div className="flex shrink-0 items-center gap-1 text-sm font-medium tabular-nums">
                {r.qty.toLocaleString("en-IN")}
                <ArrowRight className="ml-1 h-3.5 w-3.5 text-muted-foreground/60" />
              </div>
            </button>
          ))}
          {rows.length > 6 && (
            <div className="border-t border-border py-2 text-center text-[12px] text-muted-foreground">
              + {rows.length - 6} more
            </div>
          )}
        </div>
      )}

      <Dialog open={openIdx !== null} onOpenChange={(o) => !o && setOpenIdx(null)}>
        <DialogContent className="max-w-2xl sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft ${accent}`}
              >
                <Icon className="h-4 w-4" />
              </span>
              {active?.name}
            </DialogTitle>
            <DialogDescription>
              {active?.meta} · {active?.qty.toLocaleString("en-IN")} units
              {showValue && active ? ` · ${inr(active.value)}` : ""}
            </DialogDescription>
          </DialogHeader>
          {active && (
            <div className="max-h-[60vh] overflow-auto">
              <DataTable head={showValue ? ["Item", "Code", "Size", "Qty", "Value"] : ["Item", "Code", "Size", "Qty"]}>
                {active.lines.map((l, i) => (
                  <tr key={i} className="border-t border-border/60">
                    <td className="p-2 font-medium" data-label="Item">{l.item_name}</td>
                    <td className="p-2 text-xs text-muted-foreground" data-label="Code">{l.item_code}</td>
                    <td className="p-2 text-muted-foreground" data-label="Size">{l.size_value || "—"}</td>
                    <td className="p-2 tabular-nums font-semibold" data-label="Qty">
                      {l.qty.toLocaleString("en-IN")}
                    </td>
                    {showValue && <td className="p-2 tabular-nums text-muted-foreground" data-label="Value">{inr(l.value)}</td>}
                  </tr>
                ))}
              </DataTable>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function DataTable({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-auto rounded-[var(--r-inner)] border border-border">
      <table className="ios-table w-full text-sm">
        <thead className="text-[12px] text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="px-4 py-3 text-left font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <EmptyBlock>{children}</EmptyBlock>;
}

function CountTile({
  to,
  label,
  value,
  icon: Icon,
  accent,
}: {
  to: string;
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-2.5 rounded-2xl border border-border bg-card p-3 transition hover:border-accent/40 hover:bg-accent/5 sm:gap-3 sm:p-4"
    >
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary/50 sm:h-10 sm:w-10 ${accent}`}
      >
        <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-[11px] sm:tracking-wider">
          {label}
        </div>
        <TileNumber className="font-display text-lg font-bold whitespace-nowrap tabular-nums sm:text-xl">
          {value.toLocaleString("en-IN")}
        </TileNumber>
      </div>
      <ArrowRight className="h-4 w-4 text-muted-foreground/40 transition group-hover:translate-x-0.5 group-hover:text-accent" />
    </Link>
  );
}

function HeroTile({
  to,
  label,
  value,
  icon: Icon,
  accent,
}: {
  to: string;
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  tone?: string;
}) {
  return (
    <Link
      to={to}
      className="group relative overflow-hidden rounded-2xl border border-border bg-card p-3 transition hover:border-accent/40 hover:bg-accent/5 sm:p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-[11px] sm:tracking-wider">
            {label}
          </div>
          <TileNumber className="mt-1 whitespace-nowrap font-display text-xl font-bold sm:mt-2 sm:text-2xl">
            {value}
          </TileNumber>
        </div>
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary/50 sm:h-9 sm:w-9 ${accent}`}
        >
          <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </div>
      </div>
    </Link>
  );
}

function WorkflowTile({
  to,
  label,
  value,
  icon: Icon,
  accent,
  chips,
}: {
  to: string;
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  chips: { label: string; value: number; tone: "amber" | "emerald" }[];
}) {
  const toneCls = (t: "amber" | "emerald") =>
    t === "emerald"
      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
      : "bg-amber-500/10 text-amber-700 dark:text-amber-400";
  return (
    <Link
      to={to}
      className="group flex min-h-[112px] flex-col gap-2 rounded-2xl border border-border bg-card p-3 transition hover:border-accent/40 hover:bg-accent/5 sm:min-h-0 sm:p-4"
    >
      <div className="flex items-center justify-between">
        <div
          className={`flex h-8 w-8 items-center justify-center rounded-lg bg-secondary/50 ${accent}`}
        >
          <Icon className="h-4 w-4" />
        </div>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/40 transition group-hover:translate-x-0.5 group-hover:text-accent" />
      </div>
      <div>
        <div className="line-clamp-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-[11px] sm:tracking-wider">
          {label}
        </div>
        <TileNumber className="font-display text-lg font-bold whitespace-nowrap tabular-nums sm:text-xl">
          {value.toLocaleString("en-IN")}
        </TileNumber>
      </div>
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <span
            key={c.label}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${toneCls(c.tone)}`}
          >
            {c.label} <span className="tabular-nums">{c.value}</span>
          </span>
        ))}
      </div>
    </Link>
  );
}

function NotifTile({
  label,
  hint,
  to,
  icon: Icon,
  accent,
  count,
  breached,
  oldest,
  sla,
}: {
  label: string;
  hint: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  count: number;
  breached: number;
  oldest: number;
  sla: number;
}) {
  const isClear = count === 0;
  const isBreached = breached > 0;
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 border-t border-border px-4 py-3 transition-colors first:border-t-0 hover:bg-secondary/70"
    >
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft ${accent}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">{label}</div>
        <div className="truncate text-[12px] text-muted-foreground">
          {isClear ? (
            "No pending actions"
          ) : (
            <>
              {hint} · <Clock className="inline h-3 w-3 -translate-y-px" /> Oldest {oldest}d
              {isBreached && (
                <span className="text-destructive">
                  {" · "}
                  {breached} past {sla}d SLA
                </span>
              )}
            </>
          )}
        </div>
      </div>
      {isClear ? (
        <ClipboardCheck className="h-4 w-4 shrink-0 text-success" />
      ) : (
        <span
          className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-2 text-[12px] font-medium tabular-nums text-white ${isBreached ? "bg-destructive" : "bg-warning"}`}
        >
          {count}
        </span>
      )}
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition group-hover:translate-x-0.5 group-hover:text-accent" />
    </Link>
  );
}

/** "Today" — what is waiting right now (inv_dashboard_card), plus the main jobs as big buttons. */
function TodayStrip({ card, loading }: { card: NonNullable<Awaited<ReturnType<typeof dashboardCard>>> | null; loading: boolean }) {
  const { canSub } = useCurrentPermissions();
  const tiles: { label: string; value: number; to: string; search?: Record<string, unknown>; show: boolean }[] = [
    { label: "Requests waiting", value: card?.open_requests ?? 0, to: "/admin/inventory/demands", show: canSub("inventory", "demands") },
    { label: "Waiting for guard's code", value: card?.waiting_handovers ?? 0, to: "/admin/inventory/issuances", show: canSub("inventory", "issuances") },
    { label: "On the way", value: card?.in_transit ?? 0, to: "/admin/inventory/transfers", show: canSub("inventory", "transfers") },
    { label: "Low stock at HQ", value: card?.low_stock ?? 0, to: "/admin/inventory/stock", search: { low: 1 }, show: canSub("inventory", "stock_report") },
    { label: "Open purchase orders", value: card?.open_pos ?? 0, to: "/admin/inventory/purchase-orders", show: canSub("inventory", "purchase_orders") },
  ];
  // One tap = the form already open (pages read ?new=1), so the common jobs never start on a list.
  const jobs: { label: string; hint: string; to: string; search?: Record<string, unknown>; icon: React.ComponentType<{ className?: string }>; show: boolean }[] = [
    { label: "Order from vendor", hint: "New purchase order", to: "/admin/inventory/purchase-orders", search: { new: "1" }, icon: ShoppingCart, show: canSub("inventory", "purchase_orders", "edit") },
    { label: "Receive delivery", hint: "Goods arrived from vendor", to: "/admin/inventory/purchase-orders", icon: PackageOpen, show: canSub("inventory", "purchase_orders") },
    { label: "Send to field officer / branch", hint: "Send stock out", to: "/admin/inventory/transfers", search: { new: "1" }, icon: Truck, show: canSub("inventory", "transfers", "edit") },
    { label: "Give to guard", hint: "Hand over with guard's code", to: "/admin/inventory/issuances", icon: UserPlus, show: canSub("inventory", "issuances", "edit") },
    { label: "Ask for stock", hint: "Request from HQ", to: "/admin/inventory/demands", search: { new: "1" }, icon: Zap, show: canSub("inventory", "demands") },
    { label: "Requests", hint: "Waiting with you", to: "/admin/inventory/demands", icon: ClipboardList, show: canSub("inventory", "demands") },
  ];
  const visibleTiles = tiles.filter((t) => t.show);
  const visibleJobs = jobs.filter((j) => j.show);
  if (!card && !loading && !visibleJobs.length) return null;
  return (
    <section className="min-w-0 space-y-3 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
      {visibleJobs.length > 0 && (
        <>
        {/* Phones: app-style action tiles, two per row. */}
        <div className="grid grid-cols-2 gap-2 sm:hidden">
          {visibleJobs.map((j) => (
            <Link
              key={j.label}
              to={j.to as "/admin/inventory/issuances"}
              search={(j.search ?? {}) as never}
              className="flex min-h-[92px] min-w-0 flex-col justify-between rounded-2xl p-3 transition-transform active:scale-[0.97]"
              style={{ background: "color-mix(in oklab, var(--primary) 9%, var(--card))", boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--primary) 18%, transparent)" }}
            >
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground"><j.icon className="h-[18px] w-[18px]" /></span>
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold leading-tight text-foreground">{j.label}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{j.hint}</span>
              </span>
            </Link>
          ))}
        </div>
        <div className="hidden grid-cols-1 gap-2 sm:grid sm:grid-cols-2 lg:grid-cols-3">
          {visibleJobs.map((j) => (
            <Button key={j.label} asChild size="lg" className="h-auto min-h-14 min-w-0 justify-start rounded-2xl py-2.5 text-left text-[15px]">
              <Link to={j.to as "/admin/inventory/issuances"} search={(j.search ?? {}) as never}>
                <j.icon className="h-5 w-5 shrink-0" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{j.label}</span>
                  <span className="truncate text-[12px] font-normal opacity-75">{j.hint}</span>
                </span>
              </Link>
            </Button>
          ))}
        </div>
        </>
      )}
      {card && visibleTiles.length > 0 && (
        <>
          <h2 className="text-[13px] font-medium text-muted-foreground">Today</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {visibleTiles.map((t) => (
              <Link
                key={t.label}
                to={t.to as "/admin/inventory/stock"}
                search={(t.search ?? {}) as never}
                data-panel
                className={`flex min-h-[84px] min-w-0 flex-col justify-between rounded-2xl border border-border p-3 transition hover:bg-secondary/60 ${t.value > 0 ? "" : "opacity-80"}`}
              >
                <span className="line-clamp-2 text-[12px] text-muted-foreground">{t.label}</span>
                <TileNumber className={`font-display text-2xl font-semibold tabular-nums ${t.value > 0 ? "text-foreground" : "text-muted-foreground"}`}>
                  {t.value.toLocaleString("en-IN")}
                </TileNumber>
              </Link>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function ScopeBanner() {
  const scope = useUserBranchScope();
  if (!scope.isScoped) return null;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-[var(--r-card)] bg-card px-4 py-3 text-[13px]">
      <Building2 className="h-4 w-4 shrink-0 text-accent" />
      <span className="font-medium text-foreground">Branch view:</span>
      <span className="text-muted-foreground">
        You are viewing data for{" "}
        <span className="font-semibold text-foreground">
          {scope.branchLabel || "your assigned branch"}
        </span>{" "}
        only.
      </span>
    </div>
  );
}
