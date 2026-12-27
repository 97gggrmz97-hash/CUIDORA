import {createHash,randomUUID} from 'node:crypto';
import {validDate} from './agenda.mjs';
import {pack,unpack,sameWorkspace} from './clinical-storage.mjs';
import {authorizeRealBooking} from './portal-booking-real.mjs';
export const financeOwnerActions=new Set(['finance_list_real','finance_add_real','finance_settle_real','finance_cancel_real','finance_receipt_real','finance_provider_status','finance_provider_connect','finance_checkout_verify']);
export const financePatientActions=new Set(['portal_finance_list','portal_finance_receipt','portal_finance_checkout','portal_finance_verify']);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const cents=x=>Number.isSafeInteger(x)&&x>0&&x<=100000000;
const deny=()=>{throw Error('Forbidden')};
const text=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)throw Error('Invalid finance');return x.trim()};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(now());
const amount=n=>(n/100).toFixed(2);
const safe=x=>({id:x.id,kind:x.kind,cents:x.cents,date:x.date,dueDate:x.dueDate??x.date,status:x.status,version:x.version??0,category:x.category||'Atendimento',patientId:x.patientId||null,paidAt:x.paidAt||null,method:x.method||null,appointmentId:x.appointmentId||null,checkout:x.checkout?{orderId:x.checkout.orderId||null,status:x.checkout.status||'pending'}:null});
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
 if(b.action==='finance_provider_status')return txrun(async(tx,c)=>{const s=await tx.get(conf(c));return {connected:s.exists&&same(s.data(),c),merchantId:s.exists&&same(s.data(),c)?s.data().merchantId:null}});
 if(b.action==='finance_provider_connect'){
  if(typeof b.accessToken!=='string'||!/^APP_USR-[A-Za-z0-9_-]{20,250}$/.test(b.accessToken)||b.confirmed!==true)throw Error('Invalid payment provider');
  const u=await mp(b.accessToken,'/users/me',{},send);
  if(!u.id||u.site_id!=='MLB')throw Error('Invalid payment provider');
  return txrun(async(tx,c)=>{
   const r=conf(c),s=await tx.get(r);
   if(s.exists&&(!same(s.data(),c)||s.data().merchantId!==String(u.id)))throw Error('Invalid payment merchant change');
   tx.set(r,{...pack(r.path,{accessToken:b.accessToken}),ownerUid:c.ownerUid,clinicId:c.clinicId,synthetic:false,merchantId:String(u.id),updatedAt:at()});audit(tx,c,'finance_merchant_connected');return {connected:true};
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
  audit(tx,c,'finance_read');return {items,totals};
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
  return {receipt:{number:x.id,patientName:p.name,professionalName:app.data().displayName||app.data().name||'Profissional',cents:x.cents,paidAt:x.paidAt,method:x.method}};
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
   const checkout={reference:randomUUID(),accountUid:c.accountUid,merchantId:m.merchantId,status:'creating',createdAt:at()};
   patch(tx,e,{checkout,version:x.version+1});audit(tx,c,'payment_checkout_requested',{entryId:x.id});
   return {x:{...x,checkout},merchant:m,ctx:c};
  });
  const {x,merchant:m}=prepared;
  if(x.checkout.orderId&&x.checkout.url)return {url:checkoutURL(x.checkout.url)};
  // External provider receives only a generic item and the verified payer email; no clinical details.
  const o=await mp(m.accessToken,'/v1/orders',{method:'POST',headers:{'X-Idempotency-Key':x.checkout.reference},body:JSON.stringify({type:'online',processing_mode:'manual',capture_mode:'automatic',total_amount:amount(x.cents),external_reference:x.checkout.reference,expiration_time:'P1D',payer:{email:claims.email},items:[{title:'Serviço profissional',quantity:1,unit_price:amount(x.cents)}]})},send);
  if(!id(o.id)||o.external_reference!==x.checkout.reference||String(o.total_amount)!==amount(x.cents)||o.currency!=='BRL'||String(o.user_id)!==x.checkout.merchantId)throw Error('Invalid payment integrity');
  const url=checkoutURL(o.checkout_url);
  return txrun(async(tx,c)=>{
   const e=await entry(tx,c);
   if(e.x.checkout?.reference!==x.checkout.reference||e.x.status!=='pending'||e.x.checkout.accountUid!==c.accountUid)deny();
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
   if(state==='pending')return {status:x.status};
   if(state==='paid'&&x.status==='paid')return {status:'paid'};
   if(state==='paid'&&x.status!=='pending')throw Error('Invalid payment integrity');
   if(state==='closed'&&x.status!=='pending')throw Error('Invalid payment integrity');
   const values={checkout:{...x.checkout,status:state},version:x.version+1,updatedAt:at(),...(state==='paid'?{status:'paid',method:'mercado_pago',paidAt:at()}:(state==='review'?{status:'review'}:{}))};
   patch(tx,e,values);audit(tx,c,'payment_provider_'+state,{entryId:x.id});return {status:values.status||x.status};
  });
 }
 deny();
}
