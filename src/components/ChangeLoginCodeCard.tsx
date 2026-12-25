import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { errorText } from "@/lib/form-copy";
import { changeMyLoginCode, codeLengthsText, getMyLoginCodeInfo, myLoginCodeProblem, myLoginCodeRefused } from "@/lib/login-codes";

const EMPTY = { current: "", next: "", again: "" };

/** Profile: change my own login code. Shows only while people log in with codes; codes are never shown. */
export function ChangeLoginCodeCard({ mobile }: { mobile: string | null }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [refused, setRefused] = useState<string | null>(null);
  const info = useQuery({ queryKey: ["my-login-code"], queryFn: getMyLoginCodeInfo, enabled: session, retry: false });
  const close = () => { setOpen(false); setF(EMPTY); setRefused(null); };
  const save = useMutation({
    mutationFn: () => changeMyLoginCode(f.current, f.next),
    onSuccess: (r) => {
      const no = myLoginCodeRefused(r);
      if (no) { setRefused(no); setF({ ...f, current: "" }); return; }
      close();
      toast.success("Login code changed. Use the new code next time you log in.");
      void qc.invalidateQueries({ queryKey: ["my-login-code"] });
    },
    onError: (e) => setRefused(errorText(e, "Could not change the code. Please try again.")),
  });
  if (!info.data?.can_change) return null;
  const lengths = info.data.lengths ?? [4, 6];
  const problem = myLoginCodeProblem(f, info.data, mobile);
  const field = (key: keyof typeof EMPTY, label: string, max: number) => (
    <div className="space-y-1.5">
      <Label htmlFor={`login-code-${key}`}>{label}</Label>
      <Input id={`login-code-${key}`} type="password" inputMode="numeric" autoComplete="off" maxLength={max} value={f[key]}
        onChange={(e) => { setRefused(null); setF({ ...f, [key]: e.target.value.replace(/\D/g, "") }); }} />
    </div>
  );
  return (
    <section className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
      <div className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/10 text-accent ring-1 ring-inset ring-accent/15"><KeyRound className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground">Login code</div>
          <p className="text-xs text-muted-foreground">{info.data.own ? "You use your own code" : "Choose a code only you know"}</p>
        </div>
        <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen(true)}>Change my login code</Button>
      </div>
      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Change my login code</DialogTitle>
            <DialogDescription>The new code can be {codeLengthsText(lengths)}. Do not share it with anyone.</DialogDescription>
          </DialogHeader>
          <form id="change-login-code" className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!problem && !save.isPending) save.mutate(); }}>
            {field("current", "Current code", info.data.length ?? 4)}
            {field("next", "New code", Math.max(...lengths))}
            {field("again", "New code again", Math.max(...lengths))}
            {refused ? <p role="alert" className="text-sm text-destructive">{refused}</p>
              : f.again && problem ? <p className="text-sm text-muted-foreground">{problem}</p> : null}
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={close}>Cancel</Button>
            <Button type="submit" form="change-login-code" data-no-confirm="true" disabled={!!problem || save.isPending}>{save.isPending ? "Changing…" : "Change code"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
