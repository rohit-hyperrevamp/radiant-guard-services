import { useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTopAlert } from "@/hooks/use-top-alert";
import { useAuth } from "@/lib/auth";
import { errorText } from "@/lib/form-copy";
import { readImpersonation } from "@/lib/impersonation";
import { codeLengthsText, firstCodeProblem, getMyLoginCodeInfo, setMyFirstLoginCode } from "@/lib/login-codes";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

/**
 * Roles switched on in Control Center → Login Codes choose their own code before they go on. Nobody else ever sees it.
 * Not shown while an admin views the app as this person.
 */
export function FirstLoginCode() {
  const session = useHasSupabaseSession();
  const viewing = !!readImpersonation();
  const info = useQuery({ queryKey: ["my-login-code"], queryFn: getMyLoginCodeInfo, enabled: session && !viewing, retry: false });
  if (viewing || !info.data?.must_change || typeof document === "undefined") return null;
  return createPortal(<ChooseCode lengths={info.data.lengths ?? [6]} />, document.body);
}

export function ChooseCode({ lengths }: { lengths: number[] }) {
  const qc = useQueryClient();
  const top = useTopAlert();
  const { user, logout } = useAuth();
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const problem = firstCodeProblem(next, again, lengths, user?.phone?.replace(/\D/g, "").slice(-10) ?? null);
  const save = useMutation({
    mutationFn: () => setMyFirstLoginCode(next),
    onSuccess: async (r) => {
      if (r.status === "ok") toast.success("Your private code is saved. Use it next time you log in.");
      await qc.invalidateQueries({ queryKey: ["my-login-code"] });
    },
    onError: (e) => setRefused(errorText(e, "Could not save the code. Please try again.")),
  });
  const field = (id: string, label: string, value: string, set: (v: string) => void, focus?: boolean) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="password" inputMode="numeric" autoComplete="new-password" autoFocus={focus} maxLength={Math.max(...lengths)} value={value}
        className="h-12 text-center text-xl tracking-[0.4em]" onChange={(e) => { setRefused(null); set(e.target.value.replace(/\D/g, "")); }} />
    </div>
  );
  return (
    <div {...top} role="dialog" aria-modal="true" aria-labelledby="first-code-title" className="modal-scrim fixed inset-0 z-[190] grid place-items-center overflow-y-auto p-4 pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))]">
      <form className="w-full max-w-sm space-y-4 rounded-[26px] bg-card p-5 text-foreground shadow-2xl sm:p-6"
        onSubmit={(e) => { e.preventDefault(); if (!problem && !save.isPending) save.mutate(); }}>
        <span className="grid h-12 w-12 place-items-center rounded-full bg-accent/10 text-accent"><ShieldCheck className="h-6 w-6" /></span>
        <div>
          <h2 id="first-code-title" className="text-xl font-semibold leading-tight">Choose your private code</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Until now your code was the end of your mobile number, which others may know. Choose {codeLengthsText(lengths)} only you know. Do not share it with anyone.
          </p>
        </div>
        {field("first-code", "New code", next, setNext, true)}
        {field("first-code-again", "Same code again", again, setAgain)}
        <p role={refused ? "alert" : undefined} className={refused ? "min-h-5 text-sm text-destructive" : "min-h-5 text-sm text-muted-foreground"}>
          {refused ?? (next ? problem : null)}
        </p>
        <Button type="submit" data-no-confirm="true" className="h-12 w-full rounded-full" disabled={!!problem || save.isPending}>{save.isPending ? "Saving…" : "Save my code"}</Button>
        <button type="button" className="mx-auto block min-h-10 px-3 text-sm text-muted-foreground" onClick={() => void logout()}>Log out</button>
      </form>
    </div>
  );
}
