import { useDeferredValue, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Archive, Download } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { RegisterNameCell, RegisterSearch } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadCsv } from "@/lib/csv-export";
import { errorText } from "@/lib/form-copy";
import { archiveSearch, contractRoles, monthName, nextMonth, oldRecordKinds, recordLines } from "@/lib/pages-archive";
import { useCurrentPermissions } from "@/lib/rbac";

export type OldRecord = {
  id: number; kind: string; employee_code: string | null; client_code: string | null; name: string | null; record_date: string | null;
  title: string | null; amount: number | null; status: string | null; details: Record<string, unknown>; file_path: string | null;
};
type Line = { name: string; amount: number };
const PAGE = 50;
const inr = (n: unknown) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: Math.round(Number(n || 0) * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

/** One-page reader of an old list; the database decides who may read which kind. */
function oldRecordsQuery(kind: string, q: string, month: string, from: number, to: number, count: boolean) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let qb = (supabase.from as any)("pages_record_archive")
    .select("id,kind,employee_code,client_code,name,record_date,title,amount,status,details,file_path", count ? { count: "exact" } : undefined)
    .eq("kind", kind).order("record_date", { ascending: false, nullsFirst: false }).order("id");
  if (month) qb = qb.gte("record_date", `${month}-01`).lt("record_date", nextMonth(month));
  for (const w of archiveSearch(q).split(" ").filter(Boolean)) qb = qb.or(["name", "employee_code", "client_code", "title", "status"].map((c) => `${c}.ilike.%${w}%`).join(","));
  return qb.range(from, to);
}

/** The old lists that belong to this page, in a window on the page itself. Hidden when the person may see none of them. */
export function OldRecordsButton({ kinds, label = "Old records", month }: { kinds: string[]; label?: string; /** Opens on this month, "2024-05"; the person can switch to all months. */ month?: string }) {
  const { can, canExplicit, canSub, isSuperAdmin } = useCurrentPermissions();
  const [open, setOpen] = useState(false);
  const mine = oldRecordKinds(kinds, (module) => isSuperAdmin || (module === "inventory_cost" ? canExplicit("inventory", "view_costs") : module === "inventory" ? canSub("inventory", "stock_report") : can(module)));
  if (!mine.length) return null;
  return (
    <>
      <Button type="button" variant="outline" className="rounded-full" onClick={() => setOpen(true)}><Archive className="h-4 w-4" />{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto sm:max-w-4xl">
          {open && <OldRecordsList kinds={mine} title={label} month={month} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function OldRecordsList({ kinds, title, month }: { kinds: ReturnType<typeof oldRecordKinds>; title: string; month?: string }) {
  const { canExport } = useCurrentPermissions();
  const [key, setKey] = useState(kinds[0].key);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(month ?? "");
  const [page, setPage] = useState(0);
  const [row, setRow] = useState<OldRecord | null>(null);
  const [exporting, setExporting] = useState(false);
  const term = useDeferredValue(q);
  const kind = kinds.find((k) => k.key === key) ?? kinds[0];
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["old-records", kind.key, term, only, page],
    queryFn: async () => {
      const r = await oldRecordsQuery(kind.key, term, only, page * PAGE, page * PAGE + PAGE - 1, true);
      if (r.error) throw r.error;
      return { rows: (r.data ?? []) as OldRecord[], count: (r.count ?? 0) as number };
    },
  });
  const rows = data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE));
  const exportAll = async () => {
    setExporting(true);
    try {
      const all: OldRecord[] = [];
      for (let from = 0; ; from += 1000) {
        const r = await oldRecordsQuery(kind.key, term, only, from, from + 999, false);
        if (r.error) throw r.error;
        all.push(...((r.data ?? []) as OldRecord[]));
        if ((r.data ?? []).length < 1000) break;
      }
      downloadCsv(`old-${kind.key}`, all as unknown as Record<string, unknown>[], [["record_date", "Date"], ["name", "Name"], ["employee_code", "Employee ID"], ["client_code", "Client ID"], ["title", "Detail"], ["amount", "Amount"], ["status", "Status"]].map(([k, header]) => ({ key: k, header })));
    } catch (e) {
      toast.error(errorText(e, "The export did not finish. Try again."));
    } finally {
      setExporting(false);
    }
  };
  const note: ReactNode = error
    ? <>Could not load the old records. <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></>
    : !data ? "Loading" : rows.length ? null : term ? "Nothing found. Try another name or ID." : "No records here.";

  if (row) return (
    <>
      <Button type="button" variant="outline" className="w-fit justify-self-start rounded-full" onClick={() => setRow(null)}><ArrowLeft className="h-4 w-4" />Back to the list</Button>
      <OldRecordDetail record={row} kindLabel={kind.label} />
    </>
  );
  return (
    <>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>Copied from Pages Payroll exactly as it was there. View only.</DialogDescription></DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        {kinds.length > 1 && (
          <Select value={kind.key} onValueChange={(v) => { setKey(v); setPage(0); }}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-64" aria-label="Kind of record"><SelectValue /></SelectTrigger>
            <SelectContent>{kinds.map((k) => <SelectItem key={k.key} value={k.key}>{k.label}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {month && (
          <Select value={only || "all"} onValueChange={(v) => { setOnly(v === "all" ? "" : v); setPage(0); }}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-40" aria-label="Month"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={month}>{monthName(month)}</SelectItem><SelectItem value="all">All months</SelectItem></SelectContent>
          </Select>
        )}
        <div className="min-w-0 flex-1"><RegisterSearch value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Search name or ID" /></div>
        {canExport(kind.module === "inventory_cost" ? "inventory" : kind.module) && <Button type="button" variant="outline" className="h-10 rounded-full" disabled={exporting || !data?.count} onClick={() => void exportAll()}><Download className="h-4 w-4" />{exporting ? "Preparing" : "Export"}</Button>}
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">{data ? `${data.count.toLocaleString("en-IN")} ${data.count === 1 ? "record" : "records"}${isFetching ? ", updating" : ""}` : "Loading"}</p>
      <ul className="divide-y divide-border rounded-[var(--r-card)] border border-border">
        {note && <li className="p-6 text-center text-sm text-muted-foreground">{note}</li>}
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" data-no-pill onClick={() => setRow(r)} className="flex min-h-14 w-full items-center gap-4 px-4 py-2.5 text-left hover:bg-secondary/60">
              <span className="min-w-0 flex-1"><RegisterNameCell name={r.name || r.title || "No name"} secondary={r.employee_code || r.client_code} /><span className="block truncate text-sm text-muted-foreground">{[r.title, r.status].filter(Boolean).join(" · ")}</span></span>
              <span className="shrink-0 text-right text-sm"><span className="block font-medium tabular-nums">{r.amount == null ? "" : `₹${inr(r.amount)}`}</span><span className="block text-muted-foreground">{day(r.record_date)}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button type="button" variant="outline" className="rounded-full" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm tabular-nums">Page {page + 1} of {pages.toLocaleString("en-IN")}</span>
          <Button type="button" variant="outline" className="rounded-full" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </>
  );
}

/** One old record in full, with its file when Pages had one. */
export function OldRecordDetail({ record, kindLabel }: { record: OldRecord; kindLabel?: string }) {
  return (
    <>
      <DialogHeader><DialogTitle>{record.name || record.title}</DialogTitle><DialogDescription>{kindLabel} · from Pages Payroll</DialogDescription></DialogHeader>
      {record.file_path && <OpenFile path={record.file_path} name={record.title || record.name || "Document"} />}
      {contractRoles(record.details).map((c, i) => (
        <section key={i} className="rounded-[var(--r-card)] border border-border p-4">
          <h3 className="mb-3 font-semibold">{c.role}{c.people ? <span className="font-normal text-muted-foreground"> · {c.people} {c.people === 1 ? "person" : "people"}</span> : null}</h3>
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <Lines title="Monthly rate" list={c.earnings} total={c.total || undefined} />
            {c.costs.length ? <Lines title="Employer cost" list={c.costs} /> : null}
          </div>
          {c.facts.length ? <p className="mt-3 text-sm text-muted-foreground">{c.facts.map((f) => `${f.label}: ${f.value}`).join(" · ")}</p> : null}
        </section>
      ))}
      <dl className="divide-y divide-border text-sm">
        {recordLines(record.kind === "contract" ? { ...record.details, rate: undefined } : record.details).map((l, i) => (
          <div key={i} className="grid gap-x-4 py-2 sm:grid-cols-[14rem_1fr]"><dt className="text-muted-foreground">{l.label}</dt><dd className="min-w-0 whitespace-pre-line break-words">{l.value}</dd></div>
        ))}
      </dl>
    </>
  );
}

/** The copied file, opened through a five-minute link. */
function OpenFile({ path, name }: { path: string; name: string }) {
  const { canExplicit, isSuperAdmin } = useCurrentPermissions();
  const [busy, setBusy] = useState(false);
  const show = async () => {
    setBusy(true);
    try {
      const at = path.indexOf("/");
      const { data, error } = await supabase.storage.from(path.slice(0, at)).createSignedUrl(path.slice(at + 1), 300);
      if (error) throw error;
      const file = `${name}.${path.split(".").pop()}`;
      if (!openFileInViewer({ url: data.signedUrl, name: file })) window.open(data.signedUrl, "_blank", "noopener");
    } catch (e) {
      toast.error(errorText(e, "The file did not open. Try again."));
    } finally {
      setBusy(false);
    }
  };
  if (path.startsWith("pages-registers/") && !isSuperAdmin && !canExplicit("employees", "view_sensitive"))
    return <p className="text-sm text-muted-foreground">This file has bank, PF and ESIC numbers. Only people with access to hidden details can open it.</p>;
  return <Button className="w-fit rounded-full" disabled={busy} onClick={() => void show()}>{busy ? "Opening" : "View file"}</Button>;
}

export function Lines({ title, list, total, totalLabel = "Total" }: { title: string; list: Line[] | null | undefined; total?: number; totalLabel?: string }) {
  const shown = (list ?? []).filter((x) => x.amount);
  if (!shown.length && !total) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-sm font-medium">{title}</h3>
      {shown.map((x, i) => <div key={i} className="flex justify-between gap-3 py-0.5 text-sm"><span className="min-w-0 break-words text-muted-foreground">{x.name}</span><span className="tabular-nums">{inr(x.amount)}</span></div>)}
      {total != null && <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-sm font-medium"><span>{totalLabel}</span><span className="tabular-nums">{inr(total)}</span></div>}
    </div>
  );
}
