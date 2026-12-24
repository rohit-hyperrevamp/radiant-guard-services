import { useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { roleScoreboard, type RoleScoreRow } from "@/lib/role-scoreboard";

const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const KEY = "radiant.attendance.scoreboard";

/** "Security Guard · 5 people · 130 duties" per role, on one line (Compare, phones). */
export function RoleScoreChips({ rows, className }: { rows: readonly RoleScoreRow[]; className?: string }) {
  const { roles } = roleScoreboard(rows);
  if (roles.length === 0) return null;
  return (
    <div data-role-chips className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {roles.map((r) => (
        <span key={r.role} className="inline-flex items-center gap-1.5 rounded-full bg-background/80 px-2.5 py-1 text-xs text-foreground ring-1 ring-border"
          title={`${fmt(r.present)} present + ${fmt(r.ed)} extra duty${r.total !== r.present + r.ed ? " + holidays" : ""}`}>
          <span className="font-medium">{r.role}</span>
          <span className="text-muted-foreground">{r.people} {r.people === 1 ? "person" : "people"}</span>
          <span className="font-bold tabular-nums">{fmt(r.total)}</span>
          <span className="text-muted-foreground">duties</span>
        </span>
      ))}
    </div>
  );
}

/** Floating scoreboard for a sheet with two or more roles: stays in view while the muster scrolls. */
export function RoleScoreboard({ rows }: { rows: readonly RoleScoreRow[] }) {
  const { roles, people, total } = roleScoreboard(rows);
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(KEY) !== "closed"; } catch { return true; }
  });
  if (roles.length < 2) return null;
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem(KEY, open ? "closed" : "open"); } catch { /* private mode */ }
  };
  // On the body: page wrappers scroll/clip, which stops "sticky" from working. Below pop-ups (z-50).
  const board = (
    <div className="pointer-events-none fixed inset-x-24 bottom-4 z-40 flex justify-center print:hidden max-md:hidden lg:left-72">
      <div data-role-scoreboard data-glass="pill" className="pointer-events-auto relative flex max-w-full items-stretch gap-1 rounded-[var(--r-card)] p-1.5 shadow-lg">
        {open && (
          <div className="flex min-w-0 gap-1 overflow-x-auto">
            {roles.map((r) => (
              <div key={r.role} className="flex shrink-0 items-center gap-3 rounded-2xl bg-card px-3.5 py-2">
                <div>
                  <div className="text-xs font-medium text-foreground">{r.role}</div>
                  <div className="text-[11px] tabular-nums text-muted-foreground">
                    {r.people} {r.people === 1 ? "person" : "people"}{r.ed > 0 ? ` · ${fmt(r.ed)} extra duty` : ""}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-lg font-bold leading-none tabular-nums text-foreground">{fmt(r.total)}</div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">duties</div>
                </div>
              </div>
            ))}
          </div>
        )}
        <button type="button" data-no-pill data-panel="true" onClick={toggle} aria-expanded={open} aria-label={open ? "Hide duties by designation" : "Show duties by designation"}
          className="flex shrink-0 items-center gap-2.5 rounded-2xl bg-card px-3 py-2 text-left text-foreground hover:bg-secondary">
          <Users className="h-4 w-4 text-muted-foreground" />
          <span>
            <span className="block text-xs font-medium">Total {fmt(total)} duties</span>
            <span className="block text-[11px] tabular-nums text-muted-foreground">{people} people · {roles.length} designations</span>
          </span>
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", !open && "rotate-180")} />
        </button>
      </div>
    </div>
  );
  return (
    <>
      {/* Room at the end of the page, so the board never hides the last rows. */}
      <div aria-hidden className="h-16 print:hidden max-md:hidden" />
      {typeof document === "undefined" ? null : createPortal(board, document.body)}
    </>
  );
}
