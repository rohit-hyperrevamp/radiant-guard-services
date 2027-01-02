import { OldRecordsButton } from "@/components/OldRecordsButton";
import { todayIST } from "@/lib/contract-renewals";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { useUserBranchScope } from "@/lib/use-user-branch-scope";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch } from "@/lib/search-match";
import {
  cancelHandover,
  listRequests,
  placesICanActFor,
  productName,
  recentHandovers,
  returnReasonLabel,
  type HandoverHistoryRow,
  type QtyLine,
} from "@/lib/inventory-api";
import { GuardHandoverPanel, shortDate, useInvItems, type HandoverHolder } from "@/components/inventory/GuardHandoverPanel";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { confirmAction } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";

type Search = { guard?: string; request?: string };

export const Route = createFileRoute("/admin/inventory/issuances")({
  // ?guard=<id>&request=<id>; old links used ?candidate=<id>&action=issue.
  validateSearch: (search: Record<string, unknown>): Search => {
    const guard =
      typeof search.guard === "string" ? search.guard : typeof search.candidate === "string" ? search.candidate : undefined;
    return {
      guard: guard || undefined,
      request: typeof search.request === "string" && search.request ? search.request : undefined,
    };
  },
  component: GiveToGuardPage,
});

type IssRow = HandoverHistoryRow;

type BatchRow = {
  key: string;
  batchId: string | null;
  personId: string;
  holderType: string;
  holderId: string;
  numbers: string[];
  status: "waiting" | "done" | "cancelled";
  at: string;
  given: string[];
  back: string[];
  collected: boolean;
};

type Tab = "waiting" | "done" | "cancelled";

function GiveToGuardPage() {
  const qc = useQueryClient();
  const search = Route.useSearch();
  const hasSession = useHasSupabaseSession();
  const role = useCurrentUserRole();
  const scope = useUserBranchScope();
  const items = useInvItems();
  const panelRef = useRef<HTMLDivElement>(null);

  // ---- whose stock ----
  const { data: warehouses = [] } = useQuery({
    queryKey: ["inv", "warehouses-enabled"],
    enabled: hasSession,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("id,name").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as { id: string; name: string }[]) ?? [];
    },
  });
  const { data: branches = [] } = useQuery({
    queryKey: ["branches-list"],
    enabled: hasSession,
    queryFn: async () => {
      const { data, error } = await supabase.from("branches" as never).select("id,name").order("name");
      if (error) throw error;
      return (data as unknown as { id: string; name: string }[]) ?? [];
    },
  });

  const fixedHolder: HandoverHolder | undefined =
    role.isFieldOfficer && role.candidateId ? { type: "field_officer", id: role.candidateId, name: "My stock" } : undefined;
  // Only stock the server lets this person give from (HQ stores, his branches).
  const { data: myPlaces } = useQuery({
    queryKey: ["inv", "my-places", "issuances"],
    enabled: hasSession,
    staleTime: 5 * 60_000,
    queryFn: () => placesICanActFor("issuances"),
  });
  const holderChoices = useMemo<HandoverHolder[]>(() => {
    if (myPlaces) {
      return myPlaces
        .filter((p) => p.location_type !== "field_officer" || p.location_id === role.candidateId)
        .map((p) => ({
          type: p.location_type,
          id: p.location_id,
          name: p.location_type === "field_officer" ? "My stock" : p.label,
        }));
    }
    const hq = warehouses.map((w) => ({ type: "warehouse" as const, id: w.id, name: w.name }));
    const br = branches
      .filter((b) => !scope.isScoped || !scope.branchId || b.id === scope.branchId)
      .map((b) => ({ type: "branch" as const, id: b.id, name: b.name }));
    return scope.isScoped ? [...br, ...hq] : [...hq, ...br];
  }, [myPlaces, role.candidateId, warehouses, branches, scope.isScoped, scope.branchId]);

  // ---- panel launch state (?guard / ?request / Continue) ----
  const [launch, setLaunch] = useState<{
    n: number;
    guardId?: string | null;
    requestId?: string | null;
    prefill?: QtyLine[];
    resume?: string | null;
  }>({ n: 0 });

  const requestQ = useQuery({
    queryKey: ["inv", "requests", "inbox", "for-counter"],
    enabled: hasSession && !!search.request,
    queryFn: () => listRequests("inbox"),
  });
  const appliedSearch = useRef("");
  useEffect(() => {
    const sig = `${search.guard ?? ""}|${search.request ?? ""}`;
    if (sig === "|" || appliedSearch.current === sig) return;
    if (search.request && !requestQ.data) return; // wait for the request lines
    appliedSearch.current = sig;
    const req = search.request ? requestQ.data?.find((r) => r.id === search.request) : undefined;
    setLaunch((l) => ({
      n: l.n + 1,
      guardId: search.guard ?? (req?.requester_type === "guard" ? req.requester_id : null),
      requestId: req?.id ?? null,
      prefill: req?.lines.map((x) => ({ item_id: x.item_id, size_value: x.size_value, qty: Number(x.qty) })),
    }));
  }, [search.guard, search.request, requestQ.data]);

  // ---- recent hand-overs (names come from the server; candidates stay gated) ----
  const recentQ = useQuery({
    queryKey: ["inv", "handovers-recent"],
    enabled: hasSession,
    refetchInterval: 30_000,
    queryFn: () => recentHandovers(200),
  });
  const issRows: IssRow[] = recentQ.data ?? [];
  const labelMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of issRows) {
      if (r.source_label) m.set(`${r.source_type}:${r.source_id}`, r.source_label);
      if (r.destination_label) m.set(`${r.destination_type}:${r.destination_id}`, r.destination_label);
    }
    return m;
  }, [issRows]);
  const personMap = useMemo(() => {
    const m = new Map<string, { full_name: string; employee_code: string | null }>();
    for (const [k, label] of labelMap) {
      const [type, id] = k.split(":");
      if (type !== "guard" && type !== "field_officer") continue;
      const [full_name, employee_code] = label.split(" · ");
      m.set(id, { full_name, employee_code: employee_code ?? null });
    }
    return m;
  }, [labelMap]);

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const whMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w.name])), [warehouses]);
  const brMap = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const placeName = (type: string, id: string) =>
    type === "warehouse"
      ? whMap.get(id) ?? "HQ store"
      : type === "branch"
        ? brMap.get(id) ?? "Branch"
        : personMap.get(id)?.full_name ?? "—";

  const batches = useMemo<BatchRow[]>(() => {
    const m = new Map<string, BatchRow>();
    for (const r of issRows) {
      const key = r.batch_id ?? r.id;
      const isIssue = r.kind === "issue";
      const personId = isIssue ? r.destination_id : r.source_id;
      const holderType = isIssue ? r.source_type : r.destination_type;
      const holderId = isIssue ? r.source_id : r.destination_id;
      const row =
        m.get(key) ??
        ({
          key,
          batchId: r.batch_id,
          personId,
          holderType,
          holderId,
          numbers: [],
          status: "done",
          at: r.acknowledged_at ?? r.created_at,
          given: [],
          back: [],
          collected: false,
        } as BatchRow);
      row.numbers.push(r.issuance_number);
      if (r.status === "issued" || r.status === "draft") row.status = "waiting";
      else if (r.status === "cancelled" && row.status !== "waiting") row.status = "cancelled";
      if (r.kind === "collection") row.collected = true;
      for (const l of r.inv_issuance_lines ?? []) {
        const it = itemMap.get(l.item_id);
        const label = `${it ? productName(it.name, it.colour) : "Item"}${l.size_value ? ` · ${l.size_value}` : ""} × ${Number(l.qty)}`;
        if (isIssue) row.given.push(label);
        else row.back.push(l.return_reason && r.kind === "return" ? `${label} (${returnReasonLabel(l.return_reason)})` : label);
      }
      m.set(key, row);
    }
    return Array.from(m.values());
  }, [issRows, itemMap]);

  const [tab, setTab] = useSessionState<Tab>("admin.inventory.issuances:tab", "waiting");
  const [query, setQuery] = useSessionState("admin.inventory.issuances:query", "");
  const dq = useDeferredValue(query);
  const counts = useMemo(
    () => ({
      waiting: batches.filter((b) => b.status === "waiting").length,
      done: batches.filter((b) => b.status === "done").length,
      cancelled: batches.filter((b) => b.status === "cancelled").length,
    }),
    [batches],
  );
  const filtered = useMemo(
    () =>
      batches.filter(
        (b) =>
          b.status === tab &&
          matchesSearch(dq, [
            personMap.get(b.personId)?.full_name,
            personMap.get(b.personId)?.employee_code,
            placeName(b.holderType, b.holderId),
            ...b.numbers,
            ...b.given,
            ...b.back,
          ]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batches, tab, dq, personMap, whMap, brMap],
  );
  const pg = usePagination(filtered);

  const cancelMut = useMutation({
    mutationFn: (batchId: string) => cancelHandover(batchId, "Cancelled from the list"),
    onSuccess: () => {
      toast.success("Hand-over cancelled — nothing was moved");
      void qc.invalidateQueries({ queryKey: ["inv"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const continueBatch = (b: BatchRow) => {
    if (!b.batchId) return;
    setLaunch((l) => ({ n: l.n + 1, guardId: b.personId, resume: b.batchId }));
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const today = todayIST();
  const doneToday = batches.filter((b) => b.status === "done" && b.at.slice(0, 10) === today).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Give to guard"
        actions={<OldRecordsButton label="Old uniform lists" kinds={["uniform_issue", "manager_issue", "product_return"]} />}
        description="Give uniform, take back old pieces — the guard confirms with his code."
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }, { label: "Give to guard" }]}
        kpis={
          <>
            <PageStat label="Waiting for code" value={counts.waiting.toLocaleString("en-IN")} sub="hand-overs not finished" />
            <PageStat label="Done today" value={doneToday.toLocaleString("en-IN")} />
            <PageStat label="Done (recent)" value={counts.done.toLocaleString("en-IN")} />
          </>
        }
      />

      <div ref={panelRef} className="scroll-mt-24">
        {role.isLoading ? (
          <div className="h-48 animate-pulse rounded-[var(--r-card)] bg-muted" />
        ) : (
          <GuardHandoverPanel
            key={launch.n}
            holder={fixedHolder}
            holderChoices={fixedHolder ? undefined : holderChoices}
            initialGuardId={launch.guardId}
            requestId={launch.requestId}
            prefillGive={launch.prefill}
            resumeBatchId={launch.resume}
            onDone={() => void qc.invalidateQueries({ queryKey: ["inv", "handovers-recent"] })}
          />
        )}
      </div>

      <RegisterCard
        title="Recent hand-overs"
        subtitle="Newest 200 — gives, take-backs and exit collections"
        tabs={
          <RegisterTabs
            label="Hand-over status"
            value={tab}
            onChange={(v) => setTab(v as Tab)}
            items={[
              { value: "waiting", label: "Waiting", count: counts.waiting },
              { value: "done", label: "Done", count: counts.done },
              { value: "cancelled", label: "Cancelled", count: counts.cancelled },
            ]}
          />
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search guard, ID or item…" />}
        count={`${filtered.length.toLocaleString("en-IN")} hand-over${filtered.length === 1 ? "" : "s"}`}
      >
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-5 py-3.5 font-medium">Guard</th>
              <th className="px-5 py-3.5 font-medium">What</th>
              <th className="px-5 py-3.5 font-medium">Stock</th>
              <th className="px-5 py-3.5 font-medium">When</th>
              <th className="px-5 py-3.5" data-col="actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pg.pageRows.map((b) => {
              const p = personMap.get(b.personId);
              return (
                <tr key={b.key} className="hover:bg-secondary/70">
                  <td className="px-5 py-3" data-label="Guard">
                    <RegisterNameCell
                      name={p?.full_name ?? "—"}
                      secondary={[p?.employee_code, b.numbers.join(" + ")].filter(Boolean).join(" · ")}
                    />
                  </td>
                  <td className="px-5 py-3" data-label="What">
                    {b.given.length > 0 && <div>Given: {b.given.join(", ")}</div>}
                    {b.back.length > 0 && (
                      <div className="text-muted-foreground">
                        {b.collected ? "Collected" : "Taken back"}: {b.back.join(", ")}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3" data-label="Stock">
                    {placeName(b.holderType, b.holderId)}
                  </td>
                  <td className="px-5 py-3 text-xs text-muted-foreground" data-label="When">
                    {shortDate(b.at)}
                  </td>
                  <td className="px-5 py-3 text-right" data-col="actions" data-label="">
                    {b.status === "waiting" ? (
                      <div className="inline-flex items-center gap-1">
                        {/* Older hand-overs (before the code flow) have no batch: they can only be cancelled. */}
                        {b.batchId ? (
                          <Button size="sm" className="rounded-full" onClick={() => continueBatch(b)}>
                            Continue
                          </Button>
                        ) : null}
                        <RowActionsMenu
                          label={`More actions for ${p?.full_name ?? "hand-over"}`}
                          actions={[
                            {
                              label: "Cancel hand-over",
                              icon: X,
                              destructive: true,
                              disabled: cancelMut.isPending,
                              onClick: async () => {
                                const ok = await confirmAction({
                                  title: "Cancel this hand-over?",
                                  description: b.batchId
                                    ? "Nothing will be given or taken back."
                                    : "This older hand-over already took the stock out. Cancelling puts it back where it came from.",
                                  confirmText: "Cancel hand-over",
                                });
                                if (ok) cancelMut.mutate(b.batchId ?? b.key);
                              },
                            },
                          ]}
                        />
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {!filtered.length && (
              <tr>
                <td colSpan={5} className="px-5 py-8 text-center text-sm text-muted-foreground" data-label="">
                  {recentQ.isLoading ? "Loading…" : recentQ.isError ? (recentQ.error as Error).message : "Nothing here."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <DataPagination {...pg} />
      </RegisterCard>
    </div>
  );
}
