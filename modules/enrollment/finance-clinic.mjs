import {pack,unpack} from './clinical-storage.mjs';
import {validDate} from './agenda.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const deny=()=>{throw Error('Forbidden')};
export const clinicFinanceActions=new Set(['finance_report_grant','finance_report_revoke','finance_report_grants','finance_clinic_report']);
const allowed=(a,w,uid,clinic)=>a?.uid===uid&&a.environment==='production'&&a.status==='approved'&&a.clinic?.id===clinic&&a.clinic?.role==='professional'&&w?.ownerUid===uid&&w.environment==='production'&&w.clinicalEnabled===true;
export async function clinicFinance({db,auth,claims,check,now=()=>new Date()},b){
 const uid=claims.uid,at=()=>now().toISOString(),col=(owner,name)=>db.collection('clinicalWorkspaces/'+owner+'/'+name);
 const audit=(tx,action,clinicId,extra={})=>tx.create(col(uid,'audit').doc(),{actorUid:uid,clinicId,at:at(),action,...extra});
 const txrun=fn=>db.runTransaction(async tx=>{const [a,w]=await check(tx),clinic=a.data().clinic?.id;if(!id(clinic)||!allowed(a.data(),w.data(),uid,clinic))deny();return fn(tx,clinic,w.data().grantEpoch||0)});
 const parties=async(tx,target,clinic)=>{
  if(!id(target)||target===uid)deny();
  const [a,w]=await Promise.all([tx.get(db.doc('productionProfessionalApplications/'+target)),tx.get(db.doc('productionProfessionalWorkspaces/'+target))]);
  if(!a.exists||!w.exists||!allowed(a.data(),w.data(),target,clinic))deny();
  return {a:a.data(),epoch:w.data().grantEpoch||0};
 };
 if(b.action==='finance_report_grant'){
  if(typeof b.email!=='string'||b.email.length>160||typeof b.reference!=='string'||!b.reference.trim()||b.reference.length>500||!Number.isInteger(b.days)||b.days<1||b.days>90||b.confirmed!==true)throw Error('Invalid finance report');
  const target=await auth.getUserByEmail(b.email.trim().toLowerCase()).catch(()=>null);if(!target||target.disabled||!target.emailVerified||target.customClaims?.cuidora_role||target.customClaims?.cuidora_tenant_id)deny();
  return txrun(async(tx,clinic,epoch)=>{
   const other=await parties(tx,target.uid,clinic);if(other.a.email!==target.email)deny();
   const r=col(uid,'financeReportGrants').doc(target.uid),inbox=col(target.uid,'financeReportInbox').doc(uid),expiresAt=new Date(now().getTime()+b.days*86400000).toISOString();
   tx.set(r,{ownerUid:uid,recipientUid:target.uid,clinicId:clinic,ownerEpoch:epoch,recipientEpoch:other.epoch,active:true,expiresAt,...pack(r.path,{reference:b.reference.trim()})});
   tx.set(inbox,{ownerUid:uid,clinicId:clinic,active:true});audit(tx,'finance_report_granted',clinic,{recipientUid:target.uid});return {ok:true};
  });
 }
 if(b.action==='finance_report_revoke')return txrun(async(tx,clinic)=>{
  if(!id(b.recipientUid))deny();const r=col(uid,'financeReportGrants').doc(b.recipientUid),g=await tx.get(r);if(!g.exists||g.data().clinicId!==clinic)deny();
  tx.update(r,{active:false,revokedAt:at()});tx.set(col(b.recipientUid,'financeReportInbox').doc(uid),{ownerUid:uid,clinicId:clinic,active:false});audit(tx,'finance_report_revoked',clinic,{recipientUid:b.recipientUid});return {ok:true};
 });
 if(b.action==='finance_report_grants')return txrun(async(tx,clinic)=>{
  const q=await tx.get(col(uid,'financeReportGrants').limit(100));return {grants:q.docs.filter(d=>d.data().clinicId===clinic).map(d=>({recipientUid:d.id,active:d.data().active,expiresAt:d.data().expiresAt}))};
 });
 if(b.action!=='finance_clinic_report')deny();
 if(!validDate(b.from)||!validDate(b.to)||b.from>b.to||Date.parse(b.to)-Date.parse(b.from)>92*86400000)throw Error('Invalid date range');
 return txrun(async(tx,clinic,epoch)=>{
  const inbox=await tx.get(col(uid,'financeReportInbox').limit(51));if(inbox.docs.length>50)throw Error('Invalid finance report limit');
  const owners=[uid];
  for(const d of inbox.docs){if(!id(d.id)||d.data().active!==true||d.data().clinicId!==clinic)continue;
   const g=await tx.get(col(d.id,'financeReportGrants').doc(uid));if(!g.exists)continue;const grant=g.data();if(grant.active!==true||grant.clinicId!==clinic||grant.ownerUid!==d.id||grant.recipientUid!==uid||grant.recipientEpoch!==epoch||Date.parse(grant.expiresAt)<=now().getTime())continue;
   try{const other=await parties(tx,d.id,clinic);if(other.epoch!==grant.ownerEpoch)continue;const u=await auth.getUser(d.id);if(u.disabled||!u.emailVerified||u.email!==other.a.email||u.customClaims?.cuidora_role||u.customClaims?.cuidora_tenant_id)continue;owners.push(d.id)}catch(e){if(e.message!=='Forbidden')throw e}
  }
  const totals={receipts:0,expenses:0,receivable:0,payable:0,review:0};
  let count=0;
  for(const owner of owners){const q=await tx.get(col(owner,'financeEntries').where('date','>=',b.from).where('date','<=',b.to).orderBy('date').limit(3001));count+=q.docs.length;if(q.docs.length>3000||count>10000)throw Error('Invalid finance report limit');for(const d of q.docs){const x=d.data();if(x.ownerUid!==owner||x.clinicId!==clinic||x.synthetic!==false||!Number.isSafeInteger(x.cents)||x.cents<=0)continue;
   if(x.status==='review')totals.review+=x.cents;
   else if(x.kind==='income')totals[x.status==='paid'?'receipts':x.status==='pending'?'receivable':'ignored']=(totals[x.status==='paid'?'receipts':x.status==='pending'?'receivable':'ignored']||0)+x.cents;
   else if(x.kind==='expense'&&x.status==='paid')totals.expenses+=x.cents;
   else if(x.kind==='expense'&&x.status==='pending')totals.payable+=x.cents;
  }}
  delete totals.ignored;
  audit(tx,'finance_clinic_aggregate_read',clinic,{ownerCount:owners.length});return {totals,ownerCount:owners.length};
 });
}
