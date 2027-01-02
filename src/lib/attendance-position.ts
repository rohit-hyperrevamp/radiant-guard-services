/** Collect a fresh device fix, never substitute the assigned site's coordinates. */
export function freshBrowserPosition(geolocation: Geolocation): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    let best: GeolocationPosition | undefined;
    let watchId: number | undefined;
    let finished = false;
    const finish = (error?: GeolocationPositionError) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(recent);
      if (watchId !== undefined) geolocation.clearWatch(watchId);
      if (best) resolve(best);
      else reject(new Error(error?.message || "Unable to get a fresh location. Enable precise location and try again."));
    };
    const timer = setTimeout(() => finish(), 15_000);
    // A phone that stands still may send no new reading for a long time. After 3 seconds its own precise
    // reading of the last 20 seconds is as good, so nobody stands in front of a waiting button.
    const recent = setTimeout(() => {
      geolocation.getCurrentPosition?.(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          if (finished || Date.now() - position.timestamp > 20_000) return;
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !(accuracy > 0 && accuracy <= 100)) return;
          best = position;
          finish();
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 20_000, timeout: 10_000 },
      );
    }, 3_000);
    watchId = geolocation.watchPosition(
      (position) => {
        if (finished || Date.now() - position.timestamp > 15_000) return;
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(accuracy) || accuracy <= 0) return;
        if (!best || accuracy < best.coords.accuracy) best = position;
        // Give coarse Wi-Fi fixes time to settle; precise fixes need no delay.
        if (accuracy <= 100) finish();
      },
      (error) => finish(error),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    );
    if (finished) geolocation.clearWatch(watchId);
  });
}

/**
 * Metres allowed on top of the site's distance for what the phone cannot know (owner 2-Jan-2027): at least 50, its own reported
 * error, never more than 150. The same in the database (`place_margin_m`) for duty, visits, night stops and presence checks.
 */
export function placeMargin(accuracy: number | null | undefined): number {
  return Math.round(Math.min(150, Math.max(50, Number.isFinite(accuracy) ? Number(accuracy) : 0)));
}

export function attendancePositionStatus(distance: number, accuracy: number, radius: number): "within" | "uncertain" | "outside" {
  if (distance <= radius + placeMargin(accuracy)) return "within";
  if (!Number.isFinite(accuracy) || accuracy <= 0 || distance - accuracy <= radius) return "uncertain";
  return "outside";
}