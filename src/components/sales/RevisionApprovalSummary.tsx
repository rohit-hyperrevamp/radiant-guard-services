// What leadership reads before deciding a rate revision (owner 22-Dec): first the client and the reason
// (asking to start), then — for the final approval — the start date, the client's answer, current vs
// revised rates per role side by side, the arrears for closed months and the documents sent to the client.
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, FileText, MessageSquareQuote, Paperclip } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { cn } from "@/lib/utils";

type CompareRow = { section: string; name: string; current: number; revised: number; diff: number; total?: boolean };
type RoleCompare = { role: string; quantity: number; shift_hours?: number; current: number; revised: number; rows?: CompareRow[] };
type ArrearsLine = { period_start: string; period_end: string; old_amount: number; new_amount: number; amount: number; role?: string };
type PayLine = { employee_code?: string; full_name?: string; role?: string; period_start: string; period_end: string; amount: number; net: number };
type Payload = {
  unit_name?: string; unit_code?: string; contract_code?: string; effective_from?: string; client_answer?: string; sent_to?: string;
  comparison_path?: string | null; notice_files?: { path: string; name: string }[] | null;
  compare?: RoleCompare[]; backdated?: boolean; first_open?: string | null;
  arrears_total?: number; pay_arrears_total?: number; pay_arrears_net?: number; pay_arrears_people?: number; arrears_lines?: ArrearsLine[]; pay_arrears_lines?: PayLine[];
};

const rs = (n: number | undefined | null) => `₹${Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const signed = (n: number) => (n > 0 ? `+${rs(n)}` : n < 0 ? `−${rs(-n)}` : rs(0));

async function openFile(path: string, name: string) {
  const { data, error } = await supabase.storage.from("contract-copies").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return toast.error(error?.message ?? "Could not open the file");
  if (!openFileInViewer({ url: data.signedUrl, name })) window.open(data.signedUrl, "_blank", "noopener");
}

/** Asking to start: who, which client, and why — the first thing leadership reads. */
export function RevisionAskSummary({ payload, reason }: { payload: unknown; reason: string | null }) {
  const p = (payload ?? {}) as Payload;
  return (
    <div className="rounded-2xl border-2 border-amber-500/60 bg-amber-500/10 p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">Wants to revise the rates of</div>
      <div className="text-lg font-semibold">{p.unit_name ?? "Client"}</div>
      <div className="text-xs text-muted-foreground">{[p.unit_code, p.contract_code].filter(Boolean).join(" · ")}</div>
      <div className="mt-3 flex items-start gap-2 rounded-xl bg-card p-3">
        <MessageSquareQuote className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div>
          <div className="text-xs text-muted-foreground">Why</div>
          <div className="whitespace-pre-wrap text-base">{reason?.trim() || "—"}</div>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Approve to let them enter the revised rates and send them to the client. Nothing changes in the contract yet.</p>
    </div>
  );
}

/** Final approval: everything in one go. */
export function RevisionApprovalSummary({ payload, reason }: { payload: unknown; reason: string | null }) {
  const p = (payload ?? {}) as Payload;
  const roles = p.compare ?? [];
  const [open, setOpen] = useState(0);
  const monthlyNow = roles.reduce((s, r) => s + r.current * (r.quantity || 0), 0);
  const monthlyNew = roles.reduce((s, r) => s + r.revised * (r.quantity || 0), 0);
  // By place in the list: a client may have the same post twice (8-hour and 12-hour duty).
  const role = roles[open] ?? null;
  const nameOf = (r: (typeof roles)[number]) => (r.shift_hours ? `${r.role} · ${r.shift_hours}-hour duty` : r.role);
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl bg-secondary/50 p-3">
          <div className="text-xs text-muted-foreground">Client</div>
          <div className="font-semibold">{p.unit_name ?? "—"}</div>
          <div className="text-xs text-muted-foreground">{[p.unit_code, p.contract_code].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="rounded-xl bg-secondary/50 p-3">
          <div className="text-xs text-muted-foreground">New rates from</div>
          <div className="font-semibold">{day(p.backdated && p.first_open ? p.first_open : p.effective_from)}</div>
          {p.backdated ? <div className="text-xs text-amber-700 dark:text-amber-300">Client agreed {day(p.effective_from)} — earlier days are arrears</div> : null}
        </div>
        <div className="rounded-xl bg-secondary/50 p-3">
          <div className="text-xs text-muted-foreground">Client's answer</div>
          <div className="text-sm">{p.client_answer?.trim() || "Accepted"}</div>
          {p.sent_to ? <div className="truncate text-xs text-muted-foreground" title={p.sent_to}>Sent to {p.sent_to}</div> : null}
        </div>
      </div>
      {reason ? <div className="text-sm"><span className="text-muted-foreground">Why: </span>{reason}</div> : null}

      {roles.length > 0 && (
        <div className="rounded-2xl border border-border p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">Current vs revised</div>
            <div className="text-sm tabular-nums">
              Per month (all people): {rs(monthlyNow)} → <b>{rs(monthlyNew)}</b>{" "}
              <span className={cn("font-semibold", monthlyNew - monthlyNow >= 0 ? "text-emerald-600" : "text-destructive")}>{signed(monthlyNew - monthlyNow)}</span>
            </div>
          </div>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr><th className="py-1 text-left">Designation</th><th className="text-right">People</th><th className="text-right">Current / person</th><th className="text-right">Revised / person</th><th className="text-right">Difference</th></tr>
            </thead>
            <tbody>
              {roles.map((r, i) => (
                <tr key={`${r.role}-${i}`} className={cn("cursor-pointer border-t border-border hover:bg-muted/40", open === i && "bg-primary/5")} onClick={() => setOpen(i)}>
                  <td className="py-1.5 font-medium">{nameOf(r)}</td>
                  <td className="text-right tabular-nums">{r.quantity}</td>
                  <td className="text-right tabular-nums">{rs(r.current)}</td>
                  <td className="text-right font-semibold tabular-nums">{rs(r.revised)}</td>
                  <td className={cn("text-right font-semibold tabular-nums", r.revised - r.current >= 0 ? "text-emerald-600" : "text-destructive")}>{signed(r.revised - r.current)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {role?.rows?.length ? (
            <details className="mt-2 rounded-lg border border-border p-2" open>
              <summary className="cursor-pointer text-sm font-medium">{nameOf(role)} — line by line (per person per month)</summary>
              <table className="mt-1 w-full text-xs">
                <thead className="text-muted-foreground"><tr><th className="py-1 text-left">Item</th><th className="text-right">Current</th><th className="text-right">Revised</th><th className="text-right">Difference</th></tr></thead>
                <tbody>
                  {role.rows.map((x, i) => (
                    <tr key={`${x.section}-${x.name}-${i}`} className={cn("border-t border-border", x.total && "font-semibold")}>
                      <td className="py-1">{x.name}</td>
                      <td className="text-right tabular-nums">{rs(x.current)}</td>
                      <td className="text-right tabular-nums">{rs(x.revised)}</td>
                      <td className={cn("text-right tabular-nums", x.diff > 0 ? "text-emerald-600" : x.diff < 0 ? "text-destructive" : "text-muted-foreground")}>{signed(x.diff)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}
        </div>
      )}

      {p.backdated ? (
        <div className="space-y-2 rounded-2xl border-2 border-amber-500/60 bg-amber-500/10 p-3">
          <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-600" /> Backdated — arrears for months already invoiced / paid</div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-card p-2"><div className="text-xs text-muted-foreground">Client pays extra (before GST)</div><div className="text-lg font-semibold tabular-nums">{rs(p.arrears_total)}</div></div>
            <div className="rounded-lg bg-card p-2"><div className="text-xs text-muted-foreground">Staff get extra · {p.pay_arrears_people ?? 0} people</div><div className="text-lg font-semibold tabular-nums">{rs(p.pay_arrears_total)}</div><div className="text-[11px] text-muted-foreground">take-home {rs(p.pay_arrears_net)}</div></div>
          </div>
          {(p.arrears_lines ?? []).length > 0 && (
            <table className="w-full text-xs">
              <thead className="text-muted-foreground"><tr><th className="py-1 text-left">Client · designation</th><th className="text-left">Days</th><th className="text-right">Arrears</th></tr></thead>
              <tbody>{(p.arrears_lines ?? []).map((a, i) => (
                <tr key={`${a.period_start}-${i}`} className="border-t border-border"><td className="py-1">{a.role}</td><td>{day(a.period_start)} – {day(a.period_end)}</td><td className="text-right font-semibold tabular-nums">{rs(a.amount)}</td></tr>
              ))}</tbody>
            </table>
          )}
          {(p.pay_arrears_lines ?? []).length > 0 && (
            <details className="rounded-lg bg-card p-2 text-xs">
              <summary className="cursor-pointer font-medium">Staff — each person's arrears ({(p.pay_arrears_lines ?? []).length})</summary>
              <table className="mt-1 w-full">
                <thead className="text-muted-foreground"><tr><th className="py-1 text-left">Employee</th><th className="text-left">Designation</th><th className="text-left">Days</th><th className="text-right">Gross</th><th className="text-right">Take-home</th></tr></thead>
                <tbody>{(p.pay_arrears_lines ?? []).map((l, i) => (
                  <tr key={`${l.employee_code}-${i}`} className="border-t border-border"><td className="py-1">{l.employee_code ? `${l.employee_code} · ` : ""}{l.full_name}</td><td>{l.role}</td><td>{day(l.period_start)} – {day(l.period_end)}</td><td className="text-right tabular-nums">{rs(l.amount)}</td><td className="text-right font-semibold tabular-nums">{rs(l.net)}</td></tr>
                ))}</tbody>
              </table>
            </details>
          )}
          <p className="text-xs text-muted-foreground">Closed months keep their invoices and payslips. After approval finance chooses: arrears invoice / pay now, or add to the next invoice / payroll.</p>
        </div>
      ) : null}

      {(p.comparison_path || (p.notice_files ?? []).length > 0) && (
        <div className="flex flex-wrap gap-2">
          {p.comparison_path ? (
            <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs hover:bg-muted" onClick={() => void openFile(p.comparison_path!, "Rate comparison.pdf")}>
              <FileText className="h-3.5 w-3.5" /> Comparison sent to the client
            </button>
          ) : null}
          {(p.notice_files ?? []).map((f) => (
            <button key={f.path} type="button" className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs hover:bg-muted" onClick={() => void openFile(f.path, f.name)}>
              <Paperclip className="h-3.5 w-3.5" /> {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
