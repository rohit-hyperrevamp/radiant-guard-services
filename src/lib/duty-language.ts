/**
 * English / हिंदी on the duty screens of guards and field officers. One choice per device, shared with
 * My Training (localStorage `radiant.training.lang`); English is the default. Office staff always read
 * English and see no switch.
 */
import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import { useCurrentPermissions } from "@/lib/rbac";
import { isFieldOfficerRole, isGuardRole } from "@/lib/role-keys";
import { dutyChoice, dutyText, type DutyKey, type DutyLang } from "@/lib/duty-words";

export const LANG_KEY = "radiant.training.lang";
const listeners = new Set<() => void>();
/** Private mode cannot save the choice: it then lasts until the page is closed. */
let unsaved: DutyLang = "en";

export function readLang(): DutyLang {
  try {
    return window.localStorage.getItem(LANG_KEY) === "hi" ? "hi" : "en";
  } catch {
    return unsaved;
  }
}
export function saveLang(lang: DutyLang) {
  unsaved = lang;
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}

/** The saved English / Hindi choice, the same on every open screen. */
export const useSavedLang = (): DutyLang => useSyncExternalStore(subscribe, readLang, () => "en");

/** Guards and field officers read duty screens in Hindi; a blank role is field staff, everyone else is office. */
export const readsDutyHindi = (roleKey: string | null | undefined): boolean =>
  !roleKey || isGuardRole(roleKey) || isFieldOfficerRole(roleKey);

/** Set only by the sample screens (`?preview=…`), which show the guard's view to whoever opens them. */
export const DutyPreviewContext = createContext(false);

export function useDutyLanguage() {
  const saved = useSavedLang();
  const preview = useContext(DutyPreviewContext);
  const { roleKey, isLoading, isSuperAdmin } = useCurrentPermissions();
  // A known role decides at once; a blank one only after the role has really been read.
  const available =
    preview || (!isSuperAdmin && (roleKey ? readsDutyHindi(roleKey) : !isLoading));
  const lang: DutyLang = available ? saved : "en";
  const t = useCallback(
    (key: DutyKey, vars?: Record<string, string | number>) => dutyText(lang, key, vars),
    [lang],
  );
  const choice = useCallback((english: string) => dutyChoice(lang, english), [lang]);
  return { lang, available, t, choice };
}
