import test from 'node:test';
import assert from 'node:assert/strict';
import {patientService} from './patient-records.mjs';
import {pack} from './clinical-storage.mjs';
import {randomUUID,createHmac} from 'node:crypto';
import {clinicalAI} from './clinical-ai-real.mjs';
import {realFinance,reconcileOnlinePayment,orderIndexRef,verifyWebhook} from './finance-real.mjs';
import {unpack} from './clinical-storage.mjs';

process.env.CUIDORA_CLINICAL_KEY_V1='ab'.repeat(32);
function setup(){
 const m=new Map();let n=0,queue=Promise.resolve();
 const snap=path=>({id:path.split('/').at(-1),ref:doc(path),exists:m.has(path),data:()=>structuredClone(m.get(path))});
 const doc=path=>({path,id:path.split('/').at(-1),get:async()=>snap(path),collection:x=>col(path+'/'+x)});
 const col=path=>{const filters=[];let limit=Infinity;return {doc:id=>doc(path+'/'+(id||'auto'+(++n))),where(k,o,v){filters.push([k,o,v]);return this},orderBy(){return this},limit(x){limit=x;return this},get:async()=>({docs:[...m.keys()].filter(k=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')&&filters.every(([field,op,value])=>op==='>='?m.get(k)[field]>=value:op==='<='?m.get(k)[field]<=value:m.get(k)[field]===value)).slice(0,limit).map(snap)})};};
 const db={doc,collection:col,runTransaction(fn){
  const job=queue.then(async()=>{
   const writes=[];
   const tx={get:async ref=>{assert.equal(writes.length,0,'all reads must precede writes');return ref.get()},create:(r,v)=>writes.push(()=>{assert(!m.has(r.path));m.set(r.path,structuredClone(v))}),update:(r,v)=>writes.push(()=>{assert(m.has(r.path));m.set(r.path,{...m.get(r.path),...structuredClone(v)})}),set:(r,v)=>writes.push(()=>m.set(r.path,structuredClone(v))),delete:r=>writes.push(()=>m.delete(r.path))};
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

test('specialty measurements, versioned custom protocol, immutable encrypted records, cross-clinic denial',async()=>{
 const {invoke,m}=setup(),p='p1',patient=base+'patients/'+p;
 const locked={patientId:p,kind:'assessment',modality:'therapy',specialty:'voice',fields:{observations:'Fictitious'},measurements:{mpt:12.4},session:{date:'2026-12-24'},confirmed:true,requestId:randomUUID(),version:0};
 const r=await invoke('one',{action:'record_add',...locked});assert.equal(m.get(patient+'/records/'+r.recordId).measurements,undefined);
 assert.equal((await invoke('one',{action:'detail',patientId:p})).records.find(x=>x.id===r.recordId).measurements.mpt,12.4);
 await assert.rejects(invoke('one',{action:'draft_save',...locked,measurements:{mpt:-2}}),/measurements/);
 const template={action:'protocol_publish',title:'Original observation',edition:'v1',reference:'Own template',licensed:true,operationId:randomUUID(),fields:[{key:'x',label:'Recorded length',type:'number',min:0,max:20,unit:'s',required:true},{key:'y',label:'Observed response',type:'choice',options:['a','b']}]};
 const t=await invoke('one',template);assert.deepEqual(await invoke('one',template),t);
 assert.equal((await invoke('two',{action:'protocol_list'})).templates.length,0);
 await assert.rejects(invoke('two',{action:'protocol_get',patientId:'p3',templateId:t.id}),/Forbidden/);
 const d={patientId:p,templateId:t.id,version:0,answers:{x:6,y:'a'},interpretation:'Fictitious assessment',session:{date:'2026-12-24'}};
 const saved=await invoke('one',{action:'protocol_draft',...d});assert.equal(saved.version,1);
 await assert.rejects(invoke('one',{action:'protocol_apply',...d,confirmed:true}),/version/);
 await assert.rejects(invoke('one',{action:'protocol_apply',...d,version:1,answers:{x:21},confirmed:true}),/answers/);
 const f=await invoke('one',{action:'protocol_apply',...d,version:1,confirmed:true});
 assert(!JSON.stringify(m.get(patient+'/records/'+f.id)).includes('Fictitious assessment'));
 assert.equal((await invoke('one',{action:'detail',patientId:p})).records.find(x=>x.id===f.id).fields['Interpretação profissional'],'Fictitious assessment');
 await assert.rejects(invoke('family',{action:'protocol_get',patientId:p,templateId:t.id}),/Forbidden/);
});
test('ABFW requires license, saves validated encrypted draft and appends finalized assessment',async()=>{
 const {invoke,m}=setup(),patientId='p1';
 assert.equal((await invoke('one',{action:'abfw_load',patientId})).licensed,false);
 const rows=Array.from({length:34},()=>({status:'not_produced',transcription:'',notes:'',correct:0,omission:0,substitution:0,distortion:0}));
 const form={patientId,mode:'naming',rows,position:0,analysis:{inventory:'Fictitious review'},draftVersion:0};
 await assert.rejects(invoke('one',{action:'abfw_save',...form}),/Forbidden/);
 await invoke('one',{action:'abfw_license',patientId,licensed:true,edition:'Fictitious authorized edition',reference:'Internal test'});
 assert.equal((await invoke('one',{action:'abfw_save',...form})).version,1);
 await assert.rejects(invoke('one',{action:'abfw_finalize',...form,draftVersion:1}),/confirmation/);
 const result=await invoke('one',{action:'abfw_finalize',...form,draftVersion:1,confirmed:true});
 const path=base+'patients/p1/records/'+result.id;
 assert.equal(m.get(path).kind,'abfw');assert.equal(m.get(path).rows,undefined);
 assert.equal((await invoke('one',{action:'abfw_get_record',patientId,recordId:result.id})).rows.length,34);
 await assert.rejects(invoke('two',{action:'abfw_get_record',patientId:'p3',recordId:result.id}),/Forbidden/);
});
test('manual clinical plans require approval, reject other professionals and preserve history; external AI fails closed',async()=>{
 const {invoke,m}=setup(),patientId='p1';
 const plan={patientId,kind:'monthly',period:'2027-01',summary:'Fictitious monthly plan',suggestions:['Original objective'],limitations:['Professional review'],sourceIds:[],operationId:randomUUID()};
 const d=await invoke('one',{action:'ai_real_manual',...plan});
 assert.equal((await invoke('one',{action:'ai_real_list',patientId})).plans[0].status,'pending_review');
 assert.equal([...m.keys()].filter(k=>k.startsWith(base+'patients/p1/records/')).length,0);
 await assert.rejects(invoke('two',{action:'ai_real_review',patientId:'p3',id:d.id,version:0,decision:'approve',confirmed:true,...plan}),/Forbidden/);
 await assert.rejects(invoke('one',{action:'ai_real_generate',...plan,confirmed:true,deidentified:true,sources:[]}),/AI privacy review|Invalid plan sources/);
 const approved=await invoke('one',{action:'ai_real_review',patientId,id:d.id,version:0,decision:'approve',confirmed:true,...plan,summary:'Approved fictitious plan'});
 const r=m.get(base+'patients/p1/records/'+approved.recordId);assert.equal(r.kind,'clinical_plan');assert(!JSON.stringify(r).includes('Approved fictitious plan'));
 const h=await invoke('one',{action:'detail',patientId});assert.equal(h.records[0].fields.Resumo,'Approved fictitious plan');
 await assert.rejects(invoke('one',{action:'ai_real_review',patientId,id:d.id,version:0,decision:'approve',confirmed:true,...plan}),/version/);
});
test('fiscal reconciliation is manual official-record tracking only; cross-clinic finance aggregates require grant',async()=>{
 const {invoke,m}=setup();
 const payment={action:'finance_add_real',kind:'income',patientId:'p1',cents:5000,date:slot.date,dueDate:slot.date,category:'Serviço',...op()};
 const {id}=await invoke('one',payment);
 await invoke('one',{action:'finance_settle_real',id,version:0,method:'pix',reference:'Bank proof',confirmed:true});
 const official={action:'finance_fiscal_record',id,version:1,documentType:'receita_saude',reference:'TEST-ONLY',issuedDate:'2026-12-24',status:'issued',confirmed:true};
 await invoke('one',official);assert.equal(m.get(base+'financeEntries/'+id).fiscalStatus,'issued');assert(!JSON.stringify(m.get(base+'financeEntries/'+id)).includes('TEST-ONLY'));
 assert.equal((await invoke('one',{action:'finance_fiscal_read',id})).fiscal.reference,'TEST-ONLY');
 await assert.rejects(invoke('two',{action:'finance_fiscal_read',id}),/Forbidden/);
 await assert.rejects(invoke('one',{action:'finance_report_grant',email:'two@example.test',reference:'Consent',days:5,confirmed:true}),/Forbidden/);
 m.get('productionProfessionalApplications/two').clinic.id='A';
 await invoke('one',{action:'finance_report_grant',email:'two@example.test',reference:'Test grant',days:5,confirmed:true});
 const consolidated=await invoke('two',{action:'finance_clinic_report',...range});assert.equal(consolidated.totals.receipts,5000);assert.equal(consolidated.ownerCount,2);
 await invoke('one',{action:'finance_report_revoke',recipientUid:'two'});assert.equal((await invoke('two',{action:'finance_clinic_report',...range})).totals.receipts,0);
});
test('Claude real route sends only controlled clinical descriptors and aliases, persists draft, revocation blocks provider',async()=>{
 const {invoke,m,db,now}=setup(),patientId='p1',ref=db.doc(base+'patients/'+patientId);
 const {recordId}=await invoke('one',{action:'record_add',patientId,kind:'evolution',modality:'therapy',fields:{observations:'Raw confidential synthetic patient text'},session:{date:'2026-12-24',start:'08:00',end:'08:40'},confirmed:true,requestId:randomUUID(),version:0});
 const deps={db,uid:'one',ref,now,check:async tx=>[await tx.get(db.doc('productionProfessionalApplications/one')),await tx.get(db.doc('productionProfessionalWorkspaces/one'))],permission:async tx=>unpack(ref.path,(await tx.get(ref)).data()),log:()=>{},env:{CUIDORA_AI_REAL_ENABLED:'true',CUIDORA_AI_STRUCTURED_ENABLED:'true',ANTHROPIC_API_KEY:'mock',ANTHROPIC_MODEL:'mock'}};
 let calls=0;
 const complete=async({input})=>{calls++;const parsed=JSON.parse(input);assert.equal(parsed.records[0].id,'R1');assert(!input.includes(recordId));assert(!input.includes('Raw confidential'));assert(!input.includes('p1'));return {summary:'Fictitious suggested plan',suggestions:['Review'],limitations:['Limited'],sourceIds:['R1']}};
 const b={action:'ai_real_generate',kind:'home',operationId:randomUUID(),sources:[{id:recordId,domain:'speech',observation:'assisted'}],scope:'structured_clinical_context_v1',confirmed:true};
 await assert.rejects(clinicalAI({...deps,complete},b),/Forbidden/);assert.equal(calls,0);
 await invoke('one',{action:'ai_real_authorize',patientId,active:true,confirmed:true,scope:'structured_clinical_context_v1',reference:'Synthetic consent'});
 const draft=await clinicalAI({...deps,complete},b);assert.equal(draft.status,'pending_review');assert.equal(calls,1);
 assert.equal((await clinicalAI({...deps,complete},b)).id,draft.id);assert.equal(calls,1);
 const stored=m.get(ref.path+'/clinicalPlans/'+draft.id);assert.equal(stored.summary,undefined);
 await invoke('one',{action:'ai_real_authorize',patientId,active:false,confirmed:true,reference:'Synthetic revoked'});
 await assert.rejects(clinicalAI({...deps,complete},{...b,operationId:randomUUID()}),/Forbidden/);assert.equal(calls,1);
});
test('online checkout, signed webhook, reconciliation and repeat notification use provider-verified amount only',async()=>{
 const {invoke,db,auth,now,m,owner,guest}=setup(),s=await owner('publish',slot),booking=await guest('book',{slotId:s.id,...op()}),entryId='portal_'+booking.id;
 const merchant='98765',accessToken='APP_USR-'+ 'x'.repeat(30),secret='test-secret-with-enough-length';
 const check=async tx=>[await tx.get(db.doc('productionProfessionalApplications/one')),await tx.get(db.doc('productionProfessionalWorkspaces/one'))];
 let reference,paid=false,corrupt=false;
 const orderId='ORDSYNTHETIC123';
 const send=async(url,options)=>{
  assert(url.startsWith('https://api.mercadopago.com'));assert.equal(options.headers.Authorization,'Bearer '+accessToken);
  const response=url.endsWith('/users/me')?{id:merchant,site_id:'MLB'}:{
   id:orderId,external_reference:reference,total_amount:corrupt?'1.00':'125.00',currency:'BRL',user_id:merchant,status:paid?'processed':'created',status_detail:paid?'accredited':'created',total_paid_amount:paid?'125.00':'0.00',checkout_url:'https://www.mercadopago.com.br/checkout/test',transactions:{payments:paid?[{amount:'125.00',status:'processed',status_detail:'accredited'}]:[]}
  };
  if(options.method==='POST'){const b=JSON.parse(options.body);reference=b.external_reference;response.external_reference=reference;assert.equal(b.capture_mode,'automatic_async');assert.equal(b.total_amount,'125.00');assert(!JSON.stringify(b).includes('p1'))}
  return {ok:true,json:async()=>response};
 };
 await realFinance({db,auth,claims:{uid:'one'},check,now,send},{action:'finance_provider_connect',accessToken,webhookSecret:secret,confirmed:true});
 assert.equal((await realFinance({db,auth,claims:{uid:'one'},check,now,send},{action:'finance_provider_validate'})).connected,true);
 await realFinance({db,auth,claims:{uid:'family',email:'family@example.test',email_verified:true},now,send},{action:'portal_finance_checkout',requestId:'req1',id:entryId});
 assert(m.has(orderIndexRef(db,orderId).path));
 const ts=String(Math.floor(now().getTime()/1000)),requestId='test-request',signature='ts='+ts+',v1='+createHmac('sha256',secret).update('id:'+orderId.toLowerCase()+';request-id:'+requestId+';ts:'+ts+';').digest('hex');
 assert(verifyWebhook({orderId,requestId,signature,secret,now:now().getTime()}));assert(!verifyWebhook({orderId,requestId,signature,secret:'wrong-secret-value-',now:now().getTime()}));
 await assert.rejects(reconcileOnlinePayment({db,auth,orderId,now,send,webhook:{requestId,signature:signature.replace(/.$/,'z')}}),/Forbidden/);
 paid=true;corrupt=true;await assert.rejects(reconcileOnlinePayment({db,auth,orderId,now,send}),/integrity/);assert.equal(m.get(base+'financeEntries/'+entryId).status,'pending');
 corrupt=false;await reconcileOnlinePayment({db,auth,orderId,now,send,webhook:{requestId,signature}});
 const ledger=m.get(base+'financeEntries/'+entryId);assert.equal(ledger.status,'paid');assert.equal(m.get(base+'patients/p1/finance/'+entryId).status,'paid');
 await reconcileOnlinePayment({db,auth,orderId,now,send});assert.equal(m.get(base+'financeEntries/'+entryId).version,ledger.version);
});


test('Optional bank Pix: encrypted key, owner and patient isolation, QR does not settle, disabled does not affect ledger',async()=>{
 const {invoke,m,owner,guest}=setup();
 const key='00000000-0000-4000-8000-000000000000';
 const a=await invoke('one',{action:'finance_pix_save',keyType:'evp',key,name:'TESTE QR',city:'VITORIA',confirmed:true});
 assert(a.ok);const stored=m.get(base+'financeConfig/pix');assert(!JSON.stringify(stored).includes(key));assert.equal((await invoke('two',{action:'finance_pix_status'})).active,false);
 assert.equal((await invoke('one',{action:'finance_pix_status'})).masked,'••••0000');
 const entry=await invoke('one',{action:'finance_add_real',kind:'income',patientId:'p1',category:'Test',cents:12345,date:'2026-12-24',dueDate:'2026-12-24',...op()});
 const r=await invoke('one',{action:'finance_pix_payload',id:entry.id});assert.match(r.payload,/br\.gov\.bcb\.pix/);assert.match(r.payload,/5406123\.45/);assert.match(r.qr,/^data:image\/svg\+xml;base64,/);
 assert.equal((await invoke('one',{action:'finance_list_real',...range})).items[0].status,'pending');
 await assert.rejects(invoke('two',{action:'finance_pix_payload',id:entry.id}),/Forbidden/);
 await assert.rejects(invoke('other',{action:'portal_finance_pix_payload',requestId:'req2',id:entry.id}),/Forbidden/);
 await assert.rejects(invoke('family',{action:'finance_pix_status'}),/Forbidden/);
 await invoke('one',{action:'finance_pix_disable',confirmed:true});
 assert.equal((await invoke('one',{action:'finance_list_real',...range})).payments.pix,false);
 await assert.rejects(invoke('one',{action:'finance_pix_payload',id:entry.id}),/Invalid Pix/);
 assert.equal((await invoke('one',{action:'finance_list_real',...range})).items[0].status,'pending');
});

test('ABFW independent real API modes store and reload encrypted samples and all 118 vocabulary slots',async()=>{
 const {invoke,m}=setup(),patientId='p1';
 const call=(action,b={})=>invoke('one',{action,patientId,...b});
 await call('abfw_license',{edition:'Test edition',reference:'Isolated fixture',licensed:true});
 const jpeg=Buffer.concat([Buffer.from([255,216]),Buffer.alloc(128,7),Buffer.from([255,217])]).toString('base64');
 for(let i=0;i<118;i+=8)await call('abfw_images_batch',{mode:'vocabulary',licensed:true,images:Array.from({length:Math.min(8,118-i)},(_,j)=>({index:i+j,jpeg}))});
 assert.equal((await call('abfw_images_status')).counts.vocabulary,118);
 assert.equal((await call('abfw_image_get',{mode:'vocabulary',index:117})).jpeg,jpeg);
 await assert.rejects(call('abfw_image_get',{mode:'fluency',index:0}),/Invalid ABFW/);
 const baseSample={duration:120,context:'Test sample',transcription:'',interpretation:'Reviewed fixture',manualChecked:true};
 const modes=[['pragmatics',{...baseSample,childActs:12,partnerActs:8,channels:{verbal:10,vocal:2,gestural:4},functions:[{label:'Fixture',count:12}]},'actsPerMinute',6],['fluency',{...baseSample,words:100,syllables:200,commonTotal:5,stutteringTotal:3,disfluencies:[{kind:'common',label:'Fixture A',count:5},{kind:'stuttering',label:'Fixture B',count:3}]},'discontinuity',4]];
 for(const [mode,row,k,n] of modes){
  const form={mode,rows:[row],position:0,analysis:{},draftVersion:0};
  assert.equal((await call('abfw_save',form)).version,1);
  assert.deepEqual((await call('abfw_load')).forms[mode].rows,[row]);
  const result=await call('abfw_finalize',{...form,draftVersion:1,confirmed:true});
  assert.equal(result.summary[k],n);
  assert.equal(m.get(base+'patients/p1/records/'+result.id).rows,undefined);
  assert.deepEqual((await call('abfw_get_record',{recordId:result.id})).rows,[row]);
  await assert.rejects(invoke('two',{action:'abfw_get_record',patientId:'p3',recordId:result.id}),/Forbidden/);
 }
 assert.equal((await call('abfw_load')).forms.pragmatics.status,'finalized');
 assert.equal((await call('abfw_load')).forms.fluency.status,'finalized');
});
