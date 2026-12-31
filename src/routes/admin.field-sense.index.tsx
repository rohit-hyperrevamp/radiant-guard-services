import { useCallback } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Expand } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCurrentPermissions } from '@/lib/rbac';
import { isControlRoomHome } from '@/lib/control-room';
import { ControlRoomRadar } from '@/components/control-room/ControlRoomRadar';
import { PageHeader } from '@/components/PageHeader';
import { useCurrentUserRole } from '@/lib/use-current-user-role';
import { FieldOfficerFieldSense } from '@/components/FieldOfficerFieldSense';
import { VisitRouteSwitch } from '@/components/night/VisitRouteSwitch';
import { WorkTeamMap } from '@/components/WorkTeamMap';
import { RadarVisitHistory } from '@/components/RadarVisitHistory';
import { AdminFieldOfficerUnitsCard } from '@/components/AdminFieldOfficerUnitsCard';
import { AdminEscalationRequestsCard } from '@/components/AdminEscalationRequestsCard';
import { FieldSenseLeaderboards } from '@/components/FieldSenseLeaderboards';
import { RadarManagerOverview } from '@/components/radar/RadarOfficerBoard';
import { ClientMeetingsDueCard, MyClientMeetingsCard } from '@/components/radar/ClientMeetingsDue';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
export const Route = createFileRoute('/admin/field-sense/')({
  component: FieldSensePage,
  validateSearch: (search: Record<string, unknown>): {range?:string;start?:string;end?:string;highlight?:string;action?:string;view?:'map';person?:string;my?:'1'} => ({
    range: typeof search['range']==='string'?search['range']:undefined,
    start: typeof search['start']==='string'?search['start']:undefined,
    end: typeof search['end']==='string'?search['end']:undefined,
    highlight: typeof search['highlight']==='string'?search['highlight']:undefined,
    action: typeof search['action']==='string'?search['action']:undefined,
    view: search['view']==='map'?'map':undefined,
    my: String(search['my'] ?? '')==='1'?'1':undefined,
    person: typeof search['person']==='string'?search['person']:undefined,
  }),
  head:()=>({meta:[
    {title:'Radar — Field officers & client visits | Radiant'},
    {name:'description',content:'Which field officers are out, where they are going, and how each client visit went.'},
    {property:'og:title',content:'Radar — Field officers & client visits | Radiant'},
    {property:'og:description',content:'Live field officer status, visit timeline, client meeting feedback and routes.'},
    {property:'og:type',content:'website'},{name:'twitter:card',content:'summary'},
  ]}),
});
function FieldSensePage(){
  const {isFieldOfficer,roleKey,candidateId,isLoading}=useCurrentUserRole();
  const isOperationsManager=roleKey==='operations_manager';
  const perms=useCurrentPermissions();
  const {view,person,my}=Route.useSearch();
  const navigate=Route.useNavigate();
  const onPerson=useCallback((id:string|null)=>void navigate({search:(s)=>({...s,person:id??undefined}),replace:true}),[navigate]);
  const controlRoom=isControlRoomHome({isSuperAdmin:perms.isSuperAdmin,isFieldOfficer,isGuard:!perms.isAdminConsole,can:perms.can,canExplicit:perms.canExplicit});
  if(isLoading||perms.isLoading)return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  if(isFieldOfficer&&candidateId)return <div className="space-y-4"><PageHeader title="My visits" description="Choose a client, follow the map, complete the visit." crumbs={[{label:'Admin',to:'/admin/field-dashboard'},{label:'My visits'}]} /><VisitRouteSwitch now="day" /><FieldOfficerFieldSense candidateId={candidateId}/></div>;
  if(isOperationsManager&&candidateId&&my)return <div className="space-y-4"><PageHeader title="My visits" description="Choose a client, follow the map, complete the visit." crumbs={[{label:'Radar',to:'/admin/field-sense'},{label:'My visits'}]} /><FieldOfficerFieldSense candidateId={candidateId}/></div>;
  // The control room lives here; other Radar managers open the same map with the button on their page.
  if(controlRoom||view==='map')return <ControlRoomRadar personId={person} onPerson={onPerson} />;
  return <RadarManagerOverview moreTools={<><div className="space-y-4">{isOperationsManager&&candidateId&&<MyClientMeetingsCard candidateId={candidateId} />}<ClientMeetingsDueCard /></div><RadarMoreTools /></>} />;
}

/** The detailed tools that used to fill the page, kept one tap away below the officer list. */
function RadarMoreTools(){
  return <section className="min-w-0 space-y-3" aria-label="More Radar tools">
    <div className="flex items-center justify-between gap-2"><h2 className="px-1 text-lg font-medium leading-tight text-foreground">More</h2>
      <Button asChild variant="outline" className="rounded-full"><Link to="/admin/field-sense" search={{view:'map'}}><Expand className="mr-1.5 h-4 w-4" />Full-screen map</Link></Button></div>
    <Tabs defaultValue="map"><TabsList className="flex h-auto flex-wrap justify-start gap-2"><TabsTrigger value="map">Team map</TabsTrigger><TabsTrigger value="visits">Visit forms</TabsTrigger><TabsTrigger value="assignments">Site assignments</TabsTrigger><TabsTrigger value="requests">Requests</TabsTrigger><TabsTrigger value="rankings">Rankings</TabsTrigger></TabsList>
      <TabsContent value="map"><WorkTeamMap /></TabsContent><TabsContent value="visits"><RadarVisitHistory /></TabsContent><TabsContent value="assignments"><AdminFieldOfficerUnitsCard /></TabsContent><TabsContent value="requests"><AdminEscalationRequestsCard /></TabsContent><TabsContent value="rankings"><FieldSenseLeaderboards /></TabsContent></Tabs>
  </section>;
}
