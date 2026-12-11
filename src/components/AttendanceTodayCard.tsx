import { MiniSegBar } from "@/components/charts/MiniViz";
import { Link } from '@tanstack/react-router';
import { useAttendancePeople } from '@/lib/attendance-people';
import { useCurrentPermissions } from '@/lib/rbac';
export function AttendanceTodayCard(){
 const {canWidget}=useCurrentPermissions(); const q=useAttendancePeople(); if(!canWidget('attendance_today')) return null;
 // Not allowed to load (no Dashboard access): hide instead of showing "…" forever.
 if(q.isPending&&q.fetchStatus==='idle') return null;
 const number=(n:number|undefined)=>q.error?'—':n===undefined?'…':n;
 return <section aria-label="Today's attendance" className="grid grid-cols-2 gap-4 sm:grid-cols-4">{[
 ['Present today',q.data?.present,'present'],['Checked in today',q.data?.checkedIn,'checked_in'],['On duty',q.data?.onDuty,'on_duty'],['Not marked present',q.data? q.data.total-q.data.present:undefined,'not_present']
 ].map(([label,value,filter])=><Link key={String(filter)} to="/admin/live-staff" search={{status:String(filter)}} className="min-w-0 rounded-[22px] bg-card p-5 transition-transform hover:-translate-y-0.5"><div className="text-sm text-muted-foreground">{label}</div><div className="display-num mt-3 text-[30px] text-foreground">{number(value as number|undefined)}</div>{q.data && q.data.total > 0 && <MiniSegBar className="mt-3" parts={[{ value: Number(value ?? 0), tone: filter === 'not_present' ? 'red' : filter === 'present' ? 'blue' : filter === 'checked_in' ? 'navy' : 'ink', label: String(label) }, { value: Math.max(0, q.data.total - Number(value ?? 0)), tone: 'empty', label: 'Rest of headcount' }]} />}<div className="mt-1.5 text-[11px] text-muted-foreground">{q.data && q.data.total > 0 ? `${((100 * Number(value ?? 0)) / q.data.total).toFixed(1)}% of ${q.data.total.toLocaleString('en-IN')}` : ''}</div></Link>)}</section>;
}
