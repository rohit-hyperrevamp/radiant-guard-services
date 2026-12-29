import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, ChevronLeft, ChevronRight, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardInfo } from "@/components/WhyHint";
import { useMonthBoard } from "@/components/ComplianceChallans";
import { filingDueDate } from "@/lib/compliance-filing";
import { HEADS, monthTitle } from "@/lib/compliance-pack";
import { nextStep, shiftYm } from "@/lib/compliance-board";
import { useCurrentPermissions } from "@/lib/rbac";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const n = (v: number) => v.toLocaleString("en-IN");
const dm = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

/** Dashboard "Compliance" (widget dashboard::w_compliance, leadership and HR): payroll → government files → client files, and what is next. */
export function ComplianceBoardCard({ ym: start }: { ym: string }) {
  const [ym, setYm] = useState(start);
  const q = useMonthBoard(ym);
  const { can } = useCurrentPermissions();
  const b = q.data;
  const next = b && nextStep(b);
  const all = b ? b.approved + b.waiting : 0;
  const payroll = { dashboard: true, month: Number(ym.slice(5)) - 1, year: Number(ym.slice(0, 4)) } as never;
  return (
    <section aria-label="Compliance" className="mt-3 rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:mt-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Compliance<CardInfo k="compliance" /></h2>
        <div className="flex items-center gap-1 text-[13px]">
          <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Previous month" onClick={() => setYm(shiftYm(ym, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="min-w-[8.5rem] text-center">{monthTitle(ym)}</span>
          <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Next month" onClick={() => setYm(shiftYm(ym, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>
      {q.error ? <p role="alert" className="mt-3 text-[13px] text-destructive">Could not read the compliance status. {errorText(q.error, "")}</p> : !b || !next ? <div aria-busy="true" className="mt-3 h-[210px] rounded-[var(--r-inner)] bg-secondary/50" /> : (
        <>
          <div className={cn("mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--r-inner)] px-3 py-2.5 text-[13px]", next.done ? "bg-success/10" : "bg-warning/12")}>
            {next.done ? <Check className="h-4 w-4 shrink-0 text-success" /> : <ArrowRight className="h-4 w-4 shrink-0 text-warning" />}
            <span className="min-w-0 flex-1 text-foreground">{!next.done && <b className="font-medium">Next: </b>}{next.text}</span>
            {next.to === "payroll" ? can("payroll") && <Button asChild size="sm" variant="outline"><Link to="/admin/payroll" search={payroll}>Open payroll</Link></Button>
              : can("compliance") && <Button asChild size="sm" variant="outline"><Link to="/admin/compliance" search={{ month: ym, section: next.to }}>Open compliance</Link></Button>}
          </div>
          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-3">
            <Stage n={1} title="Payroll approved" done={b.approved} total={all} unit="clients">
              {b.old ? <p className="text-[12px] text-muted-foreground">Paid in Pages Payroll.</p> : b.windows.map((w) => (
                <p key={w.start + w.end} className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="text-muted-foreground">{dm(w.start)} to {dm(w.end)}</span>
                  <span className="tabular-nums text-foreground">{n(w.approved)} of {n(w.approved + w.waiting)}{w.waiting > 0 && <span className="text-warning"> · {n(w.waiting)} left</span>}</span>
                </p>
              ))}
              {b.none > 0 && !b.old && <p className="text-[12px] text-muted-foreground">{n(b.none)} more clients have no attendance</p>}
            </Stage>
            <Stage n={2} title="Government files" done={b.files.length} total={HEADS.reduce((s, h) => s + h.files.length, 0)} unit="files">
              {HEADS.map((h) => {
                const have = h.files.filter((k) => b.files.includes(k)).length, due = h.key === "pf" ? filingDueDate("epf", ym) : h.key === "esic" ? filingDueDate("esic", ym) : null;
                const shut = !!b.closed && h.key !== "gst";
                return (
                  <p key={h.key} className="flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="text-muted-foreground">{h.label}{due ? `, pay by ${dm(due)}` : ""}</span>
                    <span className={cn("flex items-center gap-1", have === h.files.length ? "text-success" : "text-foreground")}>{shut ? <><Lock className="h-3 w-3" />Closed</> : have === h.files.length ? "Uploaded" : b.summaries[h.key] ? `${have} of ${h.files.length} uploaded` : "Not started"}</span>
                  </p>
                );
              })}
            </Stage>
            <Stage n={3} title="Client files sent" done={b.sent} total={b.clients_all} unit="clients">
              {([["Checked", b.checked], ["Generated", b.made], ["Sent to client", b.sent], ["Still to generate", Math.max(0, b.clients_all - b.made)]] as const).map(([label, v]) => (
                <p key={label} className="flex items-baseline justify-between gap-2 text-[12px]"><span className="text-muted-foreground">{label}</span><span className="tabular-nums text-foreground">{n(v)}</span></p>
              ))}
            </Stage>
          </div>
        </>
      )}
    </section>
  );
}

function Stage({ n: step, title, done, total, unit, children }: { n: number; title: string; done: number; total: number; unit: string; children: React.ReactNode }) {
  // 99.6% must not read as finished.
  const pct = total ? (done >= total ? 100 : Math.min(99, Math.floor((done / total) * 100))) : 0;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{step}. {title}</span>
        <span className="font-display text-lg font-semibold tabular-nums">{pct}%</span>
      </div>
      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${n(done)} of ${n(total)} ${unit}`}><div className={cn("h-full rounded-full", pct === 100 ? "bg-emerald-500" : "bg-sky-400")} style={{ width: `${pct}%` }} /></div>
      <p className="mt-1.5 text-[12px] text-muted-foreground tabular-nums">{n(done)} of {n(total)} {unit}</p>
      <div className="mt-2 space-y-1.5">{children}</div>
    </div>
  );
}
