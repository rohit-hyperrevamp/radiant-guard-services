import { useRef, useState } from "react";
import { Clock, Loader2, Plus, RotateCcw, Upload, Users } from "lucide-react";
import { RingDial } from "@/components/Gauge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMyDocuments } from "@/components/recruitment/useMyDocuments";
import { profileCompleteness, SELF_DETAILS, type ProfileCompleteness as Completeness, type ProfileItem } from "@/lib/profile-completeness";
import { cn } from "@/lib/utils";

/**
 * The person's own missing items and the one tap that adds each: the file picker for a paper, a small box
 * for a typed detail, the checklist for signed letters. Everything goes to HR to check, as it always did.
 */
export function useProfileItems({ record, onPhoto, onChecklist }: {
  record: (Record<string, unknown> & { id: string }) | null; onPhoto: () => void; onChecklist: () => void;
}) {
  const mine = useMyDocuments();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileKey, setFileKey] = useState<string | null>(null);
  const [asking, setAsking] = useState<ProfileItem | null>(null);
  const [value, setValue] = useState("");
  const ready = !!record && !mine.pending.isLoading && !mine.items.isLoading;
  const summary = ready ? profileCompleteness(record, mine.pending.data, mine.items.data) : null;
  const act = (item: ProfileItem) => {
    if (item.how === "photo") onPhoto();
    else if (item.how === "checklist") onChecklist();
    else if (item.how === "file") { setFileKey(item.key); fileRef.current?.click(); }
    else if (item.how === "detail") { setValue(""); setAsking(item); }
  };
  const spec = asking ? SELF_DETAILS[asking.key] : null;
  const dialogs = record ? (
    <>
      <input ref={fileRef} type="file" className="hidden" accept=".pdf,image/*" aria-hidden tabIndex={-1}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && fileKey) void mine.upload(record.id, fileKey, f); }} />
      <Dialog open={!!asking} onOpenChange={(o) => { if (!o) setAsking(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{asking?.label}</DialogTitle>
            <DialogDescription>HR checks it, then it is saved on your record.</DialogDescription>
          </DialogHeader>
          <form id="profile-detail" className="space-y-1.5" onSubmit={(e) => {
            e.preventDefault();
            if (asking && value.trim() && !mine.busy) void mine.sendDetail(asking.key, value).then((ok) => { if (ok) setAsking(null); });
          }}>
            {asking?.note ? <p className="text-sm text-destructive">HR: {asking.note}</p> : null}
            <Label htmlFor="profile-detail-value">{asking?.label}</Label>
            <Input id="profile-detail-value" autoFocus autoComplete="off" type={spec?.type ?? "text"} inputMode={spec?.inputMode} placeholder={spec?.placeholder}
              value={value} onChange={(e) => setValue(e.target.value)} className="h-11" />
          </form>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={() => setAsking(null)}>Cancel</Button>
            <Button type="submit" form="profile-detail" className="h-11" data-no-confirm="true" disabled={!value.trim() || !!mine.busy}>{mine.busy ? "Sending…" : "Send to HR"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  ) : null;
  return { summary, act, busy: mine.busy, dialogs };
}
export type ProfileItems = Pick<ReturnType<typeof useProfileItems>, "summary" | "act" | "busy">;

const iconOf = (i: ProfileItem) => (i.state === "again" ? RotateCcw : i.how === "file" || i.how === "photo" || i.how === "checklist" ? Upload : Plus);
/** "Add present address", but "Add Aadhaar number" and "Add PAN number". */
const inLine = (label: string) => label.replace(/^(?!Aadhaar)[A-Z](?=[a-z])/, (c) => c.toLowerCase());
const FIRST = 4;

/** Ring + the exact missing items as buttons. */
export function CompletenessBand({ items, className }: { items: ProfileItems; className?: string }) {
  const [all, setAll] = useState(false);
  const c: Completeness | null = items.summary;
  if (!c) return <div className={cn("h-24 animate-pulse rounded-2xl bg-secondary/60 motion-reduce:animate-none", className)} aria-label="Checking your profile" />;
  const canDo = c.toDo.filter((i) => i.how !== "hr");
  const withHrTeam = c.toDo.filter((i) => i.how === "hr");
  const shown = all ? canDo : canDo.slice(0, FIRST);
  return (
    <div className={cn("flex items-center gap-4 max-[380px]:flex-col max-[380px]:items-start", className)}>
      <RingDial value={c.done} max={c.total} size={84} thickness={9} tone={c.toDo.length ? "warn" : "good"} display={`${c.pct}%`} valueClassName="text-lg" className="shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{c.toDo.length === 0 ? (c.withHr.length ? "Nothing left for you to send" : "Your profile is complete") : `${c.toDo.length} ${c.toDo.length === 1 ? "thing" : "things"} left to add`}</p>
        <p className="text-xs text-muted-foreground">
          {c.done} of {c.total} on record{c.withHr.length ? ` · ${c.withHr.length} with HR for checking` : ""}
        </p>
        {canDo.length ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {shown.map((i) => {
              const Icon = iconOf(i);
              return (
                <Button key={i.key} variant="outline" data-no-confirm="true" disabled={!!items.busy} onClick={() => items.act(i)}
                  className={cn("h-11 max-w-full gap-1.5 rounded-full px-3.5 text-[13px]", i.state === "again" && "border-destructive/40 text-destructive")}>
                  {items.busy === i.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
                  <span className="truncate">{i.label}{i.state === "again" ? " · send again" : ""}</span>
                </Button>
              );
            })}
            {canDo.length > FIRST ? (
              <Button variant="ghost" className="h-11 rounded-full px-3 text-[13px]" aria-expanded={all} onClick={() => setAll((a) => !a)}>
                {all ? "Show fewer" : `${canDo.length - FIRST} more`}
              </Button>
            ) : null}
          </div>
        ) : null}
        {withHrTeam.length ? <p className="mt-2 text-xs text-muted-foreground">Tell your HR team: {withHrTeam.map((i) => inLine(i.label)).join(", ")}.</p> : null}
      </div>
    </div>
  );
}

/** An empty part of a section as one line per item: "Add present address", or where it stands with HR. */
export function ItemLines({ items, keys }: { items: ProfileItems; keys: string[] }) {
  const rows = (items.summary?.items ?? []).filter((i) => keys.includes(i.key) && i.state !== "done" && i.how !== "hr");
  if (!rows.length) return null;
  return (
    <ul className="border-t border-border/60 p-2">
      {rows.map((i) => {
        const Icon = iconOf(i);
        return (
          <li key={i.key}>
            {i.state === "review" ? (
              <p className="flex min-h-11 items-center gap-2.5 px-2.5 text-sm text-muted-foreground"><Clock className="h-4 w-4 shrink-0" />{i.label}: with HR for checking</p>
            ) : (
              <Button variant="ghost" data-no-confirm="true" disabled={!!items.busy} onClick={() => items.act(i)}
                className={cn("h-auto min-h-11 w-full justify-start gap-2.5 whitespace-normal rounded-xl px-2.5 text-left text-sm font-medium text-accent hover:text-accent", i.state === "again" && "text-destructive hover:text-destructive")}>
                {items.busy === i.key ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Icon className="h-4 w-4 shrink-0" />}
                <span>{i.state === "again" ? `Send ${inLine(i.label)} again${i.note ? ` (HR: ${i.note})` : ""}` : `Add ${inLine(i.label)}`}</span>
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Things only HR can add, in one quiet line instead of a row of empty boxes. */
export function AskHrLine({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <p className="flex items-start gap-2.5 border-t border-border/60 px-4 py-3 text-sm text-muted-foreground">
      <Users aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Not added yet: {names.join(", ")}. Give these to your HR team and they will add them.</span>
    </p>
  );
}
