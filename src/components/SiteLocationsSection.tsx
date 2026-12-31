import { useDeferredValue, useEffect, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { Crosshair, Loader2, MapPin, Pencil, Search } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { attachModernBasemap } from "@/lib/modern-map";
import { getCurrentPosition } from "@/lib/self-attendance";
import { parseLatLng } from "@/lib/site-location";
import { errorMessage, errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";
import { SitePlacesEditor } from "@/components/SitePlacesEditor";

type State = "missing" | "auto" | "set";
type SiteRow = {
  id: string;
  code: string | null;
  name: string;
  lat: number | null;
  lng: number | null;
  radius_m: number | null;
  captured_at: string | null;
  state: State;
  people: number;
};
type List = { total: number; counts: Record<"all" | "radius" | State, number>; rows: SiteRow[] };
const KEY = "site-locations";
const PAGE = 20;
const FILTERS: { key: "all" | "radius" | State; label: string }[] = [
  { key: "all", label: "All sites" },
  { key: "missing", label: "No location" },
  { key: "auto", label: "Learned from a phone" },
  { key: "set", label: "Set by us" },
  { key: "radius", label: "Own distance" },
];
const STATE: Record<State, { label: string; cls: string }> = {
  missing: { label: "No location", cls: "bg-rose-500/15 text-rose-800 dark:text-rose-300" },
  auto: {
    label: "Learned from a phone",
    cls: "bg-amber-500/15 text-amber-900 dark:text-amber-300",
  },
  set: { label: "Set by us", cls: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" },
};

/**
 * Where each client site is and how far from it duty may start / end. Used by start and end of duty, random
 * checks and client visits alike (site_radius_m in the database). Empty distance = the role's distance.
 */
export function SiteLocationsSection({
  canEdit,
  defaultRadius,
}: {
  canEdit: boolean;
  defaultRadius: number;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim());
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<SiteRow | null>(null);
  const q = useQuery({
    queryKey: [KEY, term, filter, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "site_locations_list" as never,
        { _search: term, _filter: filter, _page: page } as never,
      );
      if (error) throw error;
      return data as unknown as List;
    },
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  return (
    <section className="rounded-2xl border border-border/60 bg-card">
      <div className="space-y-3 border-b border-border/60 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Site location and distance</h2>
          <p className="text-xs text-muted-foreground">
            Duty, presence checks and client visits are measured from this pin. A site without a pin
            takes the first precise position from a phone there — check those and save them.
          </p>
        </div>
        <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => {
                setFilter(f.key);
                setPage(0);
              }}
              className={cn(
                "h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition",
                filter === f.key
                  ? "bg-foreground text-background"
                  : "bg-secondary text-foreground hover:bg-secondary/70",
              )}
            >
              {f.label}{" "}
              <span className="tabular-nums opacity-70">
                {q.data?.counts[f.key]?.toLocaleString("en-IN") ?? ""}
              </span>
            </button>
          ))}
        </div>
        <div className="relative md:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Site name or CLI code"
            aria-label="Search sites"
            className="h-10 rounded-full !pl-10"
          />
        </div>
      </div>
      {q.error ? (
        <p className="px-4 py-6 text-sm text-destructive">{errorMessage(q.error)}</p>
      ) : !q.data ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Loading sites…</p>
      ) : q.data.rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No site matches.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {q.data.rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-medium text-foreground" title={r.name}>
                  {r.name}{" "}
                  <span className="font-mono text-[12px] text-muted-foreground">{r.code}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                  <span className={cn("rounded-full px-2 py-0.5 font-medium", STATE[r.state].cls)}>
                    {STATE[r.state].label}
                  </span>
                  <span className="tabular-nums">
                    {r.radius_m ? `${r.radius_m} m (own)` : `${defaultRadius} m`} · {r.people}{" "}
                    {r.people === 1 ? "person" : "people"}
                  </span>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 rounded-full"
                onClick={() => setEdit(r)}
              >
                {canEdit ? (
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <MapPin className="mr-1.5 h-3.5 w-3.5" />
                )}
                {canEdit ? "Set" : "View"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 px-4 py-3 text-[13px] text-muted-foreground">
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span className="tabular-nums">
            Page {page + 1} of {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={page + 1 >= pages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}
      {edit && (
        <SiteLocationDialog
          key={edit.id}
          site={edit}
          canEdit={canEdit}
          defaultRadius={defaultRadius}
          onClose={() => setEdit(null)}
        />
      )}
    </section>
  );
}

const PRESETS = [50, 100, 200, 300, 500, 1000];

function SiteLocationDialog({
  site,
  canEdit,
  defaultRadius,
  onClose,
}: {
  site: SiteRow;
  canEdit: boolean;
  defaultRadius: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState(
    site.lat != null && site.lng != null ? `${site.lat}, ${site.lng}` : "",
  );
  const [radius, setRadius] = useState<string>(site.radius_m ? String(site.radius_m) : "");
  const [locating, setLocating] = useState(false);
  const pos = parseLatLng(text);
  const r = radius.trim() === "" ? null : Math.round(Number(radius));
  const radiusBad = r != null && (!Number.isFinite(r) || r < 25 || r > 5000);
  const textBad = text.trim() !== "" && !pos;
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc(
        "site_location_save" as never,
        { _unit: site.id, _lat: pos?.lat ?? null, _lng: pos?.lng ?? null, _radius: r } as never,
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Site location saved");
      void qc.invalidateQueries({ queryKey: [KEY] });
      onClose();
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="pr-8">{site.name}</DialogTitle>
          <DialogDescription>
            {site.code} · {canEdit ? "tap the map to move the pin" : "site location"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <SiteMap
            pos={pos}
            radius={radiusBad ? defaultRadius : (r ?? defaultRadius)}
            onPick={
              canEdit ? (p) => setText(`${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`) : undefined
            }
          />
          {canEdit && (
            <>
              <div>
                <label
                  htmlFor="site-pos"
                  className="mb-1.5 block text-[13px] font-medium text-foreground"
                >
                  Location
                </label>
                <div className="flex gap-2">
                  <Input
                    id="site-pos"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="18.5204, 73.8567 or a Google Maps link"
                  />
                  <Button
                    variant="outline"
                    className="shrink-0"
                    disabled={locating}
                    onClick={async () => {
                      setLocating(true);
                      try {
                        const g = await getCurrentPosition();
                        setText(`${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}`);
                        if (g.accuracy > 100)
                          toast.warning(
                            `This position may be off by ${Math.round(g.accuracy)} m. Check the pin on the map.`,
                          );
                      } catch (e) {
                        toast.error(errorText(e, "Your location could not be read"));
                      } finally {
                        setLocating(false);
                      }
                    }}
                  >
                    {locating ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Crosshair className="mr-1.5 h-4 w-4" />
                    )}{" "}
                    I am here
                  </Button>
                </div>
                {textBad && (
                  <p className="mt-1 text-[12px] text-destructive">
                    Use “latitude, longitude” or a full Google Maps link (open a short link first,
                    then copy the address).
                  </p>
                )}
              </div>
              <div>
                <label
                  htmlFor="site-radius"
                  className="mb-1.5 block text-[13px] font-medium text-foreground"
                >
                  Allowed distance around the pin
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={r == null}
                    onClick={() => setRadius("")}
                    className={cn(
                      "h-9 rounded-full px-3.5 text-[13px] font-medium",
                      r == null ? "bg-foreground text-background" : "bg-secondary text-foreground",
                    )}
                  >
                    Usual ({defaultRadius} m)
                  </button>
                  {PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={r === p}
                      onClick={() => setRadius(String(p))}
                      className={cn(
                        "h-9 rounded-full px-3.5 text-[13px] font-medium tabular-nums",
                        r === p ? "bg-foreground text-background" : "bg-secondary text-foreground",
                      )}
                    >
                      {p} m
                    </button>
                  ))}
                  <Input
                    id="site-radius"
                    type="number"
                    min={25}
                    max={5000}
                    value={radius}
                    onChange={(e) => setRadius(e.target.value)}
                    placeholder="metres"
                    className="h-9 w-28"
                  />
                </div>
                {radiusBad && (
                  <p className="mt-1 text-[12px] text-destructive">Use 25 to 5000 m.</p>
                )}
              </div>
            </>
          )}
          <SitePlacesEditor unitId={site.id} defaultRadius={site.radius_m ?? defaultRadius} Map={SiteMap} />
        </div>
        {canEdit && (
          <DialogFooter>
            <Button variant="ghost" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button
              data-no-confirm="true"
              disabled={save.isPending || textBad || radiusBad}
              onClick={() => save.mutate()}
            >
              {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SiteMap({
  pos,
  radius,
  onPick,
}: {
  pos: { lat: number; lng: number } | null;
  radius: number;
  onPick?: (p: { lat: number; lng: number }) => void;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const lib = useRef<typeof import("leaflet") | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let off = false;
    let detach: (() => void) | undefined;
    void (async () => {
      const L = await import("leaflet");
      await import("leaflet/dist/leaflet.css");
      if (off || !el.current) return;
      const m = L.map(el.current).setView(pos ? [pos.lat, pos.lng] : [20.6, 78.9], pos ? 16 : 5);
      detach = attachModernBasemap(L as never, m);
      layer.current = L.layerGroup().addTo(m);
      m.on("click", (e) => pick.current?.({ lat: e.latlng.lat, lng: e.latlng.lng }));
      lib.current = L;
      map.current = m;
      setTimeout(() => !off && m.invalidateSize(), 250); // after the window animation
      setReady(true);
    })().catch(() => undefined);
    return () => {
      off = true;
      detach?.();
      map.current?.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const L = lib.current;
    const m = map.current;
    if (!ready || !L || !m || !layer.current) return;
    layer.current.clearLayers();
    if (!pos) return;
    const c = L.circle([pos.lat, pos.lng], {
      radius,
      color: "#2563eb",
      weight: 2,
      fillOpacity: 0.12,
    }).addTo(layer.current);
    L.circleMarker([pos.lat, pos.lng], {
      radius: 7,
      color: "#fff",
      weight: 2,
      fillColor: "#dc2626",
      fillOpacity: 1,
    }).addTo(layer.current);
    m.fitBounds(c.getBounds(), { padding: [20, 20], maxZoom: 17 });
  }, [ready, pos?.lat, pos?.lng, radius]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      ref={el}
      aria-label="Site on the map"
      className="relative isolate z-0 h-56 w-full overflow-hidden rounded-2xl bg-secondary sm:h-72"
    />
  );
}
