import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { SELFIE_BUCKET } from "@/lib/attendance-selfie";
import { initialsOf } from "@/components/RegisterCard";
import { cn } from "@/lib/utils";

/**
 * Small photos for the map and lists: asked for only when they are about to show, 100 people in one request
 * (saved thumbnail first, else the start of duty photo through signed links made together). Kept 50 minutes.
 */
type Want = { id: string; selfie?: string };
const KEEP_MS = 50 * 60_000;
const cache = new Map<string, { url: string | null; at: number; selfie?: string }>();
const waiting = new Map<string, Want>();
const listeners = new Set<() => void>();
let version = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let owner: string | undefined;
// Another person signs in on this computer: nothing is carried over.
supabase.auth.onAuthStateChange((_e, s) => {
  if (owner !== s?.user.id) cache.clear();
  owner = s?.user.id;
});

const tell = () => {
  version++;
  listeners.forEach((f) => f());
};
async function flush() {
  timer = null;
  const list = [...waiting.values()].slice(0, 100);
  list.forEach((w) => waiting.delete(w.id));
  if (waiting.size) timer = setTimeout(flush, 0);
  const at = Date.now();
  try {
    const { data, error } = await supabase.from("candidates").select("id,photo_thumb_url").in("id", list.map((w) => w.id));
    if (error) throw error;
    const thumbs = new Map(((data ?? []) as unknown as Array<{ id: string; photo_thumb_url: string | null }>).map((r) => [r.id, r.photo_thumb_url]));
    const rest = list.filter((w) => !thumbs.get(w.id) && w.selfie);
    const signed = rest.length ? (await supabase.storage.from(SELFIE_BUCKET).createSignedUrls(rest.map((w) => w.selfie!), 3600)).data ?? [] : [];
    const byPath = new Map(signed.map((s) => [s.path, s.signedUrl]));
    for (const w of list) cache.set(w.id, { url: thumbs.get(w.id) || (w.selfie && byPath.get(w.selfie)) || null, at, selfie: w.selfie });
  } catch {
    for (const w of list) cache.set(w.id, { url: null, at: at - KEEP_MS + 60_000 }); // try again in a minute
  }
  tell();
}
export function wantPhotos(list: Want[]) {
  const now = Date.now();
  for (const w of list) {
    const c = cache.get(w.id);
    // Asked before without a start photo: ask again now that there is one.
    if (!c || now - c.at > KEEP_MS || (!c.url && w.selfie && c.selfie !== w.selfie)) waiting.set(w.id, w);
  }
  if (waiting.size && !timer) timer = setTimeout(flush, 60);
}
export const photoOf = (id: string) => cache.get(id)?.url ?? null;
/** Changes whenever new photos arrive. */
export const usePhotoVersion = () =>
  useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => version, () => 0);

export function PersonPhoto({ id, name, selfie, src, className }: { id: string; name: string; selfie?: string; src?: string; className?: string }) {
  usePhotoVersion();
  const [broken, setBroken] = useState("");
  useEffect(() => {
    if (!src) wantPhotos([{ id, selfie }]);
  }, [id, selfie, src]);
  const url = src || photoOf(id);
  if (url && url !== broken)
    return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setBroken(url)} className={cn("h-9 w-9 shrink-0 rounded-full bg-secondary object-cover", className)} />;
  return (
    <span aria-hidden className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-[12px] font-medium text-accent", className)}>
      {initialsOf(name)}
    </span>
  );
}
