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
};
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
/** One start and one end at most; a second tap keeps the first. Throws when the phone cannot store it. */
export function keepPunch(person: string, p: WaitingPunch, store?: Store) {
  const list = readWaiting(person, store);
  if (list.some((x) => x.kind === p.kind)) return;
  write(person, [...list, p], store);
}

/** Today's duty as the person pressed it, also while it is still waiting on the phone. */
export function withWaiting(person: string | null, punch: SelfPunch | null, list: readonly WaitingPunch[]): SelfPunch | null {
  let out = punch;
  for (const w of list) {
    const at = new Date(w.at).toISOString();
    if (w.kind === "in" && !out && person)
      out = { id: WAITING_ID, candidate_id: person, check_in_at: at, check_out_at: null, check_in_lat: w.lat, check_in_lng: w.lng, check_in_accuracy: w.accuracy, unit_id: w.unitId } as SelfPunch;
    if (w.kind === "out" && out?.check_in_at && !out.check_out_at && Date.parse(out.check_in_at) <= w.at)
      out = { ...out, check_out_at: at, check_out_lat: w.lat, check_out_lng: w.lng, check_out_accuracy: w.accuracy };
  }
  return out;
}
export const WAITING_ID = "waiting";

async function sendOne(p: WaitingPunch): Promise<void> {
  if (p.photo && p.path) {
    const { photoBlob } = await import("@/lib/attendance-selfie");
    const { error } = await supabase.storage.from("attendance-selfies").upload(p.path, photoBlob(p.photo), { contentType: "image/jpeg", upsert: false });
    if (error && !/exist|duplicate/i.test(error.message)) throw error;
  }
  const { error } = await supabase.rpc("self_punch_from_phone" as never, {
    _kind: p.kind, _at: new Date(p.at).toISOString(), _sent_at: new Date().toISOString(),
    _lat: p.lat, _lng: p.lng, _accuracy: p.accuracy, _photo: p.path, _place: p.place, _unit: p.unitId,
  } as never);
  if (error) throw error;
}

const busy = new Map<string, Promise<SendResult>>();
export type SendResult = { sent: WaitingPunch[]; refused: { punch: WaitingPunch; why: string } | null };
/** Sends what waits, oldest first. No signal = it stays. A clear "no" from the server is told once and taken off. */
export function sendWaiting(person: string, send: (p: WaitingPunch) => Promise<void> = sendOne, store?: Store): Promise<SendResult> {
  const running = busy.get(person);
  if (running) return running;
  const job = (async () => {
    const res: SendResult = { sent: [], refused: null };
    for (const p of [...readWaiting(person, store)].sort((a, b) => a.at - b.at)) {
      try {
        await send(p);
        res.sent.push(p);
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code !== "P0001" || isNetworkError(e, true)) break; // no signal, signed out, server busy: again later
        res.refused = { punch: p, why: (e as { message?: string }).message ?? "" };
      }
      write(person, readWaiting(person, store).filter((x) => x.kind !== p.kind || x.at !== p.at), store);
      if (res.refused) break;
    }
    return res;
  })().finally(() => busy.delete(person));
  busy.set(person, job);
  return job;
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
