// Use only the disposable demo emulators. No access to an actual Firebase project.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc,deleteDoc,collection,getDocs} from 'firebase/firestore';
import {patientService} from '../modules/enrollment/patient-records.mjs';
const projectId='demo-cuidora';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099'||process.env.VERCEL_ENV==='production')throw Error('This check requires both local disposable emulators.');
process.env.CUIDORA_CLINICAL_KEY_V1='ab'.repeat(32);
const app=initializeApp({projectId},'real-booking-integration'),db=getFirestore(app),auth=getAuth(app);
const lab=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8080,rules:await readFile(new URL('../firestore.rules',import.meta.url),'utf8')}});
try{
 const password='Ficticio-'+randomUUID(),accounts={};
 for(const uid of ['ownerA','ownerB','patientA','patientB','intruder']){
  const email=uid.toLowerCase()+'@example.test';
  await auth.createUser({uid,email,password,emailVerified:true});
  const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  assert(response.ok,'emulator sign-in');accounts[uid]=(await response.json()).idToken;
 }
 for(const [uid,clinic] of [['ownerA','clinicA'],['ownerB','clinicB']]){
  await db.doc('productionProfessionalApplications/'+uid).set({uid,environment:'production',status:'approved',email:uid.toLowerCase()+'@example.test',displayName:'Profissional fictício',clinic:{id:clinic,role:'professional'}});
  await db.doc('productionProfessionalWorkspaces/'+uid).set({ownerUid:uid,environment:'production',clinicalEnabled:true,grantEpoch:1});
 }
 // Auth emulator IDs are really verified by Admin SDK. Only the owner MFA factor is
 // simulated in this harness; actual MFA enrollment is a separate production gate.
 const testAuth={getUser:uid=>auth.getUser(uid),verifyIdToken:async(token,revoked)=>{const c=await auth.verifyIdToken(token,revoked);if(['ownerA','ownerB'].includes(c.uid))c.firebase.sign_in_second_factor='totp';return c;}};
 const now=()=>new Date('2026-12-24T12:00:00Z');
 const run=patientService({auth:testAuth,db,enabled:true,now});
 const call=(uid,action,body={})=>run(accounts[uid],{action,...body});
 await assert.rejects(run('invalid-token',{action:'my_requests'}),/Unauthorized/);
 const noMfa=patientService({auth,db,enabled:true,now});
 await assert.rejects(noMfa(accounts.ownerA,{action:'list'}),/Forbidden/);
 async function link(owner,patient){
  const email=patient.toLowerCase()+'@example.test',invite=await call(owner,'intake_invite',{email});
  await call(patient,'submit_intake',{code:invite.code,name:'Paciente fictício '+patient,birthDate:'1990-01-01',email,confirmed:true});
  const pending=(await call(owner,'intake_list')).items.find(x=>x.status==='pending'&&x.mail===email);
  assert(pending);
  const result=await call(owner,'intake_approve',{id:pending.id,confirmed:true});
  const link=(await call(patient,'my_requests')).requests.find(x=>x.status==='linked');
  assert.equal(link.id,pending.id);return {requestId:link.id,patientId:result.id};
 }
 const a=await link('ownerA','patientA'),b=await link('ownerA','patientB');
 const slot={date:'2026-12-26',start:'09:00',end:'09:40',type:'therapy',cents:10000};
 const first=await call('ownerA','real_portal_publish',slot);
 const other=await call('ownerB','real_portal_publish',slot);
 const range={from:'2026-12-24',to:'2027-01-10'};
 const op=()=>({operationId:randomUUID()});
 const visible=await call('patientA','real_booking_slots',{...range,requestId:a.requestId});
 assert.deepEqual(visible.slots.map(s=>s.id),[first.id]); // Slot identifiers may match across owners; scope cannot.
 assert.equal((await call('ownerB','real_portal_slots',range)).slots[0].id,other.id);
 await assert.rejects(call('intruder','real_booking_list',{...range,requestId:a.requestId}),/Forbidden/);
 const [one,two]=await Promise.allSettled([
  call('patientA','real_booking_book',{requestId:a.requestId,slotId:first.id,...op()}),
  call('patientB','real_booking_book',{requestId:b.requestId,slotId:first.id,...op()})
 ]);
 assert.equal([one,two].filter(x=>x.status==='fulfilled').length,1,'atomic contention');
 const win=one.status==='fulfilled'?{result:one.value,uid:'patientA',...a}:{result:two.value,uid:'patientB',...b};
 const loser=one.status==='fulfilled'?{uid:'patientB',...b}:{uid:'patientA',...a};
 const id=win.result.id,base='clinicalWorkspaces/ownerA';
 assert.equal((await db.doc(base+'/agenda/'+id).get()).data().patientId,win.patientId);
 assert.equal((await db.doc(base+'/patients/'+win.patientId+'/finance/portal_'+id).get()).data().status,'pending');
 assert.equal((await call('ownerA','agenda_list',range)).appointments[0].id,id);
 assert.equal((await call('ownerB','agenda_list',range)).appointments.length,0);
 assert.equal((await call(loser.uid,'real_booking_list',{...range,requestId:loser.requestId})).bookings.length,0);
 await call(win.uid,'real_booking_change',{id,requestId:win.requestId,version:0,status:'cancelled',...op()});
 assert.equal((await db.doc(base+'/agendaDays/'+slot.date).get()).data().slots.length,0);
 assert.equal((await db.doc(base+'/patients/'+win.patientId+'/finance/portal_'+id).get()).data().status,'cancelled');
 await call('ownerA','intake_cancel',{id:win.requestId});
 await assert.rejects(call(win.uid,'real_booking_access',{requestId:win.requestId}),/Forbidden/);
 // Validate actual Firestore transactions for the new specialty and planning workflows.
 const patientId=loser.patientId,scope={patientId};
 const clinical=await call('ownerA','record_add',{...scope,kind:'assessment',modality:'therapy',specialty:'voice',fields:{observations:'Fictitious'},measurements:{mpt:9.5},session:{date:'2026-12-24'},confirmed:true,requestId:randomUUID(),version:0});
 const template=await call('ownerA','protocol_publish',{title:'Original fictitious protocol',edition:'1',reference:'Own synthetic test',licensed:true,operationId:randomUUID(),fields:[{key:'n',label:'Measured length',type:'number',min:0,max:100,required:true}]});
 const protocol=await call('ownerA','protocol_apply',{...scope,templateId:template.id,version:0,answers:{n:5},interpretation:'Fictitious',session:{date:'2026-12-24'},confirmed:true});
 const draft=await call('ownerA','ai_real_manual',{...scope,kind:'monthly',period:'2027-01',summary:'Fictitious plan',suggestions:['Review synthetic observations'],limitations:['Test only'],sourceIds:[clinical.recordId],operationId:randomUUID()});
 const approved=await call('ownerA','ai_real_review',{...scope,id:draft.id,version:0,decision:'approve',confirmed:true,summary:'Reviewed synthetic plan',suggestions:['Review'],limitations:['Test only']});
 const paths=[clinical.recordId,protocol.id,approved.recordId].map(id=>base+'/patients/'+patientId+'/records/'+id);
 for(const path of paths){const d=(await db.doc(path).get()).data();assert(d.protectedV1);assert(!d.fields);assert(!d.measurements);}
 const history=await call('ownerA','detail',scope);assert(history.records.some(r=>r.id===approved.recordId&&r.fields.Resumo==='Reviewed synthetic plan'));
 await assert.rejects(call('ownerB','detail',{...scope,ownerUid:'ownerA'}),/Forbidden/);
 const invoice=await call('ownerA','finance_add_real',{...scope,kind:'income',date:slot.date,dueDate:slot.date,cents:5000,category:'Synthetic',operationId:randomUUID()});
 await call('ownerA','finance_settle_real',{id:invoice.id,version:0,method:'pix',reference:'Synthetic bank proof',confirmed:true});
 await call('ownerA','finance_fiscal_record',{id:invoice.id,version:1,documentType:'receita_saude',status:'issued',reference:'SYNTHETIC-NOT-OFFICIAL',issuedDate:'2026-12-24',confirmed:true});
 const fi=await db.doc(base+'/financeEntries/'+invoice.id).get();assert(fi.data().fiscalRecord.protectedV1);assert.equal(fi.data().fiscalStatus,'issued');
 await assert.rejects(call('ownerB','finance_fiscal_read',{id:invoice.id}),/Forbidden/);
 // Rules deny every direct clinical read/write, even for the legitimate account.
 const protectedPaths=[base+'/patients/'+win.patientId,base+'/agenda/'+id,base+'/agendaDays/'+slot.date,base+'/realBookingSlots/'+first.id,'portalRegistrations/'+win.uid+'/requests/'+win.requestId,'productionProfessionalWorkspaces/ownerA',...paths,base+'/financeEntries/'+invoice.id];
 for(const ctx of [lab.unauthenticatedContext(),lab.authenticatedContext(win.uid,{email_verified:true}),lab.authenticatedContext('ownerA',{email_verified:true}),lab.authenticatedContext('ownerB')]){
  const client=ctx.firestore();
  for(const path of protectedPaths){await assertFails(getDoc(doc(client,path)));await assertFails(setDoc(doc(client,path),{tamper:true}));}
  await assertFails(getDocs(collection(client,base+'/patients')));
 }
 // Keep the existing diagnostic exception limited to approved users and synthetic schema.
 const diagnosticUid='u1ePjPzhUlgmsS5gLVGhxVzNFBo2';
 const allowed=lab.authenticatedContext(diagnosticUid,{firebase:{sign_in_provider:'password',identities:{}}}).firestore();
 const d=doc(allowed,'homologacao/'+diagnosticUid+'/diagnosticos/example');
 await assertSucceeds(setDoc(d,{kind:'synthetic',state:'created'}));
 await assertSucceeds(getDoc(d));await assertFails(setDoc(d,{kind:'synthetic',state:'updated',privateData:'no'}));
 await assertFails(getDoc(doc(lab.authenticatedContext('intruder').firestore(),d.path)));
 await assertSucceeds(deleteDoc(d));
 console.log('CUIDORA_CHECK FIREBASE_EMULATOR_REAL_PORTAL_AND_RULES_OK');
}finally{await lab.cleanup();await deleteApp(app);}
