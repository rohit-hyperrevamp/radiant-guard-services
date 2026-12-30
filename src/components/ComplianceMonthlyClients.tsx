import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { ClosedNote, useComplianceClients, useMonthBoard, useMonthRecords } from "@/components/ComplianceChallans";
import { CLIENT_DOCS_KEY, ComplianceClientDialog } from "@/components/ComplianceClientDialog";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CLIENT_DOCS, DEFAULT_DOCS, monthTitle, type ClientDoc } from "@/lib/compliance-pack";
import { loadClientDocs, type ComplianceClient } from "@/lib/compliance-pack-load";
import { errorText } from "@/lib/form-copy";
import { rankBySearch } from "@/lib/search-match";

const STEP = 100;
const clean = (docs: string[] | undefined): ClientDoc[] => (docs ? CLIENT_DOCS.map((d) => d.key).filter((k) => docs.includes(k)) : DEFAULT_DOCS);
/** Checked files are still to generate. */
const group = (stage: string) => (stage === "checked" ? "todo" : stage);
const dmy = (iso: string) => iso.split("-").reverse().join("-");

/** Monthly Compliances: every active client; open one, tick its documents, generate its file. */
export function ComplianceMonthlyClients({ ym }: { ym: string }) {
  const clients = useComplianceClients(ym);
  const records = useMonthRecords(ym);
  const docs = useQuery({ queryKey: CLIENT_DOCS_KEY, queryFn: loadClientDocs, staleTime: 60_000 });
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const [tab, setTab] = useState("all");
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<ComplianceClient | null>(null);
  useEffect(() => setShown(STEP), [dq, tab, ym]);

  const made = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of records.data?.downloads ?? []) if (d.head === "client" && d.format === "zip" && d.unit_id && !m.has(d.unit_id)) m.set(d.unit_id, d.created_at);
    return m;
  }, [records.data]);
  const all = useMemo(() => (clients.data ?? []).filter((c) => !c.own), [clients.data]);
  const statuses = records.data?.statuses;
  const board = useMonthBoard(ym);
  const units = board.data?.units;
  const stage = useCallback((id: string) => (statuses?.get(id)?.sent_at ? "sent" : made.has(id) ? "done" : !units ? "wait" : !units[id] || units[id] === "none" ? "none" : units[id] !== "approved" ? "closed" : statuses?.get(id)?.checked_at ? "checked" : "todo"), [statuses, made, units]);
  const count = (s: string) => all.filter((c) => group(stage(c.id)) === s).length;
  const list = useMemo(() => rankBySearch(all.filter((c) => tab === "all" || group(stage(c.id)) === tab), dq, (c) => [c.code, c.name, c.alias, c.organisation, c.state]), [all, dq, tab, stage]);

  return (
    <>
      {board.error && <p role="alert" className="mb-3 rounded-[var(--r-inner)] bg-destructive/10 px-3 py-2 text-[13px] text-destructive">Could not read the payroll status, so the files stay closed. {errorText(board.error, "")}</p>}
      <RegisterCard
        title={`Client compliance files · ${monthTitle(ym)}`}
        subtitle="Opens client by client once payroll is approved. Tick the documents, check them and generate one file. The ticks are remembered for the next month."
        tabs={<RegisterTabs label="Client files" value={tab} onChange={setTab} items={[{ value: "all", label: "All clients", count: all.length }, { value: "closed", label: "Closed: payroll not approved", count: count("closed") }, { value: "todo", label: "To generate", count: count("todo") }, { value: "done", label: "Downloaded, not sent", count: count("done") }, { value: "sent", label: "Sent to client", count: count("sent") }, ...(count("none") ? [{ value: "none", label: "No payroll this month", count: count("none") }] : [])]} />}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search client, ID or organisation" />}
        count={`${list.length.toLocaleString("en-IN")} clients`}
      >
        <table className="ios-table w-full">
          <thead><tr><th>Client</th><th>Client ID</th><th>Organisation</th><th>State</th><th>Payroll period</th><th>Documents</th><th>Status</th><th aria-label="Open" /></tr></thead>
          <tbody>
            {list.slice(0, shown).map((c) => {
              const mine = clean(docs.data?.get(c.id));
              return (
                <tr key={c.id} className="cursor-pointer" onClick={() => setOpen(c)}>
                  <td data-label="Client"><RegisterNameCell name={c.name} /></td>
                  <td data-label="Client ID" className="tabular-nums">{c.code}</td>
                  <td data-label="Organisation"><span title={c.organisation}>{c.organisation || "-"}</span></td>
                  <td data-label="State">{c.state || "-"}</td>
                  <td data-label="Payroll period" className="tabular-nums">{dmy(c.start)} to {dmy(c.end)}</td>
                  <td data-label="Documents">{mine.length} of {CLIENT_DOCS.length}</td>
                  <td data-label="Status"><StagePill stage={stage(c.id)} at={statuses?.get(c.id)?.sent_at ?? made.get(c.id)} /></td>
                  <td><Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setOpen(c); }}>Open</Button></td>
                </tr>
              );
            })}
            {!list.length && (
              <tr><td colSpan={8} className="py-10 text-center text-[13px] text-muted-foreground">
                {clients.isLoading ? "Loading clients…" : clients.error ? `Could not read the clients. ${errorText(clients.error, "")}` : "No client matches."}
              </td></tr>
            )}
          </tbody>
        </table>
        {list.length > shown && <button type="button" className="w-full border-t border-border px-4 py-3 text-[13px] text-accent hover:bg-secondary/40" onClick={() => setShown((n) => n + STEP)}>Show more ({(list.length - shown).toLocaleString("en-IN")} left)</button>}
      </RegisterCard>
      {open && docs.data && <ComplianceClientDialog key={open.id + ym} client={open} clients={clients.data ?? []} ym={ym} records={records.data} initial={clean(docs.data.get(open.id))} onClose={() => setOpen(null)} />}
    </>
  );
}

function StagePill({ stage, at }: { stage: string; at?: string }) {
  const day = at ? ` ${new Date(at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}` : "";
  if (stage === "wait") return <span className="text-muted-foreground">…</span>;
  const [tone, label] = stage === "sent" ? ["bg-success/15 text-success", `Sent${day}`] : stage === "done" ? ["bg-brand-soft text-foreground", `Downloaded${day}`] : stage === "closed" ? ["bg-warning/15 text-foreground", "Payroll not approved"] : stage === "none" ? ["bg-secondary text-muted-foreground", "No payroll"] : stage === "checked" ? ["bg-success/15 text-success", "Checked"] : ["bg-secondary text-muted-foreground", "To generate"];
  return <Badge variant="outline" className={cn("border-transparent font-medium", tone)}>{label}</Badge>;
}
