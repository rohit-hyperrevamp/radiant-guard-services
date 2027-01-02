import { RechecksCard } from "@/components/employees/RechecksCard";
import { dateRangeLabel } from "@/lib/date-range-label";
import { CardInfo } from "@/components/WhyHint";
import { MiniDotMatrix } from "@/components/charts/MiniViz";
import { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Settings2, FileClock, ArrowRight, AlertCircle, Copy, Bell, Check, CheckCircle2, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { copyText } from "@/lib/clipboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { serverSearchWords } from "@/lib/search-match";
import { logActivity } from "@/lib/activity-log";
import { hiringSides, recDb } from "@/lib/recruitment";
import { documentDateRange, type DocumentDatePeriod, DETAIL_TYPES, followupRequestText, itemsLeftText, itemTicks, DOCUMENT_TYPES, PURPOSE_LABELS, type DocumentPolicy, type DocumentPerson, type DocumentPurpose } from "@/lib/document-followup";
import { askEveryoneForDocuments, askForDocuments, type AskEveryone, DOCUMENT_FOLLOWUP_QK, DOCUMENT_PAGE_SIZE, fetchDocumentList, fetchDocumentPolicies, fetchDocumentSummary } from "@/lib/document-followup-data";
import { DocumentChecklist } from "./DocumentChecklist";
import { EmploymentLetters } from "@/components/EmploymentLetters";

export function DocumentFollowupPanel({ compact = false, tile = false, initialType = "all", initialOverdue = false, initialStatus = "active", initialSearch = "" }: { compact?: boolean; tile?: boolean; initialType?: string; initialOverdue?: boolean; initialStatus?: string; initialSearch?: string }) {
  const perms=useCurrentPermissions(); const session=useHasSupabaseSession(); const qc=useQueryClient();
  const enabled=session && perms.can("recruitment") && perms.canWidget("document_followup") && perms.canReviewDocuments;
  const [type,setType]=useState(initialType);const [purpose,setPurpose]=useState("all");const [search,setSearch]=useState(initialSearch);const term=useDeferredValue(search);const [page,setPage]=useState(0);
  const [overdueOnly,setOverdueOnly]=useState(initialOverdue);const [status,setStatus]=useState(initialStatus);
  const [period,setPeriod]=useState<DocumentDatePeriod>("all");
  const [customFrom,setCustomFrom]=useState("");const [customTo,setCustomTo]=useState("");
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const range=documentDateRange(period,today,customFrom,customTo);
  // Dashboard cards need counts only; the full page asks the database for one filtered page at a time.
  const q=useQuery({queryKey:[...DOCUMENT_FOLLOWUP_QK,"summary",status,range.from,range.to],queryFn:()=>fetchDocumentSummary(status==="complete"?"active":status,range.from,range.to),placeholderData:keepPreviousData,enabled:enabled&&range.valid,staleTime:10*60_000,gcTime:30*60_000,refetchOnWindowFocus:false,refetchInterval:10*60_000});
  const filters={type,purpose,overdue:overdueOnly,words:serverSearchWords(term),page,status,from:range.from,to:range.to};
  const list=useQuery({queryKey:[...DOCUMENT_FOLLOWUP_QK,"list",filters],queryFn:()=>fetchDocumentList(filters),enabled:enabled&&!tile&&!compact&&range.valid,staleTime:60_000,gcTime:10*60_000,placeholderData:keepPreviousData});
  const policies=useQuery({queryKey:["document-policies"],queryFn:fetchDocumentPolicies,enabled:enabled&&!tile&&!compact,staleTime:5*60_000});
  const [selected,setSelected]=useState<DocumentPerson|null>(null);const [settings,setSettings]=useState<DocumentPolicy[]|null>(null);const [saving,setSaving]=useState(false);
  const [notifying,setNotifying]=useState<string|null>(null);
  const [everyone,setEveryone]=useState<AskEveryone|null>(null);
  async function notifyEmployee(person: DocumentPerson) {
    setNotifying(person.id);
    try {
      const r=await askForDocuments(person.id);
      if(r.status==="sent") toast.success(`${person.name} is asked to send everything by ${formatDate(r.due_on)}${r.phones?", with an alarm on the phone":""}`);
      else if(r.status==="no_account") toast.warning(`${person.name} has never logged in to the app, so no alert can reach the phone. Copy the request and send it by message.`,{action:{label:"Copy request",onClick:()=>void copyText(followupRequestText(person.name,person.missing,person.missingDetails??[],r.due_on??person.due),"Request message")}});
      else toast.info(r.status==="already_sent"?"Already asked a short while ago":"Nothing is left for this person");
      void qc.invalidateQueries({queryKey:[...DOCUMENT_FOLLOWUP_QK,"list"]});
    } catch(error){toast.error(error instanceof Error?error.message:"Could not send the request");}finally{setNotifying(null);}
  }
  async function countEveryone() {
    setNotifying("all");
    try {setEveryone(await askEveryoneForDocuments(false));}catch(error){toast.error(error instanceof Error?error.message:"Could not count the people");}finally{setNotifying(null);}
  }
  async function sendEveryone() {
    setNotifying("all");
    try {
      const r=await askEveryoneForDocuments(true);setEveryone(null);
      toast.success(`${r.people.toLocaleString("en-IN")} people have one week now. ${r.phones.toLocaleString("en-IN")} phones get the alarm.`);
      void qc.invalidateQueries({queryKey:DOCUMENT_FOLLOWUP_QK});
    } catch(error){toast.error(error instanceof Error?error.message:"Could not send the requests");}finally{setNotifying(null);}
  }
  // The database lists only this person's side; say which one it is.
  const sides=hiringSides(perms.canAction);const sideLabel=perms.isSuperAdmin||sides.length!==1?null:sides[0]==="billable"?"Guards & field staff":"Office staff";
  const canAsk=perms.can("recruitment","edit");
  if (!enabled) return tile || compact ? null : <p className="rounded-xl bg-card p-6 text-sm text-muted-foreground">You do not have access to employee documents. The Recruitment team handles them.</p>;
  const peopleCount=q.data?.people??0;const overdueCount=q.data?.overdue??0;
  const counts=new Map<string,number>(Object.entries(q.data?.types??{}));const detailCounts=new Map<string,number>(Object.entries(q.data?.details??{}));
  const rows=list.data?.rows??[];const total=list.data?.total??0;
  async function savePolicies() {
    if (!settings) return;setSaving(true);
    try {
      for(const item of settings){const {data,error}=await recDb.from("employee_document_policies").update({required_keys:item.required_keys,required_details:item.required_details??[],deadline_days:item.deadline_days,updated_at:new Date().toISOString()}).eq("purpose",item.purpose).select("purpose");if(error)throw error;if(!data?.length)throw new Error("You do not have the right to change the document requirements");}
      void logActivity({module:"Recruitment Documents",action:"update",entityType:"employee_document_policies",entityLabel:"Required documents and deadlines"});
      await Promise.all([qc.invalidateQueries({queryKey:DOCUMENT_FOLLOWUP_QK}),qc.invalidateQueries({queryKey:["document-policies"]})]);setSettings(null);toast.success("Document requirements saved");
    }catch(e){toast.error(e instanceof Error?e.message:"Could not save requirements");}finally{setSaving(false);}
  }
  const exitCount=q.data?.exits??0;
  const exitLink = <Button asChild variant="ghost" size="sm" className="h-auto justify-between gap-3 whitespace-normal text-left text-destructive"><Link to="/admin/hr/recruitment/documents" search={{type:"all",overdue:false,status:"exits"}}><span>Pending exit documents & details</span><span className="flex shrink-0 items-center gap-2 font-semibold tabular-nums">{q.isLoading||q.error?"—":exitCount.toLocaleString("en-IN")}<ArrowRight className="h-4 w-4"/></span></Link></Button>;
  if (tile) return <div className="@container relative h-full min-w-0"><Button asChild variant="ghost" data-panel className="dashboard-summary-tile group h-full w-full min-w-0 items-stretch justify-start overflow-hidden rounded-[var(--r-card)] bg-card p-3 text-left shadow-none transition-transform hover:-translate-y-0.5 hover:bg-card sm:p-5">
    <Link to="/admin/hr/recruitment/documents" search={{type:"all",overdue:false}} aria-label="Employee documents — view pending files">
      <span className="flex h-full w-full min-w-0 flex-col">
        <span className="flex items-start justify-between gap-2"><span className="min-w-0"><span className="dashboard-tile-title block truncate font-display text-[13px] font-medium text-foreground sm:text-[15px]" title="Employee documents">Documents<CardInfo k="document_followup" /></span><span className="mt-0.5 block truncate text-[11px] sm:text-xs">{q.isLoading?<span className="text-muted-foreground">Loading…</span>:q.error?<span className="text-muted-foreground">Overview unavailable</span>:<span className={overdueCount>0?"text-destructive":"text-muted-foreground"}>{overdueCount.toLocaleString("en-IN")} overdue</span>}</span></span><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-card text-foreground ring-1 ring-border sm:h-10 sm:w-10"><ArrowRight className="h-3.5 w-3.5 -rotate-45 sm:h-4 sm:w-4"/></span></span>
        {!q.isLoading&&!q.error&&<span className="mt-3 block"><MiniDotMatrix filled={overdueCount} total={Math.max(peopleCount,overdueCount)} cols={14} rows={1} tone="red" label={`${overdueCount} overdue of ${peopleCount}`}/></span>}<strong className="display-num mt-auto block text-[28px] text-foreground sm:text-[38px]">{q.isLoading||q.error ? "—" : peopleCount.toLocaleString("en-IN")}</strong>
        
      </span>
    </Link>
  </Button><Link to="/admin/hr/recruitment/documents" search={{type:"all",overdue:false,status:"exits"}} title="Pending exit documents & details" style={{ position: "absolute", right: 16, bottom: 16, margin: 0 }} className="z-10 hidden items-center gap-1 rounded-full bg-secondary @[15rem]:inline-flex px-2.5 py-1 text-[11px] font-medium leading-none text-foreground transition-colors hover:bg-secondary/70">Exits <span className="tabular-nums">{q.isLoading||q.error?"—":exitCount.toLocaleString("en-IN")}</span><ArrowRight className="h-3 w-3"/></Link></div>;
  if (compact) return <section className="space-y-3 border-t border-border pt-4" aria-label="Recruitment document overview">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><FileClock className="h-4 w-4 text-primary"/><span>Employee documents<CardInfo k="document_followup" /></span></h3>
      <Button asChild variant="outline" size="sm"><Link to="/admin/hr/recruitment/documents" search={{type:"all",overdue:false}}>View documents<ArrowRight className="ml-2 h-4 w-4"/></Link></Button>
    </header>
    {q.isLoading ? <p className="text-sm text-muted-foreground">Loading document overview…</p> : q.error ? <p className="text-sm text-destructive">Document overview unavailable.</p> : <>
      <div className="grid grid-cols-2 gap-3">
        <Button asChild variant="ghost" className="h-auto justify-start rounded-lg bg-primary/5 p-3 text-left" data-panel>
          <Link to="/admin/hr/recruitment/documents" search={{type:"all",overdue:false}}><FileClock className="mr-2 h-5 w-5 shrink-0 text-primary"/><span className="min-w-0"><strong className="block text-xl tabular-nums text-primary">{peopleCount.toLocaleString("en-IN")}</strong><span className="block whitespace-normal text-xs text-muted-foreground">Active people with pending items</span></span></Link>
        </Button>
        <Button asChild variant="ghost" className="h-auto justify-start rounded-lg bg-destructive/5 p-3 text-left" data-panel>
          <Link to="/admin/hr/recruitment/documents" search={{type:"all",overdue:true}}><AlertCircle className="mr-2 h-5 w-5 shrink-0 text-destructive"/><span className="min-w-0"><strong className="block text-xl tabular-nums text-destructive">{overdueCount.toLocaleString("en-IN")}</strong><span className="block whitespace-normal text-xs text-muted-foreground">Overdue checklists</span></span></Link>
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">{[...counts].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([key,count])=><Button key={key} asChild variant="outline" size="sm"><Link to="/admin/hr/recruitment/documents" search={{type:key,overdue:false}}>{DOCUMENT_TYPES[key]??key}<span className="ml-2 font-semibold tabular-nums text-primary">{count.toLocaleString("en-IN")}</span></Link></Button>)}</div>
      {exitLink}
      {peopleCount===0&&<p className="text-xs text-muted-foreground">No pending documents.</p>}
    </>}
  </section>;
  return <section className="space-y-4 border-y border-border py-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 font-semibold"><FileClock className="h-5 w-5 text-primary"/>Pending documents & details{sideLabel&&<span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{sideLabel}</span>}</h2><div className="flex flex-wrap gap-2">{canAsk&&<Button size="sm" disabled={!!notifying} onClick={()=>void countEveryone()}><Bell className="mr-2 h-4 w-4"/>Ask everyone</Button>}{perms.can("recruitment","edit")&&<Button variant="outline" size="sm" disabled={!policies.data} onClick={()=>setSettings(structuredClone(policies.data??[]))}><Settings2 className="mr-2 h-4 w-4"/>Requirements</Button>}</div></div>
    <RechecksCard/>
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1"><label className="text-xs font-medium text-muted-foreground" htmlFor="document-date-period">Joining / action date</label><Select value={period} onValueChange={v=>{setPeriod(v as DocumentDatePeriod);setPage(0);}}><SelectTrigger id="document-date-period" className="w-48"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">All dates</SelectItem><SelectItem value="6months">Last 6 months</SelectItem><SelectItem value="1year">Last 1 year</SelectItem><SelectItem value="2years">Last 2 years</SelectItem><SelectItem value="custom">Custom dates</SelectItem></SelectContent></Select></div>
      {period==="custom"&&<><div className="space-y-1"><label htmlFor="document-date-from" className="text-xs font-medium text-muted-foreground">From</label><Input id="document-date-from" type="date" className="w-44" value={customFrom} max={customTo||undefined} onChange={e=>{setCustomFrom(e.target.value);setPage(0);}}/></div><div className="space-y-1"><label htmlFor="document-date-to" className="text-xs font-medium text-muted-foreground">To</label><Input id="document-date-to" type="date" className="w-44" value={customTo} min={customFrom||undefined} onChange={e=>{setCustomTo(e.target.value);setPage(0);}}/></div></>}
      {range.valid&&range.from&&range.to&&<span className="pb-2 text-xs text-muted-foreground">{dateRangeLabel(range.from, range.to)}</span>}
    </div>
    {!range.valid?<p role="status" className="text-sm text-muted-foreground">Choose a valid start and end date.</p>:
    q.isLoading&&list.isLoading?<p className="text-sm text-muted-foreground">Loading document records…</p>:list.error?<p className="text-sm text-destructive">Document follow-up could not be loaded. No zero count is shown.</p>:<>
      <div className="flex flex-wrap items-center gap-3 text-sm"><strong>{status==="complete"?(list.data?`${total.toLocaleString("en-IN")} people have sent everything`:"Counting people…"):q.data?`${peopleCount.toLocaleString("en-IN")} ${status==="all"?"":status+" "}people with pending items`:"Counting people…"}</strong><Button size="sm" variant={overdueOnly?"destructive":"outline"} onClick={()=>{setOverdueOnly(!overdueOnly);setPage(0);}}>{overdueCount.toLocaleString("en-IN")} overdue checklists{overdueOnly?" · Clear filter":""}</Button></div>
      <div className="flex flex-wrap gap-2"><Button variant={type==="all"?"default":"outline"} size="sm" onClick={()=>{setType("all");setPage(0);}}>All types</Button>{[...counts].sort((a,b)=>b[1]-a[1]).map(([key,count])=><Button key={key} variant={type===key?"default":"outline"} size="sm" onClick={()=>{setType(key);setPage(0);}}>{DOCUMENT_TYPES[key]??key} · {count.toLocaleString("en-IN")}</Button>)}</div>
      {detailCounts.size>0&&<div className="flex flex-wrap items-center gap-2"><span className="text-xs font-medium text-muted-foreground">Missing details:</span>{[...detailCounts].sort((a,b)=>b[1]-a[1]).map(([key,count])=><Button key={key} variant={type===key?"default":"secondary"} size="sm" onClick={()=>{setType(key);setPage(0);}}>{DETAIL_TYPES[key]??key} · {count.toLocaleString("en-IN")}</Button>)}</div>}
      <div className="flex flex-wrap gap-3"><Input className="max-w-sm" placeholder="Search employee name or ID" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><Select value={purpose} onValueChange={v=>{setPurpose(v);setPage(0);}}><SelectTrigger className="w-48"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">All purposes</SelectItem>{Object.entries(PURPOSE_LABELS).map(([key,label])=><SelectItem value={key} key={key}>{label}</SelectItem>)}</SelectContent></Select><Select value={status} onValueChange={v=>{setStatus(v);setPurpose(v==="exits"?"offboarding":"all");setPage(0);}}><SelectTrigger className="w-44" aria-label="Employee status"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="active">Active, items left</SelectItem><SelectItem value="complete">Complete</SelectItem><SelectItem value="exits">Pending exits</SelectItem><SelectItem value="inactive">Inactive / exited</SelectItem><SelectItem value="all">All employees</SelectItem></SelectContent></Select></div>
      <ul className={`divide-y divide-border ${list.isFetching?"opacity-60":""}`}>{rows.map(p=>{const left=itemsLeftText(p);return <li key={`${p.id}-${p.purpose}`} className="flex flex-wrap items-center gap-3 py-3">
        <div className="min-w-0 flex-1 basis-64"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><button type="button" className="min-w-0 text-left text-sm font-medium underline-offset-4 hover:underline" onClick={()=>setSelected(p)}>{p.name}{p.code?` · ${p.code}`:""}</button>{p.purpose!=="onboarding"&&<span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium">{PURPOSE_LABELS[p.purpose]}</span>}{p.active===false&&<span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium">Inactive</span>}</div>
          <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Documents and details">{itemTicks(p).map(x=><li key={x.key} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",x.done?"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300":"bg-destructive/10 text-destructive")}>{x.done?<Check className="h-3 w-3" aria-label="Done"/>:<X className="h-3 w-3" aria-label="Left"/>}{x.label}</li>)}</ul>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:flex-col sm:items-end"><strong className={cn("inline-flex items-center gap-1 text-sm",left?"text-foreground":"text-emerald-700 dark:text-emerald-300")}>{left??<><CheckCircle2 className="h-4 w-4"/>Complete</>}</strong>{left&&<span className={p.overdue?"text-destructive":"text-muted-foreground"}>{p.due?`${p.overdue?"Was due":"Due"} ${formatDate(p.due)}`:"No due date"}</span>}{!!p.toCheck&&<Button variant="link" className="h-auto p-0 text-xs text-sky-700 dark:text-sky-300" onClick={()=>document.getElementById("document-review")?.scrollIntoView({behavior:"smooth"})}>{p.toCheck} to check</Button>}</div>
        {canAsk&&left&&p.active!==false&&p.purpose!=="offboarding"&&p.recId!==p.id&&<Button size="sm" variant="outline" className="h-11 max-sm:w-full sm:h-9" disabled={!!notifying} title={p.askedAt?`Last asked ${formatDate(p.askedAt,true)}`:"Alert on the phone, one week to send"} onClick={()=>void notifyEmployee(p)}>{notifying===p.id?<Loader2 className="mr-1.5 h-4 w-4 animate-spin"/>:<Bell className="mr-1.5 h-4 w-4"/>}{p.askedAt?"Notify again":"Notify"}</Button>}
      </li>;})}</ul>
      {!list.isLoading&&rows.length===0&&<p className="text-sm text-muted-foreground">{status==="complete"?"Nobody in this list yet.":"No pending documents or details for these filters."}</p>}
      {list.isLoading&&<p className="text-sm text-muted-foreground">Loading…</p>}
      {total>DOCUMENT_PAGE_SIZE&&<div className="flex items-center justify-end gap-3"><Button size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</Button><span className="text-xs">{page+1}/{Math.ceil(total/DOCUMENT_PAGE_SIZE)}</span><Button size="sm" variant="outline" disabled={(page+1)*DOCUMENT_PAGE_SIZE>=total} onClick={()=>setPage(page+1)}>Next</Button></div>}
    </>}
    <Dialog open={!!selected} onOpenChange={v=>{if(!v)setSelected(null);}}><DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto sm:max-w-4xl"><DialogHeader><DialogTitle>{selected?.name} · {selected?.code}</DialogTitle></DialogHeader>{selected&&<>{(selected.missingDetails?.length??0)>0&&<section className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"><h3 className="text-sm font-semibold">Missing details</h3><ul className="flex flex-wrap gap-2">{(selected.missingDetails??[]).map(k=><li key={k} className="rounded-full bg-destructive/10 px-3 py-1 text-xs text-destructive">{DETAIL_TYPES[k]??k}</li>)}</ul><p className="text-xs text-muted-foreground">Add these from the employee record once the employee shares them.</p></section>}<Button variant="outline" size="sm" className="w-fit" onClick={()=>{void copyText(followupRequestText(selected.name,selected.missing,selected.missingDetails??[],selected.due),"Request message");}}><Copy className="mr-2 h-4 w-4"/>Copy request for employee</Button>{perms.can("recruitment","edit")&&selected.recId!==selected.id&&<Button variant="outline" size="sm" disabled={!!notifying} onClick={()=>void notifyEmployee(selected)}><Bell className="mr-2 h-4 w-4"/>{notifying?"Sending…":"Notify employee"}</Button>}<DocumentChecklist id={selected.id} recId={selected.recId===selected.id?selected.recId:undefined} purpose={selected.purpose} start={selected.start}/>{selected.recId===selected.id?<Button asChild variant="outline"><Link to="/admin/hr/recruitment/candidates/$recId" params={{recId:selected.id}}>Open recruitment record</Link></Button>:<><EmploymentLetters candidateId={selected.id} group={selected.purpose==="offboarding"?"exit":"hiring"}/><Button asChild variant="outline"><Link to="/admin/candidates/$id/details" params={{id:selected.id}} search={{section:selected.purpose==="offboarding"?"offboarding":"hiring_letters"}}>Open employee record</Link></Button></>}</>}</DialogContent></Dialog>
    <Dialog open={!!everyone} onOpenChange={v=>{if(!v&&!notifying)setEveryone(null);}}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Ask everyone for their documents?</DialogTitle><DialogDescription>Each person gets one week to send what is left.</DialogDescription></DialogHeader>{everyone&&<><dl className="grid gap-2 text-sm">{([["People asked",everyone.people],["See it in the app",everyone.in_app],["Phones that get the alarm",everyone.phones]] as const).map(([label,n])=><div key={label} className="flex justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2"><dt>{label}</dt><dd className="font-semibold tabular-nums">{n.toLocaleString("en-IN")}</dd></div>)}</dl>{everyone.people>everyone.in_app&&<p className="text-sm text-muted-foreground">{(everyone.people-everyone.in_app).toLocaleString("en-IN")} people have not logged in to the app yet. They see the request at their first log in.</p>}<div className="flex flex-wrap justify-end gap-2"><Button variant="outline" className="h-11" disabled={!!notifying} onClick={()=>setEveryone(null)}>Not now</Button><Button className="h-11" data-no-confirm="true" disabled={!!notifying||!everyone.people} onClick={()=>void sendEveryone()}>{notifying?"Sending…":`Ask ${everyone.people.toLocaleString("en-IN")} people`}</Button></div></>}</DialogContent></Dialog>
    <Dialog open={!!settings} onOpenChange={v=>{if(!v)setSettings(null);}}><DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>Required documents, details & deadlines</DialogTitle></DialogHeader>{settings?.map((policy,index)=><section className="space-y-3 border-b border-border py-3" key={policy.purpose}><h3 className="font-semibold">{PURPOSE_LABELS[policy.purpose]}</h3><label className="flex items-center gap-3 text-sm">Submission deadline (days)<Input type="number" min={0} max={365} className="w-24" value={policy.deadline_days} onChange={e=>setSettings(previous=>previous?.map((p,i)=>i===index?{...p,deadline_days:Math.max(0,Math.min(365,Number(e.target.value)))}:p)??null)}/></label><div className="grid gap-2 sm:grid-cols-2">{Object.entries(DOCUMENT_TYPES).map(([key,label])=><label key={key} className="flex items-center gap-2 text-sm"><Checkbox checked={policy.required_keys.includes(key)} onCheckedChange={checked=>setSettings(previous=>previous?.map((p,i)=>i===index?{...p,required_keys:checked?[...new Set([...p.required_keys,key])]:p.required_keys.filter(k=>k!==key)}:p)??null)}/>{label}</label>)}</div><h4 className="pt-2 text-sm font-medium">Required details</h4><div className="grid gap-2 sm:grid-cols-2">{Object.entries(DETAIL_TYPES).map(([key,label])=><label key={key} className="flex items-center gap-2 text-sm"><Checkbox checked={(policy.required_details??[]).includes(key)} onCheckedChange={checked=>setSettings(previous=>previous?.map((p,i)=>i===index?{...p,required_details:checked?[...new Set([...(p.required_details??[]),key])]:(p.required_details??[]).filter(k=>k!==key)}:p)??null)}/>{label}</label>)}</div></section>)}<Button disabled={saving} onClick={()=>void savePolicies()}>{saving?"Saving…":"Save requirements"}</Button></DialogContent></Dialog>
  </section>;
}