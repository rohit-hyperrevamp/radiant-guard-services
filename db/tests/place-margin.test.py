"""Weak GPS margin, and duty pressed without signal. LOCAL throw-away copy only (it clears duty rows):
PSQL="psql wrapper" python3 place-margin.test.py <db>"""
import os,subprocess,json,sys
PSQL=os.environ["PSQL"]; DB=sys.argv[1]
def run(sql):
    r=subprocess.run([PSQL,'-d',DB,'-At','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
    return r.stdout.strip().split('\n')[-1], (r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.stderr.strip() else '')
def cid(code): return run(f"select id from candidates where employee_code='{code}'")[0]
def uid(code): return run(f"select u.id from candidates c join auth.users u on u.email='phone-'||c.mobile||'@radiantguard.local' where c.employee_code='{code}' limit 1")[0]
def as_(code,sql):
    cl=json.dumps(dict(sub=uid(code),role='authenticated',email=''))
    return run(f"begin; select set_config('request.jwt.claims',$j${cl}$j$,true) is null; set local role authenticated; {sql}; commit;")
bad=n=0
def ok(name,r,err=None,val=None):
    global bad,n; n+=1
    good=(err.lower() in r[1].lower() and r[1]!='') if err else (r[1]=='' and (val is None or val in r[0]))
    bad+=not good; print('ok  ' if good else 'BAD ',name,'|',(r[1] or r[0])[:170])
G,F='91001','90001'; g,f=cid(G),cid(F)
site,lat,lng=run(f"select u.id,u.latitude,u.longitude from candidates c join units u on u.id=c.unit_id where c.id='{g}'")[0].split('|'); lat,lng=float(lat),float(lng)
M=1/111195 # one metre north
clear=lambda: run("set session_replication_role=replica; delete from presence_checks; delete from field_visits; delete from self_attendance_punches; update units set geofence_radius_m=null; update attendance_location_policies set radius_m=600 where role_key in('field_officer','driver','operations_manager')")
clear()
for who in (g,f):
    for x in 'in','out': run(f"insert into storage.objects(bucket_id,name) values('attendance-selfies','{who}/a/{x}.jpg') on conflict do nothing")
print('--- margin'); ok('50 to 150 m',run("select string_agg(place_margin_m(x)::text,',') from unnest(array[null,-5,20,90,400,'NaN']::float8[]) x"),val='50,50,50,90,150,50')
def start(m,acc): clear(); return as_(G,f"insert into self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng,check_in_accuracy,check_in_photo_path,unit_id) values('{g}',current_date,now(),{lat+m*M},{lng},{acc},'{g}/a/in.jpg','{site}') returning 'started'")
ok('guard at 340 m, good GPS',start(340,10)); ok('guard at 360 m, good GPS refused',start(360,10),'You are 3')
ok('guard at 440 m, weak GPS',start(440,150)); ok('guard at 460 m, very weak GPS refused',start(460,3000),'You are 4')
print('--- duty pressed without signal')
def phone(who,code,kind,mins,m=0,photo=True,sent='now()'):
    u=f"'{site}'" if who==g and kind=='in' else 'null'; p=f"'{who}/a/{kind}.jpg'" if photo else 'null'
    return as_(code,f"select self_punch_from_phone('{kind}',{sent}-interval '{mins} minutes',{sent},{lat+m*M},{lng},10,{p},'Gate',{u})")
clear(); ok('far away refused',phone(g,G,'in',30,900),'You are 9')
ok('without photo refused',phone(g,G,'in',30,photo=False),'face photo')
ok('17 hours old refused',phone(g,G,'in',1020),'16 hours')
ok('sent before pressed refused',as_(G,f"select self_punch_from_phone('in',now(),now()-interval '5 min',{lat},{lng},10,'{g}/a/in.jpg',null,'{site}')"),'cannot be used')
ok('phone clock 5 hours wrong changes nothing',phone(g,G,'in',90,sent="(now()+interval '5 hours')"),val='"already": false')
ok('start time = 90 minutes ago, with the note',run(f"select round(extract(epoch from now()-check_in_at)/60)||' '||check_in_place from self_attendance_punches where candidate_id='{g}'"),val='90 No signal at')
ok('sent twice stays one',phone(g,G,'in',90),val='"already": true')
ok('end 2 km away refused',phone(g,G,'out',20,2000),'log out')
ok('end saved with its own time',phone(g,G,'out',20),val='"already": false')
ok('worked 70 minutes',run(f"select round(extract(epoch from check_out_at-check_in_at)/60) from self_attendance_punches where candidate_id='{g}'"),val='70')
clear(); ok('end without a start refused',phone(g,G,'out',5),'Start duty first')
ok('field officer starts 3 hours ago, anywhere',phone(f,F,'in',180,50000),val='"already": false')
ok('his day is open with an end time',run(f"select check_out_at is null from self_attendance_punches where candidate_id='{f}'"),val='t')
ok('not signed in: refused',run("set role anon; select self_punch_from_phone('in',now(),now(),1,1,1)"),'permission denied')
clear(); ok('another person signed in: stays on the phone',as_(G,f"select self_punch_from_phone('in',now(),now(),{lat},{lng},10,'{g}/a/in.jpg',null,'{site}','{f}')"),'another person')
run(f"set session_replication_role=replica; insert into self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng,unit_id) values('{g}',(now() at time zone 'Asia/Kolkata')::date-1,now()-interval '20 hours',{lat},{lng},'{site}')")
ok("an end without its start never closes yesterday's duty",phone(g,G,'out',5),'Start duty first')
ok("yesterday's duty is still open",run(f"select check_out_at is null from self_attendance_punches where candidate_id='{g}'"),val='t')
run("update attendance_location_policies set require_selfie=true where role_key='field_officer'; delete from attendance_location_overrides where candidate_id='"+f+"'")
clear(); phone(f,F,'in',180)
pid=run(f"select id from self_attendance_punches where candidate_id='{f}'")[0]
print(run(f"begin; select set_config('app.flex_duty','on',true); update self_duty_days set closed_reason='no_answer' where punch_id='{pid}'; update self_attendance_punches set check_out_at=now()-interval '20 minutes' where id='{pid}'; commit")[1])
end=lambda photo:as_(F,f"select self_punch_from_phone('out',now()-interval '60 minutes',now(),{lat},{lng},10,{photo},'Gate',null,'{f}','{pid}')")
ok('system-closed duty: an end without photo changes nothing',end('null'),'face photo')
ok('still the system end',run(f"select round(extract(epoch from now()-check_out_at)/60) from self_attendance_punches where id='{pid}'"),val='20')
ok('the real end replaces the system end',end(f"'{f}/a/out.jpg'"),val='"already": false')
ok('60 minutes ago, with photo, part and day agree',run(f"select round(extract(epoch from now()-p.check_out_at)/60)||' '||(p.check_out_photo_path is not null)||' '||(k.end_at=p.check_out_at)||' '||coalesce(d.closed_reason,'none') from self_attendance_punches p join self_duty_parts k on k.punch_id=p.id join self_duty_days d on d.punch_id=p.id where p.id='{pid}'"),val='60 true true none')
ok('sent again stays as it is',end(f"'{f}/a/out.jpg'"),val='"already": true')
print('--- visits'); clear()
run(f"set session_replication_role=replica; insert into self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng) values('{f}',(now() at time zone 'Asia/Kolkata')::date,now()-interval '1 hour',{lat},{lng})")
vis=lambda m,acc:as_(F,f"insert into field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_in_lat,check_in_lng,check_in_accuracy) values('{f}','{site}',current_date,1,now(),{lat+m*M},{lng},{acc}) returning 'in'")
ok('officer at 660 m, good GPS refused',vis(660,10),'Check in within'); ok('officer at 640 m, good GPS',vis(640,10))
print('--- ride'); ok("another person's ride shows nothing",as_(G,"select coalesce(transport_my_ride_place((select id from driver_trips limit 1))::text,'nothing')"),val='nothing')
print(f'{n-bad}/{n} ok'); sys.exit(bool(bad))
