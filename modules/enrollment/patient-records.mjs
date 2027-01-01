import {noticeProvider,noticeProviderActions} from './notice-providers.mjs';
import {clinicalReports,reportActions} from './clinical-reports.mjs';
import {clinicFinance,clinicFinanceActions} from './finance-clinic.mjs';
import {specialtySchemas,validateMeasurements} from './specialty-data.mjs';
import {clinicalProtocols,protocolLibraryActions,protocolPatientActions} from './clinical-protocols.mjs';
import {clinicalAI,clinicalAIActions} from './clinical-ai-real.mjs';
import {noticeSettings,noticeEvent,noticeGuestActions,noticeOwnerActions} from './clinical-notices.mjs';

import { authorizeRealBooking } from './portal-booking-real.mjs';
import {realScheduling,patientBookingActions,ownerBookingActions} from './real-scheduling.mjs';
import {realFinance,financePatientActions,financeOwnerActions} from './finance-real.mjs';
import {clinicalDocuments,documentGuestActions,documentOwnerActions} from './clinical-documents.mjs';
import {receptionService,receptionActions,receptionOwnerActions} from './reception-real.mjs';
import {patientFields,guardianFields,intake,minor,reserve,saveNew,admissions,patientPortal} from './registry.mjs';
export {patientFields,guardianFields} from './registry.mjs';
import {allQuestions} from './record-questions.mjs';
import {pack,unpack,draftId,sessionInfo,sameWorkspace} from './clinical-storage.mjs';
import {agendaAction,agendaActions} from './agenda.mjs';
import {createHash,createHmac} from 'node:crypto';
import {consentFields,consentVersion,clauses} from './consent.mjs';
import {validateModalities,assessmentFields,examFields,therapyReady} from './modalities.mjs';
// Separate clinical namespace. Fail closed until infrastructure and workspace are approved.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const str=(x,max,required=false)=>{if(x==null&&!required)return '';if(typeof x!=='string'||x.length>max||required&&!x.trim())throw Error('Invalid field');return x.trim();};
const date=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x)throw Error('Invalid date');return x;};
const states=['active','suspended','closed'];
export function clinicalFields(b,draft=false){if(!['anamnesis','assessment','evolution','exam'].includes(b.kind))throw Error('Invalid type');const modality=b.modality??'therapy';if(!['therapy','exam','consult','assessment'].includes(modality)||b.kind==='exam'&&modality!=='exam'||b.kind==='assessment'&&!['therapy','assessment'].includes(modality)||b.kind==='evolution'&&modality!=='therapy')throw Error('Invalid modality');const specialized=b.kind==='assessment'?assessmentFields[b.specialty]:b.kind==='exam'?examFields[b.specialty]:null;if((b.kind==='assessment'||b.kind==='exam')&&!specialized)throw Error('Invalid specialty');const fields=b.kind==='evolution'?['observations','findings','goals','conduct','progress','next','custom']:b.kind==='anamnesis'?['complaint','history','development','health','communication','feeding','school','goals','pregnancy','birthHistory','hearing','sleep','voice','family','medications','priorCare','custom']:b.kind==='exam'?['observations',...specialized.map(x=>x[1]),'conclusion','referral','custom']:['observations',...(specialized||[]).map(x=>x[1]),'findings','goals','conduct','custom'];if(b.kind==='anamnesis'){
 for(const q of allQuestions)if(b.fields?.[q.key])fields.push(q.key);
 }
 if(!draft&&b.confirmed!==true)throw Error('Invalid confirmation');return {kind:b.kind,modality,specialty:specialized?b.specialty:null,measurements:specialized?validateMeasurements(b.specialty,b.measurements):{},fields:Object.fromEntries(fields.map(k=>[k,str(b.fields?.[k],6000,!draft&&(k===fields[0]||b.kind==='exam'&&k==='conclusion'))]))};}
export function compatible(a,w,uid,sandbox=false){
 if(!a.exists||!w.exists)return false;
 const p=a.data(),s=w.data();
 return p.environment==='production'&&p.status==='approved'&&p.uid===uid&&s.ownerUid===uid&&s.environment==='production'&&s.clinicalEnabled===!sandbox&&
 (!p.clinic||(p.clinic.role==='professional'&&id(p.clinic.id)));
}
function sameClinic(a,b){
 const ca=a.data().clinic,cb=b.data().clinic;
 return ca&&cb&&ca.role==='professional'&&cb.role==='professional'&&id(ca.id)&&ca.id===cb.id;
}
export function currentGrant(g,uid,a,w,other,otherSpace,owner,time){
 if(!compatible(a,w,uid)||!compatible(other,otherSpace,owner)||!sameClinic(a,other)||!g.exists)return false;
 const grant=g.data();
 return grant.active===true&&grant.scope==='clinical_read_only'&&grant.clinicId===a.data().clinic.id&&grant.recipientUid===uid&&
  grant.ownerEpoch===(otherSpace.data().grantEpoch||0)&&grant.recipientEpoch===(w.data().grantEpoch||0)&&Date.parse(grant.expiresAt)>Date.parse(time);
}
export function patientService({auth,db:source,enabled=false,sandbox=false,now=()=>new Date()}){
 const path=p=>p.replace(/^clinicalWorkspaces\//,'registrationSandbox/');
 const db=sandbox?{doc:p=>source.doc(path(p)),collection:p=>source.collection(path(p)),runTransaction:f=>source.runTransaction(f)}:source;
 return async(token,b)=>{
 if(!enabled&&!sandbox)throw Error('Clinical locked');
 if(!b||typeof b.action!=='string'||b.action.length>80)throw Error('Invalid action');
 let c;try{c=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
 const realBooking=patientBookingActions.has(b.action);
const financeGuest=financePatientActions.has(b.action);
 const documentGuest=documentGuestActions.has(b.action);
 const noticeGuest=noticeGuestActions.has(b.action);
 const portal=realBooking||financeGuest||documentGuest||noticeGuest||['submit_intake','my_requests'].includes(b.action);
 if(sandbox&&(portal||b.action.startsWith('intake_')||b.action==='share'||b.action==='revoke'||b.ownerUid&&b.ownerUid!==c.uid))throw Error('Forbidden');
 if(!id(c.uid)||c.email_verified!==true||!sandbox&&!portal&&!c.firebase?.sign_in_second_factor)throw Error('Forbidden');
 const u=await auth.getUser(c.uid);if(u.disabled||!u.emailVerified||u.email!==c.email||u.customClaims?.cuidora_tenant_id||u.customClaims?.cuidora_role)throw Error('Forbidden');
 if(receptionActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return receptionService({db,auth,claims:c,now},b);}
 if(noticeGuest){if(!enabled||sandbox)throw Error("Forbidden");return noticeSettings({db,auth,claims:c,now},b);}
 if(documentGuest){if(!enabled||sandbox)throw Error('Forbidden');return clinicalDocuments({db,auth,claims:c,now},b);}
 if(financeGuest){if(!enabled||sandbox)throw Error('Forbidden');return realFinance({db,auth,claims:c,now},b);}
 if(realBooking){
  if(!enabled||sandbox)throw Error('Forbidden');
  return realScheduling({db,auth,claims:c,now},b);
 }
 if(portal)return patientPortal({db,auth,now,authorize:requestId=>db.runTransaction(tx=>authorizeRealBooking({db,tx,claims:c,requestId,now,auth}))},c,b);
 const uid=c.uid,app=db.doc('productionProfessionalApplications/'+uid),space=db.doc('productionProfessionalWorkspaces/'+uid);
 const get=(r,tx)=>tx?tx.get(r):r.get();
 let initialScope;
 async function check(tx){const [a,w]=await Promise.all([get(app,tx),get(space,tx)]);if(!compatible(a,w,uid,sandbox)||a.data().email!==u.email||(w.data().sessionAfter&&(!c.auth_time||c.auth_time<=w.data().sessionAfter)))throw Error('Forbidden');const scope=JSON.stringify([a.data().clinic?.id||null,w.data().grantEpoch||0]);if(initialScope!==undefined&&scope!==initialScope)throw Error('Forbidden');return [a,w];}
 const [profile,workspace]=await check();initialScope=JSON.stringify([profile.data().clinic?.id||null,workspace.data().grantEpoch||0]);
 if(noticeProviderActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return noticeProvider({db,auth,claims:c,check,now},b);}
 if(noticeOwnerActions.has(b.action)){if(!enabled||sandbox)throw Error("Forbidden");return noticeSettings({db,auth,claims:c,check,now},b);}
 if(receptionOwnerActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return receptionService({db,auth,claims:c,check,now},b);}
 if(documentOwnerActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return clinicalDocuments({db,auth,claims:c,check,now},b);}
 if(clinicFinanceActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return clinicFinance({db,auth,claims:c,check,now},b);}
 if(financeOwnerActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return realFinance({db,auth,claims:c,check,now},b);}
 if(ownerBookingActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return realScheduling({db,auth,claims:c,check,now},b);}
 const collection=db.collection('clinicalWorkspaces/'+uid+'/patients'),audit=db.collection('clinicalWorkspaces/'+uid+'/audit'),at=()=>now().toISOString();
 const log=(tx,action,patientId,extra={})=>tx.create(audit.doc(),{actorUid:uid,action,patientId,at:at(),...extra,clinicId:profile.data().clinic?.id||null});
 if(b.action==='audit_page'){
  if(sandbox)throw Error('Forbidden');
  return db.runTransaction(async tx=>{
   const [a]=await check(tx),clinicId=a.data().clinic?.id||null;
   let q=audit.orderBy('at','desc');
   if(b.after){if(!id(b.after))throw Error('Invalid cursor');const cursor=await tx.get(audit.doc(b.after));if(!cursor.exists)throw Error('Invalid cursor');q=q.startAfter(cursor);}
   const page=await tx.get(q.limit(101)),docs=page.docs.slice(0,100);
   // Historical entries without clinic attribution are not disclosed. No clinical content or patient identifiers.
   return {events:docs.filter(d=>Object.hasOwn(d.data(),'clinicId')&&d.data().clinicId===clinicId&&d.data().actorUid===uid).map(d=>({id:d.id,action:d.data().action,at:d.data().at})),next:page.docs.length>100?docs.at(-1).id:null};
  });
 }
 if(protocolLibraryActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return clinicalProtocols({db,uid,check,now,log},b);}
 if(b.action.startsWith('intake_'))return admissions({db,uid,check,log,collection,now},b);
 if(b.action==='recovery_key'){
  if(sandbox)throw Error('Forbidden');const [a,w]=await check();
  const secret=Buffer.from(process.env.CUIDORA_CLINICAL_KEY_V1||'','hex');if(secret.length!==32)throw Error('Invalid key');
  const scope=JSON.stringify([uid,a.data().clinic?.id||null,w.data().grantEpoch||0]);
  return {scope:createHash('sha256').update(scope).digest('hex'),key:createHmac('sha256',secret).update('cuidora-device-recovery:v1:'+scope).digest('base64')};
 }
 const draftRef=db.doc('clinicalWorkspaces/'+uid+'/registrationDrafts/current');
 if(['registration_save','registration_get','registration_clear'].includes(b.action)){
  return db.runTransaction(async tx=>{
   const [a]=await check(tx),doc=await tx.get(draftRef),r=doc.data(),version=r?.version||0;
   const clinic=a.data().clinic?.id||null;
   if(b.action==='registration_get')return {version,draft:r?.clinic===clinic&&r.protectedV1?unpack(draftRef.path,r).draft:null};
   if(b.action==='registration_save'&&id(b.requestId)&&r?.saveRequestId===b.requestId&&r.clinic===clinic)return {version};
   if(b.version!==version)throw Error('Invalid version');
   const data={version:version+1,clinic,at:at()};
   if(b.action==='registration_save'){
    if(!b.draft||typeof b.draft!=='object'||JSON.stringify(b.draft).length>45000)throw Error('Invalid draft');
    Object.assign(data,pack(draftRef.path,{draft:b.draft}),{saveRequestId:id(b.requestId)?b.requestId:null});
   }
   tx.set(draftRef,data);log(tx,b.action,null);return {version:data.version};
  });
 }
 if(agendaActions.has(b.action))return agendaAction({db,collection:name=>db.collection('clinicalWorkspaces/'+uid+'/'+name),check,at,synthetic:false,audit:(tx,action,extra)=>{log(tx,action,extra.patientId,extra);if(!sandbox)noticeEvent(tx,db,{ownerUid:uid,clinicId:profile.data().clinic?.id||null,epoch:workspace.data().grantEpoch||0,patientId:extra.patientId,action,at:at()});},requirePatient:async(tx,patientId,active)=>{if(!id(patientId))throw Error('Invalid patient');const p=await tx.get(collection.doc(patientId));if(!p.exists||!sameWorkspace(p.data(),(await tx.get(app)).data(),uid)||active&&p.data().status!=='active')throw Error('Forbidden');}},b);
 if(b.action==='list'){
  const [mine,local]=await check();let q=collection.orderBy('createdAt','desc');
  if(b.after){if(!id(b.after))throw Error('Invalid cursor');const cursor=await collection.doc(b.after).get();if(!cursor.exists||cursor.data().ownerUid!==uid)throw Error('Invalid cursor');q=q.startAfter(cursor)}
  const own=await q.limit(101).get(),shared=[];
  // A continuation page never needs the inbox. Bound concurrent reads to avoid hundreds of serial network round trips.
  if(!b.after){
   const inbox=await db.collection('clinicalWorkspaces/'+uid+'/incomingShares').limit(200).get();
   for(let i=0;i<inbox.docs.length;i+=10){
    const results=await Promise.all(inbox.docs.slice(i,i+10).map(async entry=>{
     const x=entry.data();if(x.active!==true||!id(x.ownerUid)||!id(x.patientId))return null;
     const [p,g,w,a]=await Promise.all([db.doc('clinicalWorkspaces/'+x.ownerUid+'/patients/'+x.patientId).get(),db.doc('clinicalWorkspaces/'+x.ownerUid+'/patients/'+x.patientId+'/shares/'+uid).get(),db.doc('productionProfessionalWorkspaces/'+x.ownerUid).get(),db.doc('productionProfessionalApplications/'+x.ownerUid).get()]);
     return p.exists&&p.data().protectedV1&&currentGrant(g,uid,mine,local,a,w,x.ownerUid,at())&&sameWorkspace(p.data(),a.data(),x.ownerUid)?{id:p.id,ownerUid:x.ownerUid,name:unpack(p.ref.path,p.data()).name,status:p.data().status,shared:true}:null;
    }));shared.push(...results.filter(Boolean));
   }
  }
  const [current,currentSpace]=await check();
  if((current.data().clinic?.id||null)!==(mine.data().clinic?.id||null)||(currentSpace.data().grantEpoch||0)!==(local.data().grantEpoch||0))throw Error('Forbidden');
  const page=own.docs.slice(0,100);
  return {patients:page.filter(x=>sameWorkspace(x.data(),mine.data(),uid)&&(sandbox||x.data().protectedV1)).map(x=>{const p=unpack(x.ref.path,x.data());return {id:x.id,ownerUid:uid,name:p.name,preferredName:p.preferredName||'',birthDate:p.birthDate,phone:p.phone||p.whatsapp||'',status:p.status}}),shared,next:own.docs.length>100?page.at(-1).id:null};
 }
 if(b.action==='create'){
  const data=intake(b,now()),ref=collection.doc();
  return db.runTransaction(async tx=>{
   const [mine]=await check(tx),clinic=mine.data().clinic?.id||null;
   const prior=(await tx.get(draftRef)).data();
   if(b.requestId&&prior?.requestId===b.requestId&&prior.clinic===clinic)return {id:prior.patientId};
   if(b.draftVersion!==undefined&&b.draftVersion!==(prior?.version||0))throw Error('Invalid version');
   await reserve(tx,db,uid,clinic,ref.id,data.patient,null,b.distinct);
   saveNew(tx,ref,uid,clinic,data,at());
   if(b.draftVersion!==undefined)tx.set(draftRef,{version:b.draftVersion+1,clinic,requestId:id(b.requestId)?b.requestId:null,patientId:ref.id});
   log(tx,'patient_created',ref.id);return {id:ref.id};
  });
 }
 if(!id(b.patientId))throw Error('Invalid patient');
 const owner=b.ownerUid===undefined?uid:b.ownerUid;if(!id(owner))throw Error('Invalid owner');
 const ref=db.doc('clinicalWorkspaces/'+owner+'/patients/'+b.patientId);
 async function permission(tx){const [mine,local]=await check(tx);const p=await get(ref,tx);if(!p.exists||!sameWorkspace(p.data(),mine.data(),owner)||!sandbox&&!p.data().protectedV1)throw Error('Forbidden');if(owner!==uid){const [g,a,w]=await Promise.all([get(ref.collection('shares').doc(uid),tx),get(db.doc('productionProfessionalApplications/'+owner),tx),get(db.doc('productionProfessionalWorkspaces/'+owner),tx)]);if(!currentGrant(g,uid,mine,local,a,w,owner,at()))throw Error('Forbidden');}return unpack(ref.path,p.data());}
 if(b.action==='detail'||b.action==='history'){
  return db.runTransaction(async tx=>{
   const p=await permission(tx),records=ref.collection('records');
   let query=records.orderBy('createdAt','desc');
   if(b.after){
    if(!id(b.after))throw Error('Invalid cursor');
    const cursor=await tx.get(records.doc(b.after));
    if(!cursor.exists)throw Error('Invalid cursor');
    query=query.startAfter(cursor);
   }
   const notes=b.action==='detail'&&b.summaryOnly===true?{docs:[]}:await tx.get(query.limit(16));
   const rows=notes.docs.slice(0,15).map(x=>({id:x.id,...unpack(x.ref.path,x.data())}));
   const page={records:rows,next:notes.docs.length>15?rows.at(-1).id:null};
   if(b.action==='history'){log(tx,'history_read',b.patientId,{ownerUid:owner});return page}
   const guardians=owner===uid?await tx.get(ref.collection('guardians').limit(30)):null;
   const shares=owner===uid?await tx.get(ref.collection('shares').limit(100)):null;
   log(tx,'patient_read',b.patientId,{ownerUid:owner});
   return {patient:owner===uid?p:{name:p.name,birthDate:p.birthDate,status:p.status},...page,
    guardians:guardians?.docs.map(x=>({id:x.id,...unpack(x.ref.path,x.data())}))||[],
    shares:shares?.docs.map(x=>({id:x.id,...x.data()}))||[],readOnly:owner!==uid};
  });
 }

 if(owner!==uid)throw Error('Forbidden');
 if(protocolPatientActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return clinicalProtocols({db,uid,check,now,ref,permission,log},b);}
 if(reportActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return clinicalReports({db,uid,check,now,ref,permission,log},b);}
 if(clinicalAIActions.has(b.action)){if(!enabled||sandbox)throw Error('Forbidden');return clinicalAI({db,uid,check,now,ref,permission,log},b);}
 if(b.action==='consent_list'){return db.runTransaction(async tx=>{await permission(tx);const q=await tx.get(ref.collection('consents').orderBy('createdAt','desc').limit(100));log(tx,'consent_read',b.patientId);return {terms:q.docs.map(x=>({id:x.id,...unpack(x.ref.path,x.data())}))};});}
 if(b.action==='consent_create'){return db.runTransaction(async tx=>{const p=await permission(tx);if(p.status!=='active')throw Error('Invalid status');const a=await tx.get(app);const prof=a.data();let signer=p.name,person=p;const signerType=b.signerType;if(signerType==='guardian'){if(!id(b.guardianId))throw Error('Invalid signer');const g=await tx.get(ref.collection('guardians').doc(b.guardianId));if(!g.exists||unpack(g.ref.path,g.data()).legalRepresentative!==true||g.data().active===false)throw Error('Invalid signer');person=unpack(g.ref.path,g.data());signer=person.name;}else{const day=at().slice(0,10);const age=+day.slice(0,4)-+p.birthDate.slice(0,4)-(day.slice(5)<p.birthDate.slice(5)?1:0);if(age<18)throw Error('Invalid signer');}const data=consentFields({...b,cpf:person.cpf,address:person.address,phone:person.phone,place:p.city,date:at().slice(0,10)});const r=ref.collection('consents').doc();tx.create(r,{...pack(r.path,{...data,signer,patientName:p.name,birthDate:p.birthDate,professionalName:prof.name||prof.displayName||'',professionalCouncil:[prof.council,prof.registration,prof.region].filter(Boolean).join(' '),clauses}),templateVersion:consentVersion,status:'pending_signature',createdAt:at(),authorUid:uid});log(tx,'consent_created',b.patientId,{consentId:r.id});return {id:r.id};});}
 if(b.action==='consent_attach'){if(!id(b.consentId)||typeof b.pdf!=='string'||b.pdf.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.pdf))throw Error('Invalid PDF');const bytes=Buffer.from(b.pdf,'base64');if(bytes.length>2000000||bytes.subarray(0,5).toString()!=='%PDF-'||!bytes.subarray(-2048).toString().includes('%%EOF'))throw Error('Invalid PDF');const hash=createHash('sha256').update(bytes).digest('hex');return db.runTransaction(async tx=>{await permission(tx);const r=ref.collection('consents').doc(b.consentId),x=await tx.get(r);if(!x.exists||x.data().status!=='pending_signature'||x.data().attachment)throw Error('Invalid status');const chunks=[];for(let i=0;i<bytes.length;i+=300000){const part=r.collection('signedPdf').doc(String(chunks.length));tx.create(part,pack(part.path,{base64:bytes.subarray(i,i+300000).toString('base64')}));chunks.push(part.id);}tx.update(r,{attachment:{hash,size:bytes.length,chunks,uploadedAt:at(),uploadedBy:uid}});log(tx,'consent_pdf_attached',b.patientId,{consentId:r.id,hash});return {ok:true};});}
 if(b.action==='consent_download'){if(!id(b.consentId))throw Error('Invalid consent');return db.runTransaction(async tx=>{await permission(tx);const r=ref.collection('consents').doc(b.consentId),x=await tx.get(r);if(!x.exists||!x.data().attachment)throw Error('Invalid consent');const a=x.data().attachment;const parts=await Promise.all(a.chunks.map(k=>tx.get(r.collection('signedPdf').doc(k))));const bytes=Buffer.concat(parts.map(p=>p.data().protectedV1?Buffer.from(unpack(p.ref.path,p.data()).base64,'base64'):Buffer.from(p.data().bytes)));if(bytes.length!==a.size||createHash('sha256').update(bytes).digest('hex')!==a.hash)throw Error('Invalid PDF');log(tx,'consent_pdf_downloaded',b.patientId,{consentId:r.id});return {pdf:bytes.toString('base64')};});}
 if(b.action==='consent_status'){if(!id(b.consentId)||!['signed','revoked'].includes(b.status)||b.confirmed!==true)throw Error('Invalid consent');const reference=str(b.reference,250,true);return db.runTransaction(async tx=>{await permission(tx);const r=ref.collection('consents').doc(b.consentId),x=await tx.get(r);if(!x.exists||b.status==='signed'&&(x.data().status!=='pending_signature'||!x.data().attachment)||b.status==='revoked'&&x.data().status!=='signed')throw Error('Invalid status');tx.update(r,{status:b.status,[b.status+'At']:at(),[b.status+'Reference']:reference,[b.status+'By']:uid});log(tx,'consent_'+b.status,b.patientId,{consentId:r.id});return {ok:true};});}
 if(b.action==='therapy_readiness'){return db.runTransaction(async tx=>{const p=await permission(tx);const docs=[];
 for(const kind of ['anamnesis','assessment']){
  const q=ref.collection('records').where('kind','==',kind).where('modality','==','therapy').where('status','==','finalized').limit(1);
  const records=await tx.get(q);docs.push(...records.docs.map(x=>x.data()));
 }
 return {ready:p.status==='active'&&therapyReady(docs,p)};});}
 if(b.action==='update'||b.action==='status'){return db.runTransaction(async tx=>{const p=await permission(tx);if(b.version!==p.version)throw Error('Invalid version');const patch=b.action==='update'?patientFields(b,now()):states.includes(b.status)?{status:b.status}:null;if(!patch)throw Error('Invalid status');if(b.action==='update'){
    if(minor(patch.birthDate,now())){
     const existing=await tx.get(ref.collection('guardians').limit(30));
     if(!existing.docs.some(x=>{const g=unpack(x.ref.path,x.data());return g.active!==false&&g.legalRepresentative}))throw Error('Invalid minor');
    }
    await reserve(tx,db,uid,p.clinicId||null,b.patientId,patch,p,b.distinct);
    tx.create(ref.collection('versions').doc(String(p.version)),{...pack(ref.path+'/versions/'+p.version,p),changedAt:at(),authorUid:uid});
    tx.set(ref,{...pack(ref.path,patch),ownerUid:uid,clinicId:p.clinicId||null,createdAt:p.createdAt,status:p.status,version:p.version+1,updatedAt:at(),lastRecordAt:p.lastRecordAt||null});
   }else tx.update(ref,{...patch,version:p.version+1,updatedAt:at()});log(tx,b.action,b.patientId,{priorVersion:p.version,...(b.action==='status'?{previousStatus:p.status,nextStatus:b.status}:{})});return {ok:true};});}
 if(['guardian_add','guardian_update','guardian_archive'].includes(b.action)){
  const adding=b.action==='guardian_add',archive=b.action==='guardian_archive';
  if(!adding&&!id(b.guardianId))throw Error('Invalid guardian');
  return db.runTransaction(async tx=>{
   const p=await permission(tx);if(p.status!=='active')throw Error('Invalid status');
   const group=ref.collection('guardians'),all=await tx.get(group.limit(30));
   if(adding&&all.docs.length>=30)throw Error('Invalid guardian');
   const r=adding?group.doc():group.doc(b.guardianId),old=all.docs.find(x=>x.id===r.id);
   if(!adding&&(!old||(old.data().version||0)!==b.version))throw Error('Invalid version');
   const before=old?unpack(r.path,old.data()):null;
   const g=archive?before:guardianFields(b);
   const others=all.docs.filter(x=>x.id!==r.id).map(x=>unpack(x.ref.path,x.data())).filter(x=>x.active!==false);
   if(!archive&&g.cpf&&(p.cpf===g.cpf||others.some(x=>x.cpf===g.cpf)))throw Error('Invalid cpf');
   if((archive||!g.legalRepresentative)&&minor(p.birthDate,now())&&!others.some(x=>x.legalRepresentative))throw Error('Invalid minor');
   if(old){
    const prev=r.collection('versions').doc(String(b.version));tx.create(prev,pack(prev.path,before));
   }
   const data=archive?guardianFields(before):g;
   tx.set(r,{...pack(r.path,data),createdAt:before?.createdAt||at(),updatedAt:at(),authorUid:uid,version:adding?0:b.version+1,active:!archive});
   log(tx,b.action,b.patientId,{guardianId:r.id});return {ok:true};
  });
 }
 if(['draft_get','draft_save','record_add'].includes(b.action)){
  const final=b.action==='record_add';
  const data=clinicalFields(b,!final);
  const draft=ref.collection('drafts').doc(draftId(b));
  const session=sessionInfo(b,now(),final);
  return db.runTransaction(async tx=>{
   const p=await permission(tx);
   if(p.status!=='active')throw Error('Invalid status');
   if(!(p.modalities??['therapy']).includes(data.modality)||data.kind==='exam'&&!(p.exams??[]).includes(data.specialty))throw Error('Invalid modality');
   if(b.supersedes){
    if(!id(b.supersedes))throw Error('Invalid record');
    const prior=await tx.get(ref.collection('records').doc(b.supersedes));
    if(!prior.exists||prior.data().kind!==data.kind||prior.data().modality!==data.modality||prior.data().specialty!==data.specialty)throw Error('Invalid record');
   }
   const snapshot=await tx.get(draft),last=snapshot.data()||{},version=last.version||0;
   if(b.action==='draft_get'){
    const current=last.status==='draft'?unpack(draft.path,last):null;
    log(tx,'draft_read',b.patientId,{kind:data.kind});
    return {version,draft:current?{fields:current.fields,measurements:current.measurements||{},session:current.session,updatedAt:current.updatedAt}:null};
   }
   if(!id(b.requestId)||b.requestId.length<16)throw Error('Invalid request');
   if(last.requestId===b.requestId&&last.status===(final?'finalized':'draft'))return {version,recordId:last.recordId||null};
   if(b.version!==version)throw Error('Invalid version');
   const stamp=at(),next={authorUid:uid,version:version+1,updatedAt:stamp,requestId:b.requestId};
   if(!final){
    tx.set(draft,{...next,status:'draft',...pack(draft.path,{fields:data.fields,measurements:data.measurements,session})});
    log(tx,'draft_saved',b.patientId,{kind:data.kind,version:next.version});
    return {version:next.version,updatedAt:stamp};
   }
   const author=(await tx.get(app)).data();
   const r=ref.collection('records').doc();
   const {fields,measurements,...meta}=data;
   const record={...meta,authorUid:uid,createdAt:stamp,status:'finalized',supersedes:b.supersedes||null,
    ...pack(r.path,{fields,measurements,session,authorName:author.displayName||'',authorRegistration:[author.council,author.region,author.registration].filter(Boolean).join(' ')})};
   tx.create(r,record);
   tx.set(draft,{...next,status:'finalized',recordId:r.id});
   tx.update(ref,{updatedAt:stamp,lastRecordAt:stamp});
   log(tx,'record_added',b.patientId,{recordId:r.id,kind:data.kind,supersedes:record.supersedes});
   return {ok:true,recordId:r.id,version:next.version};
  });
 }

 if(b.action==='share'){const email=str(b.email,160,true).toLowerCase(),reference=str(b.reference,200,true);if(b.confirmed!==true||!Number.isInteger(b.days)||b.days<1||b.days>90)throw Error('Invalid authorization');let target;try{target=await auth.getUserByEmail(email)}catch{throw Error('Invalid recipient');}if(target.uid===uid||target.disabled||!target.emailVerified||!id(target.uid))throw Error('Invalid recipient');const g=ref.collection('shares').doc(target.uid),inbox=db.doc('clinicalWorkspaces/'+target.uid+'/incomingShares/'+uid+'_'+b.patientId);return db.runTransaction(async tx=>{const p=await permission(tx);if(p.status!=='active')throw Error('Invalid status');const [a,w]=await Promise.all([tx.get(db.doc('productionProfessionalApplications/'+target.uid)),tx.get(db.doc('productionProfessionalWorkspaces/'+target.uid))]);const [mine,local]=await check(tx);if(!compatible(a,w,target.uid)||!sameClinic(mine,a)||a.data().email!==target.email||target.customClaims?.cuidora_role||target.customClaims?.cuidora_tenant_id)throw Error('Invalid recipient');const expiresAt=new Date(now().getTime()+b.days*86400000).toISOString();tx.set(g,{clinicId:mine.data().clinic.id,ownerEpoch:local.data().grantEpoch||0,recipientEpoch:w.data().grantEpoch||0,recipientUid:target.uid,reference,expiresAt,active:true,createdAt:at(),scope:'clinical_read_only'});tx.set(inbox,{ownerUid:uid,patientId:b.patientId,active:true,expiresAt});log(tx,'share_granted',b.patientId,{recipientUid:target.uid,expiresAt});return {ok:true};});}
 if(b.action==='revoke'){if(!id(b.recipientUid))throw Error('Invalid recipient');return db.runTransaction(async tx=>{await permission(tx);const g=ref.collection('shares').doc(b.recipientUid),prior=await tx.get(g);if(!prior.exists)throw Error('Invalid recipient');tx.update(g,{active:false,revokedAt:at()});tx.set(db.doc('clinicalWorkspaces/'+b.recipientUid+'/incomingShares/'+uid+'_'+b.patientId),{active:false},{merge:true});log(tx,'share_revoked',b.patientId,{recipientUid:b.recipientUid});return {ok:true};});}
 throw Error('Invalid action');
 };
}


