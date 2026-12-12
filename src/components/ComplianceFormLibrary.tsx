import { lazy, Suspense, useDeferredValue, useState } from "react";
import { Download, Eye, Search, Users } from "lucide-react";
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
  return <StatutoryForms initialMonth={month} renderLauncher={openStatutory=><section className="mb-4 min-w-0 space-y-4 rounded-[22px] bg-card p-4 sm:p-6"><div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><h2 className="min-w-0 text-lg font-medium leading-tight text-foreground">Compliance forms</h2><span className="shrink-0 text-sm text-muted-foreground">{complianceFormCatalog.length} formats</span></div>
    {canExport&&<div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-muted/50 p-3"><p className="min-w-0 flex-1 text-xs text-muted-foreground">Need a form for everyone at a client? Pick the form, the month and the clients / sites — every employee who worked there gets a filled copy in one PDF.</p><Button size="sm" onClick={()=>setBulk("")}><Users className="mr-2 h-4 w-4"/>Generate for sites</Button></div>}
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_240px]"><div className="relative min-w-0"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><Input className="pl-9" placeholder="Search form name or number" value={search} onChange={e=>setSearch(e.target.value)}/></div><Select value={category} onValueChange={setCategory}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">All categories</SelectItem>{[...new Set(complianceFormCatalog.map(f=>f.category))].map(c=><SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
    <div className="divide-y divide-border">{rows.map(f=><div key={f.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3"><div className="min-w-0"><h3 className="break-words text-sm font-medium">{f.title}</h3><p className="text-xs text-muted-foreground">{f.category} · {f.pages} page{f.pages!==1?"s":""}{f.aliases.length?" · duplicate consolidated":""}</p></div><div className="flex shrink-0 gap-2"><Button variant="outline" size="sm" title={`Preview / fill ${f.title}`} aria-label={`Preview / fill ${f.title}`} onClick={()=>{const existing=statutoryForms.find(form=>form.id===f.existingForm);if(existing)openStatutory(existing.id);else setSelected(f);}}><Eye className="h-4 w-4"/><span className="sr-only sm:not-sr-only">Preview</span></Button>{canExport&&isBulkForm(f.id)&&<Button variant="outline" size="sm" title={`Generate ${f.title} for every employee at chosen sites`} aria-label={`Generate ${f.title} for chosen sites`} onClick={()=>setBulk(f.id)}><Users className="h-4 w-4"/><span className="sr-only sm:not-sr-only">For sites</span></Button>}{canExport&&<Button variant="outline" size="sm" title={`Download original ${f.title}`} aria-label={`Download original ${f.title}`} disabled={busy===f.id} onClick={async()=>{setBusy(f.id);try{const response=await fetch(f.originalUrl);if(!response.ok)throw new Error();downloadLetter(await response.blob(),f.original.split("/").pop()??f.title);}catch{toast.error("Original file could not be downloaded");}finally{setBusy("");}}}><Download className="h-4 w-4"/><span className="sr-only sm:not-sr-only">Download</span></Button>}</div></div>)}</div>
    {!rows.length&&<p className="text-sm text-muted-foreground">No matching forms.</p>}
    {bulk!==null&&<Suspense fallback={<p role="status">Opening…</p>}><Bulk initialForm={bulk||undefined} initialMonth={month??new Date().toISOString().slice(0,7)} canViewHidden={canViewHidden} close={()=>setBulk(null)}/></Suspense>}
    {selected&&<Suspense fallback={<p role="status">Opening form…</p>}><Editor key={selected.id} template={selected} initialMonth={month} close={()=>setSelected(null)} canExport={canExport}/></Suspense>}
  </section>}/>;
}