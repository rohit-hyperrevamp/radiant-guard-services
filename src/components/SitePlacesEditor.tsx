import { useState, type ComponentType } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Crosshair, Loader2, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorText } from "@/lib/form-copy";
import { getCurrentPosition } from "@/lib/self-attendance";
import { parseLatLng } from "@/lib/site-location";
import { canManagePlaces, fetchPlacePeople, fetchPlaces, removePlace, savePlace, setPersonPlace, type SitePlace } from "@/lib/site-places";

type MapProps = { pos: { lat: number; lng: number } | null; radius: number; onPick?: (p: { lat: number; lng: number }) => void };
const NAMES = ["Gate 1", "Gate 2", "Gate 3", "Main office"];

/** Several locations on one site, and which guard stands at which one. Without any, the site keeps its one pin. */
export function SitePlacesEditor({ unitId, defaultRadius, Map }: { unitId: string; defaultRadius: number; Map: ComponentType<MapProps> }) {
  const qc = useQueryClient();
  const key = ["unit-places", unitId];
  const q = useQuery({ queryKey: key, queryFn: async () => (await fetchPlaces([unitId])).get(unitId) ?? [] });
  const canQ = useQuery({ queryKey: ["unit-places-can", unitId], queryFn: () => canManagePlaces(unitId) });
  const places = q.data ?? [];
  const canEdit = canQ.data === true;
  const peopleQ = useQuery({ queryKey: ["unit-places-people", unitId], enabled: canEdit && places.length > 0, queryFn: () => fetchPlacePeople(unitId) });
  const [edit, setEdit] = useState<{ id: string | null; name: string; text: string; radius: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const pos = edit ? parseLatLng(edit.text) : null;
  const radius = edit?.radius.trim() ? Math.round(Number(edit.radius)) : null;
  const bad = radius != null && !(radius >= 25 && radius <= 5000);
  const refresh = () => { void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: ["unit-places-people", unitId] }); };
  const save = useMutation({
    mutationFn: () => savePlace({ unitId, id: edit!.id, name: edit!.name.trim(), lat: pos!.lat, lng: pos!.lng, radius }),
    onSuccess: () => { toast.success("Location saved"); setEdit(null); refresh(); },
    onError: (e) => toast.error(errorText(e, "Could not save the location")),
  });
  const remove = useMutation({ mutationFn: removePlace, onSuccess: () => { toast.success("Location removed"); setRemoving(null); refresh(); }, onError: (e) => toast.error(errorText(e, "Could not remove the location")) });
  const post = useMutation({ mutationFn: (a: { id: string; place: string | null }) => setPersonPlace(a.id, unitId, a.place), onSuccess: refresh, onError: (e) => toast.error(errorText(e, "Could not save where this person stands")) });
  const here = useMutation({
    mutationFn: () => getCurrentPosition(),
    onSuccess: (g) => { setEdit((x) => x && { ...x, text: `${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}` }); if (g.accuracy > 100) toast.warning(`This position may be off by ${Math.round(g.accuracy)} m. Check the pin on the map.`); },
    onError: (e) => toast.error(errorText(e, "Your location could not be read")),
  });
  const start = (p?: SitePlace) => setEdit(p ? { id: p.id, name: p.name, text: `${p.latitude}, ${p.longitude}`, radius: p.radius_m ? String(p.radius_m) : "" } : { id: null, name: "", text: "", radius: "" });
  return (
    <section className="space-y-3 rounded-2xl border border-border/60 p-4" aria-label="Locations on this site">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Locations on this site{places.length ? ` (${places.length})` : ""}</h3>
          <p className="text-xs text-muted-foreground">For big sites: Gate 1, Gate 2… A client visit then needs a photo and review at each one.</p>
        </div>
        {canEdit && !edit && <Button type="button" size="sm" variant="outline" data-no-confirm="true" className="h-10 shrink-0 rounded-full" onClick={() => start()}><Plus className="mr-1 h-4 w-4" />Add location</Button>}
      </div>
      {q.error && <p role="alert" className="text-[13px] text-destructive">The locations could not load.</p>}
      {places.length > 0 && (
        <ul className="divide-y divide-border/60">
          {places.map((p) => (
            <li key={p.id} className="flex items-center gap-2 py-2">
              <MapPin className="h-4 w-4 shrink-0 text-accent" />
              <span className="min-w-0 flex-1 text-[14px]"><span className="block break-words font-medium">{p.name}</span><span className="text-[12px] text-muted-foreground">within {p.radius_m ?? defaultRadius} m</span></span>
              {canEdit && (removing === p.id
                ? <Button type="button" size="sm" variant="destructive" data-no-confirm="true" className="h-10 rounded-full" disabled={remove.isPending} onClick={() => remove.mutate(p.id)}>Remove {p.name}?</Button>
                : <><Button type="button" size="icon" variant="ghost" data-no-confirm="true" aria-label={`Edit ${p.name}`} onClick={() => start(p)}><Pencil className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" data-no-confirm="true" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p.id)}><Trash2 className="h-4 w-4" /></Button></>)}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="space-y-3 rounded-xl bg-secondary/40 p-3">
          <div className="flex flex-wrap gap-2">{NAMES.filter((n) => !places.some((p) => p.name === n)).map((n) => <button key={n} type="button" aria-pressed={edit.name === n} onClick={() => setEdit({ ...edit, name: n })} className="min-h-10 rounded-full border border-border bg-card px-3.5 text-[13px] font-medium">{n}</button>)}</div>
          <Input aria-label="Location name" value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Name, for example Gate 2" />
          <Map pos={pos} radius={bad ? defaultRadius : radius ?? defaultRadius} onPick={(p) => setEdit((x) => x && { ...x, text: `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` })} />
          <div className="flex gap-2">
            <Input aria-label="Position of this location" value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} placeholder="Tap the map, or paste a Google Maps link" />
            <Button type="button" variant="outline" className="shrink-0" disabled={here.isPending} onClick={() => here.mutate()}>{here.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Crosshair className="mr-1.5 h-4 w-4" />}I am here</Button>
          </div>
          <Input aria-label="Allowed distance in metres" type="number" min={25} max={5000} value={edit.radius} onChange={(e) => setEdit({ ...edit, radius: e.target.value })} placeholder={`Allowed distance: usual (${defaultRadius} m)`} />
          {bad && <p className="text-[12px] text-destructive">Use 25 to 5000 m.</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
            <Button type="button" data-no-confirm="true" disabled={save.isPending || !edit.name.trim() || !pos || bad} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save location</Button>
          </div>
        </div>
      )}
      {canEdit && places.length > 0 && (peopleQ.data?.length ?? 0) > 0 && (
        <details className="rounded-xl bg-secondary/40 p-3">
          <summary className="cursor-pointer text-[13px] font-medium">Who stands where ({peopleQ.data!.filter((x) => x.place_id).length} of {peopleQ.data!.length} set)</summary>
          <p className="mt-1 text-xs text-muted-foreground">A person with a location starts and ends duty only there. “Any” = anywhere on the site.</p>
          <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto">
            {peopleQ.data!.map((x) => (
              <li key={x.candidate_id} className="flex items-center justify-between gap-2 text-[13px]">
                <span className="min-w-0 truncate">{x.name} <span className="text-muted-foreground">{x.code}</span></span>
                <select aria-label={`Location of ${x.name}`} disabled={post.isPending} value={x.place_id ?? ""} onChange={(e) => post.mutate({ id: x.candidate_id, place: e.target.value || null })} className="h-10 shrink-0 rounded-lg border border-input bg-background px-2 text-[13px]">
                  <option value="">Any</option>
                  {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
