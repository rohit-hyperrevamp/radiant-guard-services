import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Lock, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CLIENT_DOCS, monthTitle } from "@/lib/compliance-pack";
import { loadClientData } from "@/lib/compliance-client-pack";
import { saveRegisterEdits, type ComplianceClient } from "@/lib/compliance-pack-load";
import { applyEdits, buildRegister, editCount, NEEDS_NO_PAYROLL, trimEdits, type RegisterDoc, type RegisterEdits } from "@/lib/compliance-registers";
import { dmy } from "@/lib/pay-layouts";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const BOX = "field-sizing-content block min-h-8 w-full min-w-[4.5rem] resize-none rounded-md border border-border bg-background px-2 py-1.5 text-[12px] leading-snug text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Fill in or correct one register: white boxes can be typed in, the rest comes from payroll and attendance. */
export function ComplianceRegisterEditor({ doc, client, clients, ym, canEdit, showHidden, checked, onClose, onSaved }: { doc: RegisterDoc; client: ComplianceClient; clients: ComplianceClient[]; ym: string; canEdit: boolean; showHidden: boolean; checked: boolean; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const info = CLIENT_DOCS.find((d) => d.key === doc)!;
  const q = useQuery({ queryKey: ["compliance-client-data", client.id, ym, doc, showHidden], queryFn: () => loadClientData(ym, client, clients, [doc], showHidden), staleTime: 0, gcTime: 0 });
  const [draft, setDraft] = useState<RegisterEdits | null>(null);
  const [sheet, setSheet] = useState("");
  const [saving, setSaving] = useState(false);
  const base = useMemo(() => (q.data ? buildRegister(doc, q.data.input) : []), [q.data, doc]);
  const carried = q.data?.edits.carried.get(doc);
  const edits = draft ?? q.data?.edits.own.get(doc) ?? {};
  const shown = base.find((r) => r.sheet?.id === sheet) ?? base[0];
  const reg = shown && applyEdits(shown, edits, carried);
  const people = q.data?.input.data.rows ?? [];

  const head = (key: string, v: string) => setDraft({ ...edits, head: { ...edits.head, [key]: v } });
  const cell = (id: string, key: string, v: string, added?: boolean) => {
    if (!added) { setDraft({ ...edits, cells: { ...edits.cells, [id]: { ...edits.cells?.[id], [key]: v } } }); return; }
    // Picking a guard by name fills the details the system already has.
    const p = key === "name" || (doc === "maternity" && key === "c1") ? people.find((x) => `${x.name} (${x.code})` === v) : undefined;
    const known: Record<string, string> = p
      ? doc === "maternity"
        ? { c2: dmy(p.person.joining), c3: "Security", c4: p.designation }
        : { father: p.person.father, post: p.designation, sex: p.person.gender.toUpperCase(), ip: p.person.esi, doj: dmy(p.person.joining), dob: dmy(p.person.dob) || p.person.dob, code: p.code }
      : {};
    const cols = new Set(shown.cols.map((c) => c.key));
    setDraft({ ...edits, added: (edits.added ?? []).map((r) => (r.id === id ? { ...r, cells: { ...r.cells, ...Object.fromEntries(Object.entries(known).filter(([k, x]) => cols.has(k) && x)), [key]: v } } : r)) });
  };
  const add = () => setDraft({ ...edits, added: [...(edits.added ?? []), { id: `n${Date.now().toString(36)}`, cells: {} }] });
  const drop = (id: string) => setDraft({ ...edits, added: (edits.added ?? []).filter((r) => r.id !== id) });
  // applyEdits hides empty added lines from the printed register; here they must stay on screen to be filled.
  const rows = reg ? [...reg.rows.filter((r) => !r.added), ...(reg.canAdd ? (edits.added ?? []).map((r) => ({ ...r, added: true as const, bold: false })) : [])] : [];

  const save = async () => {
    try {
      setSaving(true);
      await saveRegisterEdits(client.id, ym, doc, trimEdits(base, edits, carried));
      await onSaved();
      toast.success(`${info.label} saved`);
      onClose();
    } catch (e) {
      toast.error(errorText(e, "Could not save"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent data-workspace="" className="flex max-h-[94vh] flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>{info.label}</DialogTitle>
          <DialogDescription>{client.name} · {monthTitle(ym)}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 auto-rows-max content-start space-y-4 overflow-y-auto pr-1">
          {q.isLoading && <p className="flex items-center gap-2 py-10 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Reading the register…</p>}
          {q.error && <p className="py-10 text-[13px] text-destructive">{errorText(q.error, "Could not read the register")}</p>}
          {q.data && !q.data.slips.length && !NEEDS_NO_PAYROLL.includes(doc) && <p className="rounded-[var(--r-inner)] bg-warning/12 px-3 py-2 text-[13px] text-foreground">Nothing to show yet: {q.data.reason}.</p>}
          {reg && (
            <>
              {base.length > 1 && (
                <Select value={shown.sheet?.id} onValueChange={setSheet}>
                  <SelectTrigger className="w-full sm:w-[22rem]" aria-label="Guard"><SelectValue /></SelectTrigger>
                  <SelectContent>{base.map((r) => <SelectItem key={r.sheet!.id} value={r.sheet!.id}>{r.sheet!.label}</SelectItem>)}</SelectContent>
                </Select>
              )}
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {reg.fields.map((f) => (
                  <label key={f.key} className={cn("block min-w-0 text-[12px] text-muted-foreground", f.key === "body" && "sm:col-span-2 lg:col-span-3")}>
                    {f.label}
                    {f.long
                      ? <Textarea className="mt-1 min-h-[4.5rem] text-[13px]" rows={f.key === "body" ? 9 : 3} value={f.value} disabled={!canEdit || !f.edit} onChange={(e) => head(f.key, e.target.value)} />
                      : <Input className="mt-1 text-[13px]" value={f.value} disabled={!canEdit || !f.edit} onChange={(e) => head(f.key, e.target.value)} />}
                  </label>
                ))}
              </section>
              {reg.cols.length > 0 && (
                <>
                  {reg.locked && <p className="flex items-start gap-1.5 text-[12px] text-muted-foreground"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />{reg.locked}</p>}
                  <div className="overflow-x-auto rounded-[var(--r-inner)] border border-border">
                    <table className="w-max min-w-full border-collapse text-[12px]">
                      <thead className="bg-secondary/70"><tr>{reg.cols.map((c) => <th key={c.key} scope="col" className="max-w-[12rem] border-b border-border px-2 py-2 text-left align-bottom font-medium text-foreground">{c.group ? <span className="block text-[11px] text-muted-foreground">{c.group}</span> : null}{c.label}</th>)}{reg.canAdd && <th className="border-b border-border" aria-label="Remove" />}</tr></thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id} className={cn("border-b border-border last:border-0", r.bold && "font-medium")}>
                            {reg.cols.map((c) => {
                              const open = canEdit && !r.bold && (r.added ? c.key !== "sign" : !!c.edit), wide = (c.w ?? 0) >= 80;
                              return (
                                <td key={c.key} className={cn("px-2 py-1.5 align-top", c.align === "right" && !open && "text-right tabular-nums", wide && "min-w-[11rem]")}>
                                  {open
                                    ? r.added && (c.key === "name" || (doc === "maternity" && c.key === "c1"))
                                      ? <input list="register-guards" className={cn(BOX, "min-w-[12rem]")} aria-label={c.label} placeholder="Pick a guard or type" value={r.cells[c.key] ?? ""} onChange={(e) => cell(r.id, c.key, e.target.value, true)} />
                                      : <textarea rows={1} className={BOX} aria-label={c.label} value={r.cells[c.key] ?? ""} onChange={(e) => cell(r.id, c.key, e.target.value, r.added)} />
                                    : <span className="block max-w-[16rem]">{r.cells[c.key] ?? ""}</span>}
                                </td>
                              );
                            })}
                            {reg.canAdd && <td className="px-1 align-top">{r.added && canEdit && <Button type="button" data-no-confirm="true" size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove this line" onClick={() => drop(r.id)}><Trash2 className="h-4 w-4" /></Button>}</td>}
                          </tr>
                        ))}
                        {!rows.length && <tr><td colSpan={reg.cols.length + 1} className="px-3 py-8 text-center text-[13px] text-muted-foreground">Prints as: {reg.nil}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <datalist id="register-guards">{people.filter((p) => doc !== "maternity" || /^f/i.test(p.person.gender)).map((p) => <option key={p.id} value={`${p.name} (${p.code})`} />)}</datalist>
                  {reg.canAdd && canEdit && <Button type="button" data-no-confirm="true" size="sm" variant="outline" className="w-fit self-start" onClick={add}><Plus className="mr-1.5 h-3.5 w-3.5" />Add a line</Button>}
                </>
              )}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <span className="mr-auto text-[12px] text-muted-foreground">{!canEdit ? "You can look, but editing needs edit access to Compliance." : checked && draft ? "Saving means this file has to be checked again." : "Headings you change stay for the next months."}</span>
          {canEdit && editCount(edits) > 0 && <Button type="button" data-no-confirm="true" variant="ghost" disabled={saving} onClick={() => setDraft({})}><RotateCcw className="mr-1.5 h-4 w-4" />Back to system values</Button>}
          <Button type="button" data-no-confirm="true" variant="outline" disabled={saving} onClick={onClose}>Close</Button>
          {canEdit && <Button type="button" data-no-confirm="true" disabled={saving || !draft || !q.data} onClick={() => void save()}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
