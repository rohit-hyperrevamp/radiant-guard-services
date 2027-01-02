import { useDeferredValue, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, IdCard, LayoutTemplate, Loader2, Printer, UserPen } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { IdCardDesignDialog } from "@/components/IdCardDesignDialog";
import { DocumentPreview } from "@/components/DocumentPreview";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { Pager } from "@/components/Pager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { confirmAction } from "@/components/ConfirmProvider";
import { printDocument } from "@/lib/print-document";
import { absoluteAssetUrl, COMPANY_STAMP_URL } from "@/lib/company-documents";
import { buildIdCards, fetchDefaultIdCardLayout, fetchIdCards, ID_CARD_BATCH, ID_CARD_QK, idCardOf, idCardSheetHtml, markIdCardsPrinted, MISSING_LABEL, type IdCardPaper, type IdCardRow, type IdCardTab } from "@/lib/id-card-print";
import { ID_CARD_LAYOUTS, type IdCardLayout } from "@/lib/id-card-layouts";
import { errorText } from "@/lib/form-copy";
import { formatDate } from "@/lib/format";
import { isNativePlatform } from "@/lib/native";
import { pollMs } from "@/lib/device-perf";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

export const Route = createFileRoute("/admin/hr/recruitment/id-cards")({
  head: () => ({ meta: [
    { title: "ID Cards — Radiant" },
    { name: "description", content: "Employee ID cards ready to print, and cards already printed." },
    { property: "og:title", content: "ID Cards — Radiant" },
    { property: "og:description", content: "Employee ID cards ready to print, and cards already printed." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: IdCardsPage,
});

const PAGE = 50;
const TICK = "!border-foreground/35 data-[state=checked]:!border-accent";
const EMPTY: Record<IdCardTab, string> = {
  ready: "No card is waiting to be printed.",
  waiting: "Nobody's card is waiting for a detail.",
  printed: "No card printed yet.",
};

function IdCardsPage() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const { can } = useCurrentPermissions();
  const canPrint = can("recruitment", "edit") && !isNativePlatform();
  const [tab, setTab] = useState<IdCardTab>("ready");
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const words = useDeferredValue(search.trim());
  const [paper, setPaper] = useState<IdCardPaper>("a4");
  const [picked, setPicked] = useState<Map<string, IdCardRow>>(new Map());
  const [viewing, setViewing] = useState<IdCardRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [design, setDesign] = useState<IdCardLayout | null>(null);
  const [choosingDesign, setChoosingDesign] = useState(false);
  const usual = useQuery({ queryKey: [...ID_CARD_QK, "design"], queryFn: fetchDefaultIdCardLayout, enabled: session });
  /** Picked for this visit, else the default everybody prints in. */
  const layout = design ?? usual.data;

  const q = useQuery({
    queryKey: [...ID_CARD_QK, tab, words, page],
    queryFn: () => fetchIdCards(tab, words, PAGE, page * PAGE),
    enabled: session,
    placeholderData: keepPreviousData,
    refetchInterval: () => pollMs(60_000),
  });
  const card = useQuery({ queryKey: [...ID_CARD_QK, "card", viewing?.id, layout], queryFn: () => idCardOf(viewing!.id, layout), enabled: !!viewing && !usual.isLoading });
  const rows = q.data?.rows ?? [];
  const counts = q.data?.counts;
  const total = counts?.[tab] ?? 0;
  const choosing = canPrint && tab !== "waiting";
  const allOn = rows.length > 0 && rows.every((r) => picked.has(r.id));

  const move = (next: IdCardTab) => { setTab(next); setPage(0); setPicked(new Map()); };
  const pick = (list: IdCardRow[], on: boolean) => setPicked((old) => {
    const m = new Map(old);
    for (const r of list) if (on) m.set(r.id, r); else m.delete(r.id);
    return m;
  });

  async function print(people: IdCardRow[]) {
    if (people.length > ID_CARD_BATCH) return void toast.error(`Print up to ${ID_CARD_BATCH} cards at a time.`);
    setBusy(true);
    let made: string[] = [], failed: string[] = [];
    try {
      const ok = await printDocument(people.length === 1 ? "ID card" : `${people.length} ID cards`, async (progress) => {
        const built = await buildIdCards(people, (done) => void progress.step("Loading photos", { done, total: people.length }), layout);
        made = built.cards.map((c) => c.id); failed = built.failed;
        return made.length ? idCardSheetHtml(built.cards.map((c) => c.html), paper) : false;
      });
      if (failed.length) toast.error(`Photo did not open, so not printed: ${failed.slice(0, 4).join(", ")}${failed.length > 4 ? ` and ${failed.length - 4} more` : ""}`, { duration: 12_000 });
      if (!ok || !made.length) return;
      const yes = await confirmAction({
        title: made.length === 1 ? "Did the card print correctly?" : `Did all ${made.length} cards print correctly?`,
        description: "Yes marks them Printed and tells each person to collect the ID card from the HR team.",
        confirmText: "Yes, printed", cancelText: "No", tone: "success",
      });
      if (!yes) return;
      const r = await markIdCardsPrinted(made);
      const silent = r.printed - r.told;
      toast.success(`${r.printed} marked printed. ${r.told} told to collect.${silent > 0 ? ` ${silent} never logged in, please call them.` : ""}`, { duration: 9_000 });
      setPicked(new Map());
      setPage(0);
    } catch (e) {
      toast.error(errorText(e, "The cards could not be printed"));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ID_CARD_QK });
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Recruitment" title="ID cards" description="Cards are made by themselves once onboarding is approved." icon={IdCard} />
      <RegisterCard
        tabs={<RegisterTabs label="ID card status" value={tab} onChange={(v) => move(v as IdCardTab)} items={[
          { value: "ready", label: "Ready to print", count: counts?.ready },
          { value: "waiting", label: "Details missing", count: counts?.waiting },
          { value: "printed", label: "Printed", count: counts?.printed },
        ]} />}
        search={<RegisterSearch value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Name, employee ID or site" />}
        count={q.isLoading ? "Loading…" : `${total.toLocaleString("en-IN")} ${total === 1 ? "person" : "people"}`}
      >
        {choosing && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-1 pb-3 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox className={TICK} checked={allOn} onCheckedChange={(v) => pick(rows, v === true)} />
              Select all in view
            </label>
            <span className="text-muted-foreground">{picked.size} selected</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={() => setChoosingDesign(true)}>
                <LayoutTemplate className="h-4 w-4" />
                {`Design: ${ID_CARD_LAYOUTS.find((l) => l.key === layout)?.name ?? "…"}`}
              </Button>
              <Select value={paper} onValueChange={(v) => setPaper(v as IdCardPaper)}>
                <SelectTrigger className="h-9 w-[220px]" aria-label="Paper"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="a4">A4 paper, 9 cards a page</SelectItem>
                  <SelectItem value="card">ID card printer</SelectItem>
                </SelectContent>
              </Select>
              <Button disabled={busy || picked.size === 0} onClick={() => void print([...picked.values()])}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                {picked.size ? `Print ${picked.size}` : "Print"}
              </Button>
            </div>
          </div>
        )}
        <table data-stable-directory className="ios-table w-full text-sm">
          <thead><tr>
            <th>Employee</th><th>Designation</th><th>Site</th><th>Card</th><th className="text-right">Action</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Employee">
                  <div className="flex items-center gap-3">
                    {choosing && <Checkbox className={TICK} aria-label={`Select ${r.full_name}`} checked={picked.has(r.id)} onCheckedChange={(v) => pick([r], v === true)} />}
                    <RegisterNameCell name={r.full_name} secondary={r.code} avatar={<EmployeeAvatar id={r.id} photoUrl={r.photo_url} thumbUrl={r.thumb} className="h-9 w-9" />} />
                  </div>
                </td>
                <td data-label="Designation">{r.designation ?? "—"}</td>
                <td data-label="Site"><span className="block max-w-[15rem] truncate" title={r.site ?? undefined}>{r.site || "—"}</span></td>
                <td data-label="Card" data-m3-line={tab === "waiting" || undefined}><CardStatus r={r} /></td>
                <td data-label="Action" className="text-right">
                  <span className="inline-flex items-center gap-1">
                    {tab === "waiting"
                      ? <Button asChild size="sm" variant="outline"><Link to="/admin/candidates/$id/details" params={{ id: r.id }}><UserPen className="h-3.5 w-3.5" />Open record</Link></Button>
                      : <Button size="sm" variant="outline" onClick={() => setViewing(r)}><Eye className="h-3.5 w-3.5" />View card</Button>}
                    {tab !== "waiting" && <RowActionsMenu actions={[
                      { label: tab === "printed" ? "Print again" : "Print", icon: Printer, hidden: !canPrint, onClick: () => void print([r]) },
                    ]} />}
                  </span>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="py-10 text-center text-muted-foreground">
              {q.isLoading ? "Loading…" : q.error ? errorText(q.error, "The list did not open. Try again.") : words ? "Nobody matches this search here. Check the other tabs." : EMPTY[tab]}
            </td></tr>}
          </tbody>
        </table>
        {total > PAGE && <Pager page={page} pageCount={Math.ceil(total / PAGE)} from={page * PAGE + 1} to={Math.min(total, (page + 1) * PAGE)} total={total} onPage={setPage} />}
      </RegisterCard>

      {choosingDesign && usual.data && (
        <IdCardDesignDialog person={[...picked.values()][0] ?? rows[0]} current={layout ?? usual.data} usual={usual.data}
          onUse={setDesign} onClose={() => setChoosingDesign(false)} />
      )}

      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{viewing?.full_name}</DialogTitle>
            <DialogDescription>{viewing && !viewing.blood ? "Blood group is not filled. The card shows a dash." : "This is how the card prints."}</DialogDescription>
          </DialogHeader>
          {card.data ? <div className="flex justify-center"><DocumentPreview body={card.data} companySignatureUrl={absoluteAssetUrl(COMPANY_STAMP_URL)} /></div>
            : <p className="py-16 text-center text-sm text-muted-foreground">{card.error ? errorText(card.error, "The card did not open") : "Loading…"}</p>}
          {canPrint && viewing && <Button variant="outline" onClick={() => setChoosingDesign(true)}><LayoutTemplate className="h-4 w-4" />Change design</Button>}
          {canPrint && viewing && <Button disabled={busy || !card.data} onClick={() => { const r = viewing; setViewing(null); void print([r]); }}><Printer className="h-4 w-4" />{viewing.tab === "printed" ? "Print again" : "Print"}</Button>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CardStatus({ r }: { r: IdCardRow }) {
  if (r.tab === "printed")
    return <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-success" title={[r.printed_by && `Printed by ${r.printed_by}`, !r.told && "This person has no app login, so please call them to collect the card."].filter(Boolean).join(". ") || undefined}><CheckCircle2 className="h-4 w-4" />{`Printed ${formatDate(r.printed_at!)}${r.told ? "" : ", call them"}`}</span>;
  if (r.tab === "waiting") return <span className="text-warning">{r.missing.map((m) => MISSING_LABEL[m] ?? m).join(", ")}</span>;
  if (r.changed) return <span className="text-warning">Details changed, print again</span>;
  return <span>Ready{!r.blood && <span className="text-muted-foreground"> · no blood group</span>}</span>;
}
