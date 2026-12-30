import { cameraErrorMessage, capturePhoto } from "@/lib/native-camera";
import { isNativePlatform } from "@/lib/native";
import type { DutyKey } from "@/lib/duty-words";

/**
 * Camera for the duty photo of a guard: the whole person, cap to shoes. The guard is usually alone, so the button counts
 * down 5 seconds (time to stand back), an outline shows where to stand, and the photo is shown once before it is sent.
 * It runs inside the page, so it is the same in the phone app and the browser; if the phone refuses that camera, the
 * same words are shown big and then the phone's own camera opens.
 */
type Say = (key: DutyKey, vars?: Record<string, string | number>) => string;
export const COUNTDOWN_SECONDS = 5;

const OUTLINE = `<svg viewBox="0 0 100 260" preserveAspectRatio="xMidYMid meet" aria-hidden="true" style="position:absolute;inset:3% 0;width:100%;height:94%;pointer-events:none">
<g fill="none" stroke="#ffffff" stroke-width="1.6" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" opacity=".9">
<path d="M37 18c1-9 25-9 26 0l3 3H34z"/><path d="M38 21c0 24 24 24 24 0"/>
<path d="M45 40v6l-19 8c-5 2-6 6-7 12l-6 58c0 6 8 6 9 1l7-46v55l5 100c0 6 13 6 13 0l3-92 3 92c0 6 13 6 13 0l5-100V79l7 46c1 5 9 5 9-1l-6-58c-1-6-2-10-7-12l-19-8v-6"/>
<path d="M32 232c-6 2-8 8-6 10h20M68 232c6 2 8 8 6 10H54"/></g></svg>`;

const FONT = "ui-sans-serif, system-ui, -apple-system, sans-serif";
function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.style.cssText = css;
  if (text) e.textContent = text;
  return e;
}
const button = (text: string, main: boolean) => {
  const b = el("button", `min-height:56px;padding:6px 14px;border-radius:18px;border:${main ? "0" : "1px solid rgba(255,255,255,.35)"};background:${main ? "#16a34a" : "rgba(255,255,255,.1)"};color:#fff;font:${main ? 800 : 700} 17px ${FONT};cursor:pointer;touch-action:manipulation`, text);
  b.type = "button";
  return b;
};

async function openStream(front: boolean): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: front ? "user" : "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
}

/** The phone's own camera cannot show our outline: say it big first, then open that camera. */
async function withGuidanceFirst(say: Say): Promise<string | null> {
  const go = await new Promise<boolean>((resolve) => {
    const root = el("div", `position:fixed;inset:0;z-index:2147483647;background:#020617;color:#fff;display:flex;flex-direction:column;gap:12px;text-align:center;pointer-events:auto;padding:max(16px,var(--safe-top)) 16px max(16px,var(--safe-bottom));font-family:${FONT}`);
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", say("bodyPhotoTitle"));
    const box = el("div", "position:relative;flex:1;min-height:0");
    box.innerHTML = OUTLINE;
    const row = el("div", "display:grid;grid-template-columns:1fr 1.6fr;gap:10px");
    const no = button(say("cancel"), false);
    const yes = button(say("openCamera"), true);
    const end = (v: boolean) => {
      root.remove();
      resolve(v);
    };
    no.onclick = () => end(false);
    yes.onclick = () => end(true);
    row.append(no, yes);
    root.append(el("div", "font-size:28px;font-weight:800", say("bodyPhotoTitle")), el("div", "font-size:22px;font-weight:700;color:#fde68a", say("bodyPhotoHint")), box, row);
    document.body.appendChild(root);
  });
  return go ? capturePhoto({ front: true, title: say("bodyPhotoHint"), cameraOnly: true }) : null;
}

export async function captureFullBodyPhoto(say: Say): Promise<string | null> {
  if (!navigator.mediaDevices?.getUserMedia) return withGuidanceFirst(say);
  let stream: MediaStream;
  try {
    stream = await openStream(true);
  } catch (err) {
    if (isNativePlatform()) return withGuidanceFirst(say);
    throw new Error(cameraErrorMessage(err));
  }

  return new Promise<string | null>((resolve) => {
    let front = true;
    let timer = 0;
    let closed = false;
    let shot: string | null = null;
    const stop = () => stream.getTracks().forEach((t) => t.stop());
    const close = (value: string | null) => {
      if (closed) return;
      closed = true;
      window.clearInterval(timer);
      document.removeEventListener("keydown", onKey, true);
      stop();
      root.remove();
      resolve(value);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close(null);
    };
    document.addEventListener("keydown", onKey, true);

    const root = el("div", `position:fixed;inset:0;z-index:2147483647;background:#020617;color:#fff;display:flex;flex-direction:column;gap:10px;pointer-events:auto;padding:max(12px,var(--safe-top)) 12px max(12px,var(--safe-bottom));font-family:${FONT}`);
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", say("bodyPhotoTitle"));
    root.dataset.fullBodyCamera = "";
    const head = el("div", "text-align:center;flex:none");
    const title = el("div", "font-size:20px;font-weight:800;line-height:1.25", say("bodyPhotoTitle"));
    const hint = el("div", "font-size:16px;font-weight:600;line-height:1.35;margin-top:2px;color:#fde68a", say("bodyPhotoHint"));
    head.append(title, hint);

    const box = el("div", "position:relative;flex:1;min-height:0;border-radius:18px;overflow:hidden;background:#000");
    const video = el("video", "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform:scaleX(-1)");
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    const outline = el("div", "position:absolute;inset:0");
    outline.innerHTML = OUTLINE;
    const still = el("img", "position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;display:none");
    still.alt = "";
    const count = el("div", "position:absolute;inset:0;display:none;place-items:center;font-size:140px;font-weight:800;text-shadow:0 4px 24px rgba(0,0,0,.7)");
    count.setAttribute("aria-live", "assertive");
    const flip = el("button", "position:absolute;top:10px;right:10px;width:48px;height:48px;border-radius:999px;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:22px;cursor:pointer", "⟲");
    flip.type = "button";
    flip.setAttribute("aria-label", say("turnCamera"));
    box.append(video, outline, still, count, flip);

    const row = el("div", "flex:none;display:grid;grid-template-columns:1fr 1.6fr;gap:10px");
    const left = button(say("cancel"), false);
    const right = button(say("takePhoto"), true);
    row.append(left, right);
    root.append(head, box, row);
    document.body.appendChild(root);
    void video.play().catch(() => undefined);

    const live = () => {
      shot = null;
      window.clearInterval(timer);
      timer = 0;
      still.style.display = count.style.display = "none";
      outline.style.display = flip.style.display = "block";
      hint.textContent = say("bodyPhotoHint");
      title.textContent = say("bodyPhotoTitle");
      left.textContent = say("cancel");
      right.textContent = say("takePhoto");
    };
    const snap = () => {
      window.clearInterval(timer);
      timer = 0;
      count.style.display = "none";
      if (!video.videoWidth) return live();
      // Save exactly what the screen showed, so nothing outside the frame surprises the guard.
      const want = box.clientWidth / Math.max(1, box.clientHeight);
      let w = video.videoWidth;
      let h = video.videoHeight;
      if (w / h > want) w = Math.round(h * want);
      else h = Math.round(w / want);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")?.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, w, h);
      shot = canvas.toDataURL("image/jpeg", 0.86);
      still.src = shot;
      still.style.display = "block";
      outline.style.display = flip.style.display = "none";
      title.textContent = say("bodyPhotoCheck");
      hint.textContent = say("bodyPhotoCheckHint");
      left.textContent = say("takeAgain");
      right.textContent = say("sendPhoto");
    };
    left.onclick = () => (shot || timer ? live() : close(null));
    right.onclick = () => {
      if (shot) return close(shot);
      if (timer) return snap(); // a second tap takes it now
      let n = COUNTDOWN_SECONDS;
      count.textContent = String(n);
      count.style.display = "grid";
      flip.style.display = "none";
      left.textContent = say("cancel");
      right.textContent = say("takeNow");
      timer = window.setInterval(() => {
        n -= 1;
        if (n <= 0) return snap();
        count.textContent = String(n);
        try {
          navigator.vibrate?.(60);
        } catch {
          /* no vibration */
        }
      }, 1000);
    };
    flip.onclick = async () => {
      flip.disabled = true;
      try {
        // Phones allow one open camera at a time.
        stop();
        stream = await openStream(!front);
        front = !front;
      } catch {
        stream = await openStream(front).catch(() => stream);
      }
      if (closed) return stop();
      video.style.transform = front ? "scaleX(-1)" : "";
      video.srcObject = stream;
      void video.play().catch(() => undefined);
      flip.disabled = false;
    };
  });
}
