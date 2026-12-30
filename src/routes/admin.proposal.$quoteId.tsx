import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { openFileInViewer } from "@/components/FileViewer";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc, fmtDate, inr, QUOTE_LABEL, type QuoteStatus } from "@/lib/crm";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

export const Route = createFileRoute("/admin/proposal/$quoteId")({
  head: () => ({ meta: [{ title: "Proposal sent to a client | Radiant" }, { name: "description", content: "The message and documents sent to the client." }] }),
  component: SentProposalPage,
});

type Sent = {
  lead_id: string; can_open_deal: boolean; company: string; by: string; version: number; status: QuoteStatus; answer: string; total: number; sent_at: string | null; won: boolean;
  to: string[]; subject: string; body: string; files: { path: string; name: string }[]; lines: { role: string; site: string; people: number; hours: number; rate: number }[];
};

/** What the client was sent, for the colleagues it was shared with (read only; the database checks who may open it). */
function SentProposalPage() {
  const { quoteId } = Route.useParams();
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["crm", "sent-proposal", quoteId], queryFn: () => crmRpc<Sent>("crm_proposal_view", { _quote: quoteId }), enabled: session, retry: false });
  const open = async (f: { path: string; name: string }) => {
    const { data, error } = await supabase.storage.from("contract-copies").createSignedUrl(f.path, 300);
    if (error || !data?.signedUrl) return toast.error("Could not open the document");
    if (!openFileInViewer({ url: data.signedUrl, name: f.name })) window.open(data.signedUrl, "_blank", "noopener");
  };
  const p = q.data;
  if (q.error) return <p className="p-6 text-sm text-destructive">{errorText(q.error, "Could not open this proposal")}</p>;
  if (!p) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  return (
    <div>
      <PageHeader eyebrow="Proposal" title={p.company} description={[p.won ? "Now our client" : QUOTE_LABEL[p.status], p.sent_at && `Sent ${fmtDate(p.sent_at)}`, p.by && `by ${p.by}`].filter(Boolean).join(" · ")}
        crumbs={[{ label: "Proposal" }]}
        actions={p.can_open_deal ? <Button asChild variant="outline"><Link to="/admin/sales/prospects/$leadId" params={{ leadId: p.lead_id }} search={{}}>Open the deal</Link></Button> : undefined} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="min-w-0 rounded-2xl border border-border bg-card p-5">
          <h2 className="text-base font-semibold">{p.subject || "Proposal for security services"}</h2>
          {p.to.length ? <p className="mt-0.5 break-words text-[13px] text-muted-foreground">To {p.to.join(", ")}</p> : null}
          {p.files.length ? <div className="mt-4 flex flex-wrap gap-2">{p.files.map((f) => <Button key={f.path} variant="outline" onClick={() => void open(f)}><FileText className="h-4 w-4" />{f.name.split(" - ")[0]}</Button>)}</div> : null}
          {p.body ? <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-6">{p.body}</p> : null}
          {p.answer ? <p className="mt-4 rounded-xl bg-secondary/60 px-4 py-3 text-sm"><b>Client's answer:</b> {p.answer}</p> : null}
        </section>
        <section className="min-w-0 rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-1 text-base font-semibold">People and rates</h2>
          <ul className="divide-y divide-border text-sm">
            {p.lines.map((l, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 py-2.5">
                <span className="min-w-0">{l.people} × {l.role}<span className="block text-xs text-muted-foreground">{[`${l.hours} hours`, l.site].filter(Boolean).join(" · ")}</span></span>
                <span className="shrink-0 tabular-nums">{inr(l.rate)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-3 border-t border-border pt-3 text-sm font-semibold"><span>Total a month, before GST</span><span className="tabular-nums">{inr(p.total)}</span></p>
        </section>
      </div>
    </div>
  );
}
