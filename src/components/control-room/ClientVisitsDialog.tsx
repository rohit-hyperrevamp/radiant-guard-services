import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Camera, ChevronDown, PenLine, Phone } from "lucide-react";
import { CharterPagination } from "@/components/CharterPagination";
import { ProofCard } from "@/components/DayProofsDialog";
import { RegisterTabs } from "@/components/RegisterCard";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchClientHistory, type ClientVisit, type ClientVisitRow } from "@/lib/deployments";
import { visitPurposeLabel } from "@/lib/field-visits";
import { errorText } from "@/lib/form-copy";
import { clockIST } from "@/lib/radar-status";
import { cn } from "@/lib/utils";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const STATE: Record<ClientVisit["state"], string | null> = { done: null, there: "There now", hold: "On hold", open: "Not finished", cancelled: "Cancelled" };

/** One client: every visit and client meeting, newest first, with the person, date, feedback, photo and signature. */
export function ClientVisitsDialog({ client, onClose }: { client: ClientVisitRow | null; onClose: () => void }) {
  return (
    <Dialog open={!!client} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="break-words pr-8">{client?.name}</DialogTitle>
          <DialogDescription>{[client?.code, client?.district, client?.state].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        {client && <History key={client.id} unit={client.id} />}
      </DialogContent>
    </Dialog>
  );
}

function History({ unit }: { unit: string }) {
  const phone = useMobileApp();
  const [show, setShow] = useState<"all" | "met" | "visited">("all");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["control-client-history", unit, show, page], placeholderData: keepPreviousData, staleTime: 30_000, queryFn: () => fetchClientHistory(unit, show, page) });
  const d = q.data;
  const rows = d?.rows ?? [];
  // On a computer the newest one is open; on a phone the person taps one.
  const on = rows.find((r) => r.proof.id === picked) ?? (phone ? undefined : rows[0]);
  const total = d ? (show === "met" ? d.meetings : show === "visited" ? d.visits : d.all) : 0;
  const change = (fn: () => void) => { fn(); setPicked(null); };
  if (q.isLoading) return <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>;
  if (q.error && !d) return <p role="alert" className="py-8 text-center text-sm text-destructive">{errorText(q.error, "The visits could not load.")}</p>;
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["Site visits", d!.visits], ["Client meetings", d!.meetings], ["Finished", d!.finished], ["People who went", d!.people]] as const).map(([l, n]) => (
          <div key={l} className="rounded-2xl bg-muted px-3 py-2.5"><p className="text-2xl font-semibold tabular-nums">{n}</p><p className="text-[12px] text-muted-foreground">{l}</p></div>))}
      </div>
      <RegisterTabs label="Visits" value={show} onChange={(v) => change(() => { setShow(v as "all" | "met" | "visited"); setPage(1); })} items={[{ value: "all", label: "All", count: d!.all }, { value: "met", label: "Client meetings", count: d!.meetings }, { value: "visited", label: "Site visits", count: d!.visits }]} />
      {!rows.length ? <p className="rounded-2xl bg-muted py-10 text-center text-sm text-muted-foreground">{show === "met" ? "No client meeting yet." : "Nobody has visited this client yet."}</p> : (
        <div className="grid min-w-0 gap-4 md:grid-cols-[19rem_minmax(0,1fr)]">
          <ul className="min-w-0 content-start space-y-2">
            {rows.map((r) => {
              const open = on?.proof.id === r.proof.id;
              return (
                <li key={r.proof.id} className={cn("overflow-hidden rounded-2xl", open ? "bg-accent/10 ring-1 ring-accent" : "bg-muted")}>
                  <button type="button" data-panel="true" aria-pressed={open} onClick={() => setPicked(open && phone ? null : r.proof.id)} className="flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{day(r.proof.visit!.in)}</span>
                      <span className="block truncate text-[13px]">{r.person} <span className="text-muted-foreground">{r.code}</span></span>
                      <span className="block truncate text-xs text-muted-foreground">{[visitPurposeLabel(r.proof.visit!.purpose), clockIST(r.proof.visit!.in), STATE[r.state]].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-muted-foreground">{r.proof.photo && <Camera className="h-4 w-4" aria-label="Has a photo" />}{r.proof.signature && <PenLine className="h-4 w-4" aria-label="Has a signature" />}{phone && <ChevronDown className={cn("h-4 w-4", open && "rotate-180")} />}</span>
                  </button>
                  {phone && open && <div className="px-3 pb-3"><Visit r={r} /></div>}
                </li>
              );
            })}
          </ul>
          {!phone && on && <div className="min-w-0"><Visit key={on.proof.id} r={on} /></div>}
        </div>
      )}
      {total > 20 && <CharterPagination page={page - 1} pageCount={Math.ceil(total / 20)} total={total} pageSize={20} onPageChange={(p) => change(() => setPage(p + 1))} noun="visits" />}
    </div>
  );
}

function Visit({ r }: { r: ClientVisit }) {
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0"><p className="break-words text-base font-semibold">{r.person} <span className="text-sm font-normal text-muted-foreground">{r.code}</span></p>
          <p className="text-[13px] text-muted-foreground">{[r.role, day(r.proof.visit!.in), visitPurposeLabel(r.proof.visit!.purpose)].filter(Boolean).join(" · ")}</p>
          {r.asked_by && <p className="text-[13px] text-muted-foreground">Asked by {r.asked_by}</p>}
          {r.state === "cancelled" && <p className="text-[13px] text-destructive">Cancelled{r.cancel_reason ? `: ${r.cancel_reason}` : ""}</p>}</div>
        {r.mobile && <Button asChild size="sm" variant="outline" className="rounded-full"><a href={`tel:${r.mobile}`}><Phone className="h-4 w-4" />Call</a></Button>}
      </div>
      <ProofCard item={r.proof} person={r.person} title={visitPurposeLabel(r.proof.visit!.purpose) ?? "Client visit"} />
    </div>
  );
}
