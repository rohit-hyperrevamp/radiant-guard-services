import { Link } from "@tanstack/react-router";
import { MapPinned, Navigation, PackagePlus, Send, UserPlus, Users, Warehouse } from "lucide-react";
import type { ComponentType } from "react";

type Icon = ComponentType<{ className?: string }>;
const CELL =
  "flex min-h-[84px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl bg-card px-1.5 py-3 text-center text-[13px] font-medium leading-tight text-foreground outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]";

function Face({ icon: I, label }: { icon: Icon; label: string }) {
  return (
    <>
      <I className="h-6 w-6 text-accent" />
      <span className="max-w-full">{label}</span>
    </>
  );
}

/**
 * Field officer home on the phone: the other daily jobs one tap away, under "Mark attendance" and
 * "Scan sheet". Every page behind a button keeps its own rules. Two full rows of three, always.
 */
export function FieldShortcuts({ onSend, onTravel, canAddEmployee }: { onSend: () => void; onTravel: () => void; canAddEmployee: boolean }) {
  return (
    <nav aria-label="Daily jobs" data-field-shortcuts className="grid grid-cols-3 gap-3 md:hidden">
      <Link to="/admin/inventory/issuances" className={CELL}><Face icon={PackagePlus} label="Give uniform" /></Link>
      <button type="button" data-panel data-no-pill onClick={onSend} className={CELL}><Face icon={Send} label="Send to a site" /></button>
      <Link to="/admin/field-sense" className={CELL}><Face icon={MapPinned} label="Visit a client" /></Link>
      <button type="button" data-panel data-no-pill onClick={onTravel} className={CELL}><Face icon={Navigation} label="My travel" /></button>
      <Link to="/admin/inventory" className={CELL}><Face icon={Warehouse} label="My stock" /></Link>
      {canAddEmployee ? (
        <Link to="/admin/hr/joiners" search={{ add: 1 } as never} className={CELL}><Face icon={UserPlus} label="Add employee" /></Link>
      ) : (
        <Link to="/admin/my-reportees" className={CELL}><Face icon={Users} label="My team" /></Link>
      )}
    </nav>
  );
}
