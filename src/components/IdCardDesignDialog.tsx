import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { DocumentPreview } from "@/components/DocumentPreview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { absoluteAssetUrl, COMPANY_STAMP_URL } from "@/lib/company-documents";
import { errorText } from "@/lib/form-copy";
import { ID_CARD_LAYOUTS, type IdCardLayout } from "@/lib/id-card-layouts";
import { ID_CARD_QK, idCardOf, saveDefaultIdCardLayout } from "@/lib/id-card-print";

/** Every card design with a real person's details, at the size it prints: use one now, or make it the default for everybody. */
export function IdCardDesignDialog({ person, current, usual, onUse, onClose }: {
  person: { id: string; full_name: string }; current: IdCardLayout; usual: IdCardLayout; onUse: (v: IdCardLayout) => void; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [value, setValue] = useState(current);
  const [saving, setSaving] = useState(false);
  const cards = useQuery({
    queryKey: [...ID_CARD_QK, "designs", person.id],
    queryFn: () => Promise.all(ID_CARD_LAYOUTS.map((l) => idCardOf(person.id, l.key))),
  });
  const name = ID_CARD_LAYOUTS.find((l) => l.key === value)!.name;

  async function makeDefault() {
    setSaving(true);
    try {
      await saveDefaultIdCardLayout(value);
      qc.setQueryData([...ID_CARD_QK, "design"], value);
      onUse(value);
      toast.success(`${name} is now the default ID card design.`);
      onClose();
    } catch (e) {
      toast.error(errorText(e, "The default design could not be saved"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[78rem]">
        <DialogHeader>
          <DialogTitle>Choose the card design</DialogTitle>
          <DialogDescription>{`Shown with the details of ${person.full_name}. Every design is the same card size, 54 × 85.6 mm.`}</DialogDescription>
        </DialogHeader>
        {cards.data ? (
          <div role="radiogroup" aria-label="Card design" className="flex flex-wrap justify-center gap-3">
            {ID_CARD_LAYOUTS.map((l, i) => {
              const on = l.key === value;
              return (
                <button key={l.key} type="button" role="radio" aria-checked={on} onClick={() => setValue(l.key)}
                  className="w-[224px] rounded-xl p-2 text-left" style={{ outline: on ? "2px solid var(--accent)" : "1px solid var(--border)", outlineOffset: -1 }}>
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    {on && <Check className="h-4 w-4 text-accent" />}{l.name}
                    {l.key === usual && <span className="ml-auto text-xs font-medium text-muted-foreground">Default</span>}
                  </span>
                  <span className="mb-2 block min-h-8 text-xs text-muted-foreground">{l.hint}</span>
                  <DocumentPreview className="!bg-transparent !p-0" body={cards.data[i]} companySignatureUrl={absoluteAssetUrl(COMPANY_STAMP_URL)} />
                </button>
              );
            })}
          </div>
        ) : <p className="py-16 text-center text-sm text-muted-foreground">{cards.error ? errorText(cards.error, "The designs did not open") : "Loading…"}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={saving || value === usual} onClick={() => void makeDefault()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}{value === usual ? "This is the default" : "Make it the default"}
          </Button>
          <Button disabled={saving} onClick={() => { onUse(value); onClose(); }}>{`Use ${name}`}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
