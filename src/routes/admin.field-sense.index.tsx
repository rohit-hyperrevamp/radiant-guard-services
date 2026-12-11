import { createFileRoute } from '@tanstack/react-router';
import { PageHeader } from '@/components/PageHeader';
import { useCurrentUserRole } from '@/lib/use-current-user-role';
import { FieldOfficerFieldSense } from '@/components/FieldOfficerFieldSense';
import { WorkTeamMap } from '@/components/WorkTeamMap';
import { RadarVisitHistory } from '@/components/RadarVisitHistory';
import { AdminFieldOfficerUnitsCard } from '@/components/AdminFieldOfficerUnitsCard';
import { AdminEscalationRequestsCard } from '@/components/AdminEscalationRequestsCard';
import { FieldSenseLeaderboards } from '@/components/FieldSenseLeaderboards';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useQuery } from '@tanstack/react-query';
import { Clock, MapPin, UserCheck, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useHasSupabaseSession } from '@/lib/supabase-ready';
import { useAuth } from '@/lib/auth';
import { useCurrentPermissions } from '@/lib/rbac';
import { indiaDate, validWorkCoordinates, type WorkPeople } from '@/lib/work-location';
import { HeroBento, HeroGaugeCard, KpiTile } from '@/components/ModuleDashKit';
export const Route = createFileRoute('/admin/field-sense/')({
  component: FieldSensePage,
  validateSearch: (search: Record<string, unknown>): {range?:string;start?:string;end?:string;highlight?:string;action?:string} => ({
    range: typeof search['range']==='string'?search['range']:undefined,
    start: typeof search['start']==='string'?search['start']:undefined,
    end: typeof search['end']==='string'?search['end']:undefined,
    highlight: typeof search['highlight']==='string'?search['highlight']:undefined,
    action: typeof search['action']==='string'?search['action']:undefined,
  }),
  head:()=>({meta:[
    {title:'Radar — Work locations & visit history | Radiant'},
    {name:'description',content:'Field Officer and Security Guard attendance locations, daily site coverage and saved visit forms.'},
    {property:'og:title',content:'Radar — Work locations & visit history | Radiant'},
    {property:'og:description',content:'Review field team work locations, assigned site coverage and archived visit forms with evidence.'},
    {property:'og:type',content:'website'},{name:'twitter:card',content:'summary'},
  ]}),
});
function FieldSensePage(){
  const {isFieldOfficer,candidateId,isLoading}=useCurrentUserRole();
  if(isLoading)return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  if(isFieldOfficer&&candidateId)return <div className="space-y-4"><PageHeader title="Site Visits" crumbs={[{label:'Admin',to:'/admin/field-dashboard'},{label:'Site Visits'}]} /><FieldOfficerFieldSense candidateId={candidateId}/></div>;
  return <div className="min-w-0 space-y-4"><PageHeader title="Radar" description="Where the field team checked in, site coverage, visit forms and requests." crumbs={[{label:'Admin',to:'/admin/dashboard'},{label:'Radar'}]} /><RadarSummary /><WorkTeamMap /><Tabs defaultValue="visits"><TabsList className="flex h-auto flex-wrap justify-start gap-2"><TabsTrigger value="visits">Visit forms</TabsTrigger><TabsTrigger value="assignments">Site assignments</TabsTrigger><TabsTrigger value="requests">Requests</TabsTrigger><TabsTrigger value="rankings">Rankings</TabsTrigger></TabsList><TabsContent value="visits"><RadarVisitHistory /></TabsContent><TabsContent value="assignments"><AdminFieldOfficerUnitsCard /></TabsContent><TabsContent value="requests"><AdminEscalationRequestsCard /></TabsContent><TabsContent value="rankings"><FieldSenseLeaderboards /></TabsContent></Tabs></div>;
}

/**
 * Today's field-team summary above the map. Reads the very same query (key + RPC) the map
 * below runs for today, so React Query shares one request — no extra load on the database.
 */
function RadarSummary(){
  const ready=useHasSupabaseSession(); const {user}=useAuth(); const {can,isSuperAdmin}=useCurrentPermissions();
  const allowed=isSuperAdmin||can('field_sense'); const date=indiaDate();
  const q=useQuery({queryKey:['work-map-people',user?.phone,'radar',date],enabled:ready&&allowed,staleTime:30_000,refetchInterval:30_000,queryFn:async()=>{
    const {data,error}=await supabase.rpc('work_map_people' as never,{_mode:'radar',_date:date} as never); if(error)throw error; return data as unknown as WorkPeople;
  }});
  if(!allowed)return null;
  const d=q.data; const loading=q.isLoading||!!q.error;
  const rows=d?.rows??[];
  const total=d?.total??0, present=d?.present??0, onDuty=d?.onDuty??0;
  const checkedOut=rows.filter(p=>p.present&&p.check_out_at).length;
  const located=rows.filter(p=>validWorkCoordinates(p.lat,p.lng)).length;
  const fo=rows.filter(p=>p.kind==='field_officer'); const foOn=fo.filter(p=>p.check_in_at&&!p.check_out_at).length;
  const n=(v:number)=>loading?'—':v.toLocaleString('en-IN');
  return <HeroBento hero={<HeroGaugeCard title="On duty now" subtitle={`Checked in and not yet checked out · today, ${date}`} value={onDuty} max={Math.max(1,total)} display={n(onDuty)} loading={loading} gaugeLabel="Of the mapped team" caption={loading?undefined:`${onDuty.toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')}`} facts={[
      {label:'Field officers on duty',value:`${n(foOn)} / ${n(fo.length)}`},
      {label:'Checked out',value:n(checkedOut)},
      {label:'Saved locations',value:n(located)},
      {label:'Not marked',value:n(Math.max(0,total-present)),tone:total-present>0?'warn':undefined},
    ]} />}>
    <KpiTile tone="ink" icon={Users} label="Mapped team" sub="Field officers and guards" value={n(total)} />
    <KpiTile tone="brand" icon={UserCheck} label="Present today" sub="Attendance marked" value={n(present)} ring={!loading&&total>0?{value:present,max:total,label:'Present'}:undefined} />
    <KpiTile icon={Clock} label="On duty" sub="Checked in, not out" value={n(onDuty)} ring={!loading&&present>0?{value:onDuty,max:present,label:'Of present'}:undefined} />
    <KpiTile icon={MapPin} tone={!loading&&total-present>0?'warn':'plain'} label="Not marked" sub="No attendance yet today" value={n(Math.max(0,total-present))} />
  </HeroBento>;
}
