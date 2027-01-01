import {noticeEvent} from './clinical-notices.mjs';
import {createHash} from 'node:crypto';
import {agendaAction} from './agenda.mjs';
import {realScheduling} from './real-scheduling.mjs';
import {pack,unpack,sameWorkspace} from './clinical-storage.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const deny=()=>{throw Error('Forbidden')};
const key=(owner,desk)=>createHash('sha256').update(JSON.stringify([owner,desk])).digest('hex');
export const receptionOwnerActions=new Set(['reception_grant','reception_revoke','reception_grants']);
export const receptionActions=new Set(['reception_access','reception_patients','reception_agenda_list','reception_schedule','reception_agenda_update','reception_agenda_status','reception_portal_slots','reception_portal_list','reception_portal_book','reception_portal_change']);
const validUser=(u,mail)=>u&&!u.disabled&&u.emailVerified===true&&u.email===mail&&!u.customClaims?.cuidora_role&&!u.customClaims?.cuidora_tenant_id;
const validOwner=(a,w,uid)=>a.exists&&w.exists&&a.data().uid===uid&&a.data().status==='approved'&&a.data().environment==='production'&&(!a.data().clinic||a.data().clinic.role==='professional'&&id(a.data().clinic.id))&&w.data().ownerUid===uid&&w.data().environment==='production'&&w.data().clinicalEnabled===true;
export async function receptionService({db,auth,claims,check,now=()=>new Date()},b){
 const actor=claims.uid,stamp=()=>now().toISOString(),ownerAction=receptionOwnerActions.has(b.action);
 if(!claims.firebase?.sign_in_second_factor)deny();
 const grantRef=(owner,desk)=>db.doc('clinicalWorkspaces/'+owner+'/receptionGrants/'+desk);
 const inbox=(owner,desk)=>db.doc('clinicalReceptionAccounts/'+desk+'/grants/'+key(owner,desk));
 const audit=(tx,owner,clinic,action,extra)=>tx.create(db.collection('clinicalWorkspaces/'+owner+'/audit').doc(),{actorUid:actor,actorRole:ownerAction?'owner':'reception',ownerUid:owner,clinicId:clinic,action,at:stamp(),...extra});
 if(ownerAction){
  if(typeof check!=='function')deny();
  if(b.action==='reception_grants')return db.runTransaction(async tx=>{
   const [a,w]=await check(tx),clinic=a.data().clinic?.id||null,epoch=w.data().grantEpoch||0;
   const rows=await tx.get(db.collection('clinicalWorkspaces/'+actor+'/receptionGrants').limit(100));
   return {grants:rows.docs.filter(d=>d.data().clinicId===clinic&&d.data().epoch===epoch).map(d=>({uid:d.id,email:unpack(d.ref.path,d.data()).email,active:d.data().active,expiresAt:d.data().expiresAt}))};
  });
  if(b.action==='reception_revoke'){
   if(!id(b.uid))deny();
   return db.runTransaction(async tx=>{const [a,w]=await check(tx);const r=grantRef(actor,b.uid),g=await tx.get(r);if(!g.exists||g.data().ownerUid!==actor||g.data().clinicId!==(a.data().clinic?.id||null))deny();tx.update(r,{active:false,revokedAt:stamp()});tx.set(inbox(actor,b.uid),{active:false},{merge:true});audit(tx,actor,a.data().clinic?.id||null,'reception_revoked',{recipientUid:b.uid});return {ok:true}});
  }
  if(typeof b.email!=='string'||b.email.length>160||b.confirmed!==true||!Number.isSafeInteger(b.days)||b.days<1||b.days>365)throw Error('Invalid recipient');
  let target;try{target=await auth.getUserByEmail(b.email.trim().toLowerCase())}catch{throw Error('Invalid recipient')}
  if(!target||!validUser(target,target.email)||!id(target.uid)||target.uid===actor||!target.multiFactor?.enrolledFactors?.length)throw Error('Invalid recipient');
  return db.runTransaction(async tx=>{
   const [a,w]=await check(tx),clinicId=a.data().clinic?.id||null,epoch=w.data().grantEpoch||0;
   const r=grantRef(actor,target.uid),prior=await tx.get(r),targetApp=await tx.get(db.doc('productionProfessionalApplications/'+target.uid));
   // Separate reception account, never repurposing a clinical professional identity.
   if(targetApp.exists||prior.exists&&prior.data().ownerUid!==actor)throw Error('Invalid recipient');
   const data={recipientUid:target.uid,ownerUid:actor,clinicId,epoch,scope:'agenda_only',active:true,expiresAt:new Date(now().getTime()+b.days*86400000).toISOString(),createdAt:stamp()};
   tx.set(r,{...data,...pack(r.path,{email:target.email})});tx.set(inbox(actor,target.uid),data);
   audit(tx,actor,clinicId,'reception_granted',{recipientUid:target.uid});return {ok:true};
  });
 }
 if(!receptionActions.has(b.action))deny();
 const authorized=async(tx,owner)=>{
  if(!id(owner))deny();
  const [a,w,g,entry,ownApp]=await Promise.all([tx.get(db.doc('productionProfessionalApplications/'+owner)),tx.get(db.doc('productionProfessionalWorkspaces/'+owner)),tx.get(grantRef(owner,actor)),tx.get(inbox(owner,actor)),tx.get(db.doc('productionProfessionalApplications/'+actor))]);
  if(ownApp.exists||!validOwner(a,w,owner)||!g.exists||!entry.exists)deny();
  const clinicId=a.data().clinic?.id||null,epoch=w.data().grantEpoch||0;
  for(const s of [g,entry]){const x=s.data();if(x.active!==true||x.recipientUid!==actor||x.ownerUid!==owner||x.clinicId!==clinicId||x.epoch!==epoch||x.scope!=='agenda_only'||!(Date.parse(x.expiresAt)>now().getTime()))deny()}
  if(unpack(g.ref.path,g.data()).email!==claims.email)deny();
  const user=await auth.getUser(owner);if(!validUser(user,a.data().email))deny();
  return {ownerUid:owner,accountUid:actor,clinicId,epoch,role:'reception',profile:a.data()};
 };
 if(b.action==='reception_access'){
  return db.runTransaction(async tx=>{
   const list=await tx.get(db.collection('clinicalReceptionAccounts/'+actor+'/grants').limit(100)),grants=[];
   for(const d of list.docs)try{const c=await authorized(tx,d.data().ownerUid);grants.push({ownerUid:c.ownerUid,professionalName:c.profile.displayName||c.profile.name||'Profissional'})}catch(e){if(e.message!=='Forbidden'&&e.code!=='auth/user-not-found')throw e}
   return {grants};
  });
 }
 const owner=b.professionalUid;
 if(!id(owner))deny();
 const scope=tx=>authorized(tx,owner),col=n=>db.collection('clinicalWorkspaces/'+owner+'/'+n);
 if(b.action==='reception_patients')return db.runTransaction(async tx=>{
  const c=await scope(tx);let q=col('patients').orderBy('createdAt','desc');
  if(b.after){if(!id(b.after))deny();const cursor=await tx.get(col('patients').doc(b.after));if(!cursor.exists||!sameWorkspace(cursor.data(),c.profile,owner))deny();q=q.startAfter(cursor)}
  const snap=await tx.get(q.limit(101)),page=snap.docs.slice(0,100),patients=page.filter(d=>sameWorkspace(d.data(),c.profile,owner)&&d.data().protectedV1).map(d=>({id:d.id,displayName:unpack(d.ref.path,d.data()).preferredName||unpack(d.ref.path,d.data()).name,status:d.data().status}));
  audit(tx,owner,c.clinicId,'reception_patients_read',{});return {patients,next:snap.docs.length>100?page.at(-1).id:null};
 });
 if(b.action.startsWith('reception_portal_')){
  // Explicit dispatcher; no publication, pricing, finance, or clinical actions.
  return realScheduling({db,auth,claims,delegated:scope,now},{...b,action:b.action.replace('reception_portal_','real_portal_')});
 }
 const action=b.action.replace('reception_','');let agendaScope;
 return agendaAction({db,collection:col,check:async tx=>{agendaScope=await scope(tx);return agendaScope},synthetic:false,at:stamp,
  requirePatient:async(tx,pid,active)=>{if(!id(pid))deny();const c=await scope(tx),s=await tx.get(col('patients').doc(pid));if(!s.exists||!sameWorkspace(s.data(),c.profile,owner)||!s.data().protectedV1||active&&s.data().status!=='active')deny()},
  audit:(tx,action,extra)=>{audit(tx,owner,agendaScope.clinicId,action,extra);noticeEvent(tx,db,{ownerUid:owner,clinicId:agendaScope.clinicId,epoch:agendaScope.epoch,patientId:extra.patientId,action,at:stamp()})}}, {...b,action});
}
