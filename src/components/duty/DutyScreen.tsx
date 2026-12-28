import { useState } from "react";
import { motion } from "framer-motion";
import { Confetti } from "@/components/celebration/Confetti";
import { CardGeometry } from "@/components/Gauge";
import { createPortal } from "react-dom";
import { Building2, CalendarDays, Clock, Loader2, MapPin, Navigation, PartyPopper, ShieldCheck, UserRound, X } from "lucide-react";
import { useTopAlert } from "@/hooks/use-top-alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { useDutyLanguage } from "@/lib/duty-language";
import { cn } from "@/lib/utils";
import { DUTY_DECLINE_REASONS, DUTY_SHIFTS, dutyDatesLabel, dutyLength, dutyTimeLabel, type DutyRow } from "@/lib/duty-assignments";

export function DutyScreen({
  duty, mode, busy, onAccept, onDecline, onLater, onClose,
}: {
  duty: DutyRow; mode: "new" | "accepted" | "view"; busy?: boolean;
  onAccept?: () => void; onDecline?: (reason: string, note: string) => void; onLater?: () => void; onClose?: () => void;
}) {
  const { lang, t, choice } = useDutyLanguage();
  const top = useTopAlert();
  const dates = dutyDatesLabel(duty.duty_date, duty.end_date, lang);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const shiftLabel = choice(DUTY_SHIFTS.find((s) => s.key === duty.shift)?.label ?? duty.shift);
  const site = `${duty.unit_code ?? ""} ${duty.unit_name ?? ""}`.trim();
  const maps = duty.address || duty.unit_name ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(duty.address || duty.unit_name || "")}` : null;
  const celebrate = mode !== "view";
  const title = t(mode === "accepted" ? "allSetTitle" : mode === "new" ? "newDutyTitle" : "yourDutyTitle");
  const lead = mode === "accepted" ? t("acceptedLead") : t("assignedLead", { dates });

  if (typeof document === "undefined") return null;
  return createPortal(
    <div {...top} className="modal-scrim fixed inset-0 z-[160] flex flex-col overflow-y-auto p-3 pt-[max(0.75rem,var(--safe-top))] pb-[max(0.75rem,var(--safe-bottom))] sm:p-6"
      role="alertdialog" aria-modal="true" aria-labelledby="duty-screen-title">
      {celebrate && <Confetti />}
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 24 }}
        className="relative m-auto flex w-full max-w-md shrink-0 flex-col overflow-hidden rounded-[var(--r-outer)] bg-card text-card-foreground shadow-2xl ring-1 ring-border/60"
      >
        {/* Hero */}
        <div className="page-hero relative shrink-0 overflow-hidden rounded-none px-6 pb-6 pt-7 text-white" style={HERO_VARS}>
          <CardGeometry tone="light" className="-right-10 -top-10 h-44 w-44" />
          {onClose && (
            <button type="button" onClick={onClose} aria-label={t("close")} className="absolute right-3 top-3 z-10 rounded-full bg-white/10 p-2 text-white/80">
              <X className="h-4 w-4" />
            </button>
          )}
          <motion.div initial={{ scale: 0, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 300, damping: 14, delay: 0.15 }}
            className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-amber-300 ring-1 ring-white/15">
            {mode === "view" ? <ShieldCheck className="h-7 w-7" /> : <PartyPopper className="h-7 w-7" />}
          </motion.div>
          <h2 id="duty-screen-title" className="relative mt-3 text-center font-display text-[26px] font-medium">{title}</h2>
          <p className="relative mx-auto mt-1 max-w-xs text-center text-sm text-white/70">{lead}</p>
          <div className="relative mt-5 rounded-2xl bg-white/10 p-4 text-center ring-1 ring-white/15">
            <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-white/60">{duty.is_ot ? `${t("otDuty")} · ${t("reportTo")}` : t("reportTo")}</div>
            <div className="mt-1 text-lg font-semibold leading-snug">{site}</div>
            <div className="mt-1 text-sm text-white/70">{dates} · {t("fromTime", { time: dutyTimeLabel(duty.start_time) })}</div>
          </div>
        </div>

        {/* Details */}
        <div className="space-y-3 px-6 py-5">
          <Row icon={CalendarDays} label={t("date")} value={dates} />
          <Row icon={Clock} label={t("shift")} value={`${duty.is_ot ? t("otDuty") : shiftLabel} · ${dutyTimeLabel(duty.start_time)} · ${duty.is_ot ? t("otWhen", { from: dutyTimeLabel(duty.start_time), hours: dutyLength(duty) }) : t("hourDuty", { hours: duty.duty_hours })}`} />
          {duty.role && <Row icon={ShieldCheck} label={t("workAs")} value={duty.role} />}
          <Row icon={Building2} label={t("site")} value={site} />
          {duty.address && <Row icon={MapPin} label={t("address")} value={duty.address} />}
          <Row icon={UserRound} label={t("sentBy")} value={duty.assigned_by_name ?? t("yourFieldOfficer")} />
          {duty.note && <p className="rounded-2xl bg-secondary/60 p-3 text-sm">“{duty.note}”</p>}
          {maps && (
            <a href={maps} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-2xl border py-2.5 text-sm font-medium text-primary">
              <Navigation className="h-4 w-4" /> {t("directions")}
            </a>
          )}
        </div>

        {/* Actions */}
        <div className="shrink-0 border-t px-6 pb-5 pt-3">
          {mode === "new" && declining ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("whyCantGo")}</p>
              <div className="grid grid-cols-2 gap-2">
                {DUTY_DECLINE_REASONS.map((r) => (
                  <button key={r} type="button" onClick={() => setReason(r)}
                    className={cn("rounded-xl border px-2 py-2 text-left text-xs", reason === r ? "border-primary bg-primary/10 font-medium outline outline-2 outline-primary" : "hover:bg-secondary/50")}>
                    {choice(r)}
                  </button>
                ))}
              </div>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={t("noteForOfficer")} />
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setDeclining(false)}>{t("back")}</Button>
                <Button variant="destructive" className="flex-1" disabled={!reason || busy} onClick={() => onDecline?.(reason, note)}>
                  {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} {t("send")}
                </Button>
              </div>
            </div>
          ) : mode === "new" ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="lg" onClick={() => setDeclining(true)}>{t("decline")}</Button>
                <Button size="lg" disabled={busy} onClick={onAccept}>
                  {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} {t("acceptDuty")}
                </Button>
              </div>
              <button type="button" className="mt-2 w-full text-xs text-muted-foreground" onClick={onLater}>{t("remindLater")}</button>
            </>
          ) : (
            <Button size="lg" className="w-full" onClick={onClose}>{t(mode === "accepted" ? "done" : "close")}</Button>
          )}
          <DutyLanguageSwitch className="mx-auto mt-3 flex" />
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}

function Row({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3 text-sm">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary"><Icon className="h-4 w-4 text-muted-foreground" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <span className="block font-medium leading-snug">{value}</span>
      </span>
    </div>
  );
}

/** Brand hue for the `page-hero` panel — these screens render at <body>, outside any page identity. */
const HERO_VARS = { "--page-c": "0.16", "--page-h": "258", "--hero-l": "0.5" } as React.CSSProperties;
