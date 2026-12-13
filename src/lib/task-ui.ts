/** Pure helpers for the Tasks page: status / due chips, label colours, due-date presets, file types. */
import { taskFinished, taskSubmitted, type TaskProgress } from "@/lib/task-workflow";

/** The label colours the database accepts (task_labels.colour). Classes have dark-mode values via tokens. */
export const LABEL_COLOURS = [
  "slate",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
] as const;
export type LabelColour = (typeof LABEL_COLOURS)[number];
const LABEL_CLS: Record<LabelColour, { chip: string; dot: string }> = {
  slate: {
    chip: "bg-slate-500/12 text-slate-700 dark:text-slate-300 ring-slate-500/25",
    dot: "bg-slate-500",
  },
  red: { chip: "bg-red-500/12 text-red-700 dark:text-red-300 ring-red-500/25", dot: "bg-red-500" },
  orange: {
    chip: "bg-orange-500/12 text-orange-700 dark:text-orange-300 ring-orange-500/25",
    dot: "bg-orange-500",
  },
  amber: {
    chip: "bg-amber-500/15 text-amber-800 dark:text-amber-300 ring-amber-500/30",
    dot: "bg-amber-500",
  },
  green: {
    chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25",
    dot: "bg-emerald-500",
  },
  teal: {
    chip: "bg-teal-500/12 text-teal-700 dark:text-teal-300 ring-teal-500/25",
    dot: "bg-teal-500",
  },
  blue: {
    chip: "bg-blue-500/12 text-blue-700 dark:text-blue-300 ring-blue-500/25",
    dot: "bg-blue-500",
  },
  violet: {
    chip: "bg-violet-500/12 text-violet-700 dark:text-violet-300 ring-violet-500/25",
    dot: "bg-violet-500",
  },
  pink: {
    chip: "bg-pink-500/12 text-pink-700 dark:text-pink-300 ring-pink-500/25",
    dot: "bg-pink-500",
  },
};
export function labelClasses(colour: string | null | undefined) {
  return LABEL_CLS[
    (LABEL_COLOURS as readonly string[]).includes(colour ?? "") ? (colour as LabelColour) : "slate"
  ];
}

export type TaskRow = TaskProgress & { review_status: string; status: string };

/** One status word for a task, including the review states the raw status hides. */
export function taskStatusInfo(t: TaskRow): {
  key: string;
  label: string;
  tone: "new" | "active" | "warn" | "review" | "done" | "muted" | "returned";
} {
  if (t.status === "cancelled") return { key: "cancelled", label: "Cancelled", tone: "muted" };
  if (taskSubmitted(t)) return { key: "review", label: "Waiting for review", tone: "review" };
  if (t.status === "completed") return { key: "completed", label: "Completed", tone: "done" };
  if (t.status === "extension_requested")
    return { key: "extension_requested", label: "More time asked", tone: "warn" };
  if (t.status === "acknowledged")
    return { key: "acknowledged", label: "In progress", tone: "active" };
  if (t.review_status === "returned")
    return { key: "returned", label: "Returned", tone: "returned" };
  return { key: "open", label: "New", tone: "new" };
}
export const STATUS_TONE_CLS: Record<ReturnType<typeof taskStatusInfo>["tone"], string> = {
  new: "bg-accent/15 text-accent",
  active: "bg-primary/10 text-primary",
  warn: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  review: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  muted: "bg-muted text-muted-foreground",
  returned: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
};

/** Due chip: overdue / due today / due soon / later. Finished or submitted work has no urgency. */
export function taskDueState(
  t: TaskRow & { due_at: string | null },
  now = Date.now(),
): { kind: "none" | "done" | "overdue" | "soon" | "today" | "later"; text: string } {
  if (!t.due_at) return { kind: "none", text: "No due date" };
  if (taskFinished(t) || taskSubmitted(t)) return { kind: "done", text: "" };
  const due = new Date(t.due_at).getTime();
  const diff = due - now;
  const abs = Math.abs(diff);
  const span =
    abs < 3_600_000
      ? `${Math.max(1, Math.round(abs / 60_000))} min`
      : abs < 86_400_000
        ? `${Math.round(abs / 3_600_000)} h`
        : `${Math.round(abs / 86_400_000)} d`;
  if (diff < 0) return { kind: "overdue", text: `Overdue by ${span}` };
  if (diff <= 2 * 3_600_000) return { kind: "soon", text: `Due in ${span}` };
  if (istDay(due) === istDay(now)) return { kind: "today", text: "Due today" };
  return { kind: "later", text: `Due in ${span}` };
}
const istDay = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Quick due-date choices, as local "yyyy-MM-dd" + "HH:mm" (the form's own inputs). */
export function quickDue(
  kind: "today" | "tomorrow" | "3days" | "week",
  now = new Date(),
): { date: string; time: string } {
  const d = new Date(now);
  if (kind === "tomorrow") d.setDate(d.getDate() + 1);
  if (kind === "3days") d.setDate(d.getDate() + 3);
  if (kind === "week") d.setDate(d.getDate() + 7);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: "18:00" };
}

/** Task files: 20 MB each (bucket limit) and these types — phones sometimes send no MIME type. */
export const TASK_FILE_MAX_BYTES = 20 * 1024 * 1024;
const EXT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  gif: "image/gif",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
  mp4: "video/mp4",
  mov: "video/quicktime",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  amr: "audio/amr",
  webm: "audio/webm",
};
export const TASK_FILE_ACCEPT = Object.keys(EXT_TYPES)
  .map((e) => `.${e}`)
  .join(",");
/** The content type to upload with, or null when the file type is not accepted. */
export function taskFileContentType(name: string, type: string | null | undefined): string | null {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  const t = (type ?? "").toLowerCase();
  if (t && t !== "application/octet-stream") {
    if (t.startsWith("image/") || Object.values(EXT_TYPES).includes(t)) return t;
  }
  return EXT_TYPES[ext] ?? null;
}
/** Problem with a picked file (type or size), or null when it can be uploaded. */
export function taskFileProblem(file: {
  name: string;
  type?: string;
  size: number;
}): string | null {
  if (!taskFileContentType(file.name, file.type))
    return `${file.name}: this file type cannot be attached`;
  if (file.size > TASK_FILE_MAX_BYTES) return `${file.name} is larger than 20 MB`;
  return null;
}
