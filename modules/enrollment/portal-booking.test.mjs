import test from 'node:test';
import assert from 'node:assert/strict';
import {portalOwner,portalGuest} from './portal-booking.mjs';
import {agendaAction} from './agenda.mjs';
function setup(){
 const m=new Map();let seq=0,queue=Promise.resolve();const snap=path=>({id:path.split('/').at(-1),exists:m.has(path),data:()=>structuredClone(m.get(path))});
 const doc=path=>({path,id:path.split('/').at(-1),get:async()=>snap(path),collection:n=>col(path+'/'+n)});
 function col(path){const filters=[];let max=Infinity;return {doc:key=>doc(path+'/'+(key||'auto'+(++seq))),where(k,o,v){filters.push([k,o,v]);return this},orderBy(){return this},limit(n){max=n;return this},get:async()=>({docs:[...m.keys()].filter(k=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')&&filters.every(([k2,o,v])=>o==='>='?m.get(k)[k2]>=v:m.get(k)[k2]<=v)).slice(0,max).map(snap)})};}
 const db={doc,collection:col,runTransaction(fn){const run=queue.then(async()=>{const writes=[];const tx={get:async r=>{assert.equal(writes.length,0);return snap(r.path)},create:(r,v)=>writes.push(()=>{assert(!m.has(r.path));m.set(r.path,structuredClone(v))}),set:(r,v)=>writes.push(()=>m.set(r.path,structuredClone(v))),update:(r,v)=>writes.push(()=>{assert(m.has(r.path));m.set(r.path,{...m.get(r.path),...structuredClone(v)})})};const result=await fn(tx);writes.forEach(f=>f());return result;});queue=run.catch(()=>{});return run;}};
 for(const u of ['one','two']){m.set('productionProfessionalApplications/'+u,{status:'approved',email:u+'@example.test'});m.set('productionProfessionalWorkspaces/'+u,{ownerUid:u,environment:'production',clinicalEnabled:false});for(const p of ['demo1','demo2'])m.set('professionalSandbox/'+u+'/patients/'+p,{synthetic:true});}
 let date=new Date('2026-12-24T12:00:00Z');const now=()=>date,auth={getUser:async uid=>({email:uid+'@example.test',emailVerified:true})};
 const owner=(uid,b)=>portalOwner({db,uid,check:async()=>{},now},b),guest=(token,b)=>portalGuest({db,auth,now},token,b);
 return {m,db,owner,guest,setDate:x=>date=new Date(x)};
}
const range={from:'2026-12-24',to:'2027-01-20'};
const slot={action:'portal_slot_add',date:'2026-12-26',start:'09:00',end:'09:40',type:'assessment',cents:12000};
test('patient token scoped; booking creates same agenda index and finance atomically, concurrent booking conflicts, change/rebook/cancel',async()=>{
 const {m,owner,guest}=setup();const a=await owner('one',{action:'portal_invite',role:'patient',patientId:'demo1'}),b=await owner('one',{action:'portal_invite',role:'patient',patientId:'demo2'}),other=await owner('two',{action:'portal_invite',role:'patient',patientId:'demo1'});
 const s=await owner('one',slot),s2=await owner('one',{...slot,start:'10:00',end:'10:40'});
 assert.equal((await guest(other.token,{action:'portal_slots',...range})).slots.length,0);
 await assert.rejects(guest(a.token,{action:'portal_invite',role:'reception'}),/Forbidden/);
 const results=await Promise.allSettled([guest(a.token,{action:'portal_book',slotId:s.id,patientId:'demo2'}),guest(b.token,{action:'portal_book',slotId:s.id})]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const bookings=(await guest(a.token,{action:'portal_bookings',...range})).bookings;assert.equal(bookings.length,1);const booked=bookings[0];assert.equal(booked.patientId,'demo1');
 const path='professionalSandbox/one/patients/demo1/finance/portal_'+booked.id;assert.equal(m.get(path).cents,12000);
 assert.equal(m.get('professionalSandbox/one/agendaDays/2026-12-26').slots.length,1);
 await assert.rejects(guest(b.token,{action:'portal_change',id:booked.id,version:0,status:'cancelled'}),/Forbidden/);
 await assert.rejects(guest(a.token,{action:'portal_change',id:booked.id,version:0,status:'completed'}),/Forbidden/);
 await guest(a.token,{action:'portal_change',id:booked.id,version:0,status:'reschedule',slotId:s2.id});
 assert.equal(m.get('professionalSandbox/one/agendaDays/2026-12-26').slots[0].start,'10:00');
 await assert.rejects(guest(a.token,{action:'portal_change',id:booked.id,version:0,status:'cancelled'}),/version/);
 await guest(a.token,{action:'portal_change',id:booked.id,version:1,status:'cancelled'});assert.equal(m.get(path).status,'cancelled');assert.equal(m.get('professionalSandbox/one/agendaDays/2026-12-26').slots.length,0);
});
test('reception cannot access clinical operations; grant expiry/revocation; manual agenda conflict; paid booking cannot be silently cancelled',async()=>{
 const {m,owner,guest,db,setDate}=setup();const rec=await owner('one',{action:'portal_invite',role:'reception'}),s=await owner('one',slot);
 await assert.rejects(guest(rec.token,{action:'history',patientId:'demo1'}),/Forbidden/);
 m.set('professionalSandbox/one/agendaDays/2026-12-26',{slots:[{id:'legacy',start:'09:10',end:'09:30'}]});assert.equal((await guest(rec.token,{action:'portal_slots',...range})).slots.length,0);await assert.rejects(guest(rec.token,{action:'portal_book',slotId:s.id,patientId:'demo1'}),/conflict/);
 m.delete('professionalSandbox/one/agendaDays/2026-12-26');const a=await guest(rec.token,{action:'portal_book',slotId:s.id,patientId:'demo1'});
 await assert.rejects(agendaAction({db,collection:n=>db.collection('professionalSandbox/one/'+n),check:async()=>{},requirePatient:async()=>{},audit:()=>{},at:()=>'',synthetic:true},{action:'agenda_status',id:a.id,version:0,status:'cancelled'}),/portal booking/);
 const f='professionalSandbox/one/patients/demo1/finance/portal_'+a.id;m.set(f,{...m.get(f),status:'paid'});await assert.rejects(guest(rec.token,{action:'portal_change',id:a.id,version:0,status:'cancelled'}),/finance state/);
 await guest(rec.token,{action:'portal_change',id:a.id,version:0,status:'confirmed'});await guest(rec.token,{action:'portal_change',id:a.id,version:1,status:'completed'});const grants=await owner('one',{action:'portal_grants'});await owner('one',{action:'portal_revoke',id:grants.grants[0].id});await assert.rejects(guest(rec.token,{action:'portal_info'}),/Forbidden/);
 const next=await owner('one',{action:'portal_invite',role:'reception'});setDate('2027-01-02T12:00:00Z');await assert.rejects(guest(next.token,{action:'portal_info'}),/Forbidden/);
});

test('codes issued before suspension stay invalid after restoration',async()=>{
 const {m,owner,guest}=setup();
 const old=await owner('one',{action:'portal_invite',role:'reception'});
 const w=m.get('productionProfessionalWorkspaces/one');w.grantEpoch=2;
 await assert.rejects(guest(old.token,{action:'portal_info'}),/Forbidden/);
 const fresh=await owner('one',{action:'portal_invite',role:'reception'});
 await guest(fresh.token,{action:'portal_info'});
});
