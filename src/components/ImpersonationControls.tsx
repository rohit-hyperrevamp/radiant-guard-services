import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Search, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { startImpersonation, searchImpersonationTargets, impersonationFilterOptions } from "@/lib/impersonation.functions";
import { beginImpersonation, endImpersonation, followSessionSwitches, readImpersonation, switchToAdminSession, type ImpersonationState } from "@/lib/impersonation";
import { Dialog, DialogContent, DialogDirtyGuardOff, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { errorText } from "@/lib/form-copy";

type Row = {
  id: string;
  full_name: string | null;
  employee_code: string | null;
  mobile: string | null;
  role_key: string | null;
  department_name: string | null;
  designation_name: string | null;
};
type FilterOption = { value: string; label: string; count: number };
type FilterOptions = { roles: FilterOption[]; departments: FilterOption[]; designations: FilterOption[] };

/** Radix Select needs a non-empty value for the "everyone" choice. */
const ALL = "__all";

function FilterSelect({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  allLabel: string;
  value: string;
  options: FilterOption[];
  onChange: (v: string) => void;
}) {
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
      <SelectTrigger aria-label={label} className="h-9 text-sm">
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL} textValue={allLabel}>{allLabel}</SelectItem>
        {options.filter((o) => o.value && o.value.trim()).map((o) => (
          <SelectItem key={o.value} value={o.value} textValue={o.label}>
            <span className="flex w-full items-center justify-between gap-3">
              <span className="truncate">{o.label}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{o.count}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * "Viewing as" marker: a small floating pill at the bottom centre (above the phone dock),
 * never a full-width bar over the page. Tap the eye to fold it to a round button.
 */
export function ImpersonationBanner() {
  const [st, setSt] = useState<ImpersonationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    setSt(readImpersonation());
    setFolded(sessionStorage.getItem("radiant.viewas.folded") === "1");
  }, []);
  useEffect(() => followSessionSwitches(), []);
  if (!st) return null;
  const t = st.target;
  const fold = (v: boolean) => {
    setFolded(v);
    sessionStorage.setItem("radiant.viewas.folded", v ? "1" : "0");
  };
  const back = async () => {
    setBusy(true);
    try {
      await endImpersonation();
    } catch (e) {
      console.error("[ViewAs] could not return to own view", e);
      setBusy(false);
    }
  };
  return (
    <div
      data-viewas-pill
      className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-3"
      style={{ bottom: "calc(var(--mobile-dock-clearance, 0px) + 16px)" }}
    >
      {folded ? (
        <button
          type="button"
          onClick={() => fold(false)}
          aria-label={`Viewing as ${t.fullName || t.phone} — show`}
          title={`Viewing as ${t.fullName || t.phone}`}
          className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full bg-destructive text-destructive-foreground shadow-lg ring-4 ring-destructive/20"
        >
          <Eye className="h-5 w-5" />
        </button>
      ) : (
        <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-destructive py-1.5 pl-1.5 pr-1.5 text-xs font-medium text-destructive-foreground shadow-lg ring-4 ring-destructive/20 sm:text-sm">
          <button
            type="button"
            onClick={() => fold(true)}
            aria-label="Fold"
            title="Fold to an icon"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-white/15"
          >
            <Eye className="h-4 w-4" />
          </button>
          <span className="min-w-0 truncate">
            Viewing as <b>{t.fullName || t.phone}</b>
            {t.employeeCode ? <span className="opacity-80"> ({t.employeeCode})</span> : null}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={back}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-background px-3 py-1.5 text-xs font-semibold text-foreground"
          >
            <Undo2 className="h-3.5 w-3.5" /> {busy ? "Switching…" : "Back to my view"}
          </button>
        </div>
      )}
    </div>
  );
}

/* Kept for the browser session so the picker opens instantly the second time. */
let optionsCache: FilterOptions | null = null;
let optionsLoading: Promise<FilterOptions> | null = null;
const pageCache = new Map<string, { rows: Row[]; hasMore: boolean }>();
function fetchOptions(load: () => Promise<FilterOptions>) {
  if (optionsCache) return Promise.resolve(optionsCache);
  optionsLoading ??= load()
    .then((r) => (optionsCache = r))
    .finally(() => (optionsLoading = null));
  return optionsLoading;
}

export function ViewAsUserButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const loadOptions = useServerFn(impersonationFilterOptions);
  const search = useServerFn(searchImpersonationTargets);
  // Start loading while the pointer is on the button, so the list is there when it opens.
  const warm = () => {
    void fetchOptions(() => loadOptions()).catch(() => {});
    const key = pageKey("", 0, "", "", "");
    if (!pageCache.has(key))
      void search({ data: { q: "", page: 0 } })
        .then((res) => pageCache.set(key, { rows: res.rows as Row[], hasMore: res.hasMore }))
        .catch(() => {});
  };
  // While viewing as someone, go back to the admin session first (no reload) so the
  // picker runs as the admin; closing without picking then lands on the admin's own view.
  const [cameBack, setCameBack] = useState(false);
  const openPicker = async () => {
    if (readImpersonation()) {
      try {
        await endImpersonation({ reload: false });
        setCameBack(true);
      } catch {
        return;
      }
    }
    setOpen(true);
    warm();
  };
  const close = () => {
    setOpen(false);
    if (cameBack) window.location.assign("/admin/dashboard");
  };
  return (
    <>
      <button
        type="button"
        onPointerEnter={() => !readImpersonation() && warm()}
        onFocus={() => !readImpersonation() && warm()}
        onClick={() => void openPicker()}
        aria-label="View as user"
        title="View as user"
        className={className ?? "grid h-11 w-11 place-items-center rounded-full text-foreground hover:bg-accent/10"}
      >
        <Eye className="h-5 w-5" />
      </button>
      {open && <ViewAsDialog onClose={close} />}
    </>
  );
}

function pageKey(q: string, page: number, role: string, dept: string, desig: string) {
  return [q.toLowerCase(), page, role, dept, desig].join("|");
}

function ViewAsDialog({ onClose }: { onClose: () => void }) {
  const start = useServerFn(startImpersonation);
  const search = useServerFn(searchImpersonationTargets);
  const loadOptions = useServerFn(impersonationFilterOptions);
  const [q, setQ] = useState("");
  const [roleKey, setRoleKey] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [options, setOptions] = useState<FilterOptions>(optionsCache ?? { roles: [], departments: [], designations: [] });
  const [page, setPage] = useState(0);
  const first = pageCache.get(pageKey("", 0, "", "", ""));
  const [rows, setRows] = useState<Row[]>(first?.rows ?? []);
  const [hasMore, setHasMore] = useState(first?.hasMore ?? false);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchOptions(() => loadOptions())
      .then((res) => alive && setOptions(res))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const roleLabel = useMemo(() => new Map(options.roles.map((o) => [o.value, o.label])), [options.roles]);
  const filtered = !!(roleKey || departmentId || designationId);

  useEffect(() => setPage(0), [q, roleKey, departmentId, designationId]);
  useEffect(() => {
    let alive = true;
    const key = pageKey(q.trim(), page, roleKey, departmentId, designationId);
    const cached = pageCache.get(key);
    if (cached) {
      setRows(cached.rows);
      setHasMore(cached.hasMore);
      setLoading(false);
    }
    // Typing waits a moment; a filter, page change or first open loads at once.
    const h = setTimeout(async () => {
      if (!cached) setLoading(true);
      try {
        const res = await search({
          data: {
            q: q.trim(),
            page,
            roleKey: roleKey || undefined,
            departmentId: departmentId || undefined,
            designationId: designationId || undefined,
          },
        });
        const next = { rows: res.rows as Row[], hasMore: res.hasMore };
        pageCache.set(key, next);
        if (!alive) return;
        setRows(next.rows);
        setHasMore(next.hasMore);
        setFailed(false);
      } catch {
        if (alive && !cached) { setRows([]); setFailed(true); }
      }
      if (alive) setLoading(false);
    }, q.trim() ? 200 : 0);
    return () => {
      alive = false;
      clearTimeout(h);
    };
  }, [q, page, roleKey, departmentId, designationId]);

  const pick = async (r: Row) => {
    setSwitching(r.id);
    try {
      await switchToAdminSession();
      const res = await start({ data: { candidateId: r.id } });
      await beginImpersonation(res, {
        phone: res.phone,
        fullName: res.fullName,
        employeeCode: res.employeeCode,
        roleKey: res.roleKey,
      });
    } catch (e) {
      toast.error(errorText(e, "Could not open this view."));
      setSwitching(null);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* A picker, not a form: searching or filtering must not prompt "Discard unsaved changes?". */}
      <DialogDirtyGuardOff>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>View as user</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          See the app exactly as this person does. Anything you save is saved as them.
        </p>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus aria-label="Search employees" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, employee ID or mobile" className="pl-9" />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <FilterSelect label="Filter by role" allLabel="All roles" value={roleKey} options={options.roles} onChange={setRoleKey} />
          <FilterSelect label="Filter by department" allLabel="All departments" value={departmentId} options={options.departments} onChange={setDepartmentId} />
          <FilterSelect label="Filter by designation" allLabel="All designations" value={designationId} options={options.designations} onChange={setDesignationId} />
        </div>
        {filtered && (
          <div className="-mt-1 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setRoleKey("");
                setDepartmentId("");
                setDesignationId("");
              }}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-accent/10 hover:text-foreground"
            >
              <X className="h-3 w-3" /> Clear filters
            </button>
          </div>
        )}
        <div className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {loading && rows.length === 0 && <div className="p-4 text-sm text-muted-foreground">Searching…</div>}
          {!loading && rows.length === 0 && <div className="p-4 text-sm text-muted-foreground">{failed ? "The list could not be loaded. Check the internet and open this again." : "No employees found."}</div>}
          {rows.map((r) => {
            const role = r.role_key ? (roleLabel.get(r.role_key) ?? r.role_key.replace(/_/g, " ")) : null;
            const work = [r.designation_name, r.department_name].filter(Boolean).join(" · ");
            return (
              <button
                key={r.id}
                type="button"
                disabled={!!switching || r.role_key === "super_admin"}
                onClick={() => pick(r)}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-accent/5 disabled:opacity-50"
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{r.full_name || "—"}</span>
                    {role && (
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                        {role}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {[r.employee_code, r.mobile].filter(Boolean).join(" · ")}
                  </div>
                  {work && <div className="truncate text-xs text-muted-foreground/80">{work}</div>}
                </div>
                <span className="shrink-0 text-xs font-medium text-accent">{switching === r.id ? "Opening…" : "View"}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between">
          <Button variant="outline" size="sm" disabled={page === 0 || loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">Page {page + 1}</span>
          <Button variant="outline" size="sm" disabled={!hasMore || loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </DialogContent>
      </DialogDirtyGuardOff>
    </Dialog>
  );
}
