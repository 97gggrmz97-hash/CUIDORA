import {pack,unpack} from './clinical-storage.mjs';
const invalid=()=>{throw Error('Invalid notification provider')};
const ids=v=>typeof v==='string'&&/^\d{6,30}$/.test(v);
const mail=v=>typeof v==='string'&&v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
export const whatsappBody='Há uma atualização na sua agenda. Consulte sua conta na CUIDORA.';
export const noticeRef=(db,c,channel)=>db.doc('clinicalWorkspaces/'+c.ownerUid+'/noticeConfig/'+channel);
export function usableNotice(ref,s,c){
 const d=s.data();return s.exists&&d.ownerUid===c.ownerUid&&d.clinicId===c.clinicId&&d.active===true&&d.protectedV1?{...unpack(ref.path,d),verifiedAt:d.verifiedAt}:null;
}
export async function readNotice(tx,db,c,channel){const r=noticeRef(db,c,channel);return usableNotice(r,await tx.get(r),c)}
async function request(send,url,token,body){
 const r=await send(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!r.ok)invalid();return r.json();
}
export async function validateProvider(b,{email,send=fetch}={}){
 if(b.confirmed!==true||!['email','whatsapp'].includes(b.channel)||typeof b.token!=='string'||b.token.length<16||b.token.length>4096||/[\r\n\s]/.test(b.token))invalid();
 if(b.channel==='email'){
  if(!mail(b.from)||!mail(email)||!/^re_[A-Za-z0-9_-]+$/.test(b.token))invalid();
  const r=await request(send,'https://api.resend.com/emails',b.token,{from:b.from,to:[email],subject:'CUIDORA | Validação do remetente',text:'Sua conta de e-mail foi configurada na CUIDORA. Esta é uma mensagem de teste solicitada por você.'});
  if(typeof r.id!=='string'||!r.id)invalid();
  return {token:b.token,from:b.from};
 }
 if(!ids(b.phoneId)||!ids(b.wabaId)||typeof b.version!=='string'||!/^v\d{1,2}\.\d$/.test(b.version)||typeof b.template!=='string'||!/^[a-z0-9_]{1,128}$/.test(b.template))invalid();
 const base='https://graph.facebook.com/'+b.version+'/';
 const phones=await request(send,base+b.wabaId+'/phone_numbers?fields=id,verified_name,display_phone_number&limit=100',b.token);
 if(!phones.data?.some(x=>x.id===b.phoneId))invalid();
 const templates=await request(send,base+b.wabaId+'/message_templates?fields=name,language,status,category,components&name='+encodeURIComponent(b.template)+'&limit=100',b.token);
 if(!templates.data?.some(x=>x.name===b.template&&x.language==='pt_BR'&&x.status==='APPROVED'&&x.category==='UTILITY'&&x.components?.length===1&&x.components[0].type==='BODY'&&x.components[0].text===whatsappBody))invalid();
 return {token:b.token,phoneId:b.phoneId,wabaId:b.wabaId,version:b.version,template:b.template};
}
export const noticeProviderActions=new Set(['notice_provider_status','notice_provider_connect','notice_provider_disable']);
export async function noticeProvider({db,auth,claims,check,now,send=fetch},b){
 const context=async tx=>{const [a]=await check(tx);return {ownerUid:claims.uid,clinicId:a.data().clinic?.id||null}};
 const txrun=fn=>db.runTransaction(async tx=>fn(tx,await context(tx)));
 const at=()=>now().toISOString();
 const audit=(tx,c,action,channel)=>tx.create(db.collection('clinicalWorkspaces/'+c.ownerUid+'/audit').doc(),{actorUid:c.ownerUid,ownerUid:c.ownerUid,clinicId:c.clinicId,action,channel,at:at()});
 if(b.action==='notice_provider_status')return txrun(async(tx,c)=>{
  const result={};for(const k of ['email','whatsapp']){const p=await readNotice(tx,db,c,k);result[k]={active:!!p,verifiedAt:p?.verifiedAt||null}}return result;
 });
 if(!['email','whatsapp'].includes(b.channel)||b.confirmed!==true)invalid();
 if(b.action==='notice_provider_disable')return txrun(async(tx,c)=>{const r=noticeRef(db,c,b.channel),s=await tx.get(r);if(s.exists&&(s.data().ownerUid!==c.ownerUid||s.data().clinicId!==c.clinicId))invalid();if(s.exists)tx.delete(r);audit(tx,c,'notice_provider_disabled',b.channel);return {ok:true}});
 const initial=await txrun(async(tx,c)=>{const r=noticeRef(db,c,b.channel),s=await tx.get(r);if(s.exists&&(s.data().ownerUid!==c.ownerUid||s.data().clinicId!==c.clinicId))invalid();return {...c,stamp:s.data()?.verifiedAt||null}});
 const u=await auth.getUser(claims.uid);if(u.disabled||!u.emailVerified)invalid();
 const data=await validateProvider(b,{email:u.email,send});
 return txrun(async(tx,c)=>{const r=noticeRef(db,c,b.channel),s=await tx.get(r);if(c.clinicId!==initial.clinicId||(s.data()?.verifiedAt||null)!==initial.stamp||s.exists&&(s.data().ownerUid!==c.ownerUid||s.data().clinicId!==c.clinicId))invalid();
  tx.set(r,{...pack(r.path,data),ownerUid:c.ownerUid,clinicId:c.clinicId,active:true,verifiedAt:at()});audit(tx,c,'notice_provider_connected',b.channel);return {ok:true};
 });
}
