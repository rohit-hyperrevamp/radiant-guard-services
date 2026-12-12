import { useEffect, useState } from "react";
import { FileText, Images } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { openTransportFile, transportFileUrl } from "@/lib/transport";

export type ProofRef = { label: string; value: string | null | undefined };

/**
 * One compact button per row ("4 photos") instead of a stack of buttons. One proof opens straight in the
 * in-app viewer; several open a pop-up of labelled thumbnails, each opening in the viewer (zoom / rotate).
 */
export function ProofPhotosButton({ proofs, title, empty = "No photo" }: { proofs: ProofRef[]; title: string; empty?: string }) {
  const list = proofs.filter((p): p is { label: string; value: string } => !!p.value);
  const [open, setOpen] = useState(false);
  if (!list.length) return <span className="whitespace-nowrap text-[12px] text-muted-foreground">{empty}</span>;
  const openOne = (p: { label: string; value: string }) =>
    void openTransportFile(p.value, p.label).catch(() => toast.error(`${p.label} could not be opened`));
  return (
    <>
      <Button type="button" size="sm" variant="outline" className="h-8 whitespace-nowrap rounded-full px-3 text-[12px]"
        title={list.map((p) => p.label).join(", ")}
        onClick={() => (list.length === 1 ? openOne(list[0]) : setOpen(true))}>
        <Images className="mr-1.5 h-3.5 w-3.5" />
        {list.length === 1 ? list[0].label : `${list.length} photos`}
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle className="truncate pr-8">{title}</DialogTitle>
              <DialogDescription>{list.map((p) => p.label).join(" · ")} — tap a photo to zoom or rotate.</DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {list.map((p) => <ProofTile key={p.label + p.value} proof={p} onOpen={() => openOne(p)} />)}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function ProofTile({ proof, onOpen }: { proof: { label: string; value: string }; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isPdf = /\.pdf(\?|$)/i.test(proof.value);
  useEffect(() => {
    let live = true;
    if (!isPdf) transportFileUrl(proof.value).then((u) => live && setUrl(u)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [proof.value, isPdf]);
  return (
    <button type="button" onClick={onOpen}
      className="group overflow-hidden rounded-2xl bg-muted/60 text-left ring-1 ring-border transition hover:ring-2 hover:ring-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <div className="grid aspect-[4/3] place-items-center overflow-hidden bg-muted">
        {isPdf || failed ? <FileText className="h-8 w-8 text-muted-foreground" />
          : url ? <img src={url} alt={proof.label} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.02]" onError={() => setFailed(true)} />
          : <span className="text-[12px] text-muted-foreground">Loading…</span>}
      </div>
      <div className="truncate px-3 py-2 text-[13px] font-medium">{proof.label}</div>
    </button>
  );
}
