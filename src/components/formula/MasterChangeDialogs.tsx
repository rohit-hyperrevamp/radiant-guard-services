// What happens to existing contracts when a Control Center formula changes.
//
// 1. FormulaScopeDialog — asked on Save when the formula of an item that contracts use changed:
//      • Only new contracts (nothing that exists changes)            ← recommended
//      • Existing contracts too (choose which, and from which date)
//      • Save as a new item instead (the old one stays as it is)
// 2. ApplyToContractsDialog — every active contract role using the item, its monthly rate now
//    and with the new formula, a start date, and the roles that cannot change (already
//    invoiced / payroll processed / pending rate) shown with the reason. Applying writes dated
//    rate revisions in one database transaction (apply_master_formula_change).

import { roleQuantity } from "@/lib/role-quantity";
import { matchesSearch } from "@/lib/search-match";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, Copy, Loader2, Lock, Search, Sparkles, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAllowanceTypes } from "@/lib/contract-masters";
import { errorText } from "@/lib/form-copy";
import { formulaInWords, revisionItem, roleWithMaster, useMasterUsage, type MasterFormula, type RoleUsage } from "@/components/formula/master-change";

const inr = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${inr(Math.abs(n))}`;
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const firstOfMonth = (offset: number) => {
  const d = new Date();
  const x = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-01`;
};

export type ScopeChoice = { kind: "new_only" } | { kind: "existing" } | { kind: "copy"; name: string };

export function FormulaScopeDialog({
  open,
  itemName,
  before,
  after,
  usage,
  onDone,
}: {
  open: boolean;
  itemName: string;
  before: string;
  after: string;
  usage: RoleUsage[] | undefined;
  onDone: (choice: ScopeChoice | null) => void;
}) {
  const [pick, setPick] = useState<"new_only" | "existing" | "copy">("new_only");
  const [copyName, setCopyName] = useState("");
  useEffect(() => {
    if (open) { setPick("new_only"); setCopyName(`${itemName} (new)`); }
  }, [open, itemName]);
  const roles = usage?.filter((u) => u.follows.length > 0) ?? [];
  const sites = new Set(roles.map((u) => u.unitId)).size;

  const Choice = ({ v, title, text, icon }: { v: typeof pick; title: string; text: string; icon: React.ReactNode }) => (
    <button
      type="button"
      onClick={() => setPick(v)}
      className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${pick === v ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border hover:border-primary/40"}`}
    >
      <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${pick === v ? "border-primary" : "border-muted-foreground/40"}`}>
        {pick === v && <span className="h-2.5 w-2.5 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">{icon}{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{text}</span>
      </span>
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onDone(null)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Where should this change apply?</DialogTitle>
          <DialogDescription>
            You changed how <span className="font-semibold text-foreground">{itemName}</span> is worked out.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1 rounded-xl bg-secondary/50 p-3 text-sm">
          <div><span className="text-muted-foreground">Before: </span>{before}</div>
          <div><span className="text-muted-foreground">Now: </span><span className="font-medium text-foreground">{after}</span></div>
        </div>
        {usage === undefined ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Checking which contracts use it…</div>
        ) : (
          <div className="flex items-center gap-2 text-sm"><Users className="h-4 w-4 text-primary" />
            {roles.length ? <>Used by <b>{roles.length}</b> contract designation{roles.length === 1 ? "" : "s"} at <b>{sites}</b> site{sites === 1 ? "" : "s"}.</> : <>No active contract follows this item yet.</>}
          </div>
        )}
        <div className="space-y-2">
          <Choice v="new_only" icon={<Sparkles className="h-4 w-4 text-primary" />} title="Only new contracts (recommended)" text="Existing contracts keep their current formula and numbers. Nothing in payroll or invoices changes." />
          <Choice v="existing" icon={<CalendarDays className="h-4 w-4 text-primary" />} title="Existing contracts too — I'll choose which, and from when" text="Next you will see every contract using it with its new monthly rate, and pick the start date. Months already invoiced or paid are never changed." />
          <Choice v="copy" icon={<Copy className="h-4 w-4 text-primary" />} title="Save as a new item instead" text="Keeps the old item exactly as it was and saves this as a separate item you can pick for new contracts." />
          {pick === "copy" && (
            <div className="ml-8 grid gap-1">
              <Label className="text-xs">Name of the new item</Label>
              <Input value={copyName} onChange={(e) => setCopyName(e.target.value)} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onDone(null)}>Back to editing</Button>
          <Button
            data-no-confirm="true"
            disabled={pick === "copy" && !copyName.trim()}
            onClick={() => onDone(pick === "copy" ? { kind: "copy", name: copyName.trim() } : { kind: pick })}
          >
            {pick === "existing" ? "Save and choose contracts" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Row = ReturnType<typeof roleWithMaster> & { u: RoleUsage };
const rid = (r: Row) => String(r.u.resource.id);

export function ApplyToContractsDialog({
  open,
  master,
  payItems = [],
  onClose,
}: {
  open: boolean;
  master: MasterFormula | null;
  payItems?: string[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const allowanceTypes = useAllowanceTypes();
  const usage = useMasterUsage(master, open);
  const canEdit = useQuery({
    queryKey: ["can-edit-contract-rates"],
    enabled: open,
    queryFn: async () => (await supabase.rpc("current_user_can_edit_contract_rates" as never)).data === true,
  });
  const [from, setFrom] = useState(firstOfMonth(1));
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  // The database bumps formula_version when the master is saved; read it so the
  // revised contract lines carry the same version as the master they now follow.
  const version = useQuery({
    queryKey: ["master-formula-version", master?.kind, master?.id],
    enabled: open && !!master,
    queryFn: async () => {
      const table = master!.kind === "cost" ? "cost_components" : "allowance_types";
      const { data } = await supabase.from(table as never).select("formula_version").eq("id", master!.id).maybeSingle();
      const v = (data as { formula_version?: number | null } | null)?.formula_version;
      return v == null ? null : Number(v);
    },
  });
  const rows: Row[] = useMemo(() => {
    if (!master || !usage.data || !allowanceTypes.length || version.isLoading) return [];
    const m = { ...master, formulaVersion: version.data ?? master.formulaVersion ?? null };
    return usage.data.filter((u) => u.follows.length > 0).map((u) => ({ u, ...roleWithMaster(u, m, allowanceTypes) }));
  }, [master, usage.data, allowanceTypes, version.isLoading, version.data]);
  const ownVersion = (usage.data ?? []).filter((u) => u.follows.length === 0 && u.ownVersion.length > 0);
  const changing = rows.filter((r) => !r.upToDate && r.lines.length > 0);

  const ids = changing.map((r) => rid(r));
  const blocks = useQuery({
    queryKey: ["formula-change-blocks", master?.id, from, ids.join(",")],
    enabled: open && !!from && ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("formula_change_blocks" as never, { _resource_ids: ids, _from: from } as never);
      if (error) throw error;
      return new Map(((data ?? []) as { resource_id: string; reason: string }[]).map((b) => [b.resource_id, b.reason]));
    },
  });
  const blockOf = (id: string) => blocks.data?.get(id) ?? null;

  // Select every role that can change whenever the list or date changes.
  useEffect(() => {
    if (!open) return;
    setSelected(new Set(changing.filter((r) => !blockOf(rid(r))).map((r) => rid(r))));
    setAgree(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rows.length, blocks.data]);

  const visible = changing.filter((r) => {
    const s = q.trim().toLowerCase();
    return matchesSearch(s, [r.u.unitCode, r.u.unitName, r.u.designation, r.u.contractCode]);
  });
  const chosen = changing.filter((r) => selected.has(rid(r)) && !blockOf(rid(r)));
  const chosenSites = new Set(chosen.map((r) => r.u.unitId)).size;
  const monthlyDelta = chosen.reduce((s, r) => s + (r.billingAfter - r.billingBefore) * roleQuantity(r.u.resource.quantity), 0);
  const locked = changing.filter((r) => blockOf(rid(r)));
  const upToDate = rows.filter((r) => r.upToDate || r.lines.length === 0);

  async function apply() {
    if (!master || !chosen.length) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("apply_master_formula_change" as never, {
      _items: chosen.map((r) => revisionItem(rid(r), r.next)),
      _from: from,
      _label: `${master.name}: new formula on ${chosen.length} contract roles from ${from}`,
    } as never);
    setBusy(false);
    if (error) { toast.error(errorText(error, "Could not apply the change")); return; }
    toast.success(`Done — ${data as number} contract designation${data === 1 ? "" : "s"} use the new formula from ${fmtDate(from)}. Earlier months are unchanged.`);
    await qc.invalidateQueries();
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Use the new “{master?.name}” on existing contracts</DialogTitle>
          <DialogDescription>
            {master ? formulaInWords(master.formulaMode, master.formulaExpression, payItems) : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-[auto,1fr] sm:items-end">
          <div className="grid gap-1">
            <Label className="text-sm font-semibold">New numbers start from</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input type="date" className="h-10 w-44" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Start date" />
              <Button type="button" size="sm" variant={from === firstOfMonth(0) ? "default" : "outline"} onClick={() => setFrom(firstOfMonth(0))}>1st of this month</Button>
              <Button type="button" size="sm" variant={from === firstOfMonth(1) ? "default" : "outline"} onClick={() => setFrom(firstOfMonth(1))}>1st of next month</Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Payroll and invoices before {from ? fmtDate(from) : "this date"} keep the old numbers. If a pay period crosses the date, days before it use the old rate and days from it the new one.</p>
        </div>

        {usage.isLoading || !allowanceTypes.length ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Finding contracts that use this item…</div>
        ) : usage.error ? (
          <div className="text-sm text-destructive">{errorText(usage.error, "Could not load contracts")}</div>
        ) : changing.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-border p-4 text-sm"><CheckCircle2 className="h-5 w-5 text-emerald-600" />No existing contract needs a change — every contract using it already gives the same numbers.</div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search site, client or designation…" className="h-9 pl-9" />
              </div>
              <div className="flex gap-2 text-xs">
                <Button size="sm" variant="outline" onClick={() => setSelected(new Set(changing.filter((r) => !blockOf(rid(r))).map((r) => rid(r))))}>Select all</Button>
                <Button size="sm" variant="outline" onClick={() => setSelected(new Set())}>Select none</Button>
              </div>
            </div>
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="ios-table w-full text-sm">
                <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-2" />
                    <th className="px-3 py-2">Site</th>
                    <th className="px-3 py-2">Designation</th>
                    <th className="px-3 py-2">What changes (per person, a month)</th>
                    <th className="px-3 py-2 text-right">Billing per person</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visible.map((r) => {
                    const id = rid(r);
                    const why = blockOf(id);
                    const d = r.billingAfter - r.billingBefore;
                    return (
                      <tr key={id} className={why ? "bg-muted/40 text-muted-foreground" : "hover:bg-secondary/30"}>
                        <td className="px-3 py-2" data-label="">
                          {why ? <Lock className="h-4 w-4" aria-label="Cannot change" /> : (
                            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" aria-label={`Change ${r.u.unitCode}`} checked={selected.has(id)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(id); else n.delete(id); return n; })} />
                          )}
                        </td>
                        <td className="px-3 py-2" data-label="Site">
                          <div className="font-medium text-foreground">{r.u.unitCode}</div>
                          <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={r.u.unitName}>{r.u.unitName}</div>
                        </td>
                        <td className="px-3 py-2" data-label="Designation">{r.u.designation}{Number(r.u.resource.quantity) > 1 ? ` × ${r.u.resource.quantity}` : ""}</td>
                        <td className="px-3 py-2 text-xs" data-label="Changes">
                          {why ? <span className="text-amber-700 dark:text-amber-300">{why} — choose a later date to include it</span> : r.lines.map((l) => (
                            <div key={l.name}>{l.name}: {inr(l.before)} <ArrowRight className="inline h-3 w-3" /> <b>{inr(l.after)}</b></div>
                          ))}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums" data-label="Billing">
                          <div>{inr(r.billingBefore)} → <b>{inr(r.billingAfter)}</b></div>
                          <div className={`text-xs ${d > 0 ? "text-emerald-700 dark:text-emerald-300" : d < 0 ? "text-destructive" : "text-muted-foreground"}`}>{signed(d)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {(upToDate.length > 0 || ownVersion.length > 0 || locked.length > 0) && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {locked.length > 0 && <li>🔒 {locked.length} role{locked.length === 1 ? "" : "s"} can't change from this date (already invoiced, payroll processed or a rate change pending). Pick a later date to include them.</li>}
            {upToDate.length > 0 && <li>✓ {upToDate.length} role{upToDate.length === 1 ? "" : "s"} already give the same numbers — nothing to do.</li>}
            {ownVersion.length > 0 && <li>✎ {ownVersion.length} role{ownVersion.length === 1 ? "" : "s"} have their own version typed on the contract — they are never changed from here.</li>}
          </ul>
        )}

        {changing.length > 0 && (
          <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
            <div className="text-sm">
              <b>{chosen.length}</b> designation{chosen.length === 1 ? "" : "s"} at <b>{chosenSites}</b> site{chosenSites === 1 ? "" : "s"} selected ·
              monthly billing change for all people on them: <b className={monthlyDelta >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}>{signed(monthlyDelta)}</b>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>I understand that payroll and invoices for these {chosenSites} site{chosenSites === 1 ? "" : "s"} will use the new numbers from <b>{from ? fmtDate(from) : "—"}</b>. Earlier months stay as they are.</span>
            </label>
            {canEdit.data === false && (
              <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-300"><AlertTriangle className="h-4 w-4" />Only people who can revise contract rates (Super Admin, Leadership) can apply this. Ask them to open this item and press “Contracts using it”.</p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Close — change nothing</Button>
          {changing.length > 0 && (
            <Button data-no-confirm="true" onClick={apply} disabled={busy || !agree || !chosen.length || !from || canEdit.data !== true || blocks.isLoading}>
              {busy ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Applying…</> : `Apply to ${chosen.length} designation${chosen.length === 1 ? "" : "s"}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
