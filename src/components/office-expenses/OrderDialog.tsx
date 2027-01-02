import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Mail, Phone, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { FormField, useFormErrors } from "@/components/FormField";
import { FormFooter } from "@/components/FormFooter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/form-copy";
import { sendOfficeOrderEmail } from "@/lib/office-expense-email.functions";
import {
  EXPENSE_CATEGORIES, fetchExpenseForm, findPeople, markExpenseSent, OFFICE_EXPENSE_QK, orderEmail, saveExpense, UNITS,
  type ExpenseCategory, type ExpensePerson, type OfficeExpense, type SentVia,
} from "@/lib/office-expenses";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";

type Line = { key: number; name: string; qty: string; unit: string };
let lineKey = 0;
const blank = (): Line => ({ key: ++lineKey, name: "", qty: "1", unit: "pcs" });

/** Add an expense (or finish one not sent yet): what, from whom, who is told. Saving leads to the email. */
export function OrderDialog({ editing, onClose, onSaved }: { editing: OfficeExpense | null; onClose: () => void; onSaved: (id: string) => void }) {
  const form = useQuery({ queryKey: [...OFFICE_EXPENSE_QK, "form"], queryFn: fetchExpenseForm, staleTime: 30_000 });
  const today = indiaDate();
  const [requestKey] = useState(() => crypto.randomUUID());
  const [category, setCategory] = useState<ExpenseCategory>(editing?.category ?? "stationery");
  const [date, setDate] = useState(editing?.order_date ?? today);
  const [lines, setLines] = useState<Line[]>(() => editing?.items.map((i) => ({ key: ++lineKey, name: i.name, qty: String(i.qty), unit: i.unit })) ?? [blank()]);
  const [vendor, setVendor] = useState({ name: editing?.vendor_name ?? "", email: editing?.vendor_email ?? "", phone: editing?.vendor_phone ?? "" });
  const [note, setNote] = useState(editing?.note ?? "");
  const [picked, setPicked] = useState<ExpensePerson[] | null>(editing?.inform ?? null);
  const inform = picked ?? form.data?.told ?? [];
  const known = useMemo(() => (form.data?.items ?? []).filter((i) => i.category === category), [form.data, category]);

  const setLine = (key: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** A saved vendor fills its own email and number. */
  const nameVendor = (name: string) => {
    const v = form.data?.vendors.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
    setVendor((old) => {
      if (v) return { name, email: v.email, phone: v.phone };
      // A new vendor never keeps the saved vendor's email: the order would go to the wrong shop.
      const from = form.data?.vendors.find((x) => x.name.trim().toLowerCase() === old.name.trim().toLowerCase());
      return { name, email: from && old.email === from.email ? "" : old.email, phone: from && old.phone === from.phone ? "" : old.phone };
    });
  };

  const filled = lines.filter((l) => l.name.trim());
  const email = vendor.email.trim();
  const check = useFormErrors({
    date: !date ? "Choose the date" : date > today ? "The date cannot be after today" : undefined,
    items: !filled.length ? "Add at least one item" : filled.some((l) => !(Number(l.qty) > 0)) ? "Enter how many of each item" : undefined,
    vendor: vendor.name.trim() ? undefined : "Enter the vendor name",
    email: email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? "Check the email" : undefined,
  });
  const save = useMutation({
    mutationFn: () => saveExpense(editing?.id ?? null, {
      category, date, vendor: { ...vendor, email }, note, inform: inform.map((p) => p.id),
      items: filled.map((l) => ({ name: l.name.trim(), qty: Number(l.qty), unit: l.unit })),
    }, requestKey),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorText(e, "Could not save the expense")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.order_no}` : "Add expense"}</DialogTitle>
          <DialogDescription>Write what the office needs. Next you send it to the vendor.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (check.check()) save.mutate(); }}>
          <FormField label="Type" required>
            <div className="flex gap-2">
              {EXPENSE_CATEGORIES.map((c) => (
                <button key={c.value} type="button" aria-pressed={category === c.value} onClick={() => setCategory(c.value)}
                  className={cn("min-h-10 flex-1 rounded-full px-4 text-sm font-medium transition-colors", category === c.value ? "bg-ink text-ink-foreground" : "bg-muted text-foreground hover:bg-secondary")}>{c.label}</button>
              ))}
            </div>
          </FormField>
          <FormField label="Date" required error={check.errors.date}>
            <Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>

          <FormField label="Items" required error={check.errors.items} className="sm:col-span-2">
            <div className="space-y-2">
              {lines.map((l, n) => (
                <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_2.25rem] items-center gap-2 max-sm:grid-cols-[4.5rem_minmax(0,1fr)_2.25rem]">
                  <Input className="max-sm:col-span-3" aria-label={`Item ${n + 1}`} list="office-expense-items" maxLength={120} value={l.name}
                    placeholder={EXPENSE_CATEGORIES.find((c) => c.value === category)?.example}
                    onChange={(e) => { const k = known.find((i) => i.name.toLowerCase() === e.target.value.trim().toLowerCase()); setLine(l.key, { name: e.target.value, ...(k?.unit ? { unit: k.unit } : {}) }); }} />
                  <Input aria-label={`Quantity ${n + 1}`} type="number" inputMode="decimal" min="0" step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} />
                  <Select value={l.unit} onValueChange={(unit) => setLine(l.key, { unit })}>
                    <SelectTrigger aria-label={`Unit ${n + 1}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{(UNITS.includes(l.unit) || !l.unit ? UNITS : [l.unit, ...UNITS]).map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button type="button" size="icon" variant="ghost" data-no-confirm="true" aria-label={`Remove item ${n + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <datalist id="office-expense-items">{known.map((i) => <option key={i.name} value={i.name} />)}</datalist>
              <Button type="button" size="sm" variant="outline" data-no-confirm="true" onClick={() => setLines((all) => [...all, blank()])}><Plus className="h-4 w-4" />Add item</Button>
            </div>
          </FormField>

          <FormField label="Vendor" required error={check.errors.vendor} hint="Pick a saved vendor or type a new name.">
            <Input list="office-expense-vendors" maxLength={120} value={vendor.name} onChange={(e) => nameVendor(e.target.value)} />
          </FormField>
          <FormField label="Vendor email" error={check.errors.email} hint="Saved for next time.">
            <Input type="email" value={vendor.email} onChange={(e) => setVendor((v) => ({ ...v, email: e.target.value }))} />
          </FormField>
          <datalist id="office-expense-vendors">{form.data?.vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist>
          <FormField label="Vendor phone" optional>
            <Input type="tel" maxLength={20} value={vendor.phone} onChange={(e) => setVendor((v) => ({ ...v, phone: e.target.value }))} />
          </FormField>
          <FormField label="Also inform" optional hint="They get a notice in Radiant when the order goes out.">
            <PeoplePicker value={inform} onChange={setPicked} />
          </FormField>
          <FormField label="Note to the vendor" optional className="sm:col-span-2">
            <Textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </FormField>
          <div className="sm:col-span-2">
            <FormFooter onCancel={onClose} submitLabel="Save and continue" saving={save.isPending} confirms={false} disabledReason={form.isLoading && "Loading…"} />
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Chosen people as chips, with a search over everyone in Radiant. */
export function PeoplePicker({ value, onChange, disabled, find = findPeople }: { value: ExpensePerson[]; onChange: (p: ExpensePerson[]) => void; disabled?: boolean; /** Who may be picked (default: office expenses). */ find?: (words: string) => Promise<ExpensePerson[]> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const words = useDeferredValue(text.trim());
  const q = useQuery({ queryKey: [...OFFICE_EXPENSE_QK, "people", find === findPeople ? "" : "other", words], queryFn: () => find(words), enabled: open, staleTime: 60_000 });
  const people = (q.data ?? []).filter((p) => !value.some((v) => v.id === p.id));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((p) => (
        <span key={p.id} title={p.note ?? undefined} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-muted pl-3 pr-1 text-[13px]">
          {p.name}
          <button type="button" data-no-confirm="true" disabled={disabled} aria-label={`Remove ${p.name}`} onClick={() => onChange(value.filter((v) => v.id !== p.id))} className="grid h-7 w-7 place-items-center rounded-full hover:bg-secondary"><X className="h-3.5 w-3.5" /></button>
        </span>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild><Button type="button" size="sm" variant="outline" disabled={disabled} data-no-confirm="true"><Plus className="h-4 w-4" />Add person</Button></PopoverTrigger>
        <PopoverContent align="start" className="w-80 max-w-[90vw] p-2">
          <Input autoFocus aria-label="Search people" placeholder="Name or employee ID" value={text} onChange={(e) => setText(e.target.value)} />
          <ul className="mt-2 max-h-64 overflow-y-auto">
            {people.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => { onChange([...value, p]); setText(""); setOpen(false); }} className="flex w-full min-w-0 flex-col rounded-xl px-3 py-2 text-left hover:bg-secondary">
                  <span className="truncate text-sm font-medium">{p.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{[p.code, p.note].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            ))}
            {!people.length && <li className="px-3 py-4 text-center text-sm text-muted-foreground">{q.isLoading ? "Loading…" : q.error ? "People could not be loaded." : "Nobody found."}</li>}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** The order as an email to the vendor. Without a company mail account it opens in the person's own email instead. */
export function SendOrderDialog({ order, onClose, onSent, onEdit }: { order: OfficeExpense; onClose: () => void; onSent: () => void; onEdit?: () => void }) {
  const [mail, setMail] = useState(() => orderEmail(order));
  useEffect(() => setMail(orderEmail(order)), [order]);
  const [own, setOwn] = useState(false);
  const done = (told: number, how: string) => { toast.success(told ? `${how} ${told} ${told === 1 ? "person" : "people"} informed.` : how); onSent(); };
  const send = useMutation({
    mutationFn: () => sendOfficeOrderEmail({ data: { id: order.id, ...mail } }),
    onSuccess: (r) => done(r.told, `Sent to ${r.to}.`),
    onError: (e) => { if (/EMAIL_NOT_CONFIGURED/.test(String((e as Error)?.message))) setOwn(true); else toast.error(errorText(e, "The email did not go out")); },
  });
  const mark = useMutation({
    mutationFn: (via: SentVia) => markExpenseSent(order.id, via),
    onSuccess: (told) => done(Number(told ?? 0), "Order saved as sent."),
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });
  const busy = send.isPending || mark.isPending;
  const e = encodeURIComponent;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{own ? "Send it from your own email" : `Send ${order.order_no} to ${order.vendor_name}`}</DialogTitle>
          <DialogDescription>
            {own ? "Radiant's company email is not set up yet. Open your email with the order already written, send it, then press I sent it."
              : order.vendor_email ? `Goes to ${order.vendor_email}. You can change the words.` : "No email is saved for this vendor. Add it, or order by phone."}
          </DialogDescription>
        </DialogHeader>
        {own ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button asChild variant="outline"><a target="_blank" rel="noopener noreferrer" href={`https://mail.google.com/mail/?view=cm&fs=1&to=${e(order.vendor_email)}&su=${e(mail.subject)}&body=${e(mail.body)}`}><Mail className="h-4 w-4" />Open in Gmail</a></Button>
            <Button asChild variant="outline"><a href={`mailto:${order.vendor_email}?subject=${e(mail.subject)}&body=${e(mail.body)}`}><Mail className="h-4 w-4" />Open in mail app</a></Button>
          </div>
        ) : order.vendor_email && (
          <div className="space-y-4">
            <FormField label="Subject"><Input maxLength={200} value={mail.subject} onChange={(ev) => setMail((m) => ({ ...m, subject: ev.target.value }))} /></FormField>
            <FormField label="Message"><Textarea rows={13} value={mail.body} onChange={(ev) => setMail((m) => ({ ...m, body: ev.target.value }))} /></FormField>
          </div>
        )}
        {order.status === "draft" && order.inform.length > 0 && <p className="text-xs text-muted-foreground">{order.inform.map((p) => p.name).join(", ")} will be informed in Radiant.</p>}
        <DialogFooter className="max-sm:flex-wrap">
          {order.status === "draft" && !own && (
            <div className="flex flex-wrap gap-2 sm:mr-auto">
              {onEdit && <Button variant="ghost" disabled={busy} onClick={onEdit}>Edit order</Button>}
              <Button variant="ghost" disabled={busy} onClick={() => mark.mutate("phone")}><Phone className="h-4 w-4" />Ordered by phone</Button>
            </div>
          )}
          {own ? (
            <><Button variant="outline" disabled={busy} onClick={onClose}>Not yet</Button><Button disabled={busy} onClick={() => mark.mutate("own_mail")}>I sent it</Button></>
          ) : order.vendor_email && (
            <Button data-no-confirm="true" disabled={busy || mail.subject.trim().length < 3 || mail.body.trim().length < 10} onClick={() => send.mutate()}><Mail className="h-4 w-4" />{send.isPending ? "Sending…" : "Send to vendor"}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
