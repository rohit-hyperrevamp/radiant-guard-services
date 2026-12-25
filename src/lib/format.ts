// The one way money and dates look on screen: Indian commas, day first, India time.

/** ₹1,25,742.30 — exact to the paisa; paise are hidden only when there are none. */
export function formatMoney(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return "—"; // unknown is not zero
  const value = Number(n);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Math.round(value * 100) % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** 05 Dec 2026, or 05 Dec 2026, 4:05 pm with `time`. Takes a date (2026-12-05), a timestamp or a Date. */
export function formatDate(value: string | Date | null | undefined, time = false): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const day = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  if (!time) return day;
  return `${day}, ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}`;
}
