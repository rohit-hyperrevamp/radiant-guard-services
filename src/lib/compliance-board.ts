/** What a month's compliance needs next: payroll → summaries → government files → client files. */
import type { MonthBoard } from "@/lib/compliance-pack-load";
import { HEADS, KIND_LABEL, type FileKind } from "@/lib/compliance-pack";

export const shiftYm = (ym: string, by: number) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);
const some = (v: number, one: string) => `${v.toLocaleString("en-IN")} ${one}${v === 1 ? "" : "s"}`;

export function nextStep(b: Pick<MonthBoard, "closed" | "waiting" | "clients" | "files_missing" | "summaries" | "files" | "made" | "sent">): { text: string; to: "payroll" | "challan" | "monthly"; done?: boolean } {
  if (b.waiting > 0) return { to: "payroll", text: `Approve and process payroll of ${some(b.waiting, "client")}. PF, ESIC and PT open after that.` };
  if (b.closed) return { to: "payroll", text: b.closed };
  const start = HEADS.find((h) => h.key !== "gst" && h.key !== "pt" && !b.summaries[h.key] && h.files.some((k) => b.files_missing.includes(k)));
  if (start) return { to: "challan", text: `Payroll is complete. Download the ${start.summary} and file it on the government site.` };
  if (b.files_missing.length) return { to: "challan", text: `Upload ${b.files_missing.map((k) => KIND_LABEL[k as FileKind]).join(", ")}. The client files open after that.` };
  if (b.made < b.clients) return { to: "monthly", text: `Generate the files of ${some(b.clients - b.made, "client")}.` };
  if (b.sent < b.clients) return { to: "monthly", text: `Send the files of ${some(b.clients - b.sent, "client")} and mark them as sent.` };
  return { to: "monthly", done: true, text: "Everything of this month is filed and sent to the clients." };
}
