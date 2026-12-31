# Radiant Guard 1.8 (version code 9): Play Store release

The store has 1.7 (code 8, 16-Dec-2026). This release must be code 9.

## Build
1. Pull `main`, then `npm install`.
2. `npx cap sync android` (then check that `android/capacitor.settings.gradle` still points to `../node_modules/`).
3. `cd android && ./gradlew bundleRelease`, signed with the existing upload key.
4. Play Console > Radiant Guard > Production > Create new release > upload the bundle.

The app opens the live website, so page changes need no new app. Only the phone parts below do.

## What is new in the phone app
- Live location goes on from Start duty to End duty, also with the phone locked, another app open, or no network
  (sent later). A notice "You are on duty" stays on the screen the whole time. It stops at End duty.
- A presence check rings like an alarm on a locked phone and opens the full screen with one button for the photo.
- The start and end of the duty, and a new trip, duty or task, ring the same way on a locked phone. The button "Open"
  asks for the phone's own lock first; only the photo check opens without it.

## Release notes (paste)
- Live duty tracking from Start duty to End duty, with a clear notice on the phone
- Presence checks ring on a locked phone and open the camera with one tap
- The phone rings when your duty starts and ends, and for a new trip, duty or task
- Faster and more stable

## Declarations Play Console will ask for (App content)
**Foreground service, type location** (`FOREGROUND_SERVICE_LOCATION`)
- Task: user-started location sharing during a work duty.
- Text: "A guard, field officer or driver taps Start duty. The app then records the work route and shows a permanent
  notice until the person taps End duty. It is started by the person, is always visible, and cannot be deferred,
  because the employer needs the live place for the safety of staff and sites." A short screen video of Start duty,
  the notice and End duty is needed.

**Full-screen intent** (`USE_FULL_SCREEN_INTENT`)
- Text: "During a duty the guard gets a time-limited safety check that must be answered within minutes. It rings as an
  alarm and opens the full screen on a locked phone. The start and end of the duty and a newly assigned trip, duty or
  task ring in the same way, because they must be answered at once." Until it is approved, the check still rings loudly as a notice at
  the top of the screen; the guard can also allow the full screen in the phone's settings.

**Not used:** background location (`ACCESS_BACKGROUND_LOCATION` is not in the app), so no declaration for it.

**Data safety:** precise location and photos are collected for app functionality while on duty; not shared with others.

After the release: install from the store on one phone, check that the version is 1.8, Start duty, lock the phone for
10 minutes, and see on Radar that the place is still live.
