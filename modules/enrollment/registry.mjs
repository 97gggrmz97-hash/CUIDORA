import {createHmac,randomBytes,createHash} from 'node:crypto';
import {identity} from './vault.mjs';
import {pack,unpack,sameWorkspace} from './clinical-storage.mjs';
import {validateModalities} from './modalities.mjs';
const invalid=(code='field')=>{throw Error('Invalid '+code)};
const deny=()=>{throw Error('Forbidden')};
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s);
const clean=(s,n=160,required=false)=>{
 if(s==null&&!required)return '';
 if(typeof s!=='string'||s.length>n||(required&&!s.trim()))invalid();
 return s.trim().replace(/\s+/g,' ');
};
export const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
const digits=(s,pattern,code)=>{
 const value=clean(s,40);
 if(!value)return '';
 const d=value.replace(/\D/g,'');
 if(!/^[+() .\d-]+$/.test(value)||!pattern.test(d))invalid(code);
 return d;
};
const email=s=>{
 const v=clean(s).toLowerCase();
 if(v&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))invalid('email');
 return v;
};
function contact(b){
 let cpf='';
 if(clean(b.cpf,20)){try{cpf=identity({cpf:b.cpf,birth:'1900-01-01'}).cpf}catch{invalid('cpf')}}
 const state=clean(b.state,2).toUpperCase();
 if(state&&!('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ').includes(state)))invalid('state');
 return {name:clean(b.name,160,true),cpf,phone:digits(b.phone,/^\d{10,13}$/,'phone'),whatsapp:digits(b.whatsapp,/^\d{10,13}$/,'phone'),email:email(b.email),address:clean(b.address,300),number:clean(b.number,20),complement:clean(b.complement,120),neighborhood:clean(b.neighborhood,100),cep:digits(b.cep,/^\d{8}$/,'cep'),city:clean(b.city,120),state};
}
const day=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(now);
export function minor(birth,now){
 const today=day(now);
 return Number(today.slice(0,4))-Number(birth.slice(0,4))-(today.slice(5)<birth.slice(5)?1:0)<18;
}
export function patientFields(b,now=new Date()){
 const birthDate=b.birthDate;
 if(typeof birthDate!=='string'||!/^\d{4}-\d\d-\d\d$/.test(birthDate)||!Number.isFinite(Date.parse(birthDate))||new Date(birthDate).toISOString().slice(0,10)!==birthDate||birthDate>day(now)||birthDate<'1900-01-01')invalid('date');
 return {...validateModalities(b),...contact(b),birthDate,preferredName:clean(b.preferredName,120),contactPreference:clean(b.contactPreference,80),sex:clean(b.sex,40),occupation:clean(b.occupation,120),school:clean(b.school,160),emergencyName:clean(b.emergencyName),emergencyPhone:digits(b.emergencyPhone,/^\d{10,13}$/,'phone'),insurance:clean(b.insurance,100),insuranceNumber:clean(b.insuranceNumber,80),referral:clean(b.referral,120)};
}
export function guardianFields(b){
 const g=contact(b);
 if(!g.phone&&!g.whatsapp)invalid('guardian');
 return {...g,relationship:clean(b.relationship,80,true),legalRepresentative:b.legalRepresentative===true,financial:b.financial===true};
}
export function intake(b,now){
 const patient=patientFields(b,now);
 if(!Array.isArray(b.guardians||[])||(b.guardians||[]).length>10)invalid('guardian');
 const guardians=(b.guardians||[]).map(guardianFields);
 if(minor(patient.birthDate,now)&&!guardians.some(g=>g.legalRepresentative))invalid('minor');
 const ids=[patient,...guardians].map(g=>g.cpf).filter(Boolean);
 if(new Set(ids).size!==ids.length)invalid('cpf');
 return {patient,guardians};
}
const hash=x=>createHash('sha256').update(x).digest('hex');
export function scope(p,w){return {clinic:p.clinic?.id||null,epoch:w.grantEpoch||0}}
const inScope=(i,p,w)=>i.clinic===scope(p,w).clinic&&i.epoch===scope(p,w).epoch;
export async function reserve(tx,db,uid,clinic,patientId,data,previous,override){
 const keys=p=>p?['name:'+fold(p.name)+'|'+p.birthDate,...(p.cpf?['cpf:'+p.cpf]:[])]:[];
 const prior=keys(previous),next=keys(data),writes=[];
 for(const k of new Set([...prior,...next])){
  const tag=createHmac('sha256',Buffer.from(process.env.CUIDORA_CLINICAL_KEY_V1,'hex')).update(JSON.stringify([uid,clinic,k])).digest('hex');
  const ref=db.doc('clinicalWorkspaces/'+uid+'/identityIndex/'+tag),snap=await tx.get(ref);
  const others=(snap.data()?.patients||[]).filter(x=>x!==patientId);
  if(next.includes(k)){
   if(others.length&&k.startsWith('cpf:'))invalid('duplicate cpf');
   if(others.length&&!prior.includes(k)&&override!==true)invalid('similar');
   others.push(patientId);
  }
  writes.push(()=>others.length?tx.set(ref,{patients:others}):snap.exists&&tx.delete(ref));
 }
 writes.forEach(fn=>fn());
}
export function saveNew(tx,ref,uid,clinic,values,at){
 tx.create(ref,{...pack(ref.path,values.patient),ownerUid:uid,clinicId:clinic,status:'active',createdAt:at,updatedAt:at,version:0});
 for(const g of values.guardians){
  const r=ref.collection('guardians').doc();
  tx.create(r,{...pack(r.path,g),createdAt:at,authorUid:uid,version:0,active:true});
 }
}
const inviteRef=(db,uid,key)=>db.doc('clinicalWorkspaces/'+uid+'/admissions/'+key);
const inboxRef=(db,uid,key)=>db.doc('portalRegistrations/'+uid+'/requests/'+key);
export async function patientPortal({db,auth,now},claims,b){
 const uid=claims.uid;
 if(b.action==='my_requests'){
  const docs=await db.collection('portalRegistrations/'+uid+'/requests').orderBy('at','desc').limit(100).get();
  const requests=[];
  for(const row of docs.docs){
   const item=row.data();
   if(item.status==='linked'){
    const [a,w,r]=await Promise.all([db.doc('productionProfessionalApplications/'+item.owner).get(),db.doc('productionProfessionalWorkspaces/'+item.owner).get(),db.doc('clinicalWorkspaces/'+item.owner+'/patients/'+item.patient).get()]);
    if(!a.exists||!w.exists||a.data().status!=='approved'||!inScope(item,a.data(),w.data())||!r.exists||r.data().status!=='active'||!sameWorkspace(r.data(),a.data(),item.owner)){requests.push({at:item.at,status:'inactive'});continue}
   }
   requests.push({at:item.at,status:item.status});
  }
  return {requests};
 }
 if(b.action!=='submit_intake')deny();
 const parts=String(b.code||'').trim().split('.');
 if(parts.length!==2||!id(parts[0])||!/^[-_a-zA-Z0-9]{43}$/.test(parts[1])||parts[0]===uid)deny();
 const owner=parts[0],key=hash(parts[1]),ref=inviteRef(db,owner,key),time=now();
 const target=await auth.getUser(owner);
 if(target.disabled||!target.emailVerified)deny();
 const values=intake({...b,modalities:['therapy'],exams:[],areas:[]},time);
 const mail=claims.email.toLowerCase();
 if(b.confirmed!==true||!(values.guardians.some(g=>g.legalRepresentative&&g.email===mail)||(!minor(values.patient.birthDate,time)&&values.patient.email===mail)))invalid('contact');
 return db.runTransaction(async tx=>{
  const a=await tx.get(db.doc('productionProfessionalApplications/'+owner)),w=await tx.get(db.doc('productionProfessionalWorkspaces/'+owner)),i=await tx.get(ref);
  if(!a.exists||!w.exists||!i.exists||a.data().status!=='approved'||a.data().email!==target.email||a.data().environment!=='production'||w.data().ownerUid!==owner||w.data().environment!=='production'||w.data().clinicalEnabled!==true||!inScope(i.data(),a.data(),w.data())||i.data().status!=='invited'||i.data().expires<=time.toISOString())deny();
  const dest=unpack(ref.path,i.data());
  if(dest.mail!==mail)deny();
  const at=time.toISOString();
  tx.update(ref,{status:'pending',submittedAt:at,account:uid,...pack(ref.path,{values,mail})});
  tx.create(inboxRef(db,uid,key),{owner,at,status:'pending',...scope(a.data(),w.data())});
  tx.create(db.collection('clinicalWorkspaces/'+owner+'/audit').doc(),{actorUid:uid,action:'portal_submitted',at,requestId:key});
  return {status:'pending'};
 });
}
export async function admissions({db,uid,check,log,collection,now},b){
 const at=now().toISOString();
 if(b.action==='intake_list'){
  const [a,w]=await check();
  const rows=await db.collection('clinicalWorkspaces/'+uid+'/admissions').orderBy('at','desc').limit(100).get();
  return {items:rows.docs.filter(r=>inScope(r.data(),a.data(),w.data())&&['pending','linked','invited'].includes(r.data().status)&&!(r.data().status==='invited'&&r.data().expires<=at)).map(r=>{
   const d=r.data();return {id:r.id,status:d.status,at:d.at,expires:d.expires,patient:d.patient||null,...unpack(r.ref.path,d.protectedV1?{protectedV1:d.protectedV1}:{})};
  })};
 }
 if(b.action==='intake_invite'){
  const mail=email(b.email);if(!mail)invalid('email');
  const secret=randomBytes(32).toString('base64url'),key=hash(secret),ref=inviteRef(db,uid,key);
  return db.runTransaction(async tx=>{
   const [a,w]=await check(tx);
   const expires=new Date(now().getTime()+72*3600000).toISOString();
   tx.create(ref,{at,expires,status:'invited',...scope(a.data(),w.data()),...pack(ref.path,{mail})});
   log(tx,'portal_invited',null,{requestId:key});return {code:uid+'.'+secret,expires};
  });
 }
 if(!id(b.id))invalid();
 const ref=inviteRef(db,uid,b.id);
 return db.runTransaction(async tx=>{
  const [a,w]=await check(tx),row=await tx.get(ref),r=row.data();
  if(!row.exists||!inScope(r,a.data(),w.data()))deny();
  if(b.action==='intake_cancel'){
   if(!['pending','linked','invited'].includes(r.status))invalid();
   if(r.account)tx.update(inboxRef(db,r.account,b.id),{status:'cancelled',at});
   tx.set(ref,{status:'cancelled',at,...scope(a.data(),w.data())});
   log(tx,'portal_cancelled',r.patient||null,{requestId:b.id});return {ok:true};
  }
  if(b.action!=='intake_approve'||r.status!=='pending'||b.confirmed!==true)deny();
  const {values,mail}=unpack(ref.path,r);
  const patient=values.patient,link=!!b.existing;
  if(link&&!id(b.existing))invalid();
  const record=link?collection.doc(b.existing):collection.doc();
  if(link){
   const x=await tx.get(record);if(!x.exists||!sameWorkspace(x.data(),a.data(),uid)||x.data().status!=='active')deny();
   const old=unpack(record.path,x.data());
   if(old.birthDate!==patient.birthDate||fold(old.name)!==fold(patient.name)||(old.cpf&&old.cpf!==patient.cpf))invalid('match');
   const g=await tx.get(record.collection('guardians').limit(30));
   if(!(!minor(old.birthDate,now())&&old.email===mail)&&!g.docs.some(y=>{const v=unpack(y.ref.path,y.data());return v.active!==false&&v.legalRepresentative&&v.email===mail}))invalid('match');
  }else{
   await reserve(tx,db,uid,r.clinic,record.id,patient,null,b.distinct);
   saveNew(tx,record,uid,r.clinic,values,at);
  }
  tx.update(inboxRef(db,r.account,b.id),{status:'linked',patient:record.id,at});
  tx.set(ref,{status:'linked',at,account:r.account,patient:record.id,...scope(a.data(),w.data()),...pack(ref.path,{mail})});
  log(tx,link?'portal_linked':'portal_patient_created',record.id,{requestId:b.id});return {id:record.id};
 });
}
