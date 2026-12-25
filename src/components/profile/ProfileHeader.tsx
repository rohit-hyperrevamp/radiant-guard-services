import type { ReactNode } from "react";
import { Building2, Camera, Loader2, Upload, UserRound } from "lucide-react";
import { CopyableId } from "@/components/CopyableId";
import { StatusPill } from "@/components/RecordFacts";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Who I am: photo (change it here), name, role, ID and site, with how complete my profile is below. */
export function ProfileHeader({ name, photoUrl, work, site, code, status, joined, uploading, onCamera, onUpload, children }: {
  name: string; photoUrl?: string | null; work: string; site?: string; code: { label: string; code: string }; status: string; joined?: string;
  uploading: boolean; onCamera: () => void; onUpload: () => void; children: ReactNode;
}) {
  return (
    <section className="relative min-w-0 overflow-hidden rounded-[var(--r-card)] border border-border/60 bg-card">
      <div aria-hidden className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-accent/15 to-transparent" />
      <div className="relative flex items-center gap-4 p-4 sm:gap-6 sm:p-6">
        <div className="relative shrink-0">
          <div className="grid h-24 w-24 place-items-center overflow-hidden rounded-[1.75rem] bg-secondary text-muted-foreground ring-4 ring-card sm:h-32 sm:w-32">
            {photoUrl ? <img src={photoUrl} alt={name} className="h-full w-full object-cover" /> : <UserRound className="h-10 w-10" />}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" disabled={uploading} aria-label="Change photo" title="Change photo"
                className="absolute -bottom-2 -right-2 h-11 w-11 rounded-full border-4 border-card bg-accent text-accent-foreground hover:bg-accent/90">
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={onCamera}><Camera className="mr-2 h-4 w-4" /> Take photo</DropdownMenuItem>
              <DropdownMenuItem onClick={onUpload}><Upload className="mr-2 h-4 w-4" /> Upload file</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-display text-[22px] font-semibold leading-tight tracking-tight sm:text-3xl">{name}</h2>
          {work ? <p className="mt-1 break-words text-sm text-foreground/80">{work}</p> : null}
          {site ? <p className="mt-0.5 flex items-start gap-1.5 text-[13px] text-muted-foreground"><Building2 aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="min-w-0 break-words">{site}</span></p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <StatusPill active={status === "approved" || status === "active"}>{status === "approved" ? "Active" : status ? status[0].toUpperCase() + status.slice(1).replace(/_/g, " ") : "—"}</StatusPill>
            {code.code ? <span className="inline-flex items-center gap-1">{code.label} <CopyableId value={code.code} label={code.label} className="text-xs font-semibold text-foreground" /></span> : null}
            {joined ? <span>Joined {joined}</span> : null}
          </div>
        </div>
      </div>
      <div className="relative border-t border-border/60 p-4 sm:px-6">{children}</div>
    </section>
  );
}
