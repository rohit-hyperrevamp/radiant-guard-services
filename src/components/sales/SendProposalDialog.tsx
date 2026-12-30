import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Mail, MessageCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { openFileInViewer } from "@/components/FileViewer";
import { FormField } from "@/components/FormField";
import { PeoplePicker } from "@/components/office-expenses/OrderDialog";
import { proposalDoc } from "@/components/sales/DealDialogs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc, fetchQuoteLines, inr, QK, type CrmLead, type CrmQuote, type DealDraft } from "@/lib/crm";
import { proposalEmail, proposalWhatsApp } from "@/lib/crm-proposal";
import { errorText } from "@/lib/form-copy";
import type { ExpensePerson } from "@/lib/office-expenses";
import { sendProposalEmail } from "@/lib/proposal-email.functions";
import { clientRoles, proposalPdf, rateStructurePdf } from "@/lib/proposal-pdf";
import { parseEmails } from "@/lib/rate-revision-compare";
import { saveFile } from "@/lib/save-file";
import { serverSearchWords } from "@/lib/search-match";

type Person = Pick<ExpensePerson, "id" | "name"> & { note?: string | null };
const findPeople = (text: string) => crmRpc<ExpensePerson[]>("crm_find_people", { _words: serverSearchWords(text) });

/** Step 4: one email to the client with the proposal and the rate structure attached, and the colleagues who should know. */
export function SendProposalDialog({ lead, quote, drafts, repName, onClose }: { lead: CrmLead; quote: CrmQuote; drafts: DealDraft[]; repName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const linesQ = useQuery({ queryKey: QK.quoteLines(quote.id), queryFn: () => fetchQuoteLines(quote.id) });
  const form = useQuery({ queryKey: ["crm", "proposal-form", quote.id], queryFn: () => crmRpc<{ inform: Person[] }>("crm_proposal_form", { _quote: quote.id }), staleTime: 0 });
  const doc = useMemo(() => (linesQ.data ? proposalDoc(lead, quote, linesQ.data, repName) : null), [lead, quote, linesQ.data, repName]);
  const [to, setTo] = useState(lead.contact_email ?? "");
  const [cc, setCc] = useState("");
  const [mail, setMail] = useState<{ subject: string; body: string } | null>(null);
  useEffect(() => { if (doc) setMail((m) => m ?? proposalEmail(doc)); }, [doc]);
  const [picked, setPicked] = useState<Person[] | null>(null);
  const inform = picked ?? form.data?.inform ?? [];
  const [phone, setPhone] = useState(lead.contact_phone ?? "");
  const [own, setOwn] = useState<{ blob: Blob; name: string }[] | null>(null);

  const make = async () => {
    const roles = clientRoles(linesQ.data!, drafts);
    if (roles.length !== linesQ.data!.length) throw new Error("Make the rates of every role first");
    const who = lead.company_name.replace(/[^\p{L}\p{N} .-]+/gu, " ").trim();
    return [
      { blob: await proposalPdf(doc!), name: `Proposal - ${who}.pdf` },
      { blob: await rateStructurePdf(doc!, roles), name: `Rate structure - ${who}.pdf` },
    ];
  };
  const preview = async (n: number) => {
    try {
      const f = (await make())[n]!;
      const url = URL.createObjectURL(f.blob);
      if (!openFileInViewer({ url, name: f.name })) window.open(url, "_blank", "noopener");
    } catch (e) { toast.error(errorText(e, "Could not make the document")); }
  };

  const toList = parseEmails(to), ccList = parseEmails(cc);
  const wrong = [...toList.bad, ...ccList.bad][0];
  const finished = async (how: string) => {
    await qc.invalidateQueries({ queryKey: ["crm"] });
    toast.success(`${how}${inform.length ? ` ${inform.length} ${inform.length === 1 ? "person" : "people"} informed.` : ""}`);
    onClose();
  };
  /** Files and text are saved first; the server then sends exactly what was saved. */
  const prepare = async (emails: string[]) => {
    const files = await make();
    const saved = await Promise.all(files.map(async (f) => {
      const path = `proposals/${quote.id}/${crypto.randomUUID()}.pdf`;
      const { error } = await supabase.storage.from("contract-copies").upload(path, f.blob, { contentType: "application/pdf" });
      if (error) throw new Error(error.message);
      return { path, name: f.name };
    }));
    await crmRpc("crm_proposal_prepare", { _quote: quote.id, _to: emails, _cc: ccList.ok, _subject: mail!.subject, _body: mail!.body, _files: saved, _inform: inform.map((p) => p.id) });
    return files;
  };
  const send = useMutation({
    mutationFn: async (another: boolean) => {
      const files = await prepare(toList.ok);
      if (another) return setOwn(files);
      try { await sendProposalEmail({ data: { id: quote.id } }); }
      catch (e) {
        if (!/EMAIL_NOT_CONFIGURED|refused the message \[40[13]\]/.test(String((e as Error)?.message))) throw e;
        return setOwn(files);
      }
      await finished(`Sent to ${toList.ok.join(", ")}.`);
    },
    onError: (e) => toast.error(errorText(e, "The proposal did not go out")),
  });
  const mark = useMutation({
    mutationFn: (via: "email" | "whatsapp" | "by hand") => crmRpc("crm_mark_proposal_sent", { _quote: quote.id, _sent_to: via === "email" ? toList.ok.join(", ") : via === "whatsapp" ? phone.trim() : "", _via: via }),
    onSuccess: () => finished("Saved as sent."),
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });
  const [via, setVia] = useState<"email" | "whatsapp" | "by hand" | null>(null);
  const busy = send.isPending || mark.isPending;
  const e = encodeURIComponent;
  const wa = doc && phone.trim() ? proposalWhatsApp(doc, phone) : null;
  const ready = !!mail && !!doc && !form.isLoading;
  const click = () => {
    if (!toList.ok.length) return toast.warning("Enter the client's email");
    if (wrong) return toast.warning(`Check this email: ${wrong}`);
    send.mutate(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{own ? "Send it yourself" : `Send to ${lead.company_name}`}</DialogTitle>
          <DialogDescription>
            {own ? "The message and both documents are ready. Save the documents, send them, then press I sent it." : `${inr(quote.total_monthly)} a month, before GST${quote.version > 1 ? ` · version ${quote.version}` : ""}`}
          </DialogDescription>
        </DialogHeader>

        {own ? (
          <ol className="space-y-5 text-sm">
            <li>
              <p className="mb-2 font-semibold">1. Save both documents</p>
              <div className="flex flex-wrap gap-2">{own.map((f) => <Button key={f.name} variant="outline" onClick={() => void saveFile(f.blob, f.name)}><Download className="h-4 w-4" />{f.name.split(" - ")[0]}</Button>)}</div>
            </li>
            <li>
              <p className="mb-2 font-semibold">2. Open the message, attach both documents and send</p>
              <div className="flex flex-wrap items-center gap-2">
                {toList.ok.length ? (
                  <>
                    <Button asChild variant="outline"><a target="_blank" rel="noopener noreferrer" onClick={() => setVia("email")} href={`https://mail.google.com/mail/?view=cm&fs=1&to=${e(toList.ok.join(","))}&cc=${e(ccList.ok.join(","))}&su=${e(mail!.subject)}&body=${e(mail!.body)}`}><Mail className="h-4 w-4" />Open Gmail</a></Button>
                    <Button asChild variant="outline"><a onClick={() => setVia("email")} href={`mailto:${toList.ok.map(e).join(",")}?${ccList.ok.length ? `cc=${ccList.ok.map(e).join(",")}&` : ""}subject=${e(mail!.subject)}&body=${e(mail!.body)}`}><Mail className="h-4 w-4" />My email app</a></Button>
                  </>
                ) : null}
                {wa ? <Button asChild variant="outline"><a target="_blank" rel="noreferrer" onClick={() => setVia("whatsapp")} href={wa}><MessageCircle className="h-4 w-4" />WhatsApp</a></Button> : null}
                <Button variant={via === "by hand" ? "default" : "outline"} aria-pressed={via === "by hand"} onClick={() => setVia("by hand")}>Given by hand</Button>
              </div>
              <FormField label="WhatsApp number" optional className="mt-3 max-w-xs"><Input inputMode="tel" value={phone} onChange={(x) => setPhone(x.target.value)} /></FormField>
            </li>
          </ol>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Client's email" required><Input type="text" inputMode="email" autoComplete="off" value={to} onChange={(x) => setTo(x.target.value)} placeholder="name@company.com" /></FormField>
            <FormField label="Copy to (cc)" optional><Input type="text" inputMode="email" autoComplete="off" value={cc} onChange={(x) => setCc(x.target.value)} /></FormField>
            <FormField label="Subject" required className="sm:col-span-2"><Input value={mail?.subject ?? ""} onChange={(x) => setMail({ subject: x.target.value, body: mail?.body ?? "" })} /></FormField>
            <FormField label="Message" required className="sm:col-span-2"><Textarea rows={8} value={mail?.body ?? ""} onChange={(x) => setMail({ subject: mail?.subject ?? "", body: x.target.value })} /></FormField>
            <FormField label="Attached" className="sm:col-span-2" hint="Made from the rates you saved. The client never sees the salary side.">
              <div className="flex flex-wrap gap-2">
                {["Proposal", "Rate structure"].map((name, n) => <Button key={name} type="button" variant="outline" disabled={!doc} onClick={() => void preview(n)}><FileText className="h-4 w-4" />{name}</Button>)}
              </div>
            </FormField>
            <FormField label="Also inform in Radiant" optional className="sm:col-span-2" hint="They get a notice, and can open this message with both documents.">
              <PeoplePicker value={inform as ExpensePerson[]} onChange={setPicked} find={findPeople} />
            </FormField>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {own
            ? <><Button variant="outline" disabled={busy} onClick={() => setOwn(null)}>Back</Button><Button data-no-confirm="true" disabled={busy || !via} onClick={() => mark.mutate(via!)}>{mark.isPending ? "Saving…" : "I sent it"}</Button></>
            : <><Button variant="ghost" disabled={busy || !ready || !!wrong} onClick={() => send.mutate(true)}>Send another way</Button><Button data-no-confirm="true" disabled={busy || !ready} onClick={click}><Send className="h-4 w-4" />{send.isPending ? "Sending…" : "Send"}</Button></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
