import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Clock, LogOut, MapPin, Navigation, Phone, ShieldCheck } from "lucide-react";
import { MarkAttendanceCard } from "@/components/MarkAttendanceCard";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { MyDocumentFollowup } from "@/components/recruitment/MyDocumentFollowup";
import { Button } from "@/components/ui/button";
import { useLogOut } from "@/lib/use-log-out";
import { useDutyLanguage } from "@/lib/duty-language";
import { startLabel } from "@/lib/control-room";
import { fetchMyTemporaryDuty } from "@/lib/temporary-access";
import { navigationUrl } from "@/lib/visit-flow";

const WORDS = {
  en: { temp: "Temporary duty", site: "Your site", hours: "hours a day", time: "Duty time", go: "Get directions", from: "From", to: "Last day", left: (n: number) => (n === 1 ? "Last day today" : `${n} days left`),
    soon: (d: string) => `Your duty starts on ${d}.`, night: "Your days are over. End your duty with the photo if it is still open.",
    over: "Your duty days are over", thanks: "Thank you for your work. Call your field officer for more duty.", call: "Call field officer", logout: "Log out", error: "Could not load your duty. Check the internet and try again.", retry: "Try again" },
  hi: { temp: "अस्थायी ड्यूटी", site: "आपकी साइट", hours: "घंटे रोज़", time: "ड्यूटी का समय", go: "रास्ता देखें", from: "शुरू", to: "आखिरी दिन", left: (n: number) => (n === 1 ? "आज आखिरी दिन" : `${n} दिन बाकी`),
    soon: (d: string) => `आपकी ड्यूटी ${d} से शुरू होगी।`, night: "आपके दिन पूरे हो गए। ड्यूटी चालू है तो फोटो लेकर बंद करें।",
    over: "आपकी ड्यूटी के दिन पूरे हो गए", thanks: "आपके काम के लिए धन्यवाद। और ड्यूटी के लिए फील्ड ऑफिसर को कॉल करें।", call: "फील्ड ऑफिसर को कॉल करें", logout: "लॉग आउट", error: "ड्यूटी नहीं खुली। इंटरनेट देखकर फिर कोशिश करें।", retry: "फिर कोशिश करें" },
};

/** The whole app of a temporary guard: the duty, start / end photo, own documents. Nothing else. */
export function TemporaryGuardHome({ candidateId, name, allowedUnits }: {
  candidateId: string; name: string; allowedUnits: React.ComponentProps<typeof MarkAttendanceCard>["allowedUnits"];
}) {
  const { lang } = useDutyLanguage();
  const w = WORDS[lang];
  const logOut = useLogOut();
  const q = useQuery({ queryKey: ["my-temporary-duty", candidateId], queryFn: fetchMyTemporaryDuty, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true });
  const d = q.data;
  const day = (v: string | null) => (v ? new Date(`${v}T12:00:00`).toLocaleDateString(`${lang}-IN`, { day: "numeric", month: "short", year: "numeric" }) : "");
  if (q.isPending) return <div className="h-64 animate-pulse rounded-[var(--r-card)] bg-card" aria-busy="true" />;
  // A failed refresh keeps what is on screen: the End duty button must not vanish during duty.
  if (q.isError && !q.data) return <div className="grid gap-3 rounded-[var(--r-card)] bg-card p-5 text-sm"><p>{w.error}</p><Button className="h-12" onClick={() => void q.refetch()}>{w.retry}</Button></div>;
  const call = d?.officer?.mobile ? (
    <Button asChild variant="outline" className="h-12 w-full"><a href={`tel:${d.officer.mobile}`}><Phone /> {w.call} · {d.officer.name}</a></Button>
  ) : null;
  if (!d || d.state === "ended") return (
    <section className="mx-auto grid max-w-md gap-4 rounded-[var(--r-card)] bg-card p-6 text-center">
      <CalendarClock className="mx-auto h-10 w-10 text-muted-foreground" />
      <h1 className="text-xl font-bold">{w.over}</h1>
      <p className="text-sm text-muted-foreground">{w.thanks}</p>
      {call}
      <Button className="h-12 w-full" onClick={() => void logOut()}><LogOut /> {w.logout}</Button>
    </section>
  );
  return (
    <div className="mx-auto grid w-full max-w-xl grid-cols-1 gap-3 sm:gap-4">
      <header className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-primary"><ShieldCheck className="h-3.5 w-3.5" /> {w.temp} · {d.employee_code}</p>
          <h1 className="mt-1 truncate text-2xl font-bold">{name}</h1>
        </div>
        {/* The attendance card has its own switch; before the first day there is no card. */}
        {d.state === "upcoming" && <DutyLanguageSwitch />}
      </header>
      <section className="rounded-[var(--r-card)] bg-card p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{w.site}</p>
            <h2 className="mt-0.5 break-words text-lg font-bold leading-snug">{d.site ?? "—"}</h2>
            <p className="mt-1 text-sm">{[d.role, d.shift_hours ? `${d.shift_hours} ${w.hours}` : null].filter(Boolean).join(" · ")}</p>
          </div>
          {d.state === "on" && <span className="shrink-0 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">{w.left(d.days_left ?? 1)}</span>}
        </div>
        {d.address && <p className="mt-2 flex items-start gap-1.5 text-sm text-muted-foreground"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {d.address}</p>}
        {d.start_time && <p className="mt-3 flex items-center gap-2 rounded-2xl bg-accent/10 p-3 text-base font-semibold"><Clock className="h-5 w-5 shrink-0 text-accent" /><span>{w.time}: {startLabel(d.start_time)}{d.end_time ? ` – ${startLabel(d.end_time)}` : ""}</span></p>}
        {(d.lat != null || d.address) && <Button asChild variant="outline" className="mt-3 h-12 w-full"><a target="_blank" rel="noreferrer" href={navigationUrl({ latitude: d.lat ?? null, longitude: d.lng ?? null, unit_name: d.site ?? "", address: d.address })}><Navigation /> {w.go}</a></Button>}
        <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-2xl bg-muted/60 p-3"><dt className="text-xs text-muted-foreground">{w.from}</dt><dd className="mt-0.5 font-semibold tabular-nums">{day(d.starts_on)}</dd></div>
          <div className="rounded-2xl bg-muted/60 p-3"><dt className="text-xs text-muted-foreground">{w.to}</dt><dd className="mt-0.5 font-semibold tabular-nums">{day(d.ends_on)}</dd></div>
        </dl>
      </section>
      {d.state !== "on" && <p role="status" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">{d.state === "upcoming" ? w.soon(day(d.starts_on)) : w.night}</p>}
      {d.state !== "upcoming" && <MarkAttendanceCard candidateId={candidateId} allowedUnits={allowedUnits} proximityThresholdM={300} />}
      <MyDocumentFollowup variant="banner" />
      {call}
    </div>
  );
}
