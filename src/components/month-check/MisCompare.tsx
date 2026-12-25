import { useDeferredValue, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { CharterPagination } from "@/components/CharterPagination";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fmtMoney } from "@/lib/contract-finance";
import { formatDutyQty } from "@/lib/duty-days";
import { errorText } from "@/lib/form-copy";
import type { CheckResult } from "@/lib/month-check";
import { fetchSiteIdentities } from "@/lib/month-check-load";
import {
  compareMis, guessMisColumns, MIS_FIELDS, readMisFile, readMisRows,
  type Cell, type MisColumns, type MisField, type MisResult, type MisSheet, type MisSite,
} from "@/lib/month-check-mis";
import { rankBySearch } from "@/lib/search-match";

const PAGE_SIZE = 25;
const NONE = "none";
const qty = (n: number | null) => (n == null ? "—" : formatDutyQty(n));
const money = (n: number | null) => (n == null ? "—" : fmtMoney(n));
const gap = (n: number | null, show: (n: number) => string) => (n == null ? "—" : `${n > 0 ? "+" : ""}${show(n)}`);
const rates = (list: number[]) => (list.length ? list.slice(0, 3).map((r) => fmtMoney(r)).join(" / ") + (list.length > 3 ? ` +${list.length - 3}` : "") : "—");
const columnName = (i: number): string => (i >= 26 ? columnName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/** The file in hand: only ever in this browser tab's memory. */
export type MisDraft = { file: string; sheets: MisSheet[]; sheet: number; headerRow: number; columns: MisColumns; dutiesIncludeOt: boolean };
type Tab = "differences" | "matched" | "mis" | "radiant";

function toMisSites(results: CheckResult[], identities: Awaited<ReturnType<typeof fetchSiteIdentities>> | undefined): MisSite[] {
  return results.map(({ site }) => {
    const who = identities?.get(site.id);
    const m = site.money;
    // No attendance at all is a real zero; a figure that could not be worked out stays missing.
    const none = !site.marked ? 0 : null;
    return {
      id: site.id, code: site.code, name: site.name, alias: who?.alias ?? null, sap: who?.sap ?? null, customerId: site.customerId, customer: site.customer,
      duties: m ? m.billedDuties : none, ot: m ? m.otDuties : none, amount: m ? m.amount : none,
      rates: m ? [...new Set([...m.rates.perDay, ...m.rates.monthly, ...m.rates.ot])] : [],
    };
  });
}

export function MisCompare({ results, checking, draft, onDraft, onExport }: {
  results: CheckResult[];
  /** Our own figures are still being worked out. */
  checking: boolean;
  draft: MisDraft | null;
  onDraft: (d: MisDraft | null) => void;
  onExport: ((file: string, result: MisResult) => void) | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const ids = useMemo(() => results.map((r) => r.site.id).sort(), [results]);
  const identitiesQ = useQuery({
    queryKey: ["month-check", "identities", ids.join(",")],
    enabled: !!draft && ids.length > 0, staleTime: 5 * 60_000,
    queryFn: () => fetchSiteIdentities(ids),
  });

  const pickSheet = (file: string, sheets: MisSheet[], index: number): MisDraft => {
    const g = guessMisColumns(sheets[index].rows);
    return { file, sheets, sheet: index, headerRow: g?.headerRow ?? 0, columns: g?.columns ?? {}, dutiesIncludeOt: false };
  };
  const read = async (file: File) => {
    setReading(true);
    try {
      const sheets = await readMisFile(file);
      if (!sheets.length) { toast.error("This file has no rows. Choose the client's MIS Excel."); return; }
      // Open on the sheet whose headings look most like an MIS.
      const scores = sheets.map((s) => Object.keys(guessMisColumns(s.rows)?.columns ?? {}).length);
      onDraft(pickSheet(file.name, sheets, scores.indexOf(Math.max(...scores))));
    } catch (e) {
      toast.error(errorText(e, "This file could not be read. Save it as .xlsx and try again."));
    } finally {
      setReading(false);
    }
  };

  const sheet = draft?.sheets[draft.sheet];
  const rows = useMemo(() => (draft && sheet ? readMisRows(sheet, draft.headerRow, draft.columns) : null), [draft, sheet]);
  const identities = identitiesQ.data;
  const compared = useMemo(
    () => (rows?.rows.length && identities ? compareMis(rows.rows, toMisSites(results, identities), { dutiesIncludeOt: draft!.dutiesIncludeOt }) : null),
    [rows, identities, results, draft],
  );
  const mapped = draft && (draft.columns.code != null || draft.columns.sap != null || draft.columns.name != null)
    && (draft.columns.duties != null || draft.columns.amount != null);

  const picker = (
    <input
      ref={input} type="file" accept=".xlsx,.xls,.csv" className="sr-only" tabIndex={-1} aria-label="Client's MIS Excel"
      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }}
    />
  );
  if (!draft || !sheet) {
    return (
      <section className="rounded-[var(--r-card)] bg-card px-5 py-10 text-center">
        {picker}
        <FileSpreadsheet className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
        <h2 className="mt-3 text-lg font-medium text-foreground">Compare with the client's MIS</h2>
        <p className="mx-auto mt-1 max-w-md text-[13px] text-muted-foreground">Choose the Excel the client sent. Its duties, rates and amounts are put beside ours, client by client. The file stays on this screen and is not saved.</p>
        <Button className="mt-4 rounded-full" disabled={reading} onClick={() => input.current?.click()}>
          {reading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />} Choose Excel file
        </Button>
      </section>
    );
  }

  const header: Cell[] = sheet.rows[draft.headerRow] ?? [];
  const width = Math.max(...sheet.rows.slice(0, 60).map((r) => r.length), 0);
  const blankCell = (v: Cell) => v == null || v === "";
  const choices = Array.from({ length: width }, (_, i) => i).filter((i) => sheet.rows.slice(draft.headerRow, draft.headerRow + 60).some((r) => !blankCell(r[i])));
  const columnLabel = (i: number) => `${columnName(i)} · ${String(header[i] ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || "no heading"}`;
  const setColumn = (field: MisField, value: string) => {
    const columns = { ...draft.columns };
    if (value === NONE) delete columns[field];
    else columns[field] = Number(value);
    onDraft({ ...draft, columns });
  };
  const setHeader = (headerRow: number) => {
    const g = guessMisColumns(sheet.rows.slice(headerRow));
    onDraft({ ...draft, headerRow, columns: g?.headerRow === 0 ? g.columns : {} });
  };

  return (
    <div className="space-y-3">
      <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-6">
        {picker}
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-medium text-foreground" title={draft.file}>{draft.file}</h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Check that each heading points to the right column. The file is not saved.</p>
          </div>
          <Button variant="outline" size="sm" className="rounded-full" disabled={reading} onClick={() => input.current?.click()}><Upload className="mr-1.5 h-4 w-4" /> Another file</Button>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => onDraft(null)}><X className="mr-1.5 h-4 w-4" /> Remove</Button>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3">
          <Field label="Sheet">
            <Select value={String(draft.sheet)} onValueChange={(v) => onDraft(pickSheet(draft.file, draft.sheets, Number(v)))}>
              <SelectTrigger aria-label="Sheet"><SelectValue /></SelectTrigger>
              <SelectContent>{draft.sheets.map((s, i) => <SelectItem key={i} value={String(i)}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Heading row">
            <Select value={String(draft.headerRow)} onValueChange={(v) => setHeader(Number(v))}>
              <SelectTrigger aria-label="Heading row"><SelectValue /></SelectTrigger>
              <SelectContent>
                {sheet.rows.slice(0, 40).map((r, i) => (r.some((v) => v != null && v !== "") ? (
                  <SelectItem key={i} value={String(i)}>{`Row ${(sheet.firstRow ?? 1) + i} · ${r.filter((v) => v != null && v !== "").slice(0, 3).join(", ").replace(/\s+/g, " ").slice(0, 50)}`}</SelectItem>
                ) : null))}
              </SelectContent>
            </Select>
          </Field>
          {MIS_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <Select value={draft.columns[f.key] == null ? NONE : String(draft.columns[f.key])} onValueChange={(v) => setColumn(f.key, v)}>
                <SelectTrigger aria-label={f.label}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not in the file</SelectItem>
                  {choices.map((i) => <SelectItem key={i} value={String(i)}>{columnLabel(i)}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          ))}
        </div>
        {draft.columns.ot != null && draft.columns.duties != null && (
          <label className="mt-3 flex min-h-11 w-fit cursor-pointer items-center gap-2 text-[13px] text-foreground">
            <Checkbox checked={draft.dutiesIncludeOt} onCheckedChange={(v) => onDraft({ ...draft, dutiesIncludeOt: v === true })} />
            The Duties column already includes OT
          </label>
        )}
        {rows && rows.unread > 0 && <p className="mt-2 text-[13px] text-destructive">{`${rows.unread} ${rows.unread === 1 ? "cell is" : "cells are"} not a number in the columns chosen, and ${rows.unread === 1 ? "is" : "are"} left out. Check the columns.`}</p>}
      </section>
      {!mapped ? (
        <p className="rounded-[var(--r-card)] bg-card px-5 py-8 text-center text-[13px] text-muted-foreground">Choose the column with the client's code or branch name, and the Duties or Amount column.</p>
      ) : identitiesQ.isError ? (
        <p className="rounded-[var(--r-card)] bg-card px-5 py-8 text-center text-[13px] text-destructive">{errorText(identitiesQ.error, "Our client list could not be loaded.")}</p>
      ) : !compared || checking ? (
        <p role="status" className="rounded-[var(--r-card)] bg-card px-5 py-8 text-center text-[13px] text-muted-foreground">
          {rows && !rows.rows.length ? "No client rows found below this heading row." : "Working out our own figures. The comparison appears when they are ready."}
        </p>
      ) : (
        <MisResults res={compared} onExport={onExport ? () => onExport(draft.file, compared) : null} skipped={rows?.skipped ?? 0} />
      )}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      {children}
      {hint && <p className="text-[11.5px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

const DIFFERS = { duties: "Duties", rate: "Rate", amount: "Amount" } as const;
const BY = { code: "Client code", sap: "SAP code", name: "Name" } as const;

function MisResults({ res, onExport, skipped }: { res: MisResult; onExport: (() => void) | null; skipped: number }) {
  const [tab, setTab] = useState<Tab>("differences");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const deferredQ = useDeferredValue(q);
  const differs = useMemo(() => res.compared.filter((c) => c.differs.length || c.oursMissing), [res]);
  const matched = useMemo(() => res.compared.filter((c) => !c.differs.length && !c.oursMissing), [res]);
  const compared = useMemo(
    () => rankBySearch(tab === "matched" ? matched : differs, deferredQ, (c) => [c.site.code, c.site.sap, c.site.name, c.site.alias, c.site.customer]),
    [tab, matched, differs, deferredQ],
  );
  const mis = useMemo(() => rankBySearch(res.onlyInMis, deferredQ, (u) => [u.label]), [res, deferredQ]);
  const radiant = useMemo(() => rankBySearch(res.onlyInRadiant, deferredQ, (s) => [s.code, s.sap, s.name, s.alias, s.customer]), [res, deferredQ]);
  const total = tab === "mis" ? mis.length : tab === "radiant" ? radiant.length : compared.length;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const at = Math.min(page, pageCount - 1) * PAGE_SIZE;
  const empty = (span: number, words: string) => (
    <tr><td colSpan={span} className="px-5 py-10 text-center text-muted-foreground" data-label="">{q ? "Nothing matches this search." : words}</td></tr>
  );
  const th = "px-5 py-2", right = "px-5 py-2 text-right", td = "px-5 py-3", num = "px-5 py-3 text-right tabular-nums";
  return (
    <>
      <RegisterCard
        title="Their file against ours"
        subtitle={`Amounts are before GST. A client is matched only by its code, SAP code or exact name.${skipped ? ` ${skipped} total or blank ${skipped === 1 ? "row was" : "rows were"} skipped.` : ""}`}
        actions={onExport ? <Button variant="outline" size="sm" className="gap-1.5 rounded-full" onClick={onExport}><Download className="h-4 w-4" /> Export</Button> : undefined}
        tabs={
          <RegisterTabs
            label="Comparison" value={tab} onChange={(v) => { setTab(v as Tab); setPage(0); }}
            items={[
              { value: "differences", label: "Differences", count: differs.length },
              { value: "matched", label: "Matching", count: matched.length },
              { value: "mis", label: "Only in MIS", count: res.onlyInMis.length },
              { value: "radiant", label: "Only in Radiant", count: res.onlyInRadiant.length },
            ]}
          />
        }
        search={<RegisterSearch value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Search client, code or SAP code" />}
        count={`${total.toLocaleString("en-IN")} ${tab === "mis" ? (total === 1 ? "line" : "lines") : total === 1 ? "client" : "clients"}`}
      >
        <table className="ios-table w-full text-sm">
          {tab === "mis" ? (
            <>
              <thead><tr className="text-left text-xs text-muted-foreground"><th className={th}>In the file</th><th className={th}>Not matched because</th><th className={right}>Duties</th><th className={right}>Rate</th><th className={right}>Amount</th></tr></thead>
              <tbody>
                {mis.slice(at, at + PAGE_SIZE).map((u) => (
                  <tr key={u.label}>
                    <td className={td} data-label="In the file"><RegisterNameCell name={u.label} secondary={`Row ${u.theirs.lines[0]}`} /></td>
                    <td className={`${td} text-[13px]`} data-label="Not matched because" data-wrap="true">{u.reason}</td>
                    <td className={num} data-label="Duties">{qty(u.theirs.duties)}</td>
                    <td className={num} data-label="Rate">{rates(u.theirs.rates)}</td>
                    <td className={num} data-label="Amount">{money(u.theirs.amount)}</td>
                  </tr>
                ))}
                {!mis.length && empty(5, "Every row in the file is matched to a client.")}
              </tbody>
            </>
          ) : tab === "radiant" ? (
            <>
              <thead><tr className="text-left text-xs text-muted-foreground"><th className={th}>Client</th><th className={th}>SAP code</th><th className={right}>Our duties</th><th className={right}>Our rate</th><th className={right}>Our amount</th></tr></thead>
              <tbody>
                {radiant.slice(at, at + PAGE_SIZE).map((s) => (
                  <tr key={s.id}>
                    <td className={td} data-label="Client"><RegisterNameCell name={s.name} secondary={s.code} /></td>
                    <td className={td} data-label="SAP code">{s.sap || "—"}</td>
                    <td className={num} data-label="Our duties">{qty(s.duties)}</td>
                    <td className={num} data-label="Our rate">{rates(s.rates)}</td>
                    <td className={num} data-label="Our amount">{money(s.amount)}</td>
                  </tr>
                ))}
                {!radiant.length && empty(5, "Every client of this organization with work this month is in the file.")}
              </tbody>
            </>
          ) : (
            <>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className={th}>Client</th><th className={th}>Differs in</th>
                  <th className={right}>Their duties</th><th className={right}>Our duties</th><th className={right}>Difference</th>
                  <th className={right}>Their rate</th><th className={right}>Our rate</th>
                  <th className={right}>Their amount</th><th className={right}>Our amount</th><th className={right}>Difference</th>
                </tr>
              </thead>
              <tbody>
                {compared.slice(at, at + PAGE_SIZE).map((c) => (
                  <tr key={c.site.id}>
                    <td className={td} data-label="Client"><RegisterNameCell name={c.site.name} secondary={`${c.site.code} · by ${BY[c.by].toLowerCase()}`} /></td>
                    <td className={td} data-label="Differs in">{c.oursMissing ? "Our figure is missing" : c.differs.map((d) => DIFFERS[d]).join(", ") || "Nothing"}</td>
                    <td className={num} data-label="Their duties">{qty(c.theirs.duties)}</td>
                    <td className={num} data-label="Our duties">{qty(c.site.duties)}</td>
                    <td className={`${num} font-medium`} data-label="Duties difference">{gap(c.dutyGap, formatDutyQty)}</td>
                    <td className={num} data-label="Their rate">{rates(c.theirs.rates)}</td>
                    <td className={num} data-label="Our rate">{rates(c.site.rates)}</td>
                    <td className={num} data-label="Their amount">{money(c.theirs.amount)}</td>
                    <td className={num} data-label="Our amount">{money(c.site.amount)}</td>
                    <td className={`${num} font-medium`} data-label="Amount difference">{gap(c.amountGap, fmtMoney)}</td>
                  </tr>
                ))}
                {!compared.length && empty(10, tab === "matched" ? "No client matches fully yet." : "No differences: every matched client agrees with our figures.")}
              </tbody>
            </>
          )}
        </table>
      </RegisterCard>
      <CharterPagination page={at / PAGE_SIZE} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} noun={tab === "mis" ? "lines" : "clients"} />
    </>
  );
}
