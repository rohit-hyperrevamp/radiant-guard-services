/** Map links and coordinates from a client's message (owner 1-Jan-2027): "18.52, 73.85" or any Google Maps link. */
export type LatLng = { lat: number; lng: number };

/** Only Google's own map addresses are ever opened by the server. */
const MAP_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co", "maps.google.com", "maps.google.co.in", "www.google.com", "google.com", "www.google.co.in", "google.co.in"]);
export function mapUrl(text: string): URL | null {
  const m = text.match(/https:\/\/[^\s<>"']+/i);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    return u.protocol === "https:" && !u.port && !u.username && MAP_HOSTS.has(u.hostname.toLowerCase()) ? u : null;
  } catch { return null; }
}

const inIndia = (lat: number, lng: number): LatLng | null => (lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98 ? { lat, lng } : null);
const NUM = "(-?\\d{1,3}(?:\\.\\d+)?)";
const pair = (m: RegExpMatchArray | null) => (m ? inIndia(Number(m[1]), Number(m[2])) : null);

/** The place in a text: the pin of a map link first, then a searched point, then the middle of the map, then plain numbers. */
export function placeFromText(text: string): LatLng | null {
  let t = text.trim();
  try { t = decodeURIComponent(t); } catch { /* a stray % in the text */ }
  return pair(t.match(new RegExp(`!3d${NUM}!4d${NUM}`)))
    ?? pair(t.match(new RegExp(`[?&](?:q|query|ll|destination|daddr|center|sll)=(?:loc:)?${NUM},[\\s+]*${NUM}`)))
    ?? pair(t.match(new RegExp(`/(?:search|dir|place)/(?:[^@]*/)?${NUM},[\\s+]*${NUM}`)))
    ?? pair(t.match(new RegExp(`@${NUM},${NUM}`)))
    ?? pair(t.match(new RegExp(`^${NUM}\\s*[,\\s]\\s*${NUM}$`)));
}
