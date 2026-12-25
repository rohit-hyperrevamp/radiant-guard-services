import { useState } from "react";
import { CardInfo } from "@/components/WhyHint";
import { useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type OpenPosition = {
  id: string; title: string; designation: string | null; department: string | null; branch: string | null;
  positions: number; salary_min: number; salary_max: number; description: string; billing_class?: string | null;
};

const inr = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;

/**
 * Open job openings on a staff dashboard. Anyone on staff can refer someone they know: the referral
 * goes to the recruiters (and the opening's owner), who take it forward or reject it.
 */
export function OpenPositionsCard() {
  const { canWidget } = useCurrentPermissions();
  const [refer, setRefer] = useState<OpenPosition | null>(null);
  const q = useQuery({
    queryKey: ["rec", "open-positions"],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("rec_open_positions" as never);
      if (error) return null; // no access: show nothing
      return (data as unknown as OpenPosition[]) ?? [];
    },
  });
  if (!canWidget("open_positions") || !q.data?.length) return null;
  return (
    <section data-testid="open-positions" className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
          <BriefcaseBusiness className="h-5 w-5" />
        </span>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Hiring</div>
          <h2 className="text-base font-bold text-foreground">Open positions<CardInfo k="open_positions" /></h2>
        </div>
        <span className="ml-auto rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          {((n) => `${n.toLocaleString("en-IN")} ${n === 1 ? "opening" : "openings"}`)(q.data.reduce((s, p) => s + (Number(p.positions) || 0), 0))}
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {q.data.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{p.title}</span>
                {p.billing_class && (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${p.billing_class === "non_billable" ? "bg-violet-500/10 text-violet-700 dark:text-violet-300" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"}`}>
                    {p.billing_class === "non_billable" ? "Internal staff" : "Client site"}
                  </span>
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                {[p.designation, p.branch].filter(Boolean).join(" · ")}
                {" · "}{p.positions} {p.positions === 1 ? "position" : "positions"}
                {Number(p.salary_max) > 0 ? ` · ${inr(p.salary_min)}–${inr(p.salary_max)}` : ""}
              </div>
            </div>
            <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={() => setRefer(p)}>
              <UserPlus className="mr-1 h-3.5 w-3.5" /> Refer someone
            </Button>
          </li>
        ))}
      </ul>
      {refer && <ReferDialog opening={refer} onClose={() => setRefer(null)} />}
    </section>
  );
}

function ReferDialog({ opening, onClose }: { opening: OpenPosition; onClose: () => void }) {
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    const { error } = await supabase.rpc("rec_refer_candidate" as never, { _opening: opening.id, _name: name, _mobile: mobile, _note: note } as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`Thanks — ${name.trim()} was sent to HR for ${opening.title}`);
    onClose();
  }
  const ok = name.trim().length > 1 && mobile.replace(/\D/g, "").length >= 10;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Refer someone · {opening.title}</DialogTitle>
          <DialogDescription>HR reviews every referral and will contact the person if suitable. You will be credited as the referrer.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label className="text-xs">Full name</Label><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
          <div><Label className="text-xs">Mobile</Label><Input inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="10-digit number" /></div>
          <div><Label className="text-xs">Why they fit (optional)</Label><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!ok || busy} onClick={send}>{busy ? "Sending…" : "Send referral"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
