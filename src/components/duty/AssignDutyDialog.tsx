import { ReadFailed } from "@/components/ReadFailed";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CalendarDays, Check, Clock, Loader2, Search, UserRound, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { cn } from "@/lib/utils";
import { fetchPlaces, setDutyPlace } from "@/lib/site-places";
import {
  assignDuty, DUTY_SHIFTS, dutyDays, dutyRoleOf, fetchDutySiteRoles, searchDutyPeople, searchDutySites, SENT_DUTIES_KEY, todayIST,
  type DutyPerson, type DutyShift, type DutySite,
} from "@/lib/duty-assignments";

export type AssignDutyPrefill = {
  person?: DutyPerson | null;
  site?: DutySite | null;
  designationId?: string | null;
  dutyHours?: number | null;
  /** Set for an OT duty: how many hours of OT. */
  otHours?: number | null;
  start?: string | null;
  replacesId?: string | null;
  from?: string;
  to?: string;
  shift?: DutyShift | null;
};

/**
 * Assign duty (owner 16-Dec): employee (search by name / ID / phone, or "Assign myself") → client site
 * (defaults to the person's own site; "Change" searches by name or CLI code) → role from the site's contract
 * (duty hours come with it) → dates (one or several days) → shift and start time. The employee gets a
 * full-screen notice to accept or decline; assigning yourself is accepted at once.
 */
export function AssignDutyDialog({ open, onOpenChange, prefill }: { open: boolean; onOpenChange: (v: boolean) => void; prefill?: AssignDutyPrefill | null }) {
  const qc = useQueryClient();
  const { candidateId } = useCurrentUserRole();
  const [person, setPerson] = useState<DutyPerson | null>(null);
  const [personQ, setPersonQ] = useState("");
  const [site, setSite] = useState<DutySite | null>(null);
  const [changingSite, setChangingSite] = useState(false);
  const [siteQ, setSiteQ] = useState("");
  const [roleId, setRoleId] = useState<string | null>(null);
  const [roleHours, setRoleHours] = useState<number | null>(null);
  const [from, setFrom] = useState(todayIST());
  const [to, setTo] = useState(todayIST());
  const [shift, setShift] = useState<DutyShift>("general");
  const [start, setStart] = useState("09:00");
  const [note, setNote] = useState("");
  const [isOt, setIsOt] = useState(false);
  const [otHours, setOtHours] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const p = prefill?.person ?? null;
    setPerson(p);
    setPersonQ("");
    setSite(prefill?.site ?? (p?.home_unit_id ? { unit_id: p.home_unit_id, code: p.home_code, name: p.home, org: null } : null));
    setChangingSite(false);
    setSiteQ("");
    setRoleId(prefill?.designationId ?? null);
    setRoleHours(prefill?.dutyHours ?? null);
    const d = prefill?.from && prefill.from >= todayIST() ? prefill.from : todayIST();
    setFrom(d);
    setTo(prefill?.to && prefill.to > d ? prefill.to : d);
    setShift(prefill?.shift ?? "general");
    setStart(prefill?.start ?? "09:00");
    setIsOt(!!prefill?.otHours);
    setOtHours(prefill?.otHours ?? null);
    setNote("");
  }, [open, prefill]);

  const dPersonQ = useDeferredValue(personQ.trim());
  const peopleQ = useQuery({
    queryKey: ["duty-people", dPersonQ],
    enabled: open && !person && dPersonQ.length >= 2,
    queryFn: () => searchDutyPeople(dPersonQ),
    staleTime: 30_000,
  });
  const dSiteQ = useDeferredValue(siteQ.trim());
  const sitesQ = useQuery({
    queryKey: ["duty-sites", dSiteQ],
    enabled: open && (changingSite || !site),
    queryFn: () => searchDutySites(dSiteQ),
    staleTime: 60_000,
  });
  const rolesQ = useQuery({
    queryKey: ["duty-site-roles", site?.unit_id],
    enabled: open && !!site?.unit_id,
    queryFn: () => fetchDutySiteRoles(site!.unit_id),
    staleTime: 300_000,
  });
  const roles = rolesQ.data ?? [];

  // Pick the person's own role when the site's contract has it; else the only role.
  useEffect(() => {
    if (!rolesQ.data || dutyRoleOf(rolesQ.data, roleId, roleHours)) return;
    const own = person?.designation ? rolesQ.data.find((r) => (r.designation ?? "").toLowerCase() === person.designation!.toLowerCase()) : null;
    const pick = dutyRoleOf(rolesQ.data, own?.designation_id ?? null, null) ?? (rolesQ.data.length === 1 ? rolesQ.data[0] : null);
    setRoleId(pick?.designation_id ?? null);
    setRoleHours(pick?.shift_hours ?? null);
  }, [rolesQ.data, person?.designation, roleId, roleHours]);

  // The same role with two duty lengths is two choices: the officer picks the length.
  const role = dutyRoleOf(roles, roleId, roleHours);
  const days = to >= from ? dutyDays(from, to) : 0;
  // OT hours: up to one full duty of the role.
  const otLength = isOt && role ? Math.min(otHours ?? role.shift_hours, role.shift_hours) : null;
  const isSelf = !!person && person.candidate_id === candidateId;

  // Several places on the site ("Gate 2"): optional, the person then starts duty only there.
  const [placeId, setPlaceId] = useState<string | null>(null);
  const siteId = site?.unit_id ?? null;
  const placesQ = useQuery({ queryKey: ["unit-places", siteId], enabled: open && !!siteId, queryFn: async () => (await fetchPlaces([siteId!])).get(siteId!) ?? [] });
  const places = placesQ.data ?? [];

  const save = useMutation({
    mutationFn: async () => {
      const id = await assignDuty({ candidateId: person!.candidate_id, unitId: site!.unit_id, from, to, shift, start, designationId: role!.designation_id, dutyHours: roles.filter((r) => r.designation_id === role!.designation_id).length > 1 ? role!.shift_hours : undefined, note, replacesId: prefill?.replacesId ?? null, otHours: otLength });
      if (placeId && places.some((p) => p.id === placeId)) {
        // The duty is already sent: a lost location must not look like a failed duty.
        try { await setDutyPlace(id, placeId); } catch { toast.warning("The duty was sent, but its location could not be saved."); }
      }
      return id;
    },
    onSuccess: () => {
      toast.success(isSelf ? "You are on this duty" : `Duty sent to ${person?.name ?? "the employee"} — waiting for them to accept`);
      void qc.invalidateQueries({ queryKey: SENT_DUTIES_KEY });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const ready = !!person && !!site && !!role && days >= 1 && days <= 63 && !!start && (!isOt || !!otLength);
  const minDate = todayIST();

  const shownSites = useMemo(() => sitesQ.data ?? [], [sitesQ.data]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{prefill?.replacesId ? "Reassign duty" : "Assign duty"}</DialogTitle>
          <DialogDescription>Send an employee — or yourself — to a client site for a duty.</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* 1 · Employee */}
          <section className="space-y-2">
            <Label n={1} text="Employee" />
            {person ? (
              <Picked
                icon={isSelf ? UserCheck : UserRound}
                title={isSelf ? "Me" : `${person.name ?? ""}`}
                sub={isSelf ? "Assigning myself" : [person.code, person.designation, person.home_code ? `works at ${person.home_code}` : null].filter(Boolean).join(" · ")}
                onChange={() => { setPerson(null); setRoleId(null); }}
              />
            ) : (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input autoFocus value={personQ} onChange={(e) => setPersonQ(e.target.value)} placeholder="Name, employee ID or phone" className="pl-9" />
                </div>
                {candidateId && (
                  <button
                    type="button"
                    onClick={() => setPerson({ candidate_id: candidateId, code: null, name: "Me", designation: null, home_unit_id: null, home_code: null, home: null })}
                    className="flex w-full items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-left text-sm hover:bg-secondary/50"
                  >
                    <UserCheck className="h-4 w-4 text-primary" /> Assign myself (no one else is free)
                  </button>
                )}
                {dPersonQ.length >= 2 && (
                  <ul className="max-h-56 divide-y overflow-y-auto rounded-xl border">
                    {peopleQ.isLoading && <li className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Searching…</li>}
                    {peopleQ.error && <li><ReadFailed what="The employees" onRetry={() => void peopleQ.refetch()} /></li>}
                    {peopleQ.data?.length === 0 && <li className="p-3 text-sm text-muted-foreground">No active employee found.</li>}
                    {peopleQ.data?.map((p) => (
                      <li key={p.candidate_id}>
                        <button
                          type="button"
                          onClick={() => {
                            setPerson(p);
                            setSite(p.home_unit_id ? { unit_id: p.home_unit_id, code: p.home_code, name: p.home, org: null } : null);
                            setRoleId(null);
                          }}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-secondary/50"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{p.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{[p.code, p.designation, p.home_code].filter(Boolean).join(" · ")}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          {/* 2 · Client site */}
          {person && (
            <section className="space-y-2">
              <Label n={2} text="Client site" />
              {site && !changingSite ? (
                <Picked
                  icon={Building2}
                  title={`${site.code ?? ""} ${site.name ?? ""}`.trim()}
                  sub={person.home_unit_id === site.unit_id ? "Their own site (default)" : site.org ?? "Chosen site"}
                  onChange={() => setChangingSite(true)}
                />
              ) : (
                <>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input autoFocus value={siteQ} onChange={(e) => setSiteQ(e.target.value)} placeholder="Client name or CLI code" className="pl-9" />
                  </div>
                  <ul className="max-h-56 divide-y overflow-y-auto rounded-xl border">
                    {sitesQ.isLoading && <li className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading sites…</li>}
                    {sitesQ.error && <li><ReadFailed what="The sites" onRetry={() => void sitesQ.refetch()} /></li>}
                    {sitesQ.data?.length === 0 && <li className="p-3 text-sm text-muted-foreground">No site found among your sites.</li>}
                    {shownSites.map((s) => (
                      <li key={s.unit_id}>
                        <button
                          type="button"
                          onClick={() => { setSite(s); setChangingSite(false); setSiteQ(""); setRoleId(null); }}
                          className="flex w-full flex-col px-3 py-2.5 text-left hover:bg-secondary/50"
                        >
                          <span className="truncate text-sm font-medium">{s.code} · {s.name}</span>
                          {s.org && <span className="truncate text-xs text-muted-foreground">{s.org}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          {person && site && !changingSite && places.length > 1 && (
            <section className="space-y-2" aria-label="Location on this site">
              <p className="text-sm font-medium">Where on this site? <span className="font-normal text-muted-foreground">(optional)</span></p>
              <div className="flex flex-wrap gap-2">
                {[{ id: null as string | null, name: "Anywhere" }, ...places].map((p) => {
                  const on = (places.some((x) => x.id === placeId) ? placeId : null) === p.id;
                  return <button key={p.id ?? "any"} type="button" aria-pressed={on} onClick={() => setPlaceId(p.id)} className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", on ? "border-primary bg-primary/10" : "hover:bg-secondary/50")}>{p.name}</button>;
                })}
              </div>
            </section>
          )}

          {/* 3 · Role from the contract */}
          {person && site && !changingSite && (
            <section className="space-y-2">
              <Label n={3} text="Work as (designations on this site's contract)" />
              {rolesQ.isLoading ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the contract…</p>
              ) : rolesQ.error ? (
                <ReadFailed what="This client's contract" onRetry={() => void rolesQ.refetch()} />
              ) : roles.length === 0 ? (
                <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">This site has no active contract designation you can assign to. Change the site.</p>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {roles.map((r) => (
                    <button
                      key={`${r.designation_id}-${r.shift_hours}`}
                      type="button"
                      onClick={() => { setRoleId(r.designation_id); setRoleHours(r.shift_hours); }}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-sm",
                        r === role ? "border-primary bg-primary/10 outline outline-2 outline-primary" : "hover:bg-secondary/50",
                      )}
                    >
                      <span className="min-w-0 truncate font-medium">{r.designation}</span>
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        {r.shift_hours}-hour duty {r === role && <Check className="h-3.5 w-3.5 text-primary" />}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 4 · Dates and shift */}
          {person && site && !changingSite && roles.length > 0 && (
            <section className="space-y-3">
              <Label n={4} text="When" />
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> From</span>
                  <Input type="date" min={minDate} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} />
                </label>
                <label className="space-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> To (last day)</span>
                  <Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[false, true].map((ot) => (
                  <button
                    key={String(ot)}
                    type="button"
                    aria-pressed={isOt === ot}
                    onClick={() => setIsOt(ot)}
                    className={cn("rounded-xl border px-3 py-2 text-left text-sm", isOt === ot ? "border-primary bg-primary/10 font-medium outline outline-2 outline-primary" : "hover:bg-secondary/50")}
                  >
                    {ot ? "OT duty" : "Normal duty"}
                    <span className="block text-xs font-normal text-muted-foreground">{ot ? "Extra hours after the normal duty" : "The day's regular duty"}</span>
                  </button>
                ))}
              </div>
              {isOt && role && (
                <label className="flex items-center gap-3 text-sm">
                  OT hours
                  <select value={otLength ?? ""} onChange={(e) => setOtHours(Number(e.target.value))} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
                    {Array.from({ length: role.shift_hours }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}
                  </select>
                </label>
              )}
              <div className="grid grid-cols-4 gap-2">
                {DUTY_SHIFTS.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => { setShift(s.key); setStart(s.start); }}
                    className={cn("rounded-xl border px-2 py-2 text-sm", shift === s.key ? "border-primary bg-primary/10 font-medium outline outline-2 outline-primary" : "hover:bg-secondary/50")}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-3 text-sm">
                <Clock className="h-4 w-4 text-muted-foreground" /> Starts at
                <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="w-32" />
                {role && <span className="text-muted-foreground">· {isOt ? `${otLength} hours OT` : `${role.shift_hours}-hour duty`}</span>}
              </label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the employee (optional) — whom to report to, gate number…" rows={2} />
            </section>
          )}

          {ready && (
            <p className="rounded-xl bg-secondary/60 p-3 text-sm">
              <b>{isSelf ? "You" : person!.name}</b> → {site!.code} {site!.name} as <b>{role?.designation}</b>, {days === 1 ? "1 day" : `${days} days`}, {DUTY_SHIFTS.find((s) => s.key === shift)?.label.toLowerCase()} shift from {start} ({isOt ? `${otLength} h OT` : `${role?.shift_hours} h`}).
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
              {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {isSelf ? "Assign myself" : "Send duty"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Label({ n, text }: { n: number; text: string }) {
  return (
    <div className="flex items-center gap-2 text-sm font-semibold">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground">{n}</span>
      {text}
    </div>
  );
}

function Picked({ icon: Icon, title, sub, onChange }: { icon: typeof UserRound; title: string; sub: string; onChange: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border bg-secondary/30 px-3 py-2.5">
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{title}</span>
          {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
        </span>
      </span>
      <Button size="sm" variant="ghost" onClick={onChange}>Change</Button>
    </div>
  );
}
