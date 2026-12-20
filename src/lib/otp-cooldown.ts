/**
 * Device-wide wait between OTP requests. MSG91 blocks a network that asks for
 * codes too often, and an office shares one internet address, so every send
 * (first send, resend, after "Change number", after a reload) waits here.
 * Waits grow 30 s → 60 s → 120 s within 15 minutes; a "blocked" answer waits
 * 5 minutes. Kept in localStorage so reloading the page does not reset it.
 */
export const OTP_COOLDOWN_KEY = "radiant.otp.cooldown";
const WINDOW_MS = 15 * 60_000;
const STEPS_S = [30, 60, 120];
export const BLOCKED_WAIT_S = 300;

export type OtpCooldown = { until: number; count: number; first: number };

export function nextCooldown(prev: OtpCooldown | null, now: number, blocked = false): OtpCooldown {
  const fresh = !prev || now - prev.first > WINDOW_MS;
  const count = fresh ? 1 : prev.count + 1;
  const wait = blocked ? BLOCKED_WAIT_S : STEPS_S[Math.min(count - 1, STEPS_S.length - 1)];
  return { until: now + wait * 1000, count, first: fresh ? now : prev.first };
}

export function secondsLeft(c: OtpCooldown | null, now: number): number {
  return c ? Math.max(0, Math.ceil((c.until - now) / 1000)) : 0;
}

export function readCooldown(): OtpCooldown | null {
  try {
    const v = JSON.parse(localStorage.getItem(OTP_COOLDOWN_KEY) ?? "null");
    return v && typeof v.until === "number" ? (v as OtpCooldown) : null;
  } catch {
    return null;
  }
}

export function writeCooldown(c: OtpCooldown) {
  try {
    localStorage.setItem(OTP_COOLDOWN_KEY, JSON.stringify(c));
  } catch {
    /* private mode: the in-page timer still applies */
  }
}

export function formatWait(s: number): string {
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}s`;
}
