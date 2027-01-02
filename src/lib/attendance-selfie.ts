import { supabase } from "@/integrations/supabase/client";
import { capturePhoto } from "@/lib/native-camera";
import { captureFullBodyPhoto } from "@/lib/full-body-camera";
import type { DutyKey } from "@/lib/duty-words";
import { istDateOf, type Geo } from "@/lib/self-attendance";

export const SELFIE_BUCKET = "attendance-selfies";

export async function reversePlace(lat: number, lng: number): Promise<string | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=17&addressdetails=1`,
      // The place name is a nicety: never keep someone waiting for it on a weak network.
      { headers: { "Accept-Language": "en" }, signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return null;
    const j = (await res.json()) as { display_name?: string };
    return j.display_name?.split(",").slice(0, 5).join(",").trim() ?? null;
  } catch {
    return null;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width > max && cur) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

/** Burns a GPS stamp (place, lat/long, accuracy, time, name) into the photo. */
async function stamp(dataUrl: string, info: { name: string; action: string; geo: Geo | null; place: string | null; at: Date; maxWidth?: number; quality?: number; /** Words under the picture, so shoes are never covered. */ below?: boolean }): Promise<Blob> {
  const img = await loadImage(dataUrl);
  // Attendance photos are identity thumbnails, not documents. Keep them tiny
  // so mobile uploads are fast and long-term private storage stays economical.
  const maxW = info.maxWidth ?? 420;
  const scale = Math.min(1, maxW / img.width);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const fs = Math.max(11, Math.round(w / 38));
  const pad = Math.round(fs * 0.8);
  ctx.font = `600 ${fs}px system-ui, sans-serif`;
  const place = wrap(ctx, info.place ?? (info.geo ? "Location name unavailable" : "Office network"), w - pad * 2);
  const lines = [
    `${info.action} · ${info.name}`,
    ...place,
    info.geo
      ? `Lat ${info.geo.lat.toFixed(6)}  Long ${info.geo.lng.toFixed(6)}  ±${Math.round(info.geo.accuracy ?? 0)}m`
      : "Office network · no device location",
    info.at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "medium" }) + " IST",
  ];
  const lh = Math.round(fs * 1.35);
  const boxH = lines.length * lh + pad * 2;
  const total = info.below ? h + boxH : h;
  canvas.height = total; // clears the canvas, so the picture is drawn after it
  ctx.drawImage(img, 0, 0, w, h);
  ctx.fillStyle = info.below ? "#0b1220" : "rgba(0,0,0,0.6)";
  ctx.fillRect(0, total - boxH, w, boxH);
  ctx.fillStyle = "#ffffff";
  lines.forEach((l, i) => {
    ctx.font = `${i === 0 ? 800 : 600} ${fs}px system-ui, sans-serif`;
    ctx.fillText(l, pad, total - boxH + pad + lh * (i + 0.8));
  });
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save photo."))), "image/jpeg", info.quality ?? 0.38),
  );
}

/**
 * Photo taken at a client site to finish a visit: camera only (never the gallery), with the officer, site,
 * place, position and time written below the picture.
 */
export async function captureVisitPhoto(opts: { name: string; site: string; geo: Geo }): Promise<{ dataUrl: string; place: string | null } | null> {
  const [photo, place] = await Promise.all([
    capturePhoto({ title: `Photo at ${opts.site}`, cameraOnly: true }),
    reversePlace(opts.geo.lat, opts.geo.lng),
  ]);
  if (!photo) return null;
  const blob = await stamp(photo, { name: opts.name, action: opts.site, geo: opts.geo, place, at: new Date(), maxWidth: 1080, quality: 0.7 });
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not save photo."));
    r.readAsDataURL(blob);
  });
  return { dataUrl, place };
}

/**
 * Duty photo of a presence check: the camera opens at once (whole person, cap to shoes) while the phone finds its place.
 * Returns null when the guard closed the camera: the check then stays open.
 */
export async function capturePresencePhoto(opts: {
  candidateId: string;
  name: string;
  geo: Promise<Geo>;
  say: (key: DutyKey) => string;
}): Promise<{ path: string; place: string | null; geo: Geo } | null> {
  opts.geo.catch(() => undefined); // told after the photo, not as an unhandled error
  const photo = await captureFullBodyPhoto(opts.say);
  if (!photo) return null;
  const geo = await opts.geo;
  const place = await reversePlace(geo.lat, geo.lng);
  const at = new Date();
  const blob = await stamp(photo, { name: opts.name, action: "Presence check", geo, place, at, maxWidth: 640, quality: 0.6, below: true });
  const path = `${opts.candidateId}/${istDateOf(at)}/presence-${at.getTime()}.jpg`;
  const { error } = await supabase.storage.from(SELFIE_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return { path, place, geo };
}

export type DutyPhoto = { path: string; place: string | null; dataUrl: string; at: number };

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not save photo."));
    r.readAsDataURL(blob);
  });

/** Opens the front camera and stamps GPS + time. Mandatory — throws when cancelled. Works without signal; `sendDutyPhoto` uploads it. */
export async function takeDutyPhoto(opts: {
  candidateId: string;
  name: string;
  action: "in" | "out";
  /** null only for a punch accepted on the site's office network (device without location). */
  geo: Geo | null;
}): Promise<DutyPhoto> {
  const label = opts.action === "in" ? "Start duty" : "End duty";
  const [photo, place] = await Promise.all([
    capturePhoto({ front: true, title: `Face scan · ${label}`, cameraOnly: true }),
    opts.geo ? reversePlace(opts.geo.lat, opts.geo.lng) : Promise.resolve(null),
  ]);
  if (!photo) {
    throw new Error("A face photo is required to mark attendance. Please take the photo.");
  }
  const at = new Date();
  const blob = await stamp(photo, { name: opts.name, action: label, geo: opts.geo, place, at });
  const d = istDateOf(at); // folder by IST date, matching punch_date
  return { path: `${opts.candidateId}/${d}/${opts.action}-${at.getTime()}.jpg`, place, dataUrl: await asDataUrl(blob), at: at.getTime() };
}

export function photoBlob(dataUrl: string): Blob {
  const bytes = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  return new Blob([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], { type: "image/jpeg" });
}

/** Photo and upload in one go, for a duty that needs the server anyway. */
export async function captureAttendanceSelfie(opts: Parameters<typeof takeDutyPhoto>[0]): Promise<{ path: string; place: string | null }> {
  const photo = await takeDutyPhoto(opts);
  await sendDutyPhoto(photo);
  return photo;
}

export async function sendDutyPhoto(photo: DutyPhoto): Promise<void> {
  const blob = photoBlob(photo.dataUrl);
  const { error } = await supabase.storage.from(SELFIE_BUCKET).upload(photo.path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
}

export async function selfieUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabase.storage.from(SELFIE_BUCKET).createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}
