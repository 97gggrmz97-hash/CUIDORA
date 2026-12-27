import {pack,unpack,sameWorkspace} from './clinical-storage.mjs';
import {authorizeRealBooking} from './portal-booking-real.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const requireId=x=>{if(!id(x))throw Error('Invalid document');return x};
export const documentGuestActions=new Set(['portal_documents']);
export const documentOwnerActions=new Set(['documents_list','document_publish','document_revoke']);
const categories=['guidance','activity','report','attendance'];
export async function clinicalDocuments({db,auth,claims,check,now},b){
 const guest=documentGuestActions.has(b.action),uid=claims.uid,at=()=>now().toISOString();
 return db.runTransaction(async tx=>{
  let owner=uid,patientId,clinic,epoch;
  if(guest){const ctx=await authorizeRealBooking({db,tx,claims,requestId:b.requestId,now,auth});({ownerUid:owner,patientId,clinicId:clinic,epoch}=ctx)}
  else {const [a,w]=await check(tx);clinic=a.data().clinic?.id||null;epoch=w.data().grantEpoch||0;patientId=requireId(b.patientId);
   const p=await tx.get(db.doc('clinicalWorkspaces/'+owner+'/patients/'+patientId));if(!p.exists||!sameWorkspace(p.data(),a.data(),owner)||!p.data().protectedV1)throw Error('Forbidden');
   if(b.action==='document_publish'&&p.data().status!=='active')throw Error('Forbidden');}
  const col=db.collection('clinicalWorkspaces/'+owner+'/patients/'+patientId+'/portalDocuments');
  const audit=(action,extra={})=>tx.create(db.collection('clinicalWorkspaces/'+owner+'/audit').doc(),{action,actorUid:uid,actorRole:guest?'patient':'professional',patientId,clinicId:clinic,at:at(),...extra});
  if(b.action==='documents_list'||guest){
   let query=col.orderBy('createdAt','desc');if(b.after){const c=await tx.get(col.doc(requireId(b.after)));if(!c.exists||c.data().clinicId!==clinic)throw Error('Forbidden');query=query.startAfter(c)}
   const q=await tx.get(query.limit(51)),page=q.docs.slice(0,50);
   const documents=page.filter(d=>{const v=d.data();return v.clinicId===clinic&&(!guest||v.epoch===epoch&&v.status==='published'&&v.requestId===b.requestId&&v.accountUid===uid)}).map(d=>{const v=unpack(d.ref.path,d.data());return {id:d.id,title:v.title,body:v.body,category:v.category,status:v.status,createdAt:v.createdAt,...(!guest?{requestId:v.requestId}:{})}});
   let links=[];if(!guest){const a=await tx.get(db.collection('clinicalWorkspaces/'+owner+'/admissions').where('patient','==',patientId).limit(100));links=a.docs.filter(d=>{const v=d.data();return v.status==='linked'&&v.clinic===clinic&&v.epoch===epoch&&v.protectedV1&&id(v.account)}).map(d=>({id:d.id,email:unpack(d.ref.path,d.data()).mail}))}
   audit('portal_documents_read');return {documents,links,next:q.docs.length>50?page.at(-1).id:null};
  }
  if(b.action==='document_publish'){
   if(!categories.includes(b.category)||typeof b.title!=='string'||!b.title.trim()||b.title.length>160||typeof b.body!=='string'||!b.body.trim()||b.body.length>12000||b.confirmed!==true)throw Error('Invalid document');
   const requestId=requireId(b.requestId),r=await tx.get(db.doc('clinicalWorkspaces/'+owner+'/admissions/'+requestId));if(!r.exists||!id(r.data().account)||!r.data().protectedV1)throw Error('Forbidden');
   const u=await auth.getUser(r.data().account);if(u.disabled||!u.emailVerified||!u.email||u.customClaims?.cuidora_role||u.customClaims?.cuidora_tenant_id)throw Error('Forbidden');
   const ctx=await authorizeRealBooking({db,tx,claims:{uid:u.uid||r.data().account,email:u.email,email_verified:true},requestId,now,auth});if(ctx.ownerUid!==owner||ctx.patientId!==patientId||ctx.clinicId!==clinic)throw Error('Forbidden');
   const ref=col.doc();tx.create(ref,{...pack(ref.path,{title:b.title.trim(),body:b.body.trim()}),status:'published',category:b.category,requestId,accountUid:ctx.accountUid,clinicId:clinic,epoch,createdAt:at()});audit('portal_document_published',{documentId:ref.id});return {id:ref.id};
  }
  const ref=col.doc(requireId(b.id)),d=await tx.get(ref);if(!d.exists||d.data().clinicId!==clinic||d.data().status!=='published')throw Error('Forbidden');
  tx.update(ref,{status:'revoked',revokedAt:at()});audit('portal_document_revoked',{documentId:ref.id});return {ok:true};
 });
}
