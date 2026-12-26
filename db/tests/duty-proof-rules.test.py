"""Duty proof rules: tries to cheat every rule as guard, field officer and office staff.
LOCAL throw-away copy only (it clears today's duty rows): PSQL="psql wrapper" python3 duty-proof-rules.test.py <db>"""
import os,subprocess,json,sys
PSQL=os.environ["PSQL"]
DB=sys.argv[1]
def run(sql):
    r=subprocess.run([PSQL,'-d',DB,'-At','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
    return r.stdout.strip().split('\n')[-1], (r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.stderr.strip() else '')
def uid(code): return run(f"select u.id from candidates c join auth.users u on u.email='phone-'||c.mobile||'@radiantguard.local' where c.employee_code='{code}' limit 1")[0]
def cid(code): return run(f"select id from candidates where employee_code='{code}'")[0]
def as_(code,sql):
    cl=json.dumps(dict(sub=uid(code),role='authenticated',email=''))
    return run(f"begin; select set_config('request.jwt.claims',$j${cl}$j$,true) is null; set local role authenticated; {sql}; commit;")
bad=0;n=0
def ok(name,r,err=None,val=None):
    global bad,n; n+=1
    good=(err.lower() in r[1].lower() and r[1]!='') if err else (r[1]=='' and (val is None or val in r[0]))
    bad+=not good; print('ok  ' if good else 'BAD ',name,'|',(r[1] or r[0])[:150])
G,F,O,L,H=[ '91001','90001','90018','90011','90012']; g,f,o,l,h=map(cid,(G,F,O,L,H))
print(run("set session_replication_role=replica; delete from presence_checks; delete from field_visits where visit_date>=current_date-1; delete from self_attendance_punches where punch_date>=current_date-1; delete from attendance_office_networks; delete from storage.objects where bucket_id in ('attendance-selfies','field-visit-proofs'); update units set geofence_radius_m=null; update candidates set role_key='guard' where employee_code='91003'"))
site,lat,lng=run(f"select u.id,u.latitude,u.longitude from candidates c join units u on u.id=c.unit_id where c.id='{g}'")[0].split('|'); lat,lng=float(lat),float(lng)
ho=run(f"select unit_id from candidates where id='{o}'")[0]
run(f"update units set latitude=18.5,longitude=73.8 where id='{ho}'")
def photo(b,p): run(f"insert into storage.objects(bucket_id,name) values('{b}','{p}') on conflict do nothing")
photo('attendance-selfies',f'{g}/a/in.jpg');photo('attendance-selfies',f'{g}/a/out.jpg');photo('attendance-selfies',f'{f}/a/in.jpg');photo('attendance-selfies',f'{f}/a/out.jpg')
def start(c,la,ln,ph=None,extra='',u=None):
    cols="candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng,check_in_accuracy,check_in_photo_path"+(",unit_id" if u else "")
    return f"insert into self_attendance_punches({cols}) values('{c}','2026-12-01','2026-12-01 03:00+00',{la},{ln},10,{repr(ph) if ph else 'null'}{','+repr(u) if u else ''}) on conflict(candidate_id,punch_date) do update set check_in_at=excluded.check_in_at,check_in_lat=excluded.check_in_lat returning punch_date||' '||(now()-check_in_at<interval '1 min')"
today=run("select (now() at time zone 'Asia/Kolkata')::date")[0]
print('--- GUARD')
ok('start without photo refused',as_(G,start(g,lat,lng,None,u=site)),'face photo is required')
ok('photo of another person refused',as_(G,start(g,lat,lng,f'{f}/a/in.jpg',u=site)),'face photo is required')
ok('photo that was never uploaded refused',as_(G,start(g,lat,lng,f'{g}/a/fake.jpg',u=site)),'face photo is required')
ok('400 m away refused at 300 m',as_(G,start(g,lat+0.0036,lng,f'{g}/a/in.jpg',u=site)),'You are 4')
ok('HR cannot change site distance',as_(H,f"select site_location_save('{site}',{lat},{lng},500)"),'permission')
ok('super admin sets this site to 500 m',as_('90010',f"select site_location_save('{site}',{lat},{lng},500)"))
ok('radius 10 m refused',as_('90010',f"select site_location_save('{site}',{lat},{lng},10)"),'25 to 5000')
run("update presence_check_settings set min_gap_minutes=10 where unit_id is null")
ok('400 m accepted at 500 m; phone clock/date ignored',as_(G,start(g,lat+0.0036,lng,f'{g}/a/in.jpg',u=site)),val=today+' true')
ok('3 random checks planned',run(f"select count(*) from presence_checks where candidate_id='{g}' and status='scheduled'"),val='3')
ok('times spread, inside the shift',run(f"select string_agg(round(extract(epoch from due_at-now())/60)::text,',' order by due_at) from presence_checks where candidate_id='{g}'"))
ok('guard cannot see the coming times',as_(G,"select count(*) from presence_checks"),val='0')
as_(G,f"update self_attendance_punches set check_in_at=now()-interval '9 hours',check_in_photo_path='x',check_in_lat=1 where candidate_id='{g}' and punch_date='{today}'")
ok('guard cannot rewrite the start time/photo/place',run(f"select now()-check_in_at<interval '2 min' and check_in_photo_path='{g}/a/in.jpg' and check_in_lat>10 from self_attendance_punches where candidate_id='{g}' and punch_date='{today}'"),val='t')
run(f"update presence_checks set due_at=now()-interval '1 min' where candidate_id='{g}' and seq in(1,2)"); ok('bell rings',run("select presence_checks_tick()"),val='"sent": 2')
k=run(f"select string_agg(id::text,',' order by seq) from presence_checks where candidate_id='{g}' and status='pending'")[0].split(',')
ok('check without photo refused',as_(G,f"select presence_check_respond('{k[0]}',{lat},{lng},10,null,null)"),'selfie is required')
ok('check at site passes',as_(G,f"select presence_check_respond('{k[0]}',{lat},{lng},10,'{g}/a/in.jpg','Gate')"),val='passed')
ok('check 2 km away flagged',as_(G,f"select presence_check_respond('{k[1]}',{lat+.02},{lng},10,'{g}/a/in.jpg','Away')"),val='outside')
ok('supervisors told',run("select count(*)>0 from notifications where created_at>now()-interval '1 min' and type ~ 'presence'"),val='t')
out=lambda c,la,ph:f"update self_attendance_punches set check_out_at='2026-12-31',check_out_lat={la},check_out_lng={lng},check_out_accuracy=10,check_out_photo_path={repr(ph) if ph else 'null'} where candidate_id='{c}' and punch_date='{today}' returning now()-check_out_at<interval '1 min'"
ok('end without photo refused',as_(G,out(g,lat,None)),'face photo is required to end')
ok('end 2 km away refused',as_(G,out(g,lat+.02,f'{g}/a/out.jpg')),'log out')
ok('end at site works, server time',as_(G,out(g,lat,f'{g}/a/out.jpg')),val='t')
ok('remaining checks dropped after end',run(f"select count(*) from presence_checks where candidate_id='{g}' and status='scheduled'"),val='0')
ok('whole day in one preview',as_('90010',f"select string_agg(x->>'kind'||':'||coalesce(x->>'distance_m','-')||'/'||(x->>'radius_m'),' ') from jsonb_array_elements(day_proofs('{g}','{today}')->'items') x"),val='check')
ok('another guard cannot open it',as_('91002',f"select day_proofs('{g}','{today}')"),'cannot view')
print('--- BLANK ROLE = GUARD'); run("update candidates set role_key='' where employee_code='91003'"); 
ok('photo and mapped site needed',run(f"select mode||' '||require_selfie from attendance_location_rule_for('{cid('91003')}')"),val='assigned_unit true')
print('--- FIELD OFFICER')
vis=lambda la,u=site:f"insert into field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_in_lat,check_in_lng,check_in_accuracy) values('{f}','{u}','2026-12-01',1,'2026-12-01',{la},{lng},10) returning visit_date::text||'|'||id"
ok('visit before duty refused',as_(F,vis(lat)),'Start duty first')
ok('start duty from anywhere (700 km)',as_(F,start(f,lat+6,lng,f'{f}/a/in.jpg')),val=today)
ok('starting there did not move any site',run(f"select latitude={lat} from units where id='{site}'"),val='t')
ok('field officer gets no random checks',run(f"select count(*) from presence_checks where candidate_id='{f}'"),val='0')
ok('check in 5 km from client refused',as_(F,vis(lat+.05)),'Check in within')
v=as_(F,vis(lat)); ok('check in at client works',v,val=today); vid=v[0].split('|')[-1]
ok('second visit while one is open refused',as_(F,vis(lat)),'open client visit')
ok('end duty with open visit refused',as_(F,out(f,lat,f'{f}/a/out.jpg')),'open client visit')
photo('field-visit-proofs',f'{f}/{vid}/client.jpg')
fin=lambda la,ph,rt=5,nt='Met manager':f"update field_visits set check_out_at='2026-12-01',check_out_lat={la},check_out_lng={lng},check_out_accuracy=10,customer_rating={rt},visit_notes='{nt}',client_photo_url={repr(ph) if ph else 'null'} where id='{vid}' returning now()-check_out_at<interval '1 min'"
ok('finish without photo refused',as_(F,fin(lat,None)),'photo at the site')
ok('finish without rating refused',as_(F,fin(lat,f'{f}/{vid}/client.jpg','null')),'rating')
ok('finish from 3 km away refused',as_(F,fin(lat+.03,f'{f}/{vid}/client.jpg')),'Finish the visit within')
ok('finish at the client works',as_(F,fin(lat,f'{f}/{vid}/client.jpg')),val='t')
as_(F,f"update field_visits set customer_rating=1,client_photo_url='x' where id='{vid}'"); ok('finished visit cannot be changed',run(f"select customer_rating from field_visits where id='{vid}'"),val='5')
ok('finished visit cannot be deleted',as_(F,f"delete from field_visits where id='{vid}'"),'cannot be deleted')
run('alter table storage.objects enable row level security'); r=as_(F,f"with d as (delete from storage.objects where bucket_id='field-visit-proofs' and name like '{f}/%' returning 1) select count(*) from d"); ok('sent photo cannot be deleted',(r[0] if not r[1] else '0',''),val='0')
ok('field officer opens a guard of an own site',as_(F,f"select day_proofs('{cid('91016')}','{today}')"),val='items')
ok('move on: next client check-in works',as_(F,vis(lat)),val=today)
print('--- OFFICE')
ok('operations manager far from office refused',as_(O,start(o,20,75)),'from')
ok('operations manager at office, no photo needed',as_(O,start(o,18.5,73.8)),val=today)
ok('leadership from anywhere, no photo',as_(L,start(l,28,77)),val=today)
ok('super admin from anywhere',as_('90010',start(cid('90010'),12,77)),val=today)
ok('HR far away refused',as_(H,start(h,20,75)),'from')
ok('site list',as_('90010',"select site_locations_list('','missing',0)->'counts'"))
ok('guard cannot open site list',as_(G,"select site_locations_list()"),'access')
print(n,'checks,',bad,'bad'); sys.exit(bool(bad))
