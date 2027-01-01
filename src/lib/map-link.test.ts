import { expect, test, vi } from "vitest";
import { mapUrl, placeFromText } from "./map-link";
import { followMapLink } from "./map-link.functions";

test("coordinates and every kind of map link", () => {
  expect(placeFromText("18.5204, 73.8567")).toEqual({ lat: 18.5204, lng: 73.8567 });
  expect(placeFromText("18.5204 73.8567")).toEqual({ lat: 18.5204, lng: 73.8567 });
  expect(placeFromText("https://www.google.com/maps?q=18.5204,73.8567")).toEqual({ lat: 18.5204, lng: 73.8567 });
  expect(placeFromText("https://www.google.com/maps/search/18.5204,+73.8567?entry=tts")).toEqual({ lat: 18.5204, lng: 73.8567 });
  expect(placeFromText("https://maps.google.com/?q=18.5204%2C73.8567")).toEqual({ lat: 18.5204, lng: 73.8567 });
  // The pin, not the middle of the screen.
  expect(placeFromText("https://www.google.com/maps/place/Hall/@18.1,73.1,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d18.5204!4d73.8567")).toEqual({ lat: 18.5204, lng: 73.8567 });
  expect(placeFromText("https://www.google.com/maps/@18.1,73.1,17z")).toEqual({ lat: 18.1, lng: 73.1 });
});
test("nothing from names, swapped numbers or other countries", () => {
  for (const t of ["", "Wedding hall, MG Road", "73.8567, 18.5204", "51.5, -0.12", "https://maps.app.goo.gl/abc"]) expect(placeFromText(t)).toBeNull();
});
test("only Google map addresses are opened", () => {
  expect(mapUrl("Venue: https://maps.app.goo.gl/AbC1 thanks")?.hostname).toBe("maps.app.goo.gl");
  for (const t of ["http://maps.app.goo.gl/a", "https://evil.example/maps", "https://maps.google.com.evil.example/", "https://google.com:8080/", "https://a@google.com/", "https://169.254.169.254/"]) expect(mapUrl(t)).toBeNull();
});
test("a short link is followed, never out of Google", async () => {
  const to = (l: string) => new Response(null, { status: 302, headers: { location: l } });
  const good = vi.fn().mockResolvedValueOnce(to("https://www.google.com/maps/place/Hall/data=!3d18.5204!4d73.8567"));
  expect(await followMapLink("https://maps.app.goo.gl/x", good as never)).toEqual({ lat: 18.5204, lng: 73.8567 });
  const bad = vi.fn().mockResolvedValueOnce(to("https://evil.example/in"));
  expect(await followMapLink("https://maps.app.goo.gl/x", bad as never)).toBeNull();
  expect(bad).toHaveBeenCalledTimes(1);
  const loop = vi.fn().mockResolvedValue(to("https://maps.app.goo.gl/x"));
  expect(await followMapLink("https://maps.app.goo.gl/x", loop as never)).toBeNull();
  expect(loop.mock.calls.length).toBeLessThan(8);
});
