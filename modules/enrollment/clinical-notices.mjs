import {createHash} from 'node:crypto';
import {authorizeRealBooking} from './portal-booking-real.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const env=process.env,mailReady=()=>!!(env.RESEND_API_KEY&&env.CUIDORA_EMAIL_FROM);
const waReady=()=>!!(env.CUIDORA_WHATSAPP_TOKEN&&/^\d+$/.test(env.CUIDORA_WHATSAPP_PHONE_ID||'')&&/^v\d+\.\d+$/.test(env.CUIDORA_WHATSAPP_API_VERSION||'')&&/^[a-z0-9_]+$/.test(env.CUIDORA_WHATSAPP_TEMPLATE||''));
export const noticeReady=()=>mailReady()||waReady();
export const noticeGuestActions=new Set(['portal_notice_settings','portal_notice_update']);
export const noticeOwnerActions=new Set(['portal_notice_verify_phone']);
const phone=v=>{const n=String(v||'').replace(/\D/g,'');return /^55\d{10,11}$/.test(n)?n:/^\d{10,11}$/.test(n)?'55'+n:null};
const prefs=(db,ctx,requestId)=>db.doc('clinicalWorkspaces/'+ctx.ownerUid+'/noticePreferences/'+requestId);
export function noticeEvent(tx,db,{ownerUid,clinicId,patientId,epoch,action,at}){
 if(!['agenda_created','agenda_rescheduled','agenda_status_changed','real_portal_booking_created','real_portal_booking_changed'].includes(action)||!patientId)return;
 tx.create(db.collection('clinicalNoticeOutbox').doc(),{ownerUid,clinicId,patientId,epoch,action,at,status:'pending'});
}
export async function noticeSettings({db,auth,claims,check,now},b){
 const guest=noticeGuestActions.has(b.action),at=()=>now().toISOString();
 return db.runTransaction(async tx=>{
  let ctx;
  if(guest)ctx=await authorizeRealBooking({db,tx,claims,requestId:b.requestId,now,auth});
  else{
   const [a]=await check(tx);if(typeof b.requestId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(b.requestId)||b.confirmed!==true)throw Error('Invalid contact');
   const r=await tx.get(db.doc('clinicalWorkspaces/'+claims.uid+'/admissions/'+b.requestId));if(!r.exists||r.data().clinic!==(a.data().clinic?.id||null)||r.data().patient!==b.patientId)throw Error('Forbidden');
   const u=await auth.getUser(r.data().account);if(u.disabled||!u.emailVerified||!u.email)throw Error('Forbidden');
   ctx=await authorizeRealBooking({db,tx,claims:{uid:r.data().account,email:u.email,email_verified:true},requestId:b.requestId,now,auth});if(ctx.ownerUid!==claims.uid)throw Error('Forbidden');
  }
  const ref=prefs(db,ctx,b.requestId),snapshot=await tx.get(ref),current=snapshot.data()||{},n=phone(ctx.contactPhone);
  const valid=current.accountUid===ctx.accountUid&&current.clinicId===ctx.clinicId&&current.epoch===ctx.epoch;
  const phoneVerified=valid&&!!n&&current.phoneHash===hash(n);
  const safe={email:valid&&current.email===true,whatsapp:phoneVerified&&current.whatsapp===true,phoneVerified,mailConfigured:mailReady(),whatsappConfigured:waReady()};
  if(b.action==='portal_notice_settings')return safe;
  const base={accountUid:ctx.accountUid,clinicId:ctx.clinicId,epoch:ctx.epoch,updatedAt:at()};
  if(b.action==='portal_notice_verify_phone'){
   if(!n||phone(b.phone)!==n)throw Error('Invalid contact');
   tx.set(ref,{...base,phoneHash:hash(n),email:safe.email,whatsapp:false,verifiedBy:claims.uid});return {ok:true};
  }
  if(typeof b.email!=='boolean'||typeof b.whatsapp!=='boolean'||b.whatsapp&&!phoneVerified)throw Error('Invalid contact');
  tx.set(ref,{...base,phoneHash:phoneVerified?current.phoneHash:null,email:b.email,whatsapp:b.whatsapp});return {ok:true};
 });
}
// Each delivery is claimed before contacting the provider. Unknown outcomes require review, never blind duplicate delivery.
export async function drainClinicalNotices({db,auth,now=()=>new Date(),send=fetch},batch=10){
 if(!noticeReady())return;
 const jobs=await db.collection('clinicalNoticeOutbox').where('status','==','pending').limit(batch).get();
 for(const job of jobs.docs){
  const event=job.data();if(now().getTime()-Date.parse(event.at)>7*86400000){await job.ref.update({status:'expired'});continue}
  const owner=event.ownerUid,links=await db.collection('clinicalWorkspaces/'+owner+'/admissions').where('patient','==',event.patientId).limit(101).get();
  if(links.docs.length>100){await job.ref.update({status:'review'});continue}
  let retry=false;
  for(const link of links.docs){const l=link.data();if(l.status!=='linked'||l.clinic!==event.clinicId||l.epoch!==event.epoch)continue;
   try{
    const u=await auth.getUser(l.account);if(u.disabled||!u.emailVerified||!u.email)continue;
    for(const channel of ['email','whatsapp']){
     if(channel==='email'&&!mailReady()||channel==='whatsapp'&&!waReady())continue;
     const ref=job.ref.collection('deliveries').doc(hash(link.id+':'+channel));
     const destination=await db.runTransaction(async tx=>{
      const ctx=await authorizeRealBooking({db,tx,claims:{uid:l.account,email:u.email,email_verified:true},requestId:link.id,now,auth});
      if(ctx.ownerUid!==owner||ctx.patientId!==event.patientId||ctx.epoch!==event.epoch||ctx.clinicId!==event.clinicId)return null;
      const p=await tx.get(prefs(db,ctx,link.id)),sent=await tx.get(ref),v=p.data();const n=phone(ctx.contactPhone);
      if(sent.exists||!p.exists||v.accountUid!==ctx.accountUid||v.clinicId!==ctx.clinicId||v.epoch!==ctx.epoch||v[channel]!==true||channel==='whatsapp'&&(!n||v.phoneHash!==hash(n)))return null;
      tx.create(ref,{channel,status:'claimed',at:now().toISOString()});return channel==='email'?u.email:n;
     });
     if(!destination)continue;
     try{
      const response=channel==='email'?await send('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':ref.id+'-'+job.id},body:JSON.stringify({from:env.CUIDORA_EMAIL_FROM,to:[destination],subject:'CUIDORA | Atualização na agenda',text:'Há uma atualização de agendamento. Consulte sua conta no portal CUIDORA. Não envie informações clínicas por e-mail.'})}):
      await send('https://graph.facebook.com/'+env.CUIDORA_WHATSAPP_API_VERSION+'/'+env.CUIDORA_WHATSAPP_PHONE_ID+'/messages',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.CUIDORA_WHATSAPP_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:destination,type:'template',template:{name:env.CUIDORA_WHATSAPP_TEMPLATE,language:{code:'pt_BR'}}})});
      await ref.update({status:response.ok?'accepted':'review',finishedAt:now().toISOString()});
     }catch{await ref.update({status:'review'});}
    }
   }catch(err){if(err.message!=='Forbidden'&&err.code!=='auth/user-not-found')retry=true;}
  }
  if(!retry)await job.ref.update({status:'processed',processedAt:now().toISOString()});
 }
}
