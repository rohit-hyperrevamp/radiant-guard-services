import { lazy, Suspense, useDeferredValue, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Building2, CheckCircle2, ClipboardList, Download, FileText, Loader2, Star, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { payrollRunIsProcessed, complianceMoney } from "@/lib/statutory-heads";
import { clientComplianceDocs, inPeriod, snapshotStatutory, type ClientDoc } from "@/lib/compliance-client";
import { latestSnapshots, type BulkSnapshot } from "@/lib/compliance-bulk";
import { downloadCsv } from "@/lib/csv-export";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const Bulk = lazy(() => import("./ComplianceBulkForms").then((m) => ({ default: m.ComplianceBulkForms })));

type Run = { id: string; unit_id: string; period_start: string; period_end: string; payroll_status: string | null };
type Unit = { id: string; code: string | null; name: string | null; customer_id: string | null; client_state: string | null; billing_state: string | null };
type ClientRow = { id: string; name: string; sites: { unit: Unit; run: Run; processed: boolean }[]; processed: number; states: string[] };

function monthEnd(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

/** Clients whose sites have a payroll period ending in the month, processed first. */
function useComplianceClients(ym: string) {
  return useQuery({
    queryKey: ["compliance-clients", ym],
    staleTime: 60_000,
    queryFn: async (): Promise<ClientRow[]> => {
      if (!(await supabaseSessionReady())) throw new Error("Log in to Radiant first");
      const runs = await fetchAllPages<Run>((a, b) =>
        supabase.from("payroll_runs").select("id,unit_id,period_start,period_end,payroll_status").gte("period_end", `${ym}-01`).lte("period_end", monthEnd(ym)).order("id").range(a, b),
      );
      const units = await fetchInChunks<Unit>([...new Set(runs.map((r) => r.unit_id))], (ids, a, b) =>
        supabase.from("units").select("id,code,name,customer_id,client_state,billing_state").in("id", ids).order("id").range(a, b),
      );
      const custIds = [...new Set(units.map((u) => u.customer_id).filter((x): x is string => !!x))];
      const customers = await fetchInChunks<{ id: string; name: string | null }>(custIds, (ids, a, b) =>
        supabase.from("customers").select("id,name").in("id", ids).order("id").range(a, b),
      );
      const custName = new Map(customers.map((c) => [c.id, c.name ?? ""]));
      const unitById = new Map(units.map((u) => [u.id, u]));
      const byClient = new Map<string, ClientRow>();
      for (const run of runs) {
        const unit = unitById.get(run.unit_id);
        if (!unit) continue;
        const key = unit.customer_id ?? `unit:${unit.id}`;
        const row = byClient.get(key) ?? { id: key, name: (unit.customer_id && custName.get(unit.customer_id)) || unit.name || "Client", sites: [], processed: 0, states: [] };
        const processed = payrollRunIsProcessed(run.payroll_status);
        row.sites.push({ unit, run, processed });
        if (processed) row.processed += 1;
        const st = (unit.client_state || unit.billing_state || "").trim();
        if (st && !row.states.includes(st)) row.states.push(st);
        byClient.set(key, row);
      }
      return [...byClient.values()].sort((a, b) => b.processed - a.processed || a.name.localeCompare(b.name));
    },
  });
}

type Person = { id: string; name: string; code: string; site: string; siteCode: string; female: boolean; joiner: boolean; exit: boolean; uan: string; esic: string; paidDays: number; gross: number } & ReturnType<typeof snapshotStatutory>;

/** Processed payslips of the client's processed sites → people, joiners, exits, women, PF/ESIC. */
function useClientMonth(client: ClientRow | null) {
  const done = client?.sites.filter((s) => s.processed) ?? [];
  return useQuery({
    queryKey: ["compliance-client-month", client?.id, done.map((s) => s.run.id).join(",")],
    enabled: !!client && done.length > 0,
    queryFn: async (): Promise<Person[]> => {
      const snaps = latestSnapshots(await fetchInChunks<BulkSnapshot & { employer_contributions: unknown }>(done.map((s) => s.run.id), (ids, a, b) =>
        supabase.from("payroll_run_snapshots").select("payroll_run_id,candidate_id,version,paid_days,ed_days,gross,net_pay,earnings,deductions,employer_contributions").in("payroll_run_id", ids).order("id").range(a, b),
      ));
      const list = [...snaps.values()] as (BulkSnapshot & { employer_contributions: unknown })[];
      const people = await fetchInChunks<{ id: string; full_name: string | null; employee_code: string | null; gender: string | null; preferred_joining_date: string | null; offboarded_at: string | null; compliance: Record<string, unknown> | null }>(
        [...new Set(list.map((s) => s.candidate_id))],
        (ids, a, b) => supabase.from("candidates").select("id,full_name,employee_code,gender,preferred_joining_date,offboarded_at,compliance").in("id", ids).order("id").range(a, b),
      );
      const byId = new Map(people.map((p) => [p.id, p]));
      const siteOfRun = new Map(done.map((s) => [s.run.id, s]));
      return list.map((snap) => {
        const p = byId.get(snap.candidate_id);
        const s = siteOfRun.get(snap.payroll_run_id)!;
        return {
          id: snap.candidate_id,
          name: p?.full_name ?? "",
          code: p?.employee_code ?? "",
          site: s.unit.name ?? "",
          siteCode: s.unit.code ?? "",
          female: /^f/i.test(String(p?.gender ?? "").trim()),
          joiner: inPeriod(p?.preferred_joining_date, s.run.period_start, s.run.period_end),
          exit: inPeriod(p?.offboarded_at, s.run.period_start, s.run.period_end),
          uan: String(p?.compliance?.uan ?? ""),
          esic: String(p?.compliance?.esic_number ?? ""),
          paidDays: Number(snap.paid_days) || 0,
          gross: Number(snap.gross) || 0,
          ...snapshotStatutory(snap),
        };
      }).sort((a, b) => a.siteCode.localeCompare(b.siteCode) || a.code.localeCompare(b.code, undefined, { numeric: true }));
    },
  });
}

const mask = (v: string) => (v.replace(/\s/g, "").length > 4 ? `XXXX${v.replace(/\s/g, "").slice(-4)}` : v);

/**
 * Compliance by client: every client whose payroll for the month is processed. Open one to see the
 * documents its sites need this month (highlighted) and everything else that can be generated.
 */
export function ComplianceClients({ ym }: { ym: string }) {
  const clients = useComplianceClients(ym);
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const [showWaiting, setShowWaiting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const all = clients.data ?? [];
  const ready = all.filter((c) => c.processed > 0);
  const waiting = all.length - ready.length;
  const rows = useMemo(() => {
    const base = (showWaiting ? all : ready).filter((c) => matchesSearch(dq, [c.name, ...c.sites.map((s) => s.unit.code ?? ""), ...c.states]));
    return dq ? rankBySearch(base, dq, (c: ClientRow) => [c.name, c.sites.map((s) => s.unit.code).join(" ")], (c: ClientRow) => (c.processed > 0 ? 0 : 1)) : base;
  }, [all, ready, showWaiting, dq]);
  const open = all.find((c) => c.id === openId) ?? null;

  return (
    <section className="relative mb-4 min-w-0 overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-6" aria-label="Compliance by client">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border"><Building2 className="h-4 w-4" /></span>
          <div className="min-w-0">
            <h2 className="text-lg font-normal leading-tight text-foreground">Compliance by client</h2>
            <p className="text-[12px] text-muted-foreground">Clients whose payroll for {monthLabel(ym)} is processed. Open one to generate its documents.</p>
          </div>
        </div>
        {clients.data && (
          <span className="rounded-full bg-secondary px-3.5 py-1.5 text-xs tabular-nums text-foreground">
            {ready.length.toLocaleString("en-IN")} ready{waiting ? ` · ${waiting.toLocaleString("en-IN")} waiting for payroll` : ""}
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client, site code or state…" className="h-10 w-full rounded-full text-xs sm:w-80" />
        {waiting > 0 && (
          <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <input type="checkbox" className="h-4 w-4" checked={showWaiting} onChange={(e) => setShowWaiting(e.target.checked)} />
            Also show clients still waiting for payroll
          </label>
        )}
      </div>
      <div className="mt-3 max-h-[420px] overflow-y-auto rounded-[var(--r-inner)] bg-secondary/60">
        {clients.isLoading ? (
          <p className="p-4 text-[12px] text-muted-foreground">Loading clients…</p>
        ) : clients.isError ? (
          <p className="p-4 text-[12px] text-destructive">Clients could not be loaded (needs Payroll view).</p>
        ) : rows.length === 0 ? (
          <p className="p-4 text-[12px] text-muted-foreground">
            {ready.length === 0 && !dq ? `No client has processed payroll for ${monthLabel(ym)} yet — process payroll and the client appears here.` : "No client matches."}
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {rows.slice(0, 300).map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setOpenId(c.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[12px] transition-colors hover:bg-secondary">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground" title={c.name}>{c.name}</span>
                    <span className="block truncate text-muted-foreground">{c.states.join(", ") || "State not set"} · {c.sites.length} site{c.sites.length === 1 ? "" : "s"}</span>
                  </span>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 tabular-nums", c.processed === c.sites.length ? "bg-success/12 text-success" : c.processed ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>
                    {c.processed}/{c.sites.length} processed
                  </span>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-card ring-1 ring-border"><ArrowUpRight className="h-3.5 w-3.5" /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open && <ClientComplianceDialog client={open} ym={ym} onClose={() => setOpenId(null)} />}
    </section>
  );
}

function ClientComplianceDialog({ client, ym, onClose }: { client: ClientRow; ym: string; onClose: () => void }) {
  const perms = useCurrentPermissions();
  const canExport = perms.canExport("employees");
  const canViewHidden = perms.canExplicit("employees", "view_sensitive");
  const month = useClientMonth(client);
  const people = month.data ?? [];
  const done = client.sites.filter((s) => s.processed);
  const facts = useMemo(() => ({
    people: people.length,
    female: people.filter((p) => p.female).length,
    joiners: people.filter((p) => p.joiner).length,
    exits: people.filter((p) => p.exit).length,
    epfPeople: people.filter((p) => p.epfEe > 0 || p.epfEr > 0).length,
    esicPeople: people.filter((p) => p.esicEe > 0 || p.esicEr > 0).length,
  }), [people]);
  const docs = clientComplianceDocs(facts);
  const required = docs.filter((d) => d.required);
  const others = docs.filter((d) => !d.required);
  const [bulk, setBulk] = useState<ClientDoc | null>(null);
  const totals = people.reduce((t, p) => ({ epf: t.epf + p.epfEe + p.epfEr, esic: t.esic + p.esicEe + p.esicEr, pt: t.pt + p.pt, lwf: t.lwf + p.lwfEe + p.lwfEr }), { epf: 0, esic: 0, pt: 0, lwf: 0 });

  const peopleFor = (d: ClientDoc): string[] | undefined =>
    d.people === "joiners" ? people.filter((p) => p.joiner).map((p) => p.id)
    : d.people === "exits" ? people.filter((p) => p.exit).map((p) => p.id)
    : undefined; // women-only forms already pick women; "all" = everyone

  const downloadStatement = () => {
    if (!people.length) return;
    const id = (v: string) => (canViewHidden ? v : mask(v));
    downloadCsv(`${client.name} statutory ${ym}`, people.map((p) => ({
      site: `${p.siteCode} ${p.site}`, code: p.code, name: p.name, uan: id(p.uan), esic: id(p.esic), paid_days: p.paidDays, gross: p.gross,
      epf_ee: p.epfEe, epf_er: p.epfEr, esic_ee: p.esicEe, esic_er: p.esicEr, pt: p.pt, lwf_ee: p.lwfEe, lwf_er: p.lwfEr,
    })), [
      { key: "site", header: "Site" }, { key: "code", header: "Emp ID" }, { key: "name", header: "Name" }, { key: "uan", header: "UAN" }, { key: "esic", header: "ESIC IP no." },
      { key: "paid_days", header: "Paid days" }, { key: "gross", header: "Gross" }, { key: "epf_ee", header: "PF employee" }, { key: "epf_er", header: "PF employer" },
      { key: "esic_ee", header: "ESIC employee" }, { key: "esic_er", header: "ESIC employer" }, { key: "pt", header: "PT" }, { key: "lwf_ee", header: "LWF employee" }, { key: "lwf_er", header: "LWF employer" },
    ]);
  };

  const action = (d: ClientDoc) => {
    if (d.kind === "registers") {
      return (
        <div className="flex flex-wrap gap-1.5">
          {done.map((s) => (
            <Link key={s.run.id} to="/admin/payroll/$unitId" params={{ unitId: s.unit.id }} search={{ start: s.run.period_start, end: s.run.period_end, registers: 1 } as never}
              className="inline-flex items-center gap-1.5 rounded-full bg-card py-1 pl-3 pr-1 text-[12px] text-foreground ring-1 ring-border transition hover:-translate-y-0.5">
              {s.unit.code} <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary"><ArrowUpRight className="h-3 w-3" /></span>
            </Link>
          ))}
        </div>
      );
    }
    if (d.kind === "statement") {
      return <Button size="sm" variant="outline" className="rounded-full" disabled={!people.length} onClick={downloadStatement}><Download className="mr-1.5 h-3.5 w-3.5" />Download</Button>;
    }
    if (!canExport) return <span className="text-[11px] text-muted-foreground">Needs Employees export</span>;
    return <Button size="sm" variant={d.required ? "default" : "outline"} className="rounded-full" onClick={() => setBulk(d)}><FileText className="mr-1.5 h-3.5 w-3.5" />Generate</Button>;
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent size="document" className="flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden">
        <DialogHeader className="shrink-0 pr-10">
          <DialogTitle>{client.name} — {monthLabel(ym)}</DialogTitle>
          <DialogDescription>
            {client.states.join(", ") || "State not set"} · {done.length} of {client.sites.length} site{client.sites.length === 1 ? "" : "s"} processed
            {month.data ? ` · ${facts.people} people paid` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[["New joiners", facts.joiners], ["Left", facts.exits], ["Women", facts.female], ["PF / ESIC people", `${facts.epfPeople} / ${facts.esicPeople}`]].map(([l, v]) => (
              <div key={String(l)} className="rounded-2xl border border-border p-3">
                <p className="text-[11px] text-muted-foreground">{l}</p>
                <p className="font-display text-xl font-semibold tabular-nums">{month.isLoading ? "…" : v}</p>
              </div>
            ))}
          </div>
          {month.data && (
            <p className="text-[12px] text-muted-foreground">
              Contributions this month: PF {complianceMoney(totals.epf)} · ESIC {complianceMoney(totals.esic)} · PT {complianceMoney(totals.pt)} · LWF {complianceMoney(totals.lwf)}
            </p>
          )}
          {client.sites.some((s) => !s.processed) && (
            <p className="rounded-xl bg-warning/10 px-3 py-2 text-[12px] text-warning">
              Not processed yet: {client.sites.filter((s) => !s.processed).map((s) => s.unit.code).join(", ")} — their documents appear once payroll is processed.
            </p>
          )}
          {month.isLoading ? (
            <p className="flex items-center gap-2 text-[12px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Reading processed payslips…</p>
          ) : month.isError ? (
            <p className="text-[12px] text-destructive">Payslips could not be read (needs Payroll view).</p>
          ) : !done.length ? (
            <p className="text-[12px] text-muted-foreground">Process this client's payroll for {monthLabel(ym)} first.</p>
          ) : (
            <>
              <div>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Star className="h-4 w-4 text-accent" />Required for this client this month</h3>
                <ul className="space-y-2">
                  {required.map((d) => (
                    <li key={d.key} className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-accent/60 bg-accent/10 p-3">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-white">
                        {d.kind === "registers" ? <ClipboardList className="h-4 w-4" /> : d.kind === "statement" ? <CheckCircle2 className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">{d.title}</span>
                        <span className="block text-[12px] text-muted-foreground">{d.why}</span>
                      </span>
                      {action(d)}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-muted-foreground">Other documents you can generate</h3>
                <ul className="divide-y divide-border/60 rounded-2xl border border-border">
                  {others.map((d) => (
                    <li key={d.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] text-foreground">{d.title}</span>
                        <span className="block text-[11px] text-muted-foreground">{d.why}</span>
                      </span>
                      {action(d)}
                    </li>
                  ))}
                </ul>
              </div>
              <details className="rounded-2xl border border-border p-3 text-[12px]">
                <summary className="cursor-pointer font-medium"><Users className="mr-1 inline h-3.5 w-3.5" />People paid this month ({people.length})</summary>
                <ul className="mt-2 max-h-60 divide-y divide-border/60 overflow-y-auto">
                  {people.map((p) => (
                    <li key={`${p.siteCode}:${p.id}`} className="flex items-center gap-2 py-1.5">
                      <span className="w-16 shrink-0 tabular-nums text-muted-foreground">{p.code}</span>
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="hidden text-muted-foreground sm:inline">{p.siteCode}</span>
                      {p.joiner && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-accent">Joined</span>}
                      {p.exit && <span className="rounded-full bg-warning/15 px-2 py-0.5 text-warning">Left</span>}
                      {p.female && <span className="rounded-full bg-secondary px-2 py-0.5">Woman</span>}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </div>
      </DialogContent>
      {bulk && bulk.formId && (
        <Suspense fallback={null}>
          <Bulk
            initialForm={bulk.formId}
            initialMonth={ym}
            canViewHidden={canViewHidden}
            initialUnitIds={done.map((s) => s.unit.id)}
            initialPeople={peopleFor(bulk)}
            title={`${bulk.title} — ${client.name}`}
            close={() => setBulk(null)}
          />
        </Suspense>
      )}
    </Dialog>
  );
}

