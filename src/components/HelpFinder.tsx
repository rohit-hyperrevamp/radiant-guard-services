import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, BookOpen, CircleHelp, Search, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { TRAINING_CATEGORIES, trainingCategory } from "@/lib/training-library";
import { rankGuides, type HelpGuide } from "@/lib/help-finder";

const DEPARTMENTS = TRAINING_CATEGORIES.filter((c) => c.key !== "general");
const LANG_KEY = "radiant.training.lang";

/**
 * Floating "?" — asks which department you are from, then what you are stuck on, and lists the
 * training guides that answer it. A guide opens in My Training (`/admin/my-training?open=<id>`).
 */
export function HelpFinder({ mobile = false, inMenu = false }: { mobile?: boolean; inMenu?: boolean }) {
  const [open, setOpen] = useState(false);
  const [department, setDepartment] = useState<string | null>(null);
  const [step, setStep] = useState<"department" | "ask">("department");
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const navigate = useNavigate();
  const hasSession = useHasSupabaseSession();
  const { roleKey } = useCurrentPermissions();
  const inputRef = useRef<HTMLInputElement>(null);
  const hindi = typeof window !== "undefined" && window.localStorage.getItem(LANG_KEY) === "hi";

  const guidesQ = useQuery({
    queryKey: ["help-finder-guides"],
    enabled: hasSession && open,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("training_modules")
        .select("id, role_key, title, description, title_hi, description_hi, search_text, sort_order")
        .eq("is_active", true)
        .order("sort_order");
      if (error) throw error;
      return (data ?? []) as (HelpGuide & { sort_order: number })[];
    },
  });

  const guides = guidesQ.data ?? [];
  const results = useMemo(() => rankGuides(deferred, guides, department, 6), [deferred, guides, department]);
  const ownDepartment = roleKey ? trainingCategory(roleKey) : null;

  useEffect(() => {
    if (open && step === "ask") inputRef.current?.focus();
  }, [open, step]);

  // Phones open help from the "More" sheet, so no floating button covers page content.
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener("radiant:help-open", onOpen);
    return () => window.removeEventListener("radiant:help-open", onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const chooseDepartment = (key: string | null) => {
    setDepartment(key);
    setStep("ask");
  };

  const openGuide = (id: string) => {
    setOpen(false);
    void navigate({ to: "/admin/my-training", search: { open: id } as never });
  };

  const titleOf = (g: HelpGuide) => (hindi && g.title_hi ? g.title_hi : g.title);
  const summaryOf = (g: HelpGuide) => (hindi && g.description_hi ? g.description_hi : g.description);
  const departmentName = DEPARTMENTS.find((d) => d.key === department)?.name;

  if (typeof document === "undefined") return null;
  // Portalled to <body>: the admin shell has transformed ancestors that would break position: fixed.
  return createPortal(
    <>
      {/* Blurred backdrop while the panel is open, so the help gets full attention; a tap outside closes it. */}
      {open && (
        <div aria-hidden="true" data-testid="help-finder-scrim" className="modal-scrim fixed inset-0 z-40 animate-in fade-in-0" onClick={() => setOpen(false)} />
      )}
      {/* Computers open help from the top bar: a floating "?" sat on top of row buttons (payroll Reject, list menus). */}
      {mobile && !(inMenu && !open) && (
      <div
        data-help-button className="fixed left-4 z-[41]"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + var(--dock-h, 66px) + var(--dock-gap, 10px) + 14px)" }}
      >
        <button
          type="button"
          aria-label={open ? "Close help" : "Help — find a training guide"}
          data-testid="help-finder-button"
          onClick={() => setOpen((v) => !v)}
          data-glass="pill"
          className={cn(
            "grid place-items-center rounded-full outline-none transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring",
            "relative h-11 w-11 text-foreground shadow-[var(--glass-shadow)]",
          )}
        >
          {open ? <X className="h-5 w-5" /> : <CircleHelp className="h-6 w-6" />}
        </button>
      </div>
      )}

      {open ? (
        <div
          role="dialog"
          aria-label="Help"
          data-testid="help-finder"
          className={cn(
            "fixed z-[41] flex max-h-[70dvh] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[var(--r-outer)] border border-border/60 bg-card text-foreground shadow-2xl",
            mobile ? "inset-x-3 w-auto" : "right-6 top-[92px]",
          )}
          style={mobile ? { bottom: "calc(env(safe-area-inset-bottom) + var(--dock-h, 66px) + var(--dock-gap, 10px) + 74px)" } : undefined}
        >
          <div className="flex items-center gap-2 border-b border-border/50 px-4 py-3">
            {step === "ask" ? (
              <button type="button" aria-label="Back" onClick={() => setStep("department")} className="rounded-full p-1 hover:bg-muted">
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : (
              <CircleHelp className="h-4 w-4 text-primary" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Need help?</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {step === "department" ? "We'll find the right training guide" : departmentName ?? "All departments"}
              </div>
            </div>
            {!mobile && (
              <button type="button" aria-label="Close help" onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-full hover:bg-muted">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {step === "department" ? (
            <div className="overflow-y-auto p-4">
              <p className="mb-3 text-sm">Which department are you from?</p>
              <div className="flex flex-wrap gap-2">
                {DEPARTMENTS.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => chooseDepartment(d.key)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs transition-colors hover:bg-muted",
                      d.key === ownDepartment ? "border-primary text-primary" : "border-border/60",
                    )}
                  >
                    {d.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => chooseDepartment(null)}
                  className="rounded-full border border-dashed border-border/60 px-3 py-1.5 text-xs hover:bg-muted"
                >
                  Not sure
                </button>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-col">
              <div className="p-4 pb-2">
                <p className="mb-2 text-sm">What are you stuck on?</p>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    ref={inputRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g. driver fuel bill, add a new guard, salary"
                    className="h-10 rounded-full pl-9"
                    data-testid="help-finder-input"
                  />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {guidesQ.isLoading ? (
                  <div className="px-3 py-4 text-xs text-muted-foreground">Loading guides…</div>
                ) : results.length === 0 ? (
                  <div className="px-3 py-4 text-xs text-muted-foreground">
                    {deferred.trim()
                      ? "No guide matches those words yet — try other words, or open Training to browse."
                      : "Type a few words about the problem."}
                  </div>
                ) : (
                  <>
                    <div className="px-3 pb-1 pt-1 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                      {deferred.trim() ? "Best matches" : `${departmentName ?? ""} guides`}
                    </div>
                    {results.map(({ guide }) => (
                      <button
                        key={guide.id}
                        type="button"
                        data-testid="help-finder-result"
                        onClick={() => openGuide(guide.id)}
                        className="flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-muted"
                      >
                        <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium leading-snug">{titleOf(guide)}</span>
                          {summaryOf(guide) ? (
                            <span className="mt-0.5 line-clamp-2 block text-[11px] text-muted-foreground">{summaryOf(guide)}</span>
                          ) : null}
                        </span>
                        <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </>,
    document.body,
  );
}
