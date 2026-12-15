import { useDeferredValue, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Wifi } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { confirmAction } from "@/components/ConfirmProvider";
import { errorMessage } from "@/lib/form-copy";
import { matchesSearch } from "@/lib/search-match";
import { normaliseNetwork } from "@/lib/office-network";

/**
 * Trusted office networks (owner 15-Dec): staff on a site's registered office internet may log in / log out
 * without a location fix — old desktops and laptops cannot locate themselves. The database checks the
 * caller's real address (attendance_office_networks + enforce_attendance_location_rule); this only edits the list.
 */
type Net = { id: string; unit_id: string; network: string; label: string; is_active: boolean; created_at: string };
type Unit = { id: string; code: string | null; name: string | null };

const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: unknown) => any };
const QK = ["attendance-office-networks"] as const;

export function OfficeNetworksSection({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const netsQ = useQuery({
    queryKey: QK,
    queryFn: async () => {
      const { data, error } = await db.from("attendance_office_networks").select("id, unit_id, network, label, is_active, created_at").order("created_at");
      if (error) throw error;
      return (data ?? []) as Net[];
    },
  });
  const unitsQ = useQuery({
    queryKey: ["office-network-units"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const out: Unit[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from("units").select("id, code, name").order("name").range(from, from + 999);
        if (error) throw error;
        out.push(...((data ?? []) as Unit[]));
        if ((data ?? []).length < 1000) break;
      }
      return out;
    },
  });
  const unitName = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of unitsQ.data ?? []) m.set(u.id, [u.code, u.name].filter(Boolean).join(" · "));
    return m;
  }, [unitsQ.data]);

  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const [unitId, setUnitId] = useState("");
  const [ip, setIp] = useState("");
  const [label, setLabel] = useState("");
  const matches = useMemo(
    () => (dq.trim() && !unitId ? (unitsQ.data ?? []).filter((u) => matchesSearch(dq, [u.code, u.name])).slice(0, 8) : []),
    [dq, unitId, unitsQ.data],
  );

  const useMine = useMutation({
    mutationFn: async () => {
      const { data, error } = await db.rpc("my_request_ip");
      if (error) throw error;
      if (!data) throw new Error("Could not read your current internet address.");
      return String(data);
    },
    onSuccess: (v) => setIp(v),
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });

  const add = useMutation({
    mutationFn: async () => {
      const network = normaliseNetwork(ip);
      if (!unitId) throw new Error("Choose the site.");
      if (!network) throw new Error("Enter an internet address like 122.170.1.203 (or a small range like 122.170.1.0/24).");
      const { error } = await db.from("attendance_office_networks").insert({ unit_id: unitId, network, label: label.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Office network added");
      setUnitId(""); setQ(""); setIp(""); setLabel("");
      void qc.invalidateQueries({ queryKey: QK });
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: async (n: Net) => {
      const { error } = await db.from("attendance_office_networks").update({ is_active: !n.is_active }).eq("id", n.id);
      if (error) throw error;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: QK }),
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("attendance_office_networks").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Office network removed"); void qc.invalidateQueries({ queryKey: QK }); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });

  const nets = netsQ.data ?? [];
  return (
    <section className="rounded-2xl border border-border/60 bg-card">
      <div className="border-b border-border/60 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><Wifi className="h-4 w-4" /> Office networks</h2>
        <p className="text-xs text-muted-foreground">
          Radiant's own staff on a site's office internet can log in and log out there even when their computer cannot find its location (old desktops, wired PCs).
          Guards deployed to and billed to clients never use this — they always need their phone's location.
          The face photo rule still applies, and each punch is marked "office network".
        </p>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-start gap-2 border-b border-border/60 px-4 py-3">
          <div className="relative min-w-64 flex-1">
            <Input
              value={unitId ? unitName.get(unitId) ?? "" : q}
              onChange={(e) => { setUnitId(""); setQ(e.target.value); }}
              placeholder="Site — search by code or name"
              aria-label="Site"
            />
            {matches.length > 0 && (
              <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-border bg-popover shadow-lg">
                {matches.map((u) => (
                  <button key={u.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => { setUnitId(u.id); setQ(""); }}>
                    <span className="font-medium">{u.code}</span> · {u.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Input className="w-52" value={ip} onChange={(e) => setIp(e.target.value)} placeholder="Internet address" aria-label="Internet address" />
          <Button variant="outline" data-no-confirm="true" onClick={() => useMine.mutate()} disabled={useMine.isPending}>Use my current network</Button>
          <Input className="w-52" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" aria-label="Label" />
          <Button onClick={() => add.mutate()} disabled={add.isPending || !unitId || !ip.trim()}>Add network</Button>
        </div>
      )}
      {nets.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No office networks. Everyone needs a device location to mark attendance.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2">Site</th>
                <th className="px-4 py-2">Internet address</th>
                <th className="px-4 py-2">Label</th>
                <th className="px-4 py-2">On</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {nets.map((n) => (
                <tr key={n.id} className="border-t border-border/50">
                  <td className="px-4 py-2" data-label="Site">{unitName.get(n.unit_id) ?? "…"}</td>
                  <td className="px-4 py-2 font-mono text-xs" data-label="Internet address">{n.network.replace(/\/32$|\/128$/, "")}</td>
                  <td className="px-4 py-2" data-label="Label">{n.label || "—"}</td>
                  <td className="px-4 py-2" data-label="On"><Switch checked={n.is_active} disabled={!canEdit} onCheckedChange={() => toggle.mutate(n)} /></td>
                  <td className="px-4 py-2 text-right" data-label="">
                    {canEdit && (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Remove network"
                        onClick={async () => {
                          const ok = await confirmAction({ title: "Remove this office network?", description: "People on it will again need a device location to mark attendance.", confirmText: "Remove", destructive: true });
                          if (ok) remove.mutate(n.id);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
