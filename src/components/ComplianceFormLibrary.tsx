import { lazy, Suspense, useDeferredValue, useState } from "react";
import { Download, Eye, FileText, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { matchesSearch } from "@/lib/search-match";
import { complianceFormCatalog, type ComplianceTemplate } from "@/lib/compliance-form-catalog";
import { downloadLetter } from "@/lib/employment-letters";
import { StatutoryForms } from "@/components/StatutoryForms";
import { statutoryForms } from "@/lib/statutory-form-schema";
import { isBulkForm } from "@/lib/compliance-bulk";
const Bulk=lazy(()=>import("./ComplianceBulkForms").then(m=>({default:m.ComplianceBulkForms})));
const Editor=lazy(()=>import("./ComplianceTemplateEditor").then(m=>({default:m.ComplianceTemplateEditor})));
export function ComplianceFormLibrary({month}:{month?:string}) {
  const permissions=useCurrentPermissions();const session=useHasSupabaseSession();
  const [search,setSearch]=useState("");const words=useDeferredValue(search);
  const [category,setCategory]=useState("all");const [selected,setSelected]=useState<ComplianceTemplate|null>(null);
  const [busy,setBusy]=useState("");const [bulk,setBulk]=useState<string|null>(null);
  if(!session||!permissions.can("employees","view"))return null;
  const canExport=permissions.canExport("employees");const canViewHidden=permissions.canExplicit("employees","view_sensitive");
  const rows=complianceFormCatalog.filter(f=>(category==="all"||category===f.category)&&matchesSearch(words,[f.title,f.category,f.original]));
  return <StatutoryForms initialMonth={month} renderLauncher={openStatutory=><section className="relative mb-4 min-w-0 space-y-4 overflow-hidden rounded-[var(--r-card,22px)] bg-card p-4 sm:p-6"><div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><div className="flex min-w-0 items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border"><FileText className="h-4 w-4"/></span><h2 className="min-w-0 text-lg font-normal leading-tight text-foreground">Employee forms</h2></div><span className="shrink-0 rounded-full bg-secondary px-3.5 py-1.5 text-xs tabular-nums text-foreground">{complianceFormCatalog.length} formats</span></div>
    {canExport&&<div className="page-hero flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5"><div className="relative min-w-0 flex-1"><div className="text-[18px] leading-tight sm:text-[20px]"><span className="font-normal text-white/80">One form for </span><span className="font-medium">everyone at a site</span></div><p className="mt-1 text-[12px] text-white/70">Pick the form, month and clients — every employee who worked there gets a filled copy in one PDF.</p></div><button type="button" onClick={()=>setBulk("")} className="relative inline-flex shrink-0 items-center gap-2 rounded-full bg-accent py-1.5 pl-4 pr-1.5 text-sm text-white">Generate for sites<span className="grid h-8 w-8 place-items-center rounded-full bg-white/20"><Users className="h-4 w-4"/></span></button></div>}
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_240px]"><div className="relative min-w-0"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><Input className="h-10 rounded-full pl-9" placeholder="Search form name or number" value={search} onChange={e=>setSearch(e.target.value)}/></div><Select value={category} onValueChange={setCategory}><SelectTrigger className="h-10 rounded-full"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">All categories</SelectItem>{[...new Set(complianceFormCatalog.map(f=>f.category))].map(c=><SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
    <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">{rows.map(f=><div key={f.id} className="grid min-h-[64px] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[var(--r-inner,14px)] bg-secondary/60 px-3 py-2.5"><div className="min-w-0"><h3 className="break-words text-sm font-medium">{f.title}</h3><p className="text-xs text-muted-foreground">{f.category} · {f.pages} page{f.pages!==1?"s":""}{f.aliases.length?" · duplicate consolidated":""}</p></div><div className="flex shrink-0 gap-2"><Button variant="outline" size="sm" className="rounded-full" title={`Preview / fill ${f.title}`} aria-label={`Preview / fill ${f.title}`} onClick={()=>{const existing=statutoryForms.find(form=>form.id===f.existingForm);if(existing)openStatutory(existing.id);else setSelected(f);}}><Eye className="h-4 w-4"/><span className="sr-only sm:not-sr-only">Preview</span></Button>{canExport&&isBulkForm(f.id)&&<Button variant="outline" size="sm" className="rounded-full" title={`Generate ${f.title} for every employee at chosen sites`} aria-label={`Generate ${f.title} for chosen sites`} onClick={()=>setBulk(f.id)}><Users className="h-4 w-4"/><span className="sr-only sm:not-sr-only">For sites</span></Button>}{canExport&&<Button variant="outline" size="sm" className="rounded-full" title={`Download original ${f.title}`} aria-label={`Download original ${f.title}`} disabled={busy===f.id} onClick={async()=>{setBusy(f.id);try{const response=await fetch(f.originalUrl);if(!response.ok)throw new Error();downloadLetter(await response.blob(),f.original.split("/").pop()??f.title);}catch{toast.error("Original file could not be downloaded");}finally{setBusy("");}}}><Download className="h-4 w-4"/><span className="sr-only sm:not-sr-only">Download</span></Button>}</div></div>)}</div>
    {!rows.length&&<p className="text-sm text-muted-foreground">No matching forms.</p>}
    {bulk!==null&&<Suspense fallback={<p role="status">Opening…</p>}><Bulk initialForm={bulk||undefined} initialMonth={month??new Date().toISOString().slice(0,7)} canViewHidden={canViewHidden} close={()=>setBulk(null)}/></Suspense>}
    {selected&&<Suspense fallback={<p role="status">Opening form…</p>}><Editor key={selected.id} template={selected} initialMonth={month} close={()=>setSelected(null)} canExport={canExport}/></Suspense>}
  </section>}/>;
}