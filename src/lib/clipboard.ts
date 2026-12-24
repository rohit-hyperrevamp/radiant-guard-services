import { toast } from "sonner";

/** Puts text on the clipboard; falls back to the old browser method. Returns whether it worked. */
export async function writeToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the older method
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    // An open pop-up keeps focus inside itself, so the helper box has to sit in it to be selectable.
    const host =
      document.activeElement?.closest('[role="dialog"], [role="alertdialog"]') ?? document.body;
    host.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Copy with the app's one confirmation: "<What> copied", or a clear failure. */
export async function copyText(text: string, what: string): Promise<boolean> {
  const ok = await writeToClipboard(text);
  if (ok) toast.success(`${what} copied`);
  else toast.error(`Could not copy ${what.charAt(0).toLowerCase()}${what.slice(1)}`);
  return ok;
}
