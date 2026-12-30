import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FileText, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { FormField, useFormErrors } from "@/components/FormField";
import { FormFooter } from "@/components/FormFooter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorText } from "@/lib/form-copy";
import { closeExpense, itemsText, uploadBill, type OfficeExpense } from "@/lib/office-expenses";
import { indiaDate } from "@/lib/work-location";

/** The vendor's tax invoice closes the order; opened again on a done order it corrects the bill. */
export function BillDialog({ order, onClose, onSaved }: { order: OfficeExpense; onClose: () => void; onSaved: () => void }) {
  const today = indiaDate();
  const [amount, setAmount] = useState(order.amount ? String(order.amount) : "");
  const [billNo, setBillNo] = useState(order.bill_no);
  const [billDate, setBillDate] = useState(order.bill_date ?? today);
  const [kept, setKept] = useState(order.bill_files);
  const [files, setFiles] = useState<File[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const check = useFormErrors({
    amount: Number(amount) > 0 ? undefined : "Enter the total on the bill",
    billDate: billDate && billDate > today ? "The bill date cannot be after today" : undefined,
    files: kept.length + files.length ? undefined : "Attach the bill",
  });
  const save = useMutation({
    mutationFn: async () => {
      const added = [];
      for (const f of files) added.push(await uploadBill(order.id, f));
      await closeExpense(order.id, { amount: Number(amount), billNo, billDate: billDate || null, files: [...kept, ...added] });
    },
    onSuccess: () => { toast.success(order.status === "closed" ? "Bill updated" : `${order.order_no} is done`); onSaved(); },
    onError: (e) => toast.error(errorText(e, "The bill could not be saved")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{order.status === "closed" ? "Change the bill" : "Attach the bill"}</DialogTitle>
          <DialogDescription>{order.order_no} · {order.vendor_name} · {itemsText(order.items)}</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (check.check()) save.mutate(); }}>
          <FormField label="Tax invoice" required error={check.errors.files} hint="PDF or photo." className="sm:col-span-2">
            <div className="space-y-2">
              {kept.map((f) => <FileRow key={f.path} name={f.name} onRemove={() => setKept((all) => all.filter((x) => x.path !== f.path))} />)}
              {files.map((f, n) => <FileRow key={`${f.name}-${n}`} name={f.name} onRemove={() => setFiles((all) => all.filter((x) => x !== f))} />)}
              <Button type="button" variant="outline" data-no-confirm="true" onClick={() => input.current?.click()}><Upload className="h-4 w-4" />{kept.length + files.length ? "Add another file" : "Choose file"}</Button>
              <input ref={input} type="file" multiple hidden accept="application/pdf,image/*" aria-label="Bill file" onChange={(e) => { setFiles((all) => [...all, ...Array.from(e.target.files ?? [])]); e.target.value = ""; }} />
            </div>
          </FormField>
          <FormField label="Bill amount with GST (₹)" required error={check.errors.amount} className="sm:col-span-2">
            <Input type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Bill number" optional><Input maxLength={60} value={billNo} onChange={(e) => setBillNo(e.target.value)} /></FormField>
          <FormField label="Bill date" optional error={check.errors.billDate}><Input type="date" max={today} value={billDate} onChange={(e) => setBillDate(e.target.value)} /></FormField>
          <div className="sm:col-span-2"><FormFooter onCancel={onClose} submitLabel={order.status === "closed" ? "Save changes" : "Save and close order"} saving={save.isPending} confirms={false} /></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FileRow({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-2xl bg-muted px-3 py-1.5 text-sm">
      <FileText className="h-4 w-4 shrink-0 text-accent" /><span className="min-w-0 flex-1 truncate">{name}</span>
      <Button type="button" size="icon" variant="ghost" data-no-confirm="true" className="h-8 w-8" aria-label={`Remove ${name}`} onClick={onRemove}><X className="h-4 w-4" /></Button>
    </div>
  );
}
