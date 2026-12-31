/**
 * Plain-language copy shared by form dialogs: the save/create confirmation
 * and the translation of raw database errors into something a user can act on.
 */

export type SaveConfirmCopy = {
  title: string;
  description: string;
  confirmText: string;
  cancelText: string;
};

const KEEP_EDITING = "Keep editing";

/** Lower-case the noun in a button label ("Create Organization" → "organization"). */
function nounFrom(rest: string): string {
  const cleaned = rest.replace(/[^\p{L}\p{N}\s/&-]/gu, " ").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.toLowerCase() : "record";
}

/**
 * Confirmation wording for a save-style button, chosen from its label:
 * "Create client" → "Create this client?", "Save changes" → "Save changes?".
 * New records never claim edits will be "applied to this record".
 */
export function saveConfirmCopy(label: string, dialogTitle = ""): SaveConfirmCopy {
  let text = label.replace(/\s+/g, " ").trim();
  // A plain "Save" in a popup titled "Add toll" / "New service record" / "Record expense"
  // creates something new: ask about that, never "your edits will be applied".
  const heading = dialogTitle.replace(/\s+/g, " ").trim();
  const newEntry = /^(?:add|new|record|log|create)\b\s*(.*)$/i.exec(heading);
  if (/^save$/i.test(text) && newEntry) text = `Add ${newEntry[1]}`;
  // "Save record" / "Save toll" names what is saved — a new entry, not edits.
  const saveNoun = /^save\s+(?!changes?\b|&)(.+)$/i.exec(text);
  if (saveNoun) {
    const noun = nounFrom(saveNoun[1]);
    // "Save client details" → "Save these client details?", never "this client details".
    const plural = /\b(details|settings|rates|notes|items|records|documents|dates)$/.test(noun);
    return {
      title: `Save ${plural ? "these" : "this"} ${noun}?`,
      description: `${plural ? "These" : "This"} ${noun} will be saved. You can keep editing if you are not ready yet.`,
      confirmText: "Yes, save",
      cancelText: KEEP_EDITING,
    };
  }
  const create = /^(create|add)\b\s*(.*)$/i.exec(text);
  if (create) {
    const verb = create[1].toLowerCase() === "add" ? "Add" : "Create";
    const noun = nounFrom(create[2]);
    return {
      title: `${verb} this ${noun}?`,
      description: `A new ${noun} will be saved. You can keep editing if you are not ready yet.`,
      confirmText: `Yes, ${verb.toLowerCase()}`,
      cancelText: KEEP_EDITING,
    };
  }
  if (/^(submit|send for approval)\b/i.test(text)) {
    return {
      title: "Submit now?",
      description: "This will be sent on for the next step. You can keep editing if you are not ready yet.",
      confirmText: "Yes, submit",
      cancelText: KEEP_EDITING,
    };
  }
  if (/^approve\b/i.test(text)) {
    return {
      title: "Approve this?",
      description: "Your approval will be recorded. You can go back if you are not ready yet.",
      confirmText: "Yes, approve",
      cancelText: "Go back",
    };
  }
  if (/^assign\b/i.test(text)) {
    return {
      title: "Save this assignment?",
      description: "The assignment will be saved. You can keep editing if you are not ready yet.",
      confirmText: "Yes, assign",
      cancelText: KEEP_EDITING,
    };
  }
  return {
    title: "Save changes?",
    description: "Your edits will be applied to this record. You can keep editing if you are not ready yet.",
    confirmText: "Yes, save",
    cancelText: KEEP_EDITING,
  };
}

const TECHNICAL_HINT =
  /(violates|constraint|syntax|relation\s|column\s|function\s|requires a where clause|pgrst|sqlstate|jwt|rls|row-level security|null value in|invalid input|permission denied|duplicate key|foreign key|deadlock|statement timeout|canceling statement|failed to fetch|networkerror|load failed)/i;

/**
 * A five-digit number is a database code only when the text calls it one. On its own it is an
 * employee ID, an odometer reading or an amount ("End km cannot be less than start km (45210)"),
 * and the person must see that message.
 */
const saysCode = (msg: string, codes: string) => new RegExp(`(?:sqlstate|code|error|status)\\W{0,4}(?:${codes})\\b|^(?:${codes})$`, "i").test(msg);

/**
 * Turn a raw database / network error into plain language. Messages that are
 * already human-written (no technical markers) pass through unchanged.
 */
export function plainDbError(raw: string | null | undefined, what = "record"): string {
  const msg = String(raw ?? "").trim();
  if (!msg) return `Could not save this ${what}. Please try again.`;
  if (/duplicate key|already exists|unique/i.test(msg)) {
    return /already exists/i.test(msg) && !TECHNICAL_HINT.test(msg)
      ? msg
      : `A ${what} with the same ID or name already exists.`;
  }
  if (/permission denied|row-level security|\brls\b|not allowed/i.test(msg) || saysCode(msg, "42501")) {
    return `You do not have permission to save this ${what}. Ask an administrator for access.`;
  }
  if (/foreign key/i.test(msg) || saysCode(msg, "23503")) {
    return `This ${what} refers to something that no longer exists. Refresh the page and try again.`;
  }
  if (/null value in|not-null/i.test(msg) || saysCode(msg, "23502")) {
    return `Some required details are missing. Check the highlighted fields and try again.`;
  }
  if (/out of range/i.test(msg) || saysCode(msg, "22003")) {
    return `A number entered is too large. Check the figures and try again.`;
  }
  if (/check constraint|invalid input/i.test(msg) || saysCode(msg, "22P02|23514")) {
    return `One of the values entered is not valid. Check the form and try again.`;
  }
  if (/failed to fetch|networkerror|load failed|network/i.test(msg)) {
    return "Could not reach the server. Check your connection and try again.";
  }
  if (/timeout|canceling statement/i.test(msg) || saysCode(msg, "57014")) {
    return "The server took too long to respond. Please try again in a moment.";
  }
  if (/jwt|session/i.test(msg) || saysCode(msg, "401")) {
    return "Your session has expired. Log in to Radiant again, then retry.";
  }
  if (TECHNICAL_HINT.test(msg)) {
    return `Could not save this ${what} because of a system problem. Please try again, or contact support if it keeps happening.`;
  }
  return msg;
}

/**
 * Message for a failed save. Database errors arrive as plain objects (not Error), so
 * `e instanceof Error ? e.message : …` hid every real reason behind "Could not save".
 */
export function errorMessage(e: unknown, what = "record"): string {
  const raw = e instanceof Error ? e.message
    : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message ?? "")
    : typeof e === "string" ? e : "";
  return plainDbError(raw, what);
}

/**
 * The real reason of any failure, or `fallback` when there is none. Supabase/PostgREST errors are
 * plain objects (not Error), so `e instanceof Error ? e.message : "Failed"` showed "Failed" for every
 * database refusal; this reads Error, `{ message }` objects and strings alike, unchanged.
 */
export function errorText(e: unknown, fallback = "Something went wrong"): string {
  const raw = e instanceof Error ? e.message
    : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message ?? "")
    : typeof e === "string" ? e : "";
  // A dropped connection says so in plain words, never the browser's own "Failed to fetch".
  if (/^(TypeError: )?(failed to fetch|load failed|networkerror\b.*|network request failed)\.?$/i.test(raw.trim())) return "No internet connection. Check it and try again.";
  return raw.trim() || fallback;
}
