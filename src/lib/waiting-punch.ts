import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isNetworkError } from "@/lib/error-recovery";
import type { SelfPunch } from "@/lib/self-attendance";

/**
 * Start / End duty pressed without signal (owner 2-Jan-2027): kept on this phone with its photo and place, sent by itself when the
 * signal is back. The database uses only how long it waited (`self_punch_from_phone`), so a wrong phone clock changes nothing, and
 * writes "No signal at …, sent …" on the duty for the manager.
 */
export type WaitingPunch = {
  kind: "in" | "out"; at: number; lat: number; lng: number; accuracy: number;
  photo: string | null; path: string | null; place: string | null; unitId: string | null;
  /** End only: the duty it ends. null = its start still waits just before it in this list. */
  duty?: string | null;
  /** The reason it still waits was already shown. */
  told?: boolean;
};
const HOUR = 3_600_000;
/** The server takes a press for 16 hours (`self_punch_from_phone`). */
const MAX_WAIT_MS = 16 * HOUR;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyOf = (person: string) => `radiant.duty-waiting.${person}`;
const CHANGED = "radiant:duty-waiting";
const NONE = "[]";

const raw = (person: string, store: Store = localStorage) => { try { return store.getItem(keyOf(person)) ?? NONE; } catch { return NONE; } };
export function readWaiting(person: string, store?: Store): WaitingPunch[] {
  try { const v = JSON.parse(raw(person, store)) as unknown; return Array.isArray(v) ? (v as WaitingPunch[]) : []; } catch { return []; }
}
function write(person: string, list: WaitingPunch[], store: Store = localStorage) {
  if (list.length) store.setItem(keyOf(person), JSON.stringify(list));
  else store.removeItem(keyOf(person));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED));
}
/** One start and one end per duty; a second tap keeps the first. Several days may wait. Throws when the phone cannot store it. */
export function keepPunch(person: string, p: WaitingPunch, store?: Store) {
  const list = readWaiting(person, store);
  const last = list[list.length - 1];
  const same = p.kind === "in" ? last?.kind === "in" && p.at - last.at < MAX_WAIT_MS
    : p.duty ? list.some((x) => x.kind === "out" && x.duty === p.duty) : last?.kind === "out" && !last.duty;
  if (same) return;
  write(person, [...list, p].sort((a, b) => a.at - b.at), store);
}

/** The duty row as this press leaves it. */
export function asPressed(person: string, punch: SelfPunch | null, w: WaitingPunch): SelfPunch {
  const at = new Date(w.at).toISOString();
  return w.kind === "in"
    ? ({ id: WAITING_ID, candidate_id: person, check_in_at: at, check_out_at: null, check_in_lat: w.lat, check_in_lng: w.lng, check_in_accuracy: w.accuracy, unit_id: w.unitId } as SelfPunch)
    : ({ ...punch, check_out_at: at, check_out_lat: w.lat, check_out_lng: w.lng, check_out_accuracy: w.accuracy } as SelfPunch);
}
const day = (t: number) => new Date(t + 5.5 * HOUR).toISOString().slice(0, 10);

/** Today's duty as the person pressed it, also while it is still waiting on the phone. */
export function withWaiting(person: string | null, punch: SelfPunch | null, list: readonly WaitingPunch[], now = Date.now()): SelfPunch | null {
  if (!list.length || !person) return punch;
  let out = punch;
  for (const w of list) {
    const began = out?.check_in_at ? Date.parse(out.check_in_at) : null;
    if (w.kind === "in") {
      if (!out || began == null || (out.check_out_at && began < w.at && day(began) !== day(w.at))) out = asPressed(person, null, w);
    } else if (out && began != null && !out.check_out_at && began <= w.at && (!w.duty || w.duty === out.id)) out = asPressed(person, out, w);
  }
  if (!out?.check_in_at || (out === punch && !(out.check_out_at && day(Date.parse(out.check_in_at)) !== day(now)))) return out;
  // An earlier day that only waits to be sent never stands in the way of today's start.
  const began = Date.parse(out.check_in_at);
  return out.check_out_at ? (day(began) === day(now) ? out : null) : now - began < MAX_WAIT_MS ? out : null;
}
export const WAITING_ID = "waiting";

/** Sends one press; the answer is the duty it belongs to. */
async function sendOne(p: WaitingPunch, person: string): Promise<string | null> {
  if (p.photo && p.path) {
    const { photoBlob } = await import("@/lib/attendance-selfie");
    const { error } = await supabase.storage.from("attendance-selfies").upload(p.path, photoBlob(p.photo), { contentType: "image/jpeg", upsert: false });
    if (error && !/exist|duplicate/i.test(error.message)) throw error;
  }
  const { data, error } = await supabase.rpc("self_punch_from_phone" as never, {
    // A clock set back while the press waited must not lose the duty.
    _kind: p.kind, _at: new Date(p.at).toISOString(), _sent_at: new Date(Math.max(p.at, Date.now())).toISOString(),
    _lat: p.lat, _lng: p.lng, _accuracy: p.accuracy, _photo: p.path, _place: p.place, _unit: p.unitId, _person: person, _duty: p.duty ?? null,
  } as never);
  if (error) throw error;
  return (data as { id?: string } | null)?.id ?? null;
}
/** An open client visit only has to be closed first: the End keeps its time and waits. */
const WAITS = /open client visit/i;

const busy = new Map<string, Promise<SendResult>>();
export type SendResult = { sent: WaitingPunch[]; refused: { punch: WaitingPunch; why: string } | null };
/** Sends what waits, oldest first. No signal = it stays. A clear "no" from the server is told once and taken off, a start together with its end. */
export function sendWaiting(person: string, send: (p: WaitingPunch, person: string) => Promise<string | null | void> = sendOne, store?: Store): Promise<SendResult> {
  const running = busy.get(person);
  if (running) return running;
  const job = (async () => {
    const res: SendResult = { sent: [], refused: null };
    const is = (a: WaitingPunch) => (b: WaitingPunch) => a.kind === b.kind && a.at === b.at;
    for (let p = readWaiting(person, store)[0]; p; p = readWaiting(person, store)[0]) {
      const one = p;
      let id: string | null = null;
      try {
        id = (await send(one, person)) || null;
        res.sent.push(one);
      } catch (e) {
        const code = (e as { code?: string })?.code;
        const why = (e as { message?: string }).message ?? "";
        const tooOld = !!code && Date.now() - one.at > MAX_WAIT_MS;
        if (isNetworkError(e, true) || (code !== "P0001" && !tooOld)) break; // no signal, signed out, server busy: again later
        if (WAITS.test(why) && !tooOld) {
          if (!one.told) {
            res.refused = { punch: one, why };
            write(person, readWaiting(person, store).map((x) => (is(one)(x) ? { ...x, told: true } : x)), store);
          }
          break;
        }
        res.refused = { punch: one, why };
      }
      const left = readWaiting(person, store).filter((x) => !is(one)(x));
      const end = one.kind === "in" && left[0]?.kind === "out" && !left[0].duty ? left[0] : null;
      // The end goes to this very duty; a start that was refused takes its end with it, or it would close another day.
      write(person, !end ? left : res.refused ? left.slice(1) : id ? [{ ...end, duty: id }, ...left.slice(1)] : left, store);
      if (res.refused) break;
    }
    return res;
  })().finally(() => busy.delete(person));
  busy.set(person, job);
  return job;
}

/** Before Log out: sends what waits; true = nothing is left on this phone for this person. */
export async function nothingWaits(person: string | null): Promise<boolean> {
  if (!person || !readWaiting(person).length) return true;
  await Promise.race([sendWaiting(person), new Promise((r) => setTimeout(r, 12_000))]).catch(() => undefined);
  return !readWaiting(person).length;
}

const subscribe = (fn: () => void) => {
  window.addEventListener(CHANGED, fn);
  window.addEventListener("storage", fn);
  return () => { window.removeEventListener(CHANGED, fn); window.removeEventListener("storage", fn); };
};
export function useWaitingPunches(person: string | null): WaitingPunch[] {
  const text = useSyncExternalStore(subscribe, () => (person ? raw(person) : NONE), () => NONE);
  return text === NONE || !person ? EMPTY : readCached(text);
}
const EMPTY: WaitingPunch[] = [];
let lastText = "", lastList: WaitingPunch[] = [];
function readCached(text: string): WaitingPunch[] {
  if (text !== lastText) { lastText = text; try { lastList = JSON.parse(text) as WaitingPunch[]; } catch { lastList = []; } }
  return lastList;
}

/** Mounted once: tries when the signal is back, when the app is opened again and every 30 seconds while something waits. */
export function useSendWaitingPunches(person: string | null, onResult: (r: SendResult) => void) {
  const waiting = useWaitingPunches(person).length;
  useEffect(() => {
    if (!person || !waiting) return;
    const go = () => { if (navigator.onLine && document.visibilityState === "visible") void sendWaiting(person).then((r) => { if (r.sent.length || r.refused) onResult(r); }); };
    go();
    const timer = window.setInterval(go, 30_000);
    window.addEventListener("online", go);
    document.addEventListener("visibilitychange", go);
    return () => { window.clearInterval(timer); window.removeEventListener("online", go); document.removeEventListener("visibilitychange", go); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person, waiting]);
}
