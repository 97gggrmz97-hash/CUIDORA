import {approvedCounts} from '../maps/approved-counts.mjs';
import {configured,saveIdentity,seal,readSealed} from './vault.mjs';
import {enqueue,ready} from './notify.mjs';
import {profile} from './store.mjs';
import {clinicalRuntime} from './clinical-runtime.mjs';
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const deny=()=>{throw Error('Forbidden')};
const invalid=()=>{throw Error('Invalid action')};
function required(x,n=500){
 if(typeof x!=='string'||!x.trim()||x.length>n)invalid();
 return x.trim();
}
const licenseKey=p=>[p.council,p.region,p.registration].map(x=>String(x||'').normalize('NFKD').replace(/[^a-zA-Z0-9]/g,'').toUpperCase()).join('_');
const fields='displayName profession council registration region state locations areas specialty extras'.split(' ');
const pick=p=>Object.fromEntries(fields.filter(k=>p[k]!=null).map(k=>[k,p[k]]));
const notices={enable:'Atendimento clínico liberado',disable:'Atendimento clínico desativado',approve:'Cadastro aprovado',reject:'Solicitação recusada',correct:'Correção solicitada',suspend:'Acesso suspenso',restore:'Acesso reativado',edit:'Dados enviados para análise',invite:'Convite de clínica recebido',join:'Vínculo confirmado',leave:'Vínculo encerrado',decline:'Convite recusado',remove:'Vínculo ou convite removido'};
export function management({auth,db,mail=false,ownerUid,now=()=>new Date()}){
 return async (token,b)=>{
 let c;try{c=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
 if(!valid(c.uid)||c.email_verified!==true)deny();
 const user=await auth.getUser(c.uid);
 if(user.customClaims?.cuidora_role||user.customClaims?.cuidora_tenant_id||user.disabled||!user.emailVerified||user.email!==c.email)deny();
 const privateAllowed=configured();
 const clinicalReady=clinicalRuntime().enabled;
 const admin=valid(ownerUid)&&c.uid===ownerUid;
 const action=b.action;
 const application=uid=>db.doc('productionProfessionalApplications/'+uid);
 const workspace=uid=>db.doc('productionProfessionalWorkspaces/'+uid);
 const mine=application(c.uid);
 const safeProfile=p=>{
  const result=pick(p);
  if(result.extras){const {cpf,birth,...rest}=result.extras;result.extras=rest}
  return result;
 };
 const publicData=p=>({...safeProfile(p),email:p.email,status:p.status,revision:p.revision||0,
  review:p.review||null,proposal:p.proposal?safeProfile(p.proposal):null,history:p.history||[],clinic:p.clinic||null,invitation:p.invitation||null,assets:p.assets||{}});
 if(action==='my_profile'){
  const a=await mine.get();if(!a.exists||a.data().email!==user.email)deny();
  const p=a.data(),w=await workspace(c.uid).get();
  const accountReady=p.status==='approved'&&p.environment==='production'&&w.exists&&w.data().ownerUid===c.uid&&w.data().environment==='production'&&w.data().clinicalEnabled===true;
  const factorReady=Boolean(c.firebase?.sign_in_second_factor);
  const clinicalStatus=!clinicalReady?'platform_pending':!accountReady?'account_pending':!factorReady?'mfa_required':'enabled';
  return {...publicData(p),hasIdentity:p.hasIdentity===true,privateAllowed,clinicalEnabled:clinicalStatus==='enabled',clinicalStatus};
 }
 if(action==='regional_counts'){
  if(!admin||!clinicalReady||!c.firebase?.sign_in_second_factor)deny();
  let q=db.collection('productionProfessionalApplications').where('status','==','approved'),cursor;
  const rows=[];
  do{
   const page=await (cursor?q.startAfter(cursor):q).limit(500).get();
   for(const d of page.docs)rows.push({uid:d.id,environment:d.data().environment,status:d.data().status,profession:d.data().profession,locations:d.data().locations});
   if(rows.length>20000)throw Error('Invalid regional range');
   cursor=page.docs.length===500?page.docs.at(-1):null;
  }while(cursor);
  return approvedCounts(rows);
 }
 if(action==='list'){
  if(!admin)deny();
  let q=db.collection('productionProfessionalApplications');
  if(b.after){if(!valid(b.after))invalid();const last=await application(b.after).get();if(!last.exists)invalid();q=q.startAfter(last)}
  const snap=await q.limit(100).get();
  return {mailReady:ready(),clinicalReady,privateAllowed,applications:snap.docs.map(d=>({...publicData(d.data()),uid:d.id})),next:snap.docs.length===100?snap.docs.at(-1).id:null};
 }
 const self=['identity','edit','join','leave','decline','asset'].includes(action);
 if(!self&&(!admin||!valid(b.uid)||b.uid===c.uid))deny();
 if(self&&b.uid&&b.uid!==c.uid)deny();
 const uid=self?c.uid:b.uid;
 const ref=application(uid),space=workspace(uid);
 if(['identity','view_asset','asset'].includes(action)&&!privateAllowed)throw Error('Invalid private');
 if(action==='view_asset'){
  const a=await ref.get();
  if(!a.exists||b.kind!=='proof'||a.data().environment!=='production')deny();
  const f=await refFile(db,uid,b.kind).get();
  if(!f.exists)invalid();
  await db.collection('productionProfessionalAudit').doc().create({actorUid:c.uid,targetUid:uid,action:'view_asset',kind:'proof',at:now().toISOString()});return {image:readSealed(uid,b.kind,f.data())};
 }
 if(!Object.hasOwn(notices,action)&&!['asset','identity'].includes(action))invalid();
 const target=self?user:await auth.getUser(uid);
 if(!['suspend','remove','reject'].includes(action)&&(target.disabled||!target.emailVerified||target.customClaims?.cuidora_role||target.customClaims?.cuidora_tenant_id))deny();
 return db.runTransaction(async tx=>{
  const a=await tx.get(ref),w=await tx.get(space);
  if(!a.exists||a.data().environment!=='production'||a.data().email!==target.email)deny();
  const p=a.data(),at=now().toISOString(),rev=p.revision||0;
  if((b.revision??0)!==rev)throw Error('Invalid revision');
  const active=p.status==='approved',pending=p.status==='pending'||(active&&p.review==='pending');
  const patch={revision:rev+1,updatedAt:at};
  let reason='',notice=notices[action];
  if(action==='identity'){
   if(!['pending','approved','correction','rejected'].includes(p.status)||!c.auth_time||now().getTime()/1000-c.auth_time>900)throw Error('Invalid recent');
   saveIdentity(tx,db,uid,b.identity,at);
   patch.hasIdentity=true;
   notice='CPF e data de nascimento salvos em área protegida';
  }else if(action==='enable'||action==='disable'){
   if(!active||!w.exists||w.data().ownerUid!==uid||w.data().environment!=='production')deny();
   if(action==='enable'&&(!clinicalReady||!c.firebase?.sign_in_second_factor||!target.multiFactor?.enrolledFactors?.length||!p.verificationReference||p.review==='pending'))deny();
   reason=required(b.reason);
   tx.update(space,{clinicalEnabled:action==='enable',grantEpoch:(w.data().grantEpoch||0)+1,sessionAfter:Math.floor(now().getTime()/1000)});
  }else if(action==='edit'){
   if(!['pending','approved','correction','rejected'].includes(p.status))deny();
   const data=profile(b.profile||{});
   if(active)Object.assign(patch,{proposal:data,review:'pending'});
   else Object.assign(patch,data,{status:'pending',review:null,proposal:null});
  }else if(action==='asset'){
   if(b.kind!=='proof'||p.status==='suspended')deny();
   if(!c.auth_time||now().getTime()/1000-c.auth_time>900)throw Error('Invalid recent');
   const file=refFile(db,uid,b.kind);
   if(b.image===null)tx.delete(file);
   else{
    if(typeof b.image!=='string'||b.image.length>350000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(b.image))invalid();
    const bytes=Buffer.from(b.image.split(',')[1],'base64');
    if(bytes.length<128||bytes.readUInt16BE(bytes.length-2)!==0xffd9)invalid();
    tx.set(file,{...seal(uid,b.kind,b.image),at});
   }
   patch.assets={...p.assets,[b.kind]:b.image!==null};
   notice=b.image===null?'Imagem removida':'Imagem atualizada';
  }else if(action==='approve'){
   if(!pending||active!==w.exists)invalid();
   const reference=required(b.reference,160),data=active?p.proposal:p;
   if(!data||active&&w.data().ownerUid!==uid)invalid();
   const license=db.doc('productionProfessionalLicenses/'+licenseKey(data)),l=await tx.get(license);
   if(l.exists&&l.data().uid!==uid)throw Error('Invalid duplicate');
   if(active&&licenseKey(data)!==licenseKey(p)){
    const old=db.doc('productionProfessionalLicenses/'+licenseKey(p)),prev=await tx.get(old);
    if(!prev.exists||prev.data().uid!==uid)invalid();
    tx.delete(old);
   }
   if(!l.exists)tx.create(license,{uid,createdAt:at});
   if(active&&w.data().clinicalEnabled===true){
    tx.update(space,{clinicalEnabled:false,grantEpoch:(w.data().grantEpoch||0)+1,sessionAfter:Math.floor(now().getTime()/1000)});
    notice='Alteração aprovada. Solicite nova liberação clínica.';
   }
   if(!active)tx.create(space,{ownerUid:uid,environment:'production',kind:'individual',clinicalEnabled:false,grantEpoch:0,sessionAfter:0});
   Object.assign(patch,pick(data),{status:'approved',review:null,proposal:null,approvedAt:at,approvedBy:c.uid,verificationReference:reference});
  }else if(action==='correct'||action==='reject'){
   if(!pending)invalid();
   reason=required(b.reason);
   const result=action==='correct'?'correction':'rejected';
   if(active){patch.review=result;notice=action==='correct'?'Corrija a alteração':'Alteração recusada'}
   else patch.status=result;
  }else if(action==='suspend'||action==='restore'){
   if(!w.exists||w.data().ownerUid!==uid||(action==='suspend'?!active:p.status!=='suspended'))invalid();
   reason=required(b.reason);
   patch.status=active?'suspended':'approved';
   tx.update(space,{clinicalEnabled:false,grantEpoch:(w.data().grantEpoch||0)+1,sessionAfter:Math.floor(now().getTime()/1000)});
  }else{
   if(!active||!w.exists||w.data().ownerUid!==uid)deny();
   if(action==='invite'){
    if(p.clinic||p.invitation||!valid(b.clinicId))invalid();
    const clinic=db.doc('productionProfessionalClinics/'+b.clinicId),existing=await tx.get(clinic);
    const name=required(b.name,100);
    if(existing.exists&&existing.data().name!==name)invalid();
    if(!existing.exists)tx.create(clinic,{name,createdBy:c.uid,at});
    patch.invitation={id:b.clinicId,name,role:'professional'};
   }else if(action==='join'||action==='decline'){
    if(!p.invitation||p.clinic)invalid();
    if(action==='join'){
     if(p.invitation.role!=='professional'||!valid(p.invitation.id))deny();
     const clinic=await tx.get(db.doc('productionProfessionalClinics/'+p.invitation.id));
     if(!clinic.exists||clinic.data().name!==p.invitation.name)deny();
     patch.clinic=p.invitation;
     tx.update(space,{clinicalEnabled:false,grantEpoch:(w.data().grantEpoch||0)+1});
    }
    patch.invitation=null;
   }else if(action==='leave'||action==='remove'){
    if(!p.clinic&&!p.invitation)invalid();
    if(action==='remove')reason=required(b.reason);
    patch.clinic=null;patch.invitation=null;
    tx.update(space,{clinicalEnabled:false,grantEpoch:(w.data().grantEpoch||0)+1});
   }else invalid();
  }
  const entry={action,notice,reason,at};
  patch.history=[entry,...(p.history||[])].slice(0,15);
  tx.update(ref,patch);
  tx.create(db.collection('productionProfessionalAudit').doc(),{actorUid:c.uid,targetUid:uid,...entry,revision:rev+1,reference:patch.verificationReference||null,clinicId:patch.invitation?.id||p.invitation?.id||p.clinic?.id||null,kind:action==='asset'?b.kind:null});
  const notification=mail?enqueue(tx,db,uid,target.email,action,rev+1,at):null;
  return {status:patch.status||p.status,revision:rev+1,clinicalEnabled:false,...(notification?{notification}:{})};
 });
 };
}
function refFile(db,uid,kind){return db.doc('productionProfessionalApplications/'+uid+'/privateImages/'+kind)}

