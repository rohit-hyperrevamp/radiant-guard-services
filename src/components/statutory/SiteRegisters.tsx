import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FittedDocument } from "@/components/FittedDocument";
import { printStatutorySheets } from "@/components/statutory/print-forms";
import {
  REGISTER_FORMS,
  dailyRate,
  deductionSummary,
  mergePayRows,
  moneyText,
  musterGrid,
  periodDays,
  ruleSetForState,
  specialDeductions,
  wageSplit,
  type AttendanceMark,
  type RegisterKind,
  type RegisterPayRow,
  type RuleSet,
} from "@/lib/site-registers";

/** A4 landscape in points. */
const W = 842;
const H = 595;
const FONT = "Arimo, Arial, Helvetica, sans-serif";
const fmt = (d: string) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-GB") : "");
const chunk = <T,>(list: T[], size: number) => Array.from({ length: Math.max(1, Math.ceil(list.length / size)) }, (_, i) => list.slice(i * size, i * size + size));

type Context = {
  contractor: string;
  establishment: string;
  principal: string;
  nature: string;
  period: string;
  state: string | null;
  profiles: Map<string, { father: string; gender: string; joining: string }>;
  marks: AttendanceMark[];
};

async function loadContext(unitId: string, start: string, end: string, rows: RegisterPayRow[]): Promise<Context> {
  const ids = [...new Set(rows.map((r) => r.candidateId))];
  const [unitRes, orgRes, people, marks] = await Promise.all([
    supabase
      .from("units")
      .select("name,code,shipping_address1,shipping_address2,shipping_city,shipping_state,billing_state,client_state,pt_state,customers(name,billing_address1,billing_address2,billing_city,billing_state)" as never)
      .eq("id", unitId)
      .maybeSingle(),
    supabase.from("org_settings").select("company_name,registered_address").maybeSingle(),
    fetchInChunks<{ id: string; gender: string | null; preferred_joining_date: string | null; other_info: Record<string, unknown> | null }>(ids, (c, a, b) =>
      supabase.from("candidates").select("id,gender,preferred_joining_date,other_info").in("id", c).order("id").range(a, b),
    ),
    fetchAllPages<AttendanceMark>((a, b) =>
      supabase
        .from("attendance_entries")
        .select("candidate_id,entry_date,code,ot_hours")
        .eq("unit_id", unitId)
        .gte("entry_date", start)
        .lte("entry_date", end)
        .order("id")
        .range(a, b),
    ),
  ]);
  if (unitRes.error) throw unitRes.error;
  const u = (unitRes.data ?? {}) as Record<string, any>;
  const cust = (u.customers ?? {}) as Record<string, any>;
  const org = (orgRes.data ?? {}) as Record<string, any>;
  const join = (...p: unknown[]) => p.map((x) => String(x ?? "").trim()).filter(Boolean).join(", ");
  const designations = [...new Set(rows.flatMap((r) => (r.designation ?? "").split(" / ")).filter(Boolean))];
  return {
    contractor: join(org.company_name, org.registered_address),
    establishment: join(u.name, u.shipping_address1, u.shipping_address2, u.shipping_city),
    principal: join(cust.name || u.name, cust.billing_address1, cust.billing_address2, cust.billing_city),
    nature: join(designations.join(", ") || "Security services", u.shipping_city),
    period: `${fmt(start)} to ${fmt(end)}`,
    // First real state value (imported sites can hold the text "Null Null Null").
    state: [u.pt_state, u.client_state, u.shipping_state, u.billing_state].map((v) => String(v ?? "").trim()).find((v) => v && !/^(null\s*)+$/i.test(v)) ?? null,
    profiles: new Map(
      people.map((p) => [
        p.id,
        {
          father: String(p.other_info?.father_name ?? p.other_info?.husband_name ?? "").trim(),
          gender: /^f/i.test(p.gender ?? "") ? "F" : /^m/i.test(p.gender ?? "") ? "M" : "",
          joining: p.preferred_joining_date ?? "",
        },
      ]),
    ),
    marks: marks.filter((m) => ids.includes(m.candidate_id)),
  };
}

const cell: React.CSSProperties = { border: "0.5pt solid #000", padding: "1pt 2pt", verticalAlign: "middle" };
const num: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };

function Page({ kind, rules, ctx, page, pages, draft, children }: { kind: RegisterKind; rules: RuleSet; ctx: Context; page: number; pages: number; draft: boolean; children: ReactNode }) {
  const f = REGISTER_FORMS[rules][kind];
  return (
    <div className="stat-sheet" data-size={`${W}pt ${H}pt`} style={{ width: `${W}pt`, height: `${H}pt`, fontFamily: FONT, fontSize: "7pt", padding: "18pt 22pt", boxSizing: "border-box" }}>
      <div style={{ textAlign: "center", lineHeight: 1.25 }}>
        <div style={{ fontWeight: 700, fontSize: "10pt" }}>{f.form}</div>
        <div>{f.rule}</div>
        <div style={{ fontWeight: 700, fontSize: "9pt" }}>{f.title}</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: "18pt", rowGap: "1pt", margin: "5pt 0 5pt" }}>
        <div><b>Name and address of contractor:</b> {ctx.contractor}</div>
        <div><b>Name and address of principal employer:</b> {ctx.principal}</div>
        <div><b>Nature and location of work:</b> {ctx.nature}</div>
        <div><b>Name and address of establishment in/under which contract is carried on:</b> {ctx.establishment}</div>
        <div><b>Wage period:</b> {ctx.period}</div>
        <div style={{ textAlign: "right" }}>Page {page} of {pages}</div>
      </div>
      {children}
      {draft && (
        <div style={{ position: "absolute", left: "22pt", bottom: "6pt", fontSize: "7pt", color: "#b00" }}>
          DRAFT — payroll for this period is not processed yet; figures can still change.
        </div>
      )}
    </div>
  );
}

function Nil() {
  return <div style={{ border: "0.5pt solid #000", padding: "24pt", textAlign: "center", fontSize: "11pt", fontWeight: 700 }}>NIL</div>;
}

export function SiteRegistersDialog({
  unitId,
  start,
  end,
  rows: rawRows,
  final,
  onClose,
}: {
  unitId: string;
  start: string;
  end: string;
  rows: RegisterPayRow[];
  /** true = processed payroll snapshot; false = live figures, printed as DRAFT. */
  final: boolean;
  onClose: () => void;
}) {
  const rows = useMemo(() => mergePayRows(rawRows), [rawRows]);
  const ctxQ = useQuery({
    queryKey: ["site-registers-context", unitId, start, end, rows.map((r) => r.candidateId).join(",")],
    queryFn: () => loadContext(unitId, start, end, rows),
    staleTime: 0,
  });
  const [rulesPick, setRulesPick] = useState<RuleSet | null>(null);
  const [busy, setBusy] = useState(false);
  const sheets = useRef<HTMLDivElement>(null);
  const ctx = ctxQ.data;
  const rules: RuleSet = rulesPick ?? ruleSetForState(ctx?.state);
  const dates = useMemo(() => periodDays(start, end), [start, end]);
  const grid = useMemo(() => (ctx ? musterGrid(dates, ctx.marks) : new Map()), [ctx, dates]);
  const draft = !final;

  async function print() {
    if (!sheets.current) return;
    setBusy(true);
    try {
      await printStatutorySheets(sheets.current, `Registers ${ctx?.establishment.split(",")[0] ?? ""} ${start} to ${end}`, false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not print");
    } finally {
      setBusy(false);
    }
  }

  const profile = (id: string) => ctx?.profiles.get(id) ?? { father: "", gender: "", joining: "" };
  const musterPages = chunk(rows, 9);
  const wagePages = chunk(rows, 15);
  const slipPages = chunk(rows, 4);
  const otRows = rows.filter((r) => r.edDays > 0 || wageSplit(r.earnings).overtime > 0);
  const otPages = chunk(otRows, 15);
  const special = (["damage", "fines", "advances"] as const).map((k) => ({ k, items: specialDeductions(rows, k) }));

  const content = ctx && (
    <div ref={sheets} className="mx-auto flex w-max flex-col items-center gap-4">
      {/* Muster roll */}
      {musterPages.map((list, pi) => (
        <Page key={`m${pi}`} kind="muster" rules={rules} ctx={ctx} page={pi + 1} pages={musterPages.length} draft={draft}>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "6pt", tableLayout: "fixed" }}>
            <thead>
              <tr>
                <th style={{ ...cell, width: "14pt" }}>Sl.</th>
                <th style={{ ...cell, width: "30pt" }}>Emp ID</th>
                <th style={{ ...cell, width: "78pt" }}>Name of workman / Father's or Husband's name</th>
                <th style={{ ...cell, width: "12pt" }}>Sex</th>
                <th style={{ ...cell, width: "14pt" }}></th>
                {dates.map((d) => (
                  <th key={d} style={{ ...cell, padding: 0, textAlign: "center" }}>{Number(d.slice(8))}</th>
                ))}
                <th style={{ ...cell, width: "24pt" }}>Paid days</th>
                <th style={{ ...cell, width: "20pt" }}>ED</th>
                <th style={{ ...cell, width: "40pt" }}>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r, i) => {
                const g = grid.get(r.candidateId);
                const p = profile(r.candidateId);
                return [
                  <tr key={r.candidateId + "a"}>
                    <td style={cell} rowSpan={2}>{pi * 9 + i + 1}</td>
                    <td style={cell} rowSpan={2}>{r.employeeCode}</td>
                    <td style={cell} rowSpan={2}><b>{r.name}</b><br />{p.father}<br /><span style={{ color: "#444" }}>{r.designation}</span></td>
                    <td style={cell} rowSpan={2}>{p.gender}</td>
                    <td style={cell}>Att</td>
                    {dates.map((d, di) => <td key={d} style={{ ...cell, padding: 0, textAlign: "center" }}>{g?.codes[di] ?? ""}</td>)}
                    <td style={num} rowSpan={2}>{r.paidDays}</td>
                    <td style={num} rowSpan={2}>{r.edDays || ""}</td>
                    <td style={cell} rowSpan={2}></td>
                  </tr>,
                  <tr key={r.candidateId + "b"}>
                    <td style={cell}>ED</td>
                    {dates.map((d, di) => <td key={d} style={{ ...cell, padding: 0, textAlign: "center" }}>{g?.ed[di] ? g.ed[di] : ""}</td>)}
                  </tr>,
                ];
              })}
            </tbody>
          </table>
          <div style={{ marginTop: "4pt" }}>Att = attendance code as saved (P present, A absent, WO weekly off, PH holiday, L leave); ED = extra duty in duties.</div>
        </Page>
      ))}

      {/* Register of wages */}
      {wagePages.map((list, pi) => (
        <Page key={`w${pi}`} kind="wages" rules={rules} ctx={ctx} page={pi + 1} pages={wagePages.length} draft={draft}>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "6.5pt", tableLayout: "fixed" }}>
            <thead>
              <tr>
                <th style={{ ...cell, width: "16pt" }} rowSpan={2}>Sl. No.</th>
                <th style={{ ...cell, width: "80pt" }} rowSpan={2}>Name of workman</th>
                <th style={{ ...cell, width: "34pt" }} rowSpan={2}>Sl. No. in register of workmen</th>
                <th style={{ ...cell, width: "56pt" }} rowSpan={2}>Designation / nature of work</th>
                <th style={{ ...cell, width: "28pt" }} rowSpan={2}>No. of days worked</th>
                <th style={{ ...cell, width: "22pt" }} rowSpan={2}>Units of work done</th>
                <th style={{ ...cell, width: "34pt" }} rowSpan={2}>Daily rate of wages</th>
                <th style={cell} colSpan={4}>Amount of wages earned</th>
                <th style={{ ...cell, width: "40pt" }} rowSpan={2}>Total</th>
                <th style={{ ...cell, width: "92pt" }} rowSpan={2}>Deductions, if any (nature)</th>
                <th style={{ ...cell, width: "40pt" }} rowSpan={2}>Net amount paid</th>
                <th style={{ ...cell, width: "40pt" }} rowSpan={2}>Signature / thumb impression</th>
                <th style={{ ...cell, width: "30pt" }} rowSpan={2}>Initial of contractor</th>
              </tr>
              <tr>
                <th style={cell}>Basic</th>
                <th style={cell}>DA</th>
                <th style={cell}>Overtime (ED)</th>
                <th style={cell}>Other cash payments</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r, i) => {
                const s = wageSplit(r.earnings);
                const d = deductionSummary(r.deductions);
                return (
                  <tr key={r.candidateId} style={{ height: "22pt" }}>
                    <td style={cell}>{pi * 15 + i + 1}</td>
                    <td style={cell}>{r.name}</td>
                    <td style={cell}>{r.employeeCode}</td>
                    <td style={cell}>{r.designation}</td>
                    <td style={num}>{r.paidDays}{r.edDays ? ` (ED ${r.edDays})` : ""}</td>
                    <td style={cell}>—</td>
                    <td style={num}>{moneyText(dailyRate(r))}</td>
                    <td style={num}>{moneyText(s.basic)}</td>
                    <td style={num}>{moneyText(s.da)}</td>
                    <td style={num}>{moneyText(s.overtime)}</td>
                    <td style={{ ...num, whiteSpace: "normal", fontSize: "5.5pt" }} title={s.otherDetail}>{moneyText(s.other)}</td>
                    <td style={num}>{moneyText(r.gross)}</td>
                    <td style={{ ...cell, fontSize: "5.5pt" }}>{d.detail || "—"}{d.total ? <b> = {moneyText(d.total)}</b> : null}</td>
                    <td style={num}><b>{moneyText(r.netPay)}</b></td>
                    <td style={cell}></td>
                    <td style={cell}></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Page>
      ))}

      {/* Wage slips: four per page */}
      {slipPages.map((list, pi) => (
        <Page key={`s${pi}`} kind="slip" rules={rules} ctx={ctx} page={pi + 1} pages={slipPages.length} draft={draft}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8pt" }}>
            {list.map((r) => {
              const s = wageSplit(r.earnings);
              const d = deductionSummary(r.deductions);
              return (
                <div key={r.candidateId} style={{ border: "0.75pt solid #000", padding: "5pt", fontSize: "7pt", lineHeight: 1.35 }}>
                  <div style={{ textAlign: "center", fontWeight: 700 }}>{REGISTER_FORMS[rules].slip.form} — WAGE SLIP</div>
                  <div><b>Name of workman:</b> {r.name} ({r.employeeCode}) · <b>Father:</b> {profile(r.candidateId).father || "—"}</div>
                  <div><b>Nature and location of work:</b> {r.designation} · {ctx.establishment.split(",")[0]}</div>
                  <div><b>For the month/period:</b> {ctx.period}</div>
                  <table style={{ borderCollapse: "collapse", width: "100%", marginTop: "3pt" }}>
                    <tbody>
                      <tr><td style={cell}>1. No. of days worked</td><td style={num}>{r.paidDays}{r.edDays ? ` (incl. ED ${r.edDays})` : ""}</td></tr>
                      <tr><td style={cell}>2. No. of units worked (piece-rate)</td><td style={num}>—</td></tr>
                      <tr><td style={cell}>3. Rate of daily wages</td><td style={num}>{moneyText(dailyRate(r))}</td></tr>
                      <tr><td style={cell}>4. Amount of overtime wages</td><td style={num}>{moneyText(s.overtime)}</td></tr>
                      <tr><td style={cell}>5. Gross wages payable</td><td style={num}>{moneyText(r.gross)}</td></tr>
                      <tr><td style={cell}>6. Deductions, if any{d.detail ? ` (${d.detail})` : ""}</td><td style={num}>{moneyText(d.total)}</td></tr>
                      <tr><td style={cell}><b>7. Net amount of wages paid</b></td><td style={num}><b>{moneyText(r.netPay)}</b></td></tr>
                    </tbody>
                  </table>
                  <div style={{ marginTop: "8pt", display: "flex", justifyContent: "space-between" }}>
                    <span>Signature of workman</span>
                    <span>Initial of contractor / representative</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Page>
      ))}

      {/* Overtime */}
      {otPages.map((list, pi) => (
        <Page key={`o${pi}`} kind="overtime" rules={rules} ctx={ctx} page={pi + 1} pages={otPages.length} draft={draft}>
          {list.length === 0 ? <Nil /> : (
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "6.5pt" }}>
              <thead>
                <tr>
                  {["Sl. No.", "Name of workman", "Father's / Husband's name", "Sex", "Designation", "Dates on which overtime (extra duty) worked", "Total extra duty (duties)", "Normal daily rate", "Overtime earnings", "Date of payment"].map((h) => <th key={h} style={cell}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {list.map((r, i) => {
                  const g = grid.get(r.candidateId);
                  const days = g ? dates.filter((_, di) => g.ed[di] > 0).map((d) => `${Number(d.slice(8))}${g.ed[dates.indexOf(d)] !== 1 ? `(${g.ed[dates.indexOf(d)]})` : ""}`).join(", ") : "";
                  return (
                    <tr key={r.candidateId}>
                      <td style={cell}>{pi * 15 + i + 1}</td>
                      <td style={cell}>{r.name} ({r.employeeCode})</td>
                      <td style={cell}>{profile(r.candidateId).father}</td>
                      <td style={cell}>{profile(r.candidateId).gender}</td>
                      <td style={cell}>{r.designation}</td>
                      <td style={cell}>{days}</td>
                      <td style={num}>{r.edDays}</td>
                      <td style={num}>{moneyText(dailyRate(r))}</td>
                      <td style={num}>{moneyText(wageSplit(r.earnings).overtime)}</td>
                      <td style={cell}></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Page>
      ))}

      {/* Fines / damage or loss / advances: entries or NIL */}
      {special.map(({ k, items }) => (
        <Page key={k} kind={k} rules={rules} ctx={ctx} page={1} pages={1} draft={draft}>
          {items.length === 0 ? <Nil /> : (
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "7pt" }}>
              <thead>
                <tr>{["Sl. No.", "Name of workman", "Emp ID", "Designation", "Particulars", "Amount", "Wage period of recovery", "Remarks"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {items.map((it, i) => (
                  <tr key={i}>
                    <td style={cell}>{i + 1}</td>
                    <td style={cell}>{it.row.name}</td>
                    <td style={cell}>{it.row.employeeCode}</td>
                    <td style={cell}>{it.row.designation}</td>
                    <td style={cell}>{it.name}</td>
                    <td style={num}>{moneyText(it.amount)}</td>
                    <td style={cell}>{ctx.period}</td>
                    <td style={cell}></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Page>
      ))}
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent size="document" className="flex h-[calc(100dvh-1.5rem)] flex-col overflow-hidden">
        <DialogHeader className="shrink-0 pr-10">
          <DialogTitle>Monthly registers — {fmt(start)} to {fmt(end)}</DialogTitle>
        </DialogHeader>
        <div className="flex shrink-0 flex-wrap items-center gap-2 text-[12px]">
          <span className={final ? "rounded-full bg-success/12 px-2 py-0.5 text-success" : "rounded-full bg-warning/15 px-2 py-0.5 text-warning"}>
            {final ? "From processed payroll" : "DRAFT — payroll not processed yet"}
          </span>
          <span className="text-muted-foreground">{rows.length} employees · muster roll, register of wages, wage slips, overtime, fines, deductions for damage/loss, advances</span>
          <label className="ml-auto flex items-center gap-1.5 text-muted-foreground">
            Form numbers
            <select className="rounded-md border border-border bg-background px-2 py-1 text-foreground" value={rules} onChange={(e) => setRulesPick(e.target.value as RuleSet)}>
              <option value="central">Central CLRA rules (XVI, XVII, XIX…)</option>
              <option value="maharashtra">Maharashtra rules (XII, XIII, XV…)</option>
            </select>
          </label>
          <Button size="sm" onClick={() => void print()} disabled={!ctx || busy || rows.length === 0}>
            {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Printer className="mr-1 h-3.5 w-3.5" />} Print / Save PDF
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-muted p-3">
          {ctxQ.isLoading ? (
            <p className="p-6 text-sm text-muted-foreground">Loading attendance and employee details…</p>
          ) : ctxQ.isError ? (
            <p className="p-6 text-sm text-destructive">Could not load the site's details: {String((ctxQ.error as Error)?.message ?? "")}</p>
          ) : rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No one has payroll for this period.</p>
          ) : (
            <FittedDocument>{content}</FittedDocument>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
