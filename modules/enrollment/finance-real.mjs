import {createHash,randomUUID,createHmac,timingSafeEqual} from 'node:crypto';
import {pixConfig,pixPayload,pixQr} from './pix.mjs';
import {validDate} from './agenda.mjs';
import {pack,unpack,sameWorkspace} from './clinical-storage.mjs';
import {authorizeRealBooking} from './portal-booking-real.mjs';
export const financeOwnerActions=new Set(['finance_list_real','finance_add_real','finance_settle_real','finance_cancel_real','finance_receipt_real','finance_provider_status','finance_provider_validate','finance_provider_connect','finance_checkout_verify','finance_fiscal_record','finance_fiscal_read','finance_pix_status','finance_pix_save','finance_pix_disable','finance_pix_payload']);
export const financePatientActions=new Set(['portal_finance_list','portal_finance_receipt','portal_finance_checkout','portal_finance_verify','portal_finance_pix_payload']);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const cents=x=>Number.isSafeInteger(x)&&x>0&&x<=100000000;
const deny=()=>{throw Error('Forbidden')};
const text=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)throw Error('Invalid finance');return x.trim()};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(now());
const amount=n=>(n/100).toFixed(2);
const safe=x=>({id:x.id,kind:x.kind,cents:x.cents,date:x.date,dueDate:x.dueDate??x.date,status:x.status,version:x.version??0,category:x.category||'Atendimento',patientId:x.patientId||null,paidAt:x.paidAt||null,method:x.method||null,appointmentId:x.appointmentId||null,fiscalStatus:x.fiscalStatus||'not_recorded',checkout:x.checkout?{orderId:x.checkout.orderId||null,status:x.checkout.status||'pending'}:null});
export function ledgerRef(db,uid,entryId){return db.doc('clinicalWorkspaces/'+uid+'/financeEntries/'+entryId)}
export function bookingLedger({ownerUid,clinicId,patientId,appointmentId,cents,date,at}){
 return {id:'portal_'+appointmentId,kind:'income',ownerUid,clinicId,patientId,appointmentId,cents,date,dueDate:date,status:'pending',category:'Atendimento',synthetic:false,version:0,createdAt:at};
}
// Merchant credentials are individual, encrypted and never returned to the browser.
async function mp(token,path,opts={},send=fetch){
 const r=await send('https://api.mercadopago.com'+path,{...opts,headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json',...opts.headers},redirect:'error',signal:AbortSignal.timeout(9500)});
 if(!r.ok)throw Error('Payment provider unavailable');
 return r.json();
}
function checkoutURL(v){
 if(typeof v!=='string')throw Error('Payment provider unavailable');
 const u=new URL(v);
 if(u.protocol!=='https:'||u.username||u.password||!(u.hostname==='mercadopago.com.br'||u.hostname.endsWith('.mercadopago.com.br')||u.hostname==='mercadopago.com'||u.hostname.endsWith('.mercadopago.com')))throw Error('Payment provider unavailable');
 return u.href;
}
function resultState(o,row){
 if(o.id!==row.checkout.orderId||o.external_reference!==row.checkout.reference||String(o.total_amount)!==amount(row.cents)||o.currency!=='BRL'||String(o.user_id)!==row.checkout.merchantId)throw Error('Invalid payment integrity');
 if(o.status==='processed'&&o.status_detail==='accredited'){
  const ps=o.transactions?.payments;
  if(String(o.total_paid_amount)!==amount(row.cents)||!Array.isArray(ps)||ps.length!==1||String(ps[0].amount)!==amount(row.cents)||ps[0].status!=='processed'||ps[0].status_detail!=='accredited')throw Error('Invalid payment integrity');
  return 'paid';
 }
 if(['canceled','expired','failed'].includes(o.status))return 'closed';
 if(o.status==='refunded'||o.status_detail==='partially_refunded'||o.status==='charged_back')return 'review';
 return 'pending';
}
export async function realFinance({db,auth,claims,check,now=()=>new Date(),send=fetch},b){
 const guest=financePatientActions.has(b.action);
 if(!guest&&!financeOwnerActions.has(b.action))deny();
 const context=async tx=>{
  if(guest){const c=await authorizeRealBooking({db,tx,claims,requestId:b.requestId,now,auth});if(!c.financialAuthorized)deny();return c;}
  const [a,w]=await check(tx);return {ownerUid:claims.uid,accountUid:claims.uid,clinicId:a.data().clinic?.id||null,epoch:w.data().grantEpoch||0,profile:a.data(),role:'owner'};
 };
 const txrun=fn=>db.runTransaction(async tx=>fn(tx,await context(tx)));
 const at=()=>now().toISOString();
 const refs=(ctx,entryId)=>ledgerRef(db,ctx.ownerUid,entryId);
 const conf=ctx=>db.doc('clinicalWorkspaces/'+ctx.ownerUid+'/financeConfig/merchant');
 const same=(r,c)=>r?.ownerUid===c.ownerUid&&r.clinicId===c.clinicId&&r.synthetic===false;
 const audit=(tx,c,action,extra={})=>tx.create(db.collection('clinicalWorkspaces/'+c.ownerUid+'/audit').doc(),{actorUid:c.accountUid,ownerUid:c.ownerUid,clinicId:c.clinicId,action,at:at(),...extra});
 const patient=async(tx,c,pid)=>{
  if(!id(pid))deny();
  const ref=db.doc('clinicalWorkspaces/'+c.ownerUid+'/patients/'+pid),s=await tx.get(ref);
  if(!s.exists||s.data().ownerUid!==c.ownerUid||s.data().clinicId!==c.clinicId||!s.data().protectedV1||guest&&pid!==c.patientId)deny();
  return {ref,p:unpack(ref.path,s.data())};
 };
 async function entry(tx,c){
  if(!id(b.id))throw Error('Invalid finance');
  const r=refs(c,b.id),s=await tx.get(r),x=s.data();
  if(!s.exists||!same(x,c)||x.id!==b.id||guest&&x.patientId!==c.patientId)deny();
  let mirror=null;
  if(x.patientId){
   const {ref}=await patient(tx,c,x.patientId);mirror=ref.collection('finance').doc(b.id);
   const m=await tx.get(mirror);if(!m.exists||!same(m.data(),c)||m.data().cents!==x.cents||m.data().status!==x.status||(m.data().version??0)!==(x.version??0))throw Error('Invalid finance integrity');
  }
  return {r,x,mirror};
 }
 const patch=(tx,e,values)=>{tx.update(e.r,values);if(e.mirror)tx.update(e.mirror,values)};
 async function merchant(tx,c){
  const ref=conf(c),s=await tx.get(ref);
  if(!s.exists||!same(s.data(),c)||!s.data().protectedV1)throw Error('Invalid payment provider');
  return {...unpack(ref.path,s.data()),ref};
 }
 const pixRef=c=>db.doc('clinicalWorkspaces/'+c.ownerUid+'/financeConfig/pix');
 const readPix=async(tx,c)=>{const r=pixRef(c),s=await tx.get(r);return s.exists&&same(s.data(),c)&&s.data().active===true&&s.data().protectedV1?unpack(r.path,s.data()):null};
 if(b.action==='finance_pix_status')return txrun(async(tx,c)=>{const p=await readPix(tx,c);return {active:!!p,keyType:p?.keyType||null,masked:p?'••••'+p.key.slice(-4):null,name:p?.name||null,city:p?.city||null}});
 if(['finance_pix_save','finance_pix_disable'].includes(b.action))return txrun(async(tx,c)=>{
  const r=pixRef(c),s=await tx.get(r);if(s.exists&&!same(s.data(),c))deny();
  if(b.confirmed!==true)throw Error('Invalid Pix configuration');
  if(b.action==='finance_pix_save'){const p=pixConfig(b);tx.set(r,{...pack(r.path,p),active:true,ownerUid:c.ownerUid,clinicId:c.clinicId,synthetic:false,updatedAt:at()});}
  else if(s.exists)tx.delete(r);
  audit(tx,c,b.action);return {ok:true};
 });
 if(['finance_pix_payload','portal_finance_pix_payload'].includes(b.action))return txrun(async(tx,c)=>{
  const {x}=await entry(tx,c),p=await readPix(tx,c);
  if(!p||x.kind!=='income'||x.status!=='pending'||!x.patientId||x.checkout&&x.checkout.status!=='closed')throw Error('Invalid Pix configuration');
  const txid=hash([c.ownerUid,c.clinicId,x.id]).slice(0,25).toUpperCase(),payload=pixPayload(p,x.cents,txid);
  audit(tx,c,'finance_pix_generated',{entryId:x.id});return {payload,qr:pixQr(payload),key:p.key,name:p.name,cents:x.cents,txid};
 });
 if(b.action==='finance_provider_status')return txrun(async(tx,c)=>{const s=await tx.get(conf(c)),valid=s.exists&&same(s.data(),c)&&!!s.data().protectedV1;return {connected:valid,merchantId:valid?s.data().merchantId:null,webhookConfigured:valid&&s.data().webhookConfigured===true,verifiedAt:valid?s.data().verifiedAt||null:null}});
 if(b.action==='finance_provider_validate'){
  const initial=await txrun(async(tx,c)=>{const r=conf(c),s=await tx.get(r);if(!s.exists||!same(s.data(),c)||!s.data().protectedV1)throw Error('Invalid payment provider');return {id:s.data().merchantId,stamp:s.data().updatedAt,token:unpack(r.path,s.data()).accessToken}});
  const u=await mp(initial.token,'/users/me',{},send);if(String(u.id)!==initial.id||u.site_id!=='MLB')throw Error('Invalid payment provider');
  return txrun(async(tx,c)=>{const r=conf(c),s=await tx.get(r);if(!s.exists||!same(s.data(),c)||s.data().merchantId!==initial.id||s.data().updatedAt!==initial.stamp||unpack(r.path,s.data()).accessToken!==initial.token)deny();tx.update(r,{verifiedAt:at()});audit(tx,c,'finance_merchant_verified');return {connected:true,verifiedAt:at(),webhookConfigured:s.data().webhookConfigured===true};});
 }
 if(b.action==='finance_provider_connect'){
  if(typeof b.accessToken!=='string'||!/^APP_USR-[A-Za-z0-9_-]{20,250}$/.test(b.accessToken)||b.confirmed!==true)throw Error('Invalid payment provider');
  if(b.webhookSecret!==undefined&&b.webhookSecret!==''&&(typeof b.webhookSecret!=='string'||b.webhookSecret.length<16||b.webhookSecret.length>250))throw Error('Invalid payment provider');
  const u=await mp(b.accessToken,'/users/me',{},send);
  if(!u.id||u.site_id!=='MLB')throw Error('Invalid payment provider');
  return txrun(async(tx,c)=>{
   const r=conf(c),s=await tx.get(r);
   if(s.exists&&(!same(s.data(),c)||s.data().merchantId!==String(u.id)))throw Error('Invalid payment merchant change');
   const webhookSecret=b.webhookSecret||(s.exists&&s.data().protectedV1?unpack(r.path,s.data()).webhookSecret||null:null);
   tx.set(r,{...pack(r.path,{accessToken:b.accessToken,webhookSecret}),webhookConfigured:!!webhookSecret,ownerUid:c.ownerUid,clinicId:c.clinicId,synthetic:false,merchantId:String(u.id),updatedAt:at(),verifiedAt:at()});audit(tx,c,'finance_merchant_connected');return {connected:true};
  });
 }
 if(b.action.endsWith('_list')||b.action==='finance_list_real')return txrun(async(tx,c)=>{
  if(!validDate(b.from)||!validDate(b.to)||b.to<b.from||Date.parse(b.to)-Date.parse(b.from)>366*86400000)throw Error('Invalid date range');
  const q=await tx.get(db.collection('clinicalWorkspaces/'+c.ownerUid+'/financeEntries').where('date','>=',b.from).where('date','<=',b.to).orderBy('date').limit(3001));
  if(q.docs.length>3000)throw Error('Invalid date range');
  const items=[],names=new Map();
  for(const d of q.docs){const r=d.data();if(!same(r,c)||guest&&r.patientId!==c.patientId)continue;
   if(!guest&&r.patientId){
    if(!names.has(r.patientId)){try{names.set(r.patientId,(await patient(tx,c,r.patientId)).p.name)}catch(e){if(e.message!=='Forbidden')throw e;names.set(r.patientId,null)}}
    if(!names.get(r.patientId))continue;
   }
   const item=safe(r);if(guest){delete item.patientId;delete item.checkout;}else item.patientName=names.get(r.patientId)||null;items.push(item);
  }
  const totals={receipts:0,expenses:0,receivable:0,overdue:0,payable:0};
  for(const r of items){if(r.kind==='income'&&r.status==='paid')totals.receipts+=r.cents;if(r.kind==='expense'&&r.status==='paid')totals.expenses+=r.cents;if(r.kind==='income'&&r.status==='pending'){totals.receivable+=r.cents;if(r.dueDate<today(now))totals.overdue+=r.cents}if(r.kind==='expense'&&r.status==='pending')totals.payable+=r.cents;}
  const pix=!!(await readPix(tx,c)),online=await tx.get(conf(c));
  audit(tx,c,'finance_read');return {items,totals,payments:{pix,online:online.exists&&same(online.data(),c)&&!!online.data().protectedV1}};
 });
 if(b.action==='finance_add_real')return txrun(async(tx,c)=>{
  if(!['income','expense'].includes(b.kind)||!cents(b.cents)||!validDate(b.date)||!validDate(b.dueDate)||!id(b.operationId)||b.operationId.length<16)throw Error('Invalid finance');
  const category=text(b.category,100),pid=b.kind==='income'?b.patientId:null;
  let pr;if(pid)pr=(await patient(tx,c,pid)).ref;if(b.kind==='income'&&!pr)throw Error('Invalid patient');
  const eid=hash([c.ownerUid,c.clinicId,b.operationId]),r=refs(c,eid),s=await tx.get(r);
  const data={id:eid,kind:b.kind,ownerUid:c.ownerUid,clinicId:c.clinicId,patientId:pid??null,cents:b.cents,date:b.date,dueDate:b.dueDate,category,status:'pending',version:0,synthetic:false,createdAt:at()};
  if(s.exists){if(!same(s.data(),c)||['kind','patientId','cents','date','dueDate','category'].some(k=>s.data()[k]!==data[k]))throw Error('Invalid request');return {id:eid}}
  tx.create(r,data);if(pr)tx.create(pr.collection('finance').doc(eid),data);audit(tx,c,'finance_created',{entryId:eid});return {id:eid};
 });
 if(['finance_settle_real','finance_cancel_real'].includes(b.action))return txrun(async(tx,c)=>{
  const e=await entry(tx,c),x=e.x;
  if(x.status!=='pending'||x.checkout&&x.checkout.status!=='closed'||x.version!==b.version||b.confirmed!==true)throw Error('Invalid finance state');
  if(b.action==='finance_cancel_real'&&x.appointmentId)throw Error('Invalid portal booking');
  const paid=b.action==='finance_settle_real';
  if(paid&&!['pix','cash','card','transfer','other'].includes(b.method))throw Error('Invalid finance');
  const values={status:paid?'paid':'cancelled',version:x.version+1,updatedAt:at(),...(paid?{paidAt:at(),method:b.method,reference:text(b.reference,200)}:{cancelReason:text(b.reference,200)})};
  patch(tx,e,values);audit(tx,c,paid?'finance_settled':'finance_cancelled',{entryId:x.id});return {ok:true};
 });
 if(b.action.endsWith('_receipt')||b.action==='finance_receipt_real')return txrun(async(tx,c)=>{
  const {x}=await entry(tx,c);
  if(x.kind!=='income'||x.status!=='paid'||!x.patientId)throw Error('Invalid finance state');
  const {p}=await patient(tx,c,x.patientId),app=await tx.get(db.doc('productionProfessionalApplications/'+c.ownerUid));
  audit(tx,c,'finance_receipt_read',{entryId:x.id});
  // This is a payment acknowledgement, not a fiscal document or Receita Saúde receipt.
  return {receipt:{number:x.id,patientName:p.name,professionalName:app.data().displayName||app.data().name||'Profissional',cents:x.cents,paidAt:x.paidAt,method:x.method,fiscalStatus:x.fiscalStatus||'not_recorded'}};
 });
 if(['finance_fiscal_record','finance_fiscal_read'].includes(b.action))return txrun(async(tx,c)=>{
  const e=await entry(tx,c),x=e.x;
  if(x.kind!=='income'||x.status!=='paid'||!x.patientId)throw Error('Invalid finance state');
  if(b.action==='finance_fiscal_read'){
   const current=x.fiscalRecord?unpack(e.r.path+'/fiscal',x.fiscalRecord):null;
   const p=(await patient(tx,c,x.patientId)).p;
   audit(tx,c,'finance_fiscal_read',{entryId:x.id});return {fiscal:current,payment:{cents:x.cents,paidAt:x.paidAt,patientName:p.name,patientCpf:p.cpf||null}};
  }
  if(x.version!==b.version||b.confirmed!==true||!['receita_saude','nfse'].includes(b.documentType)||!['issued','cancelled'].includes(b.status)||!validDate(b.issuedDate)||b.issuedDate>today(now))throw Error('Invalid finance state');
  const prior=x.fiscalRecord?unpack(e.r.path+'/fiscal',x.fiscalRecord):null;
  const reference=text(b.reference,180);
  if(b.status==='cancelled'&&(!prior||prior.status!=='issued'||reference!==prior.reference||b.documentType!==prior.documentType||b.issuedDate!==prior.issuedDate))throw Error('Invalid finance state');
  if(b.status==='issued'&&prior?.status==='issued')throw Error('Invalid finance state');
  const data={documentType:b.documentType,reference,issuedDate:b.issuedDate,status:b.status,recordedAt:at()};
  const fiscalKey=db.doc('clinicalWorkspaces/'+c.ownerUid+'/fiscalReferences/'+hash([c.clinicId,b.documentType,reference])),existing=await tx.get(fiscalKey);
  if(existing.exists&&existing.data().entryId!==x.id)throw Error('Invalid finance state');
  const values={fiscalStatus:b.status,version:x.version+1,updatedAt:at()};
  tx.update(e.r,{...values,fiscalRecord:pack(e.r.path+'/fiscal',data)});
  if(e.mirror)tx.update(e.mirror,{...values});
  if(!existing.exists)tx.create(fiscalKey,{entryId:x.id,clinicId:c.clinicId});
  audit(tx,c,'finance_fiscal_'+b.status,{entryId:x.id});return {ok:true};
 });
 if(b.action==='portal_finance_checkout'){
  const prepared=await txrun(async(tx,c)=>{
   const e=await entry(tx,c),x=e.x;
   if(x.kind!=='income'||x.status!=='pending'||!cents(x.cents))throw Error('Invalid finance state');
   const m=await merchant(tx,c);
   if(x.checkout&&x.checkout.status!=='closed'){
    if(x.checkout.accountUid!==c.accountUid||x.checkout.merchantId!==m.merchantId)deny();
    return {x,merchant:m,ctx:c};
   }
   const priorIndex=x.checkout?.orderId?orderIndexRef(db,x.checkout.orderId):null,priorSnapshot=priorIndex?await tx.get(priorIndex):null;
   if(priorSnapshot?.exists)tx.update(priorIndex,{nextAt:null});
   const checkout={reference:randomUUID(),accountUid:c.accountUid,merchantId:m.merchantId,status:'creating',createdAt:at()};
   patch(tx,e,{checkout,version:x.version+1});audit(tx,c,'payment_checkout_requested',{entryId:x.id});
   return {x:{...x,checkout},merchant:m,ctx:c};
  });
  const {x,merchant:m}=prepared;
  if(x.checkout.orderId&&x.checkout.url)return {url:checkoutURL(x.checkout.url)};
  // External provider receives only a generic item and the verified payer email; no clinical details.
  const o=await mp(m.accessToken,'/v1/orders',{method:'POST',headers:{'X-Idempotency-Key':x.checkout.reference},body:JSON.stringify({type:'online',processing_mode:'manual',capture_mode:'automatic_async',total_amount:amount(x.cents),external_reference:x.checkout.reference,expiration_time:'P1D',payer:{email:claims.email},items:[{title:'Serviço profissional',quantity:1,unit_price:amount(x.cents)}]})},send);
  if(!id(o.id)||o.external_reference!==x.checkout.reference||String(o.total_amount)!==amount(x.cents)||o.currency!=='BRL'||String(o.user_id)!==x.checkout.merchantId)throw Error('Invalid payment integrity');
  const url=checkoutURL(o.checkout_url);
  return txrun(async(tx,c)=>{
   const e=await entry(tx,c);
   if(e.x.checkout?.reference!==x.checkout.reference||e.x.status!=='pending'||e.x.checkout.accountUid!==c.accountUid)deny();
   const ix=orderIndexRef(db,o.id),prior=await tx.get(ix);
   const indexData={orderId:o.id,reference:x.checkout.reference,ownerUid:c.ownerUid,clinicId:c.clinicId,entryId:x.id,nextAt:at()};
   if(prior.exists&&(prior.data().entryId!==x.id||prior.data().ownerUid!==c.ownerUid||prior.data().reference!==x.checkout.reference))throw Error('Invalid payment integrity');
   if(!prior.exists)tx.create(ix,indexData);
   patch(tx,e,{checkout:{...e.x.checkout,orderId:o.id,url,status:'pending'},version:e.x.version+1});
   audit(tx,c,'payment_checkout_created',{entryId:x.id});
   return {url};
  });
 }
 if(['finance_checkout_verify','portal_finance_verify'].includes(b.action)){
  const prep=await txrun(async(tx,c)=>{const e=await entry(tx,c);if(!e.x.checkout?.orderId)throw Error('Invalid payment state');const m=await merchant(tx,c);if(m.merchantId!==e.x.checkout.merchantId)deny();return {x:e.x,m}});
  const state=resultState(await mp(prep.m.accessToken,'/v1/orders/'+encodeURIComponent(prep.x.checkout.orderId),{},send),prep.x);
  return txrun(async(tx,c)=>{
   const e=await entry(tx,c),x=e.x;if(x.checkout?.reference!==prep.x.checkout.reference||x.cents!==prep.x.cents)throw Error('Invalid payment integrity');
   if(state==='pending'||x.checkout.status===state)return {status:x.status};
   if(state==='paid'&&x.status==='paid')return {status:'paid'};
   if(state==='paid'&&x.status!=='pending')throw Error('Invalid payment integrity');
   if(state==='closed'&&x.status!=='pending')throw Error('Invalid payment integrity');
   const values={checkout:{...x.checkout,status:state},version:x.version+1,updatedAt:at(),...(state==='paid'?{status:'paid',method:'mercado_pago',paidAt:at()}:(state==='review'?{status:'review'}:{}))};
   patch(tx,e,values);audit(tx,c,'payment_provider_'+state,{entryId:x.id});return {status:values.status||x.status};
  });
 }
 deny();
}

// The reconciliation index contains opaque identifiers only; it never contains patient names or clinical notes.
export const orderIndexRef=(db,orderId)=>db.doc('financeOrderIndex/'+hash(orderId));
export function verifyWebhook({orderId,requestId,signature,secret,now=Date.now()}){
 if(!id(orderId)||typeof requestId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(requestId)||typeof signature!=='string'||typeof secret!=='string'||secret.length<16)return false;
 const parts=Object.fromEntries(signature.split(',').map(x=>x.trim().split('=')));
 if(!/^\d{10,13}$/.test(parts.ts||'')||!/^[a-f0-9]{64}$/i.test(parts.v1||''))return false;
 const stamp=Number(parts.ts)*(parts.ts.length===10?1000:1);
 if(!Number.isFinite(stamp)||Math.abs(now-stamp)>10*60*1000)return false;
 const expected=createHmac('sha256',secret).update('id:'+orderId.toLowerCase()+';request-id:'+requestId+';ts:'+parts.ts+';').digest();
 return timingSafeEqual(expected,Buffer.from(parts.v1,'hex'));
}
export async function reconcileOnlinePayment({db,auth,orderId,now=()=>new Date(),send=fetch,webhook=null}){
 if(!id(orderId))deny();
 const index=orderIndexRef(db,orderId);
 const read=async(tx)=>{
  const ix=await tx.get(index),i=ix.data();if(!ix.exists||i.orderId!==orderId||!id(i.ownerUid)||!id(i.entryId))deny();
  const a=await tx.get(db.doc('productionProfessionalApplications/'+i.ownerUid)),w=await tx.get(db.doc('productionProfessionalWorkspaces/'+i.ownerUid)),conf=db.doc('clinicalWorkspaces/'+i.ownerUid+'/financeConfig/merchant'),m=await tx.get(conf),entry=ledgerRef(db,i.ownerUid,i.entryId),s=await tx.get(entry);
  const p=a.data(),ws=w.data(),x=s.data(),merchant=m.data();
  if(!a.exists||!w.exists||!m.exists||!s.exists||p.status!=='approved'||p.uid!==i.ownerUid||p.environment!=='production'||(p.clinic?.id||null)!==i.clinicId||p.clinic&&p.clinic.role!=='professional'||ws.ownerUid!==i.ownerUid||ws.environment!=='production'||ws.clinicalEnabled!==true||x.ownerUid!==i.ownerUid||x.clinicId!==i.clinicId||x.synthetic!==false||x.checkout?.orderId!==orderId||x.checkout.reference!==i.reference||merchant.ownerUid!==i.ownerUid||merchant.clinicId!==i.clinicId||merchant.merchantId!==x.checkout.merchantId||!merchant.protectedV1||!id(x.patientId))deny();
  const patient=db.doc('clinicalWorkspaces/'+i.ownerUid+'/patients/'+x.patientId),ps=await tx.get(patient),mirror=patient.collection('finance').doc(x.id),ms=await tx.get(mirror);
  if(!ps.exists||!sameWorkspace(ps.data(),p,i.ownerUid)||!ps.data().protectedV1||!ms.exists||ms.data().ownerUid!==i.ownerUid||ms.data().clinicId!==i.clinicId||ms.data().version!==x.version||ms.data().status!==x.status||ms.data().cents!==x.cents||ms.data().checkout?.reference!==i.reference)deny();
  return {i,x,entry,mirror,merchant:unpack(conf.path,merchant)};
 };
 const first=await db.runTransaction(read);
 const user=await auth.getUser(first.i.ownerUid);if(user.disabled||!user.emailVerified||user.customClaims?.cuidora_role||user.customClaims?.cuidora_tenant_id)deny();
 if(webhook&&!verifyWebhook({...webhook,orderId,secret:first.merchant.webhookSecret,now:now().getTime()}))deny();
 const state=resultState(await mp(first.merchant.accessToken,'/v1/orders/'+encodeURIComponent(orderId),{},send),first.x);
 return db.runTransaction(async tx=>{
  const {i,x,entry,mirror}=await read(tx);if(x.checkout.reference!==first.x.checkout.reference||x.cents!==first.x.cents)deny();
  const at=now().toISOString();
  let nextAt=new Date(now().getTime()+(state==='pending'?3600000:86400000)).toISOString();
  if(state==='closed'||state==='review')nextAt=null;
  if(state==='paid'&&Date.parse(x.paidAt||at)<now().getTime()-180*86400000)nextAt=null;
  if(state!=='pending'&&x.checkout.status!==state){
   if(state==='paid'&&x.status!=='pending'||state==='closed'&&x.status!=='pending'||state==='review'&&!['paid','pending','review'].includes(x.status))throw Error('Invalid payment integrity');
   const values={checkout:{...x.checkout,status:state},version:x.version+1,updatedAt:at,...(state==='paid'?{status:'paid',method:'mercado_pago',paidAt:at}:state==='review'?{status:'review'}:{})};
   tx.update(entry,values);tx.update(mirror,values);tx.create(db.collection('clinicalWorkspaces/'+i.ownerUid+'/audit').doc(),{actorUid:null,actorRole:'service',ownerUid:i.ownerUid,clinicId:i.clinicId,action:'payment_provider_'+state,entryId:x.id,at});
  }
  tx.update(index,{nextAt,lastCheckedAt:at});return {status:state};
 });
}
export async function drainFinanceReconciliation({db,auth,now=()=>new Date(),send=fetch,limit=40}){
 const q=await db.collection('financeOrderIndex').where('nextAt','<=',now().toISOString()).where('nextAt','>', '').orderBy('nextAt').limit(limit).get();
 let checked=0,failed=0;
 // Bounded concurrency; a failed/disabled account cannot starve the rest of the queue.
 for(let i=0;i<q.docs.length;i+=5)await Promise.all(q.docs.slice(i,i+5).map(async d=>{
  try{await reconcileOnlinePayment({db,auth,orderId:d.data().orderId,now,send});checked++}
  catch{failed++;await db.runTransaction(async tx=>{const s=await tx.get(d.ref);if(s.exists&&s.data().nextAt===d.data().nextAt)tx.update(d.ref,{nextAt:new Date(now().getTime()+86400000).toISOString(),lastFailedAt:now().toISOString()})}).catch(()=>{});}
 }));
 return {checked,failed};
}

