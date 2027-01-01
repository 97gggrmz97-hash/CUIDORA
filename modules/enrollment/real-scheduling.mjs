import {noticeEvent} from './clinical-notices.mjs';
// Patient and professional operations share the clinical agenda, never the demonstration namespace.
import {createHash} from 'node:crypto';
import {validateSlot,validDate,addDays,minutes,transitions} from './agenda.mjs';
import {authorizeRealBooking} from './portal-booking-real.mjs';
import {sameWorkspace,unpack} from './clinical-storage.mjs';
import {bookingLedger,ledgerRef} from './finance-real.mjs';

export const patientBookingActions=new Set(['real_booking_access','real_booking_slots','real_booking_list','real_booking_book','real_booking_change']);
export const ownerBookingActions=new Set(['real_portal_slots','real_portal_list','real_portal_publish','real_portal_close','real_portal_book','real_portal_change']);
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const deny=()=>{throw Error('Forbidden')};
const overlap=(a,b)=>minutes(a.start)<minutes(b.end)&&minutes(a.end)>minutes(b.start);
const sorted=xs=>xs.sort((a,b)=>(a.date+a.start+a.id).localeCompare(b.date+b.start+b.id));
const localNow=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now()).replace(' ','T');
const future=(s,now)=>s.date+'T'+s.start>localNow(now)&&s.date<=addDays(localNow(now).slice(0,10),90);
function index(s){
 const rows=s.exists?s.data().slots:[];
 if(!Array.isArray(rows)||rows.some(x=>!validId(x.id)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.end)||x.start>=x.end))throw Error('Invalid agenda index');
 return rows;
}
const safe=(d,owner=false)=>{const x=d.data();return {id:d.id,date:x.date,start:x.start,end:x.end,type:x.type,cents:x.cents,status:x.status,version:x.version??0,...(owner&&x.patientId?{patientId:x.patientId}:{})}};
const validCents=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
function range(b){
 if(!validDate(b.from)||!validDate(b.to)||b.to<b.from||Date.parse(b.to)-Date.parse(b.from)>42*86400000)throw Error('Invalid date range');
}
export async function realScheduling({db,auth,claims,check,delegated,now=()=>new Date()},b){
 const isPatient=patientBookingActions.has(b.action);
 if(!isPatient&&!ownerBookingActions.has(b.action))deny();
 // Authenticated identities and clinic scope are derived on every transaction, never from the payload.
 return db.runTransaction(async tx=>{
  let ctx,profile;
  if(isPatient){
   ctx=await authorizeRealBooking({db,tx,claims,requestId:b.requestId,now,auth});
  }else if(delegated){
   ctx=await delegated(tx);profile=ctx.profile;if(ctx.role!=='reception'||['real_portal_publish','real_portal_close'].includes(b.action))deny();
  }else{
   if(typeof check!=='function')deny();
   const [a,w]=await check(tx);profile=a.data();
   ctx={ownerUid:claims.uid,accountUid:claims.uid,clinicId:profile.clinic?.id||null,epoch:w.data().grantEpoch||0,role:'owner'};
  }
  const {ownerUid,accountUid,clinicId,epoch}=ctx,owner=!isPatient;
  const base='clinicalWorkspaces/'+ownerUid,col=n=>db.collection(base+'/'+n);
  const same=x=>x?.synthetic===false&&x.ownerUid===ownerUid&&Object.hasOwn(x,'clinicId')&&x.clinicId===clinicId;
  const currentSlot=x=>same(x)&&x.epoch===epoch;
  const ownBooking=x=>same(x)&&x.portalBooking===true&&(owner||x.patientId===ctx.patientId);
  const audit=(action,extra={})=>{tx.create(col('audit').doc(),{actorUid:accountUid,actorRole:ctx.role,ownerUid,clinicId,action,at:now().toISOString(),...extra});noticeEvent(tx,db,{ownerUid,clinicId,epoch,patientId:extra.patientId,action,at:now().toISOString()});};
  const patient=async(id,active)=>{
   if(!validId(id))deny();
   const r=col('patients').doc(id),s=await tx.get(r);
   // Both booking roles use protected, scoped real records. No data supplied by the browser determines ownership.
   if(!s.exists||!s.data().protectedV1||s.data().ownerUid!==ownerUid||s.data().clinicId!==clinicId||active&&s.data().status!=='active')deny();
   if(owner&&!sameWorkspace(s.data(),profile,ownerUid))deny();
   return s;
  };
  const day=d=>col('agendaDays').doc(d);
  const slotRef=id=>col('realBookingSlots').doc(id);
  const finance=(p,id)=>col('patients').doc(p).collection('finance').doc('portal_'+id);
  const at=()=>now().toISOString();
  const dateQuery=async name=>{
   range(b);
   const q=await tx.get(col(name).where('date','>=',b.from).where('date','<=',b.to).orderBy('date').limit(1801));
   if(q.docs.length>1800)throw Error('Invalid date range');
   return q.docs;
  };
  // A durable operation key makes duplicate submissions and lost-response retries safe.
  async function operation(payload){
   if(!validId(b.operationId)||b.operationId.length<16)throw Error('Invalid request');
   const ref=col('realBookingOperations').doc(hash([accountUid,clinicId,epoch,isPatient?ctx.patientId:null,b.operationId]));
   const snap=await tx.get(ref),fingerprint=hash([b.action,...payload]);
   if(snap.exists){
    const x=snap.data();
    if(x.fingerprint!==fingerprint)throw Error('Invalid request');
    return {ref,prior:x.result,fingerprint};
   }
   return {ref,fingerprint};
  }
  const finish=(op,result)=>{tx.create(op.ref,{fingerprint:op.fingerprint,result,at:at(),clinicId,ownerUid,epoch});return result};
  if(b.action==='real_booking_access')return {authorized:true,patientName:ctx.patientName,professionalName:ctx.professionalName,financialAuthorized:ctx.financialAuthorized};
  if(b.action.endsWith('_slots')){
   const rows=(await dateQuery('realBookingSlots')).filter(d=>currentSlot(d.data())&&d.data().status==='open'&&future(d.data(),now));
   const days=new Map();
   await Promise.all([...new Set(rows.map(d=>d.data().date))].map(async d=>days.set(d,index(await tx.get(day(d))))));
   // Owners can withdraw even a published slot temporarily blocked by a manual booking.
   return {slots:sorted(rows.filter(d=>owner||!days.get(d.data().date).some(x=>overlap(x,d.data()))).map(d=>({...safe(d),available:!days.get(d.data().date).some(x=>overlap(x,d.data()))})))};
  }
  if(b.action.endsWith('_list')){
   const rows=(await dateQuery('agenda')).filter(d=>ownBooking(d.data()));
   const appointments=[],patients=new Map();
   if(owner)for(const d of rows){
    const p=d.data().patientId;
    if(!patients.has(p)){
     try{const s=await patient(p,false);patients.set(p,unpack(s.ref.path,s.data()).name||'Paciente');}
     catch(e){if(e.message!=='Forbidden')throw e;patients.set(p,null)}
    }
    if(patients.get(p))appointments.push({...safe(d,true),patientName:patients.get(p)});
   }else for(const d of rows)appointments.push(safe(d));
   audit('real_portal_bookings_read',isPatient?{patientId:ctx.patientId}:{});
   return {bookings:sorted(appointments)};
  }
  if(b.action==='real_portal_publish'){
   const s=validateSlot(b);
   if(!future(s,now)||!validCents(b.cents))throw Error('Invalid slot');
   const key=hash([clinicId,epoch,s.date,s.start,s.end]),r=slotRef(key);
   const [old,di]=await Promise.all([tx.get(r),tx.get(day(s.date))]);
   if(index(di).some(x=>overlap(s,x)))throw Error('Invalid conflict');
   if(old.exists){
    const x=old.data();
    if(!currentSlot(x)||x.status==='booked'||x.status==='open'&&x.cents!==b.cents||x.status==='open'&&x.type!==s.type)throw Error('Invalid conflict');
    if(x.status==='open')return {ok:true,id:key};
    if(x.status!=='closed')throw Error('Invalid slot');
   }
   tx.set(r,{...s,cents:b.cents,ownerUid,clinicId,epoch,synthetic:false,status:'open',createdAt:at()});
   audit('real_portal_slot_published',{slotId:key});return {ok:true,id:key};
  }
  if(b.action==='real_portal_close'){
   if(!validId(b.id))throw Error('Invalid slot');
   const r=slotRef(b.id),s=await tx.get(r);
   if(!s.exists||!currentSlot(s.data()))deny();
   if(s.data().status==='closed')return {ok:true};
   if(s.data().status!=='open')throw Error('Invalid slot');
   tx.update(r,{status:'closed',updatedAt:at()});audit('real_portal_slot_closed',{slotId:b.id});return {ok:true};
  }
  if(b.action.endsWith('_book')){
   if(!validId(b.slotId))throw Error('Invalid slot');
   const p=owner?b.patientId:ctx.patientId;
   await patient(p,true);
   const op=await operation([p,b.slotId]);
   if(op.prior)return op.prior;
   const r=slotRef(b.slotId),ss=await tx.get(r),s=ss.data();
   if(!ss.exists||!currentSlot(s)||s.status!=='open'||!future(s,now)||!validCents(s.cents))throw Error('Invalid slot');
   const slot=validateSlot(s),dr=day(s.date),di=await tx.get(dr),xs=index(di);
   if(xs.length>=40||xs.some(x=>overlap(x,slot)))throw Error('Invalid conflict');
   const appointment=col('agenda').doc(),id=appointment.id;
   tx.create(appointment,{...slot,cents:s.cents,patientId:p,ownerUid,clinicId,synthetic:false,portalBooking:true,slotId:b.slotId,status:'scheduled',version:0,createdAt:at(),updatedAt:at()});
   tx.set(dr,{slots:[...xs,{id,start:s.start,end:s.end}]});
   tx.update(r,{status:'booked',appointmentId:id,updatedAt:at()});
   const ledger=bookingLedger({ownerUid,clinicId,patientId:p,appointmentId:id,cents:s.cents,date:s.date,at:at()});
   tx.create(finance(p,id),ledger);tx.create(ledgerRef(db,ownerUid,ledger.id),ledger);
   audit('real_portal_booking_created',{patientId:p,appointmentId:id,slotId:b.slotId});
   return finish(op,{ok:true,id,version:0});
  }
  if(!b.action.endsWith('_change')||!validId(b.id)||!Number.isSafeInteger(b.version)||b.version<0||!['confirmed','completed','no_show','cancelled','reschedule'].includes(b.status))throw Error('Invalid appointment');
  if(isPatient&&!['confirmed','cancelled','reschedule'].includes(b.status))deny();
  const ar=col('agenda').doc(b.id),as=await tx.get(ar),a=as.data();
  if(!as.exists||!ownBooking(a))deny();
  await patient(a.patientId,b.status==='reschedule');
  const op=await operation([b.id,b.version,b.status,b.status==='reschedule'?b.slotId:null]);
  if(op.prior)return op.prior;
  if(a.version!==b.version)throw Error('Invalid agenda version');
  const move=b.status==='reschedule',cancel=b.status==='cancelled';
  if(move?!['scheduled','confirmed'].includes(a.status):!transitions[a.status]?.includes(b.status))throw Error('Invalid agenda status');
  if(isPatient&&!future(a,now))throw Error('Invalid slot');
  if(['completed','no_show'].includes(b.status)&&a.date+'T'+a.start>localNow(now))throw Error('Invalid agenda status');
  const oldSlot=slotRef(a.slotId),fr=finance(a.patientId,b.id);
  const [os,fs]=await Promise.all([tx.get(oldSlot),tx.get(fr)]),old=os.data(),fee=fs.data();
  if(!os.exists||!same(old)||old.status!=='booked'||old.appointmentId!==b.id||!fs.exists||!same(fee)||fee.appointmentId!==b.id||fee.date!==a.date||fee.cents!==a.cents)throw Error('Invalid booking integrity');
  if((move||cancel)&&(fee.status!=='pending'||fee.checkout&&fee.checkout.status!=='closed'))throw Error('Invalid finance state');
  const ledger=ledgerRef(db,ownerUid,'portal_'+b.id),ls=await tx.get(ledger);
  if(ls.exists&&(!same(ls.data())||ls.data().patientId!==a.patientId||ls.data().cents!==fee.cents||ls.data().status!==fee.status||(ls.data().version??0)!==(fee.version??0)))throw Error('Invalid finance state');
  const ledgerData=ls.exists?ls.data():{...bookingLedger({ownerUid,clinicId,patientId:a.patientId,appointmentId:b.id,cents:fee.cents,date:fee.date,at:fee.createdAt||at()}),...fee};
  let patch={status:b.status,version:a.version+1,updatedAt:at()};
  if(move||cancel){
   const od=day(a.date),oldRows=index(await tx.get(od));
   if(!oldRows.some(x=>x.id===b.id&&x.start===a.start&&x.end===a.end))throw Error('Invalid agenda index');
   const remaining=oldRows.filter(x=>x.id!==b.id);
   if(move){
    if(!validId(b.slotId)||b.slotId===a.slotId)throw Error('Invalid slot');
    const nr=slotRef(b.slotId),ns=await tx.get(nr),s=ns.data();
    if(!ns.exists||!currentSlot(s)||s.status!=='open'||!future(s,now)||!validCents(s.cents))throw Error('Invalid slot');
    // Patients explicitly see the new quoted fee before choosing a new slot.
    const slot=validateSlot(s),nd=day(s.date),rows=s.date===a.date?remaining:index(await tx.get(nd));
    if(rows.length>=40||rows.some(x=>overlap(x,slot)))throw Error('Invalid conflict');
    patch={...patch,...slot,cents:s.cents,slotId:b.slotId,status:'scheduled'};
    if(a.date!==s.date)tx.set(od,{slots:remaining});
    tx.set(nd,{slots:[...rows,{id:b.id,start:s.start,end:s.end}]});
    tx.update(nr,{status:'booked',appointmentId:b.id,updatedAt:at()});const fpatch={date:s.date,dueDate:s.date,cents:s.cents,version:(fee.version??0)+1,updatedAt:at()};tx.update(fr,fpatch);tx.set(ledger,{...ledgerData,...fpatch});
   }else{
    tx.set(od,{slots:remaining});const fpatch={status:'cancelled',version:(fee.version??0)+1,cancelledAt:at()};tx.update(fr,fpatch);tx.set(ledger,{...ledgerData,...fpatch});
   }
   tx.update(oldSlot,{status:currentSlot(old)&&future(a,now)?'open':'closed',appointmentId:null,updatedAt:at()});
  }
  tx.update(ar,patch);audit('real_portal_booking_changed',{appointmentId:b.id,patientId:a.patientId,previous:a.status,next:patch.status});
  return finish(op,{ok:true,id:b.id,version:patch.version});
 });
}
