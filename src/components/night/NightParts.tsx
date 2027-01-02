import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { signedProofUrl } from "@/lib/field-visits";
import { nightProgress, type NightProof, type NightRoute, type NightStop } from "@/lib/night-route";
import { supabase } from "@/integrations/supabase/client";
import { mapsUrl } from "@/lib/self-attendance";
import { cn } from "@/lib/utils";
import { istTimeLabel } from "@/lib/workday";

function ProofCard({ p }: { p: NightProof }) {
  const url = useQuery({ queryKey: ["night-photo", p.photo_path], staleTime: 8 * 60_000, queryFn: () => signedProofUrl(p.photo_path) });
  return (
    <div className="space-y-2 rounded-2xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><b>{p.place_name ?? "Site"}</b><span className="text-muted-foreground">{istTimeLabel(p.done_at)}</span></div>
      {url.data ? <a href={url.data} target="_blank" rel="noopener noreferrer"><img src={url.data} alt={`Photo at ${p.place_name ?? "the site"}`} className="max-h-96 w-full rounded-xl object-contain" /></a> : <div className="grid h-40 place-items-center rounded-xl bg-secondary text-sm text-muted-foreground">{url.isLoading ? "Loading photo…" : "Photo could not be opened"}</div>}
      <p className="whitespace-pre-line break-words text-[15px]">{p.feedback}</p>
      <a href={mapsUrl(p.lat, p.lng) ?? undefined} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center text-sm font-semibold text-accent">{p.distance_m == null ? "Open place on map" : `Place matched, ${Math.round(p.distance_m)} m from the pin`}</a>
    </div>
  );
}

/** Photos, feedback and place of one checked site. */
export function StopPreview({ stop, onClose }: { stop: NightStop; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle className="pr-6">{stop.site}</DialogTitle><DialogDescription>{stop.done_at ? `Checked at ${istTimeLabel(stop.done_at)}` : stop.proofs.length ? "Some places are still to be checked" : "Not checked yet"}</DialogDescription></DialogHeader>
        {stop.proofs.map((p) => <ProofCard key={p.id} p={p} />)}
      </DialogContent>
    </Dialog>
  );
}

export function StopLine({ s, n, onOpen, children }: { s: NightStop; n: number; onOpen?: () => void; children?: React.ReactNode }) {
  const Icon = s.status === "done" ? CheckCircle2 : s.status === "missed" ? XCircle : CircleDashed;
  const body = (
    <>
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", s.status === "done" ? "text-success" : s.status === "missed" ? "text-destructive" : "text-muted-foreground")} aria-label={s.status === "done" ? "Checked" : s.status === "missed" ? "Not checked" : "To check"} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block break-words text-[15px] font-medium">{n}. {s.site}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
          {s.urgent && <b className="rounded-full bg-destructive px-2 py-0.5 text-[11px] text-white">Urgent</b>}
          {s.carried_from && s.status === "pending" && <b className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-200">Left from {new Date(`${s.carried_from}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</b>}
          {s.urgent && s.urgent_reason ? s.urgent_reason : s.why}
          {s.places.length > 1 && <span>{s.proofs.length} of {s.places.length} locations</span>}
          {s.done_at && <span>{istTimeLabel(s.done_at)}</span>}
        </span>
      </span>
    </>
  );
  return (
    <li className={cn("flex items-start gap-2 rounded-2xl px-3 py-2.5", s.urgent && s.status === "pending" ? "bg-destructive/10" : "bg-secondary/50")}>
      {onOpen ? <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 flex-1 items-start gap-3">{body}</button> : <div className="flex min-w-0 flex-1 items-start gap-3">{body}</div>}
      {children}
    </li>
  );
}

/** Earlier nights with every photo and review. */
export function NightHistory({ routes, loading }: { routes: NightRoute[]; loading: boolean }) {
  const [stop, setStop] = useState<NightStop | null>(null);
  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!routes.length) return <p className="text-sm text-muted-foreground">No night route yet.</p>;
  return (
    <div className="space-y-2">
      {routes.map((r) => { const p = nightProgress(r); return (
        <details key={r.id} className="rounded-2xl border border-border bg-card p-3">
          <summary className="min-h-10 cursor-pointer text-[15px] font-medium">{new Date(`${r.route_date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} · {p.done} of {p.all} sites</summary>
          {r.unfinished_reason && <p className="mb-2 text-sm text-muted-foreground">Reason: {r.unfinished_reason}</p>}
          <ul className="space-y-2">{r.stops.map((s, i) => <StopLine key={s.id} s={s} n={i + 1} onOpen={s.proofs.length ? () => setStop(s) : undefined} />)}</ul>
        </details>); })}
      {stop && <StopPreview stop={stop} onClose={() => setStop(null)} />}
    </div>
  );
}

/** Search any active client site. */
export function SiteSearch({ skip, onPick }: { skip: string[]; onPick: (u: { id: string; label: string }) => void }) {
  const [q, setQ] = useState("");
  const term = q.trim().replace(/[%,()]/g, " ");
  const found = useQuery({
    queryKey: ["night-site-search", term], enabled: term.length >= 2, staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("units" as never).select("id, name, code, client_address, customers(name)").eq("status", "active").or(`name.ilike.%${term}%,code.ilike.%${term}%`).order("name").limit(12);
      if (error) throw error;
      return (data ?? []) as unknown as { id: string; name: string; code: string | null; customers: { name: string | null } | null }[];
    },
  });
  const rows = (found.data ?? []).filter((u) => !skip.includes(u.id));
  return (
    <div>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search site name or CLI code" aria-label="Search site" autoComplete="off" />
      {term.length >= 2 && (
        <ul className="mt-1 max-h-56 overflow-y-auto rounded-xl border border-border bg-card">
          {rows.map((u) => { const label = [u.customers?.name, u.name].filter(Boolean).join(" — "); return <li key={u.id}><button type="button" className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-muted/50" onClick={() => { onPick({ id: u.id, label }); setQ(""); }}><b className="font-medium">{label}</b><span className="block text-xs text-muted-foreground">{u.code}</span></button></li>; })}
          {!rows.length && <li className="px-3 py-3 text-sm text-muted-foreground">{found.isLoading ? "Searching…" : found.error ? "No answer. Check the internet and type again" : "No site found"}</li>}
        </ul>
      )}
    </div>
  );
}
