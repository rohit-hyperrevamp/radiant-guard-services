import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FileText, Mail, Pencil, Receipt } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/form-copy";
import { formatDate, formatMoney } from "@/lib/format";
import { byLabel, cancelExpense, categoryLabel, daysOpen, openBill, STATUS_LABEL, VIA_LABEL, type OfficeExpense } from "@/lib/office-expenses";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";

export function ExpenseStatusPill({ x }: { x: OfficeExpense }) {
  const days = daysOpen(x, indiaDate());
  const tone = { draft: "bg-muted text-foreground", ordered: days > 3 ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-300", closed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", cancelled: "bg-muted text-muted-foreground" }[x.status];
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium", tone)}>{STATUS_LABEL[x.status]}{days > 0 && ` · ${days} ${days === 1 ? "day" : "days"}`}</span>;
}

/** One expense, read-only: items, bill, who and when. The buttons show only to a person who may act on it. */
export function ExpenseView({ x, onClose, onSend, onBill, onEdit, onChanged }: { x: OfficeExpense; onClose: () => void; onSend: () => void; onBill: () => void; onEdit: () => void; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => cancelExpense(x.id, reason),
    onSuccess: () => { toast.success("Order cancelled"); onChanged(); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not cancel the order")),
  });
  const steps = [
    { label: "Added", at: x.created_at, note: byLabel(x) },
    x.sent_at && { label: "Sent to vendor", at: x.sent_at, note: x.sent_via ? VIA_LABEL[x.sent_via] : "" },
    x.closed_at && { label: "Bill attached", at: x.closed_at, note: x.closed_by ?? "" },
    x.cancelled_at && { label: "Cancelled", at: x.cancelled_at, note: x.cancel_reason },
  ].filter(Boolean) as { label: string; at: string; note: string }[];
  const facts: [string, string][] = [
    ["By", byLabel(x)], ["Date", formatDate(x.order_date)], ["Vendor", x.vendor_name],
    ["Vendor contact", [x.vendor_email, x.vendor_phone].filter(Boolean).join(" · ") || "—"],
    ["Bill number", [x.bill_no, x.bill_date && formatDate(x.bill_date)].filter(Boolean).join(" · ") || "—"],
    ["Informed", x.inform.map((p) => p.name).join(", ") || "—"],
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{categoryLabel(x.category)} · {x.order_no}</DialogTitle>
          <DialogDescription asChild><div className="flex flex-wrap items-center gap-2"><ExpenseStatusPill x={x} />{x.amount != null && <b className="text-lg font-semibold tabular-nums text-foreground">{formatMoney(x.amount)}</b>}</div></DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-border rounded-2xl bg-muted/60 px-4">
          {x.items.map((i, n) => <li key={n} className="flex justify-between gap-3 py-2 text-sm"><span className="min-w-0 break-words">{i.name}</span><span className="shrink-0 tabular-nums text-muted-foreground">{i.qty} {i.unit}</span></li>)}
        </ul>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>)}
          {x.note && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Note</dt><dd className="whitespace-pre-wrap break-words">{x.note}</dd></div>}
        </dl>
        {x.bill_files.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {x.bill_files.map((f) => <Button key={f.path} size="sm" variant="outline" className="max-w-full" onClick={() => void openBill(f).catch((e) => toast.error(errorText(e, "The bill did not open")))}><FileText className="h-4 w-4" /><span className="truncate">{f.name}</span></Button>)}
          </div>
        )}
        <ol className="space-y-1.5 text-sm">
          {steps.map((s) => <li key={s.label} className="flex flex-wrap gap-x-2"><span className="font-medium">{s.label}</span><span className="text-muted-foreground">{[formatDate(s.at, true), s.note].filter(Boolean).join(" · ")}</span></li>)}
        </ol>
        {asking && <Textarea autoFocus aria-label="Why is it cancelled?" placeholder="Why is it cancelled?" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
        {x.can_act && x.status !== "cancelled" && (
          <DialogFooter className="max-sm:flex-wrap">
            {x.status !== "closed" && (asking
              ? <><Button variant="outline" onClick={() => setAsking(false)}>Keep order</Button><Button variant="destructive" data-no-confirm="true" disabled={cancel.isPending || (x.status === "ordered" && !reason.trim())} onClick={() => cancel.mutate()}>Cancel order</Button></>
              : <Button variant="ghost" className="sm:mr-auto" data-no-confirm="true" onClick={() => setAsking(true)}>Cancel order</Button>)}
            {!asking && x.status === "draft" && <><Button variant="outline" onClick={onEdit}><Pencil className="h-4 w-4" />Edit</Button><Button onClick={onSend}><Mail className="h-4 w-4" />Send to vendor</Button></>}
            {!asking && x.status === "ordered" && <>{x.vendor_email && <Button variant="outline" onClick={onSend}><Mail className="h-4 w-4" />Send again</Button>}<Button onClick={onBill}><Receipt className="h-4 w-4" />Attach bill</Button></>}
            {x.status === "closed" && <Button variant="outline" onClick={onBill}><Pencil className="h-4 w-4" />Change the bill</Button>}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
