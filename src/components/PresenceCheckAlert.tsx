import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Camera, CheckCircle2, Loader2, MapPin, VolumeX } from "lucide-react";
import { isNetworkError } from "@/lib/error-recovery";
import { useTopAlert } from "@/hooks/use-top-alert";
import { Button } from "@/components/ui/button";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { getCurrentPosition } from "@/lib/self-attendance";
import { capturePresencePhoto } from "@/lib/attendance-selfie";
import { markPresenceOpened, takePresenceOpened } from "@/lib/presence-check-schedule";
import { presenceRingDone } from "@/lib/presence-ring";
import { punchErrorMessage } from "@/lib/use-self-punch";
import { istTimeLabel } from "@/lib/workday";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { useDutyLanguage } from "@/lib/duty-language";
import {
  fetchMyOpenPresenceChecks,
  MY_OPEN_PRESENCE_KEY,
  PRESENCE_EVENT,
  respondPresenceCheck,
  startPresenceAlarm,
  type OpenPresenceCheck,
} from "@/lib/presence-checks";

/** Only one alert may ring even if the companion is mounted in two layouts. */
let activeOwner: symbol | null = null;

/**
 * Full-screen "Presence check" for guards: while the app is open and a random check is
 * due, it rings (repeating tone + vibration) until the guard sends a full photo with GPS.
 * The server (presence_check_respond) checks ownership, the open window and the distance.
 */
export function PresenceCheckAlert({ candidateId, name }: { candidateId: string; name: string }) {
  const [owner] = useState(() => Symbol("presence-alert"));
  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    if (activeOwner) return;
    activeOwner = owner;
    setIsOwner(true);
    return () => {
      if (activeOwner === owner) activeOwner = null;
    };
  }, [owner]);
  if (!isOwner) return null;
  return <PresenceCheckAlertInner candidateId={candidateId} name={name} />;
}

function PresenceCheckAlertInner({ candidateId, name }: { candidateId: string; name: string }) {
  const qc = useQueryClient();
  const { t } = useDutyLanguage();
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: MY_OPEN_PRESENCE_KEY,
    enabled: session,
    queryFn: fetchMyOpenPresenceChecks,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  // A push received while open, or the app coming back to the front, re-reads at once.
  useEffect(() => {
    const refresh = () => void qc.invalidateQueries({ queryKey: MY_OPEN_PRESENCE_KEY });
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener(PRESENCE_EVENT, refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(PRESENCE_EVENT, refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [qc]);

  // Offline the list cannot be read again: a check that ran out must stop ringing by itself. While the list is
  // fresh the server decides (a phone with a wrong clock must not hide a check).
  const [, tick] = useState(0);
  const waitingCount = q.data?.length ?? 0;
  useEffect(() => {
    if (!waitingCount) return;
    const id = window.setInterval(() => tick((n) => n + 1), 20_000);
    return () => window.clearInterval(id);
  }, [waitingCount]);
  const unread = Date.now() - q.dataUpdatedAt > 150_000;
  const check: OpenPresenceCheck | null = q.data?.find((c) => !unread || !(Date.parse(c.expires_at) <= Date.now())) ?? null;
  const [muted, setMuted] = useState(false);
  // Mandatory: the sound can be stopped for one minute only, then it rings again until answered.
  useEffect(() => {
    if (!muted) return;
    const id = window.setTimeout(() => setMuted(false), 60_000);
    return () => window.clearTimeout(id);
  }, [muted]);
  const [result, setResult] = useState<{ status: "passed" | "outside"; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastCheckId = useRef<string | null>(null);
  useEffect(() => {
    if (check?.id && check.id !== lastCheckId.current) {
      lastCheckId.current = check.id;
      setMuted(false);
      setError(null);
    }
  }, [check?.id]);

  const respond = useMutation({
    networkMode: "always",
    mutationFn: async (c: OpenPresenceCheck) => {
      setError(null);
      const place = getCurrentPosition({ fresh: true });
      const photo = c.require_selfie
        ? await capturePresencePhoto({ candidateId, name, geo: place, say: t })
        : null;
      if (c.require_selfie && !photo) throw new Error(t("photoNeeded"));
      const geo = photo?.geo ?? (await place);
      return respondPresenceCheck({
        id: c.id,
        lat: geo.lat,
        lng: geo.lng,
        accuracy: geo.accuracy ?? null,
        photoPath: photo?.path ?? null,
        place: photo?.place ?? null,
      });
    },
    onSuccess: (res, c) => {
      // Answered: it leaves the screen at once, also when the list cannot be read again right now.
      qc.setQueryData<OpenPresenceCheck[]>(MY_OPEN_PRESENCE_KEY, (l) => l?.filter((x) => x.id !== c.id));
      void presenceRingDone();
      setResult(
        res.status === "passed"
          ? {
              status: "passed",
              text: res.unit_name
                ? t("presenceThanksAt", { place: res.unit_name })
                : t("presenceThanks"),
            }
          : {
              status: "outside",
              text: t("presenceFar", {
                distance: res.distance_m ?? "?",
                place: res.unit_name ?? t("yourSite"),
                limit: res.radius_m ?? "?",
              }),
            },
      );
      void qc.invalidateQueries({ queryKey: MY_OPEN_PRESENCE_KEY });
    },
    onError: (e: unknown) => {
      setError((isNetworkError(e, navigator.onLine) ? t("noInternet") : punchErrorMessage(e)) ?? t("presenceFailed"));
      void qc.invalidateQueries({ queryKey: MY_OPEN_PRESENCE_KEY });
    },
  });

  // Opened from the alert itself: the camera opens straight away, once.
  const start = respond.mutate;
  const checkId = check?.id;
  useEffect(() => {
    if (window.location.search.includes("presence=")) {
      markPresenceOpened(window.location.search);
      const rest = new URLSearchParams(window.location.search);
      rest.delete("presence");
      window.history.replaceState(window.history.state, "", window.location.pathname + (rest.size ? `?${rest}` : "") + window.location.hash);
    }
    if (check && takePresenceOpened(check.id)) start(check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkId, q.dataUpdatedAt]);

  const ringing = !!check && !muted && !respond.isPending;
  useEffect(() => {
    if (!ringing) return;
    return startPresenceAlarm();
  }, [ringing, check?.id]);

  if (result && !check) {
    return (
      <Overlay>
        <CheckCircle2
          className={`h-16 w-16 ${result.status === "passed" ? "text-success" : "text-warning"}`}
        />
        <h2 className="text-2xl font-bold">
          {t(result.status === "passed" ? "presenceConfirmed" : "presenceOutside")}
        </h2>
        <p className="max-w-sm text-base text-muted-foreground">{result.text}</p>
        <Button
          size="lg"
          className="mt-2 h-14 w-full max-w-sm rounded-full text-base"
          onClick={() => setResult(null)}
        >
          {t("done")}
        </Button>
      </Overlay>
    );
  }
  if (!check) return null;

  return (
    <Overlay>
      <div className="grid h-24 w-24 place-items-center rounded-full bg-destructive/15 text-destructive">
        <BellRing className="h-12 w-12 animate-pulse" />
      </div>
      <h2 className="text-2xl font-bold">{t("presenceCheck")}</h2>
      <p className="max-w-sm text-base text-muted-foreground">
        {t("presenceAsk", { place: check.unit_name ?? t("yourSite") })}
      </p>
      <p className="text-lg font-semibold">{t("bodyPhotoHint")}</p>
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <MapPin className="h-4 w-4" aria-hidden />
        {t("answerBefore", { time: istTimeLabel(check.expires_at) })}
      </p>
      {error && (
        <p
          role="alert"
          className="max-w-sm rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <Button
        size="lg"
        className="mt-2 h-16 w-full max-w-sm rounded-full text-lg"
        disabled={respond.isPending}
        onClick={() => respond.mutate(check)}
      >
        {respond.isPending ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <Camera className="h-5 w-5" />
        )}
        {respond.isPending
          ? t("saving")
          : t(check.require_selfie ? "takeSelfie" : "checkInNow")}
      </Button>
      {!muted ? (
        <Button variant="ghost" className="h-11 rounded-full" onClick={() => setMuted(true)}>
          <VolumeX className="h-4 w-4" /> {t("silence")}
        </Button>
      ) : (
        <p className="flex h-11 items-center text-sm text-muted-foreground">{t("mustAnswer")}</p>
      )}
    </Overlay>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  const { t } = useDutyLanguage();
  const top = useTopAlert();
  // On the page itself, above the menu, the duty button and notices: nothing may sit on top of the alarm.
  return createPortal(
    <div
      {...top}
      role="alertdialog"
      aria-modal="true"
      aria-label={t("presenceCheck")}
      className="pointer-events-auto fixed inset-0 z-[2147482000] flex flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground"
      style={{
        ...top.style,
        paddingTop: "var(--safe-top)",
        paddingBottom: "var(--safe-bottom)",
      }}
    >
      {children}
      <DutyLanguageSwitch />
    </div>,
    document.body,
  );
}

const SAMPLE_SITE = "CLI0001 Sample Site (Pune)";

/** Review only (`?preview=presence|presence-done`): the real screens with sample data — no alarm, nothing saved. */
export function PresenceCheckPreview({ done }: { done?: boolean }) {
  const { t } = useDutyLanguage();
  const [passed, setPassed] = useState(!!done);
  if (passed) {
    return (
      <Overlay>
        <CheckCircle2 className="h-16 w-16 text-success" />
        <h2 className="text-2xl font-bold">{t("presenceConfirmed")}</h2>
        <p className="max-w-sm text-base text-muted-foreground">{t("presenceThanksAt", { place: SAMPLE_SITE })}</p>
        <Button size="lg" className="mt-2 h-14 w-full max-w-sm rounded-full text-base" onClick={() => setPassed(false)}>
          {t("done")}
        </Button>
      </Overlay>
    );
  }
  return (
    <Overlay>
      <div className="grid h-24 w-24 place-items-center rounded-full bg-destructive/15 text-destructive">
        <BellRing className="h-12 w-12 animate-pulse" />
      </div>
      <h2 className="text-2xl font-bold">{t("presenceCheck")}</h2>
      <p className="max-w-sm text-base text-muted-foreground">
        {t("presenceAsk", { place: SAMPLE_SITE })}
      </p>
      <p className="text-lg font-semibold">{t("bodyPhotoHint")}</p>
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <MapPin className="h-4 w-4" aria-hidden />
        {t("answerBefore", { time: "2:45 PM" })}
      </p>
      <Button size="lg" className="mt-2 h-16 w-full max-w-sm rounded-full text-lg" onClick={() => setPassed(true)}>
        <Camera className="h-5 w-5" />
        {t("takeSelfie")}
      </Button>
      <Button variant="ghost" className="rounded-full">
        <VolumeX className="h-4 w-4" /> {t("silence")}
      </Button>
    </Overlay>
  );
}
