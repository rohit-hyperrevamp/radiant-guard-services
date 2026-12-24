// "Turn on location" prompt for attendance (owner 15-Dec): every log in / log out where the device gives no
// location asks the person to switch it on, with steps for their device, and tries again — so we get a
// real position whenever the device can give one. On the site's office network the person may still
// continue without it (old desktops cannot locate themselves); everywhere else location stays mandatory.
import { confirmChoice } from "@/components/ConfirmProvider";
import { isNativePlatform } from "@/lib/native";
import { checkLocationPermission, requestLocationPermission, type LocationPermissionState } from "@/lib/location-permission";
import { getCurrentPosition, type Geo } from "@/lib/self-attendance";

export type DeviceKind = "app" | "android-web" | "ios-web" | "windows" | "mac" | "other";

export function deviceKind(ua: string, native: boolean): DeviceKind {
  if (native) return "app";
  if (/android/i.test(ua)) return "android-web";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios-web";
  if (/windows/i.test(ua)) return "windows";
  if (/macintosh|mac os x/i.test(ua)) return "mac";
  return "other";
}

/** What to tell the person, by why location failed and what they are using. */
export function locationHelp(state: LocationPermissionState, kind: DeviceKind): { title: string; steps: string } {
  const blocked = state === "denied";
  const title = blocked ? "Allow location for Radiant" : "Turn on location";
  const steps: Record<DeviceKind, string> = {
    app: blocked
      ? "Location is blocked for the Radiant app. Open phone Settings → Apps → Radiant Guard → Permissions → Location → Allow (choose \"Precise\"), then tap Try again."
      : "Your phone's location (GPS) is off. Swipe down from the top of the screen and turn on Location, then tap Try again.",
    "android-web": blocked
      ? "Location is blocked for this site. Tap the icon left of the web address → Permissions → Location → Allow, then tap Try again."
      : "Your phone's location (GPS) is off. Swipe down from the top of the screen and turn on Location, then tap Try again.",
    "ios-web": blocked
      ? "Location is blocked. Open Settings → Privacy & Security → Location Services → Safari Websites → While Using the App, then tap Try again."
      : "Location Services are off. Open Settings → Privacy & Security → Location Services → On, then tap Try again.",
    windows: blocked
      ? "Location is blocked for this site. Click the icon left of the web address → Site settings → Location → Allow, then click Try again."
      : "This computer's location is off. Open Windows Settings → Privacy & security → Location → turn on \"Location services\" and \"Let desktop apps access your location\"; keep Wi-Fi on. Then click Try again.",
    mac: blocked
      ? "Location is blocked for this site. Click the icon left of the web address → Location → Allow, then click Try again."
      : "This Mac's location is off. Open System Settings → Privacy & Security → Location Services → turn it on for your browser, then click Try again.",
    other: blocked
      ? "Location is blocked for this site. Allow location in your browser's site settings, then try again."
      : "Your device's location is off. Turn it on, then try again.",
  };
  return { title, steps: steps[kind] };
}

/**
 * Gets a fresh position, asking the person to turn location on (again and again) until it works.
 * Returns the position; null when `allowWithout` and they chose to continue without; "cancel" when they stopped.
 */
export async function requireLocation(action: "in" | "out", allowWithout: boolean): Promise<Geo | null | "cancel"> {
  for (;;) {
    try {
      return await getCurrentPosition({ fresh: true });
    } catch {
      // fall through to the prompt
    }
    let state: LocationPermissionState = "unavailable";
    try { state = await checkLocationPermission(); } catch { /* keep unavailable */ }
    const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
    const help = locationHelp(state, deviceKind(ua, isNativePlatform()));
    const choice = await confirmChoice({
      title: help.title,
      description: `${help.steps}${allowWithout ? "\n\nYou are on the office network, so you can also continue without location." : ` Location is needed to ${action === "in" ? "start duty" : "end duty"}.`}`,
      confirmText: "Try again",
      extraText: allowWithout ? "Continue without location" : undefined,
      cancelText: "Cancel",
      tone: "warning",
    });
    if (choice === "cancel") return "cancel";
    if (choice === "extra") return null;
    // Re-ask the OS / browser permission dialog where it can still be shown, then retry.
    try { await requestLocationPermission(); } catch { /* retry the position anyway */ }
  }
}
