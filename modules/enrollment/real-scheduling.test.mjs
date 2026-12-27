import test from 'node:test';
import assert from 'node:assert/strict';
import {patientService} from './patient-records.mjs';
import {pack} from './clinical-storage.mjs';
import {randomUUID} from 'node:crypto';

process.env.CUIDORA_CLINICAL_KEY_V1='ab'.repeat(32);
function setup(){
 const m=new Map();let n=0,queue=Promise.resolve();
 const snap=path=>({id:path.split('/').at(-1),ref:doc(path),exists:m.has(path),data:()=>structuredClone(m.get(path))});
 const doc=path=>({path,id:path.split('/').at(-1),get:async()=>snap(path),collection:x=>col(path+'/'+x)});
 const col=path=>{const filters=[];let limit=Infinity;return {doc:id=>doc(path+'/'+(id||'auto'+(++n))),where(k,o,v){filters.push([k,o,v]);return this},orderBy(){return this},limit(x){limit=x;return this},get:async()=>({docs:[...m.keys()].filter(k=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')&&filters.every(([field,op,value])=>op==='>='?m.get(k)[field]>=value:op==='<='?m.get(k)[field]<=value:m.get(k)[field]===value)).slice(0,limit).map(snap)})};};
 const db={doc,collection:col,runTransaction(fn){
  const job=queue.then(async()=>{
   const writes=[];
   const tx={get:async ref=>{assert.equal(writes.length,0,'all reads must precede writes');return ref.get()},create:(r,v)=>writes.push(()=>{assert(!m.has(r.path));m.set(r.path,structuredClone(v))}),update:(r,v)=>writes.push(()=>{assert(m.has(r.path));m.set(r.path,{...m.get(r.path),...structuredClone(v)})}),set:(r,v)=>writes.push(()=>m.set(r.path,structuredClone(v)))};
   const result=await fn(tx);writes.forEach(f=>f());return result;
  });queue=job.catch(()=>{});return job;
 }};
 let date=new Date('2026-12-24T12:00:00Z');
 const users=new Map();
 for(const u of ['one','two','family','other','stranger','desk','desknew','expired']){
  users.set(u,{uid:u,email:u+'@example.test',emailVerified:true,...(u==='desknew'?{multiFactor:{enrolledFactors:[{factorId:'totp'}]}}:{})});
 }
 const auth={getUser:async uid=>users.get(uid),getUserByEmail:async mail=>[...users.values()].find(u=>u.email===mail),verifyIdToken:async uid=>({uid,email:uid+'@example.test',email_verified:uid!=='expired',firebase:['one','two','desk','desknew'].includes(uid)?{sign_in_second_factor:'totp'}:{}})};
 for(const [u,clinic,role] of [['one','A','professional'],['two','B','professional'],['desk','A','reception']]){
  m.set('productionProfessionalApplications/'+u,{uid:u,status:'approved',environment:'production',clinic:{id:clinic,role},email:u+'@example.test'});
  m.set('productionProfessionalWorkspaces/'+u,{ownerUid:u,environment:'production',clinicalEnabled:true,grantEpoch:1});
 }
 function link(uid,p,request,owner='one',clinic='A'){
  const base='clinicalWorkspaces/'+owner,admission=base+'/admissions/'+request,record=base+'/patients/'+p;
  m.set('portalRegistrations/'+uid+'/requests/'+request,{owner,patient:p,clinic,epoch:1,status:'linked',at:'2026-12-24'});
  m.set(admission,{account:uid,patient:p,clinic,epoch:1,status:'linked',...pack(admission,{mail:uid+'@example.test'})});
  m.set(record,{ownerUid:owner,clinicId:clinic,status:'active',version:0,createdAt:'2026-12-24',...pack(record,{name:'Fictício '+p,birthDate:'1990-01-01',email:uid+'@example.test'})});
 }
 link('family','p1','req1');link('other','p2','req2');link('family','p3','req3','two','B');
 const invoke=patientService({auth,db,enabled:true,now:()=>date});
 const owner=(action,params={},uid='one')=>invoke(uid,{action:'real_portal_'+action,...params});
 const guest=(action,params={},uid='family',requestId='req1')=>invoke(uid,{action:'real_booking_'+action,requestId,...params});
 const gate=(params,flags)=>patientService({db,auth,now:()=>date,...flags})('family',params);
 return {m,db,auth,owner,guest,invoke,gate,users,now:()=>date,setDate:d=>date=new Date(d)};
}
const slot={date:'2026-12-26',start:'09:00',end:'09:40',type:'assessment',cents:12500};
const range={from:'2026-12-24',to:'2027-01-15'};
const op=()=>({operationId:randomUUID()});
const base='clinicalWorkspaces/one/';
test('real link returns only own identity; other clinic and synthetic are not visible; stranger cannot book',async()=>{
 const {owner,guest,invoke,m}=setup();
 const mine=await owner('publish',slot),other=await owner('publish',slot,'two');
 m.set(base+'realBookingSlots/demo',{...slot,ownerUid:'one',clinicId:'A',epoch:1,synthetic:true,status:'open'});
 assert.deepEqual((await guest('slots',range)).slots.map(x=>x.id),[mine.id]);
 assert.deepEqual((await guest('slots',range,'family','req3')).slots.map(x=>x.id),[other.id]);
 const linked=await invoke('family',{action:'my_requests'});assert.equal(linked.requests.length,2);assert.equal(linked.requests[0].status,'linked');
 await assert.rejects(guest('access',{},'stranger'),/Forbidden/);
 await assert.rejects(guest('book',{slotId:other.id,...op()}),/slot/);
 await assert.rejects(invoke('family',{action:'real_portal_publish',...slot}),/Forbidden/);
 await assert.rejects(invoke('desk',{action:'real_portal_publish',...slot}),/Forbidden/);
 await assert.rejects(invoke('family',{action:'detail',ownerUid:'one',patientId:'p1'}),/Forbidden/);
});
test('concurrent reservation, server priced ledger, manual agenda, idempotency, and patient privacy',async()=>{
 const {owner,guest,invoke,m}=setup(),s=await owner('publish',slot);
 const first={slotId:s.id,patientId:'p2',ownerUid:'two',cents:1,...op()};
 const [a,b]=await Promise.allSettled([guest('book',first),guest('book',{slotId:s.id,...op()},'other','req2')]);
 assert.equal(a.status,'fulfilled');assert.equal(b.status,'rejected');
 const id=a.value.id,ref=base+'agenda/'+id;
 assert.equal(m.get(ref).patientId,'p1');assert.equal(m.get(ref).cents,slot.cents);assert.equal(m.get(ref).clinicId,'A');
 assert.equal(m.get(base+'patients/p1/finance/portal_'+id).status,'pending');
 assert.equal(m.get(base+'agendaDays/'+slot.date).slots.length,1);
 assert.deepEqual(await guest('book',first),a.value);
 await assert.rejects(guest('book',{...first,slotId:'different'}),/Invalid request/);
 const publicBooking=(await guest('list',range)).bookings[0];
 assert(!('patientId'in publicBooking));assert(!('ownerUid'in publicBooking));
 assert.equal((await guest('list',range,'other','req2')).bookings.length,0);
 assert.equal((await owner('list',range)).bookings[0].patientId,'p1');
 const agenda=await invoke('one',{action:'agenda_list',...range});
 assert.equal(agenda.appointments[0].portalBooking,true);
 await assert.rejects(invoke('one',{action:'schedule',patientId:'p2',...slot}),/conflict/);
 await assert.rejects(invoke('one',{action:'agenda_status',id,version:0,status:'cancelled'}),/portal booking/);
 assert([...m.values()].some(x=>x.action==='real_portal_booking_created'&&x.actorUid==='family'));
});
test('manual agenda blocks portal; owner can close/reopen a published slot',async()=>{
 const {owner,guest,invoke}=setup(),s=await owner('publish',slot);
 await invoke('one',{action:'schedule',patientId:'p2',...slot});
 assert.equal((await guest('slots',range)).slots.length,0);
 assert.equal((await owner('slots',range)).slots[0].available,false);
 await assert.rejects(guest('book',{slotId:s.id,...op()}),/conflict/);
 await owner('close',{id:s.id});assert.equal((await owner('slots',range)).slots.length,0);
 await assert.rejects(owner('publish',slot),/conflict/);
});
test('confirm, reschedule and cancel atomically, version checks and paid booking protection',async()=>{
 const {owner,guest,m}=setup(),s=await owner('publish',slot),s2=await owner('publish',{...slot,start:'10:00',end:'10:40',cents:15000});
 const {id}=await guest('book',{slotId:s.id,...op()}),f=base+'patients/p1/finance/portal_'+id;
 await assert.rejects(guest('change',{id,version:0,status:'cancelled',...op()},'other','req2'),/Forbidden/);
 await assert.rejects(guest('change',{id,version:0,status:'completed',...op()}),/Forbidden/);
 await guest('change',{id,version:0,status:'confirmed',...op()});
 await assert.rejects(owner('change',{id,version:0,status:'cancelled',...op()}),/version/);
 const move={id,version:1,status:'reschedule',slotId:s2.id,...op()};
 const moved=await guest('change',move);assert.deepEqual(await guest('change',move),moved);
 assert.equal(m.get(f).cents,15000);assert.equal(m.get(base+'agendaDays/'+slot.date).slots[0].start,'10:00');
 m.set(f,{...m.get(f),status:'paid'});
 await assert.rejects(guest('change',{id,version:2,status:'cancelled',...op()}),/finance state/);
 m.set(f,{...m.get(f),status:'pending'});
 await guest('change',{id,version:2,status:'cancelled',...op()});
 assert.equal(m.get(f).status,'cancelled');assert.equal(m.get(base+'agendaDays/'+slot.date).slots.length,0);
 assert.equal((await guest('list',range)).bookings[0].status,'cancelled');
});
test('owner completion only after start of session; patient cannot update completed sessions',async()=>{
 const {owner,guest,setDate}=setup(),s=await owner('publish',slot),{id}=await guest('book',{slotId:s.id,...op()});
 await assert.rejects(owner('change',{id,version:0,status:'completed',...op()}),/agenda status/);
 setDate('2026-12-26T15:00:00Z');
 await owner('change',{id,version:0,status:'completed',...op()});
 assert.equal((await guest('list',range)).bookings[0].status,'completed');
 await assert.rejects(guest('change',{id,version:1,status:'cancelled',...op()}),/agenda status/);
});
test('revocation, clinic changes and auth disable fail closed between reads and writes',async()=>{
 const {owner,guest,m,users}=setup(),s=await owner('publish',slot);
 const doc=m.get(base+'admissions/req1');
 doc.status='cancelled';await assert.rejects(guest('book',{slotId:s.id,...op()}),/Forbidden/);
 doc.status='linked';users.get('one').disabled=true;await assert.rejects(guest('access'),/Forbidden/);
 users.get('one').disabled=false;
 const ws=m.get('productionProfessionalWorkspaces/one');ws.grantEpoch=2;
 await assert.rejects(guest('access'),/Forbidden/);
 assert.equal((await owner('slots',range)).slots.length,0);
 ws.grantEpoch=1;
 m.get('productionProfessionalApplications/one').clinic={id:'B',role:'professional'};
 await assert.rejects(guest('access'),/Forbidden/);
 assert.equal((await owner('slots',range)).slots.length,0);
 assert.equal([...m.keys()].filter(k=>k.startsWith(base+'agenda/')).length,0);
});
test('real actions are never permitted in demo or locked mode',async()=>{
 const {gate}=setup();
 for(const action of ['real_booking_access','real_booking_slots','real_portal_publish']){
  await assert.rejects(gate({action,requestId:'req1'},{}),/Clinical locked/);
  await assert.rejects(gate({action,requestId:'req1'},{sandbox:true}),/Forbidden/);
 }
});

test('independent MFA reception grant, limited access and revocation',async()=>{
 const {invoke,m,owner}=setup();const grant=await invoke('one',{action:'reception_grant',email:'desknew@example.test',days:30,confirmed:true});assert(grant.ok);
 const desk=(action,body={})=>invoke('desknew',{action:'reception_'+action,professionalUid:'one',...body});
 assert.equal((await desk('access')).grants.length,1);
 assert.deepEqual((await desk('patients')).patients.map(p=>p.id),['p1','p2']);
 await assert.rejects(desk('patients',{professionalUid:'two'}),/Forbidden/);
 await assert.rejects(invoke('desknew',{action:'detail',ownerUid:'one',patientId:'p1'}),/Forbidden/);
 await assert.rejects(invoke('desknew',{action:'finance_list_real',...range}),/Forbidden/);
 const s=await owner('publish',slot);
 const booked=await desk('portal_book',{slotId:s.id,patientId:'p1',...op()});assert(booked.id);
 assert([...m.values()].some(x=>x.actorRole==='reception'&&x.action==='real_portal_booking_created'));
 await invoke('one',{action:'reception_revoke',uid:'desknew'});
 await assert.rejects(desk('patients'),/Forbidden/);
});
test('finance mirrors amounts and receipts, restricts to linked patient, separates clinics and blocks replays',async()=>{
 const {invoke,owner,guest,m}=setup();const s=await owner('publish',slot),b=await guest('book',{slotId:s.id,...op()});
 const f='portal_'+b.id;
 const list=await invoke('one',{action:'finance_list_real',...range});assert.equal(list.totals.receivable,12500);
 assert.equal((await invoke('other',{action:'portal_finance_list',requestId:'req2',...range})).items.length,0);
 await assert.rejects(invoke('other',{action:'portal_finance_receipt',requestId:'req2',id:f}),/Forbidden/);
 await invoke('one',{action:'finance_settle_real',id:f,version:0,method:'pix',reference:'confirmed bank entry',confirmed:true});
 assert.equal(m.get(base+'patients/p1/finance/'+f).status,'paid');
 assert.equal((await invoke('family',{action:'portal_finance_receipt',requestId:'req1',id:f})).receipt.cents,12500);
 assert.equal((await invoke('two',{action:'finance_list_real',...range})).items.length,0);
 const expense={action:'finance_add_real',kind:'expense',cents:2400,date:slot.date,dueDate:slot.date,category:'Material',...op()};
 const first=await invoke('one',expense);assert.deepEqual(await invoke('one',expense),first);
 await assert.rejects(invoke('one',{...expense,cents:123}),/Invalid request/);
 assert.equal((await invoke('one',{action:'finance_list_real',...range})).totals.payable,2400);
});
test('portal documents explicitly scoped to authorized link and revoked, notice opt-in and encrypted recovery scoped',async()=>{
 const {invoke,m,owner,guest}=setup();const r=await invoke('one',{action:'document_publish',patientId:'p1',requestId:'req1',title:'Orientação fictícia',body:'Exercício de teste',category:'activity',confirmed:true});
 assert(!JSON.stringify(m.get(base+'patients/p1/portalDocuments/'+r.id)).includes('Exercício de teste'));
 assert.equal((await invoke('family',{action:'portal_documents',requestId:'req1'})).documents.length,1);
 assert.equal((await invoke('other',{action:'portal_documents',requestId:'req2'})).documents.length,0);
 await assert.rejects(invoke('one',{action:'document_publish',patientId:'p1',requestId:'req2',title:'A',body:'B',category:'activity',confirmed:true}),/Forbidden/);
 await invoke('one',{action:'document_revoke',patientId:'p1',id:r.id});
 assert.equal((await invoke('family',{action:'portal_documents',requestId:'req1'})).documents.length,0);
 await invoke('family',{action:'portal_notice_update',requestId:'req1',email:true,whatsapp:false});assert.equal((await invoke('family',{action:'portal_notice_settings',requestId:'req1'})).email,true);
 await assert.rejects(invoke('family',{action:'portal_notice_update',requestId:'req1',email:true,whatsapp:true}),/Invalid contact/);
 const s=await owner('publish',slot);await guest('book',{slotId:s.id,...op()});assert([...m.keys()].some(k=>k.startsWith('clinicalNoticeOutbox/')));
 const k=await invoke('one',{action:'recovery_key'}),k2=await invoke('two',{action:'recovery_key'});assert.notEqual(k.key,k2.key);await assert.rejects(invoke('family',{action:'recovery_key'}),/Forbidden/);
});
