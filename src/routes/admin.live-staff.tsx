import { createFileRoute } from '@tanstack/react-router';
import { useDeferredValue,useState } from 'react';
import { MapPin } from 'lucide-react';
import { PageHeader, PageStat } from '@/components/PageHeader';
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from '@/components/RegisterCard';
import { Button } from '@/components/ui/button';
import { checkInMapUrl,useAttendancePeople } from '@/lib/attendance-people';
import { useCurrentPermissions } from '@/lib/rbac';
import { cn } from '@/lib/utils';
export const Route=createFileRoute('/admin/live-staff')({
 validateSearch:(s:Record<string,unknown>)=>({status:typeof s.status==='string'?s.status:'all'}),
 head:()=>({meta:[{title:'Staff Attendance & Check-in Locations | Radiant Guard Services'},{name:'description',content:'Today’s recorded attendance and check-in locations for authorized staff and mapped guards.'},{property:'og:title',content:'Staff Attendance & Check-in Locations | Radiant Guard Services'},{property:'og:description',content:'Today’s recorded attendance and check-in locations for authorized staff and mapped guards.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),component:StaffAttendance});
const time=(s:string|null)=>s?new Date(s).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}):'—';
const fmt=(n:number)=>n.toLocaleString('en-IN');
function StaffAttendance(){
 const initial=Route.useSearch();const [search,setSearch]=useState('');const [filter,setFilter]=useState(initial.status);const [page,setPage]=useState(0);const q=useAttendancePeople(useDeferredValue(search),filter,page);
 // Headline counts: the same unfiltered query the "Today's attendance" card used (shared cache), same widget gate.
 const {canWidget}=useCurrentPermissions();const today=useAttendancePeople();
 const showTiles=canWidget('attendance_today')&&!(today.isPending&&today.fetchStatus==='idle');
 const num=(n:number|undefined)=>today.error?'—':n===undefined?'…':fmt(n);
 const t=today.data;
 const pick=(v:string)=>{setFilter(v);setPage(0)};
 const totalPages=Math.max(1,Math.ceil((q.data?.filteredTotal??0)/50));
 return <div className="space-y-4">
 <PageHeader title="Staff Attendance" crumbs={[{label:'Staff Attendance'}]} kpis={showTiles?<>
  <PageStat label="Mapped staff" value={num(t?.total)} onClick={()=>pick('all')} active={filter==='all'}/>
  <PageStat label="Present today" value={num(t?.present)} sub={t?`${fmt(t.checkedIn)} checked in · ${fmt(t.onDuty)} on duty`:undefined} onClick={()=>pick('present')} active={filter==='present'}/>
  <PageStat label="Not marked present" value={num(t?t.total-t.present:undefined)} onClick={()=>pick('not_present')} active={filter==='not_present'}/>
 </>:undefined}/>
 <RegisterCard
  title="Today's attendance"
  subtitle={t?`${fmt(t.total)} mapped · ${fmt(t.present)} present · ${fmt(t.checkedIn)} checked in · ${fmt(t.onDuty)} on duty`:'Recorded attendance and check-in locations for today'}
  tabs={<RegisterTabs label="Attendance status" value={filter} onChange={pick} items={[
   {value:'all',label:'All',count:t?.total},
   {value:'present',label:'Present',count:t?.present},
   {value:'checked_in',label:'Checked in',count:t?.checkedIn},
   {value:'on_duty',label:'On duty',count:t?.onDuty},
   {value:'not_present',label:'Not marked present',count:t?t.total-t.present:undefined},
  ]}/>}
  search={<RegisterSearch value={search} onChange={v=>{setSearch(v);setPage(0)}} placeholder="Search employee, ID, department or site"/>}
  count={q.data?`${fmt(q.data.filteredTotal)} ${q.data.filteredTotal===1?'person':'people'}`:''}
 >
 <div className="overflow-x-auto"><table className="ios-table w-full table-fixed text-left text-sm">
  <colgroup><col className="w-[32%]"/><col className="w-[24%]"/><col className="w-[14%]"/><col className="w-[16%]"/><col className="w-[14%]"/></colgroup>
  <thead><tr className="border-b border-border text-[12px] text-muted-foreground">{['Employee','Site','Attendance','Check-in','Check-out'].map(h=><th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
  <tbody>{q.data?.rows.map(r=>{const url=checkInMapUrl(r.check_in_lat,r.check_in_lng);return <tr key={r.id} className="border-t border-border transition-colors hover:bg-secondary/60">
   <td data-label="Employee" className="px-4 py-3"><RegisterNameCell name={r.full_name} secondary={[r.employee_code,r.designation].filter(Boolean).join(' · ')||undefined}/></td>
   <td data-label="Site" className="px-4 py-3"><span className="block truncate" title={r.check_in_unit??undefined}>{r.check_in_unit??'—'}</span></td>
   <td data-label="Attendance" className="px-4 py-3"><span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]',r.present_today?'text-foreground':'text-muted-foreground')}><span className={cn('h-1.5 w-1.5 rounded-full',r.present_today?'bg-accent':'bg-muted-foreground/40')}/>{r.present_today?'Present':'Not marked present'}</span></td>
   <td data-label="Check-in" className="px-4 py-3"><div className="whitespace-nowrap tabular-nums">{time(r.check_in_at)}</div>{url&&<a href={url} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[12px] text-accent hover:underline" title={`${r.check_in_place??''}${r.check_in_accuracy!==null?` · ±${Math.round(Number(r.check_in_accuracy))} m`:''}`}><MapPin className="h-3.5 w-3.5 shrink-0"/><span className="truncate">{r.check_in_place||'View map'}{r.check_in_accuracy!==null?` · ±${Math.round(Number(r.check_in_accuracy))} m`:''}</span></a>}</td>
   <td data-label="Check-out" className="px-4 py-3 whitespace-nowrap tabular-nums">{time(r.check_out_at)}</td>
  </tr>})}{(q.isLoading||q.error||q.data?.rows.length===0)&&<tr><td colSpan={5} className="p-6 text-center text-muted-foreground">{q.error?'Attendance could not be loaded.':q.isLoading?'Loading…':'No staff match this view.'}</td></tr>}</tbody>
 </table></div>
 </RegisterCard>
 <div className="flex items-center justify-end gap-3"><Button variant="outline" className="rounded-full" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</Button><span className="text-sm tabular-nums text-muted-foreground">{page+1} / {totalPages}</span><Button variant="outline" className="rounded-full" disabled={(page+1)*50>=(q.data?.filteredTotal??0)} onClick={()=>setPage(page+1)}>Next</Button></div></div>;
}
