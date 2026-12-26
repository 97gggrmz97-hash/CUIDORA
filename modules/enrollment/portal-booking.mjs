import {randomBytes,createHash} from 'node:crypto';
import {validateSlot,validDate,addDays,minutes,transitions} from './agenda.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const demoIds=['demo1','demo2'];
const overlap=(a,b)=>minutes(a.start)<minutes(b.end)&&minutes(a.end)>minutes(b.start);
const read=(tx,r)=>tx?tx.get(r):r.get();
const safe=(d)=>{const x=d.data();return {id:d.id,date:x.date,start:x.start,end:x.end,type:x.type,cents:x.cents,status:x.status,patientId:x.patientId,version:x.version??0};};
export const portalOwnerActions=new Set(['portal_invite','portal_revoke','portal_grants','portal_slots','portal_slot_add','portal_slot_close','portal_bookings','portal_change','portal_book']);
export async function portalOwner({db,uid,check,now=()=>new Date()},body){return service({db,uid,check,role:'owner',now},body);}
export async function portalGuest({db,auth,now=()=>new Date()},credential,body){
 const m=/^([A-Za-z0-9_-]{1,128})\.([A-Za-z0-9_-]{43})$/.exec(credential||'');if(!m)throw Error('Forbidden');
 const uid=m[1],grantId=hash(credential),grant=db.collection('professionalSandbox/'+uid+'/portalGrants').doc(grantId);
 const application=db.doc('productionProfessionalApplications/'+uid),workspace=db.doc('productionProfessionalWorkspaces/'+uid);
 const check=async tx=>{
  const [g,a,w]=await Promise.all([read(tx,grant),read(tx,application),read(tx,workspace)]);
  if(!g.exists||g.data().active!==true||g.data().synthetic!==true||g.data().expiresAt<=now().toISOString()||!a.exists||a.data().status!=='approved'||!w.exists||(g.data().grantEpoch||0)!==(w.data().grantEpoch||0)||w.data().ownerUid!==uid||w.data().environment!=='production'||w.data().clinicalEnabled!==false)throw Error('Forbidden');
  return g.data();
 };
 const g=await check();const user=await auth.getUser(uid);if(user.disabled||!user.emailVerified||user.customClaims?.cuidora_role||user.customClaims?.cuidora_tenant_id)throw Error('Forbidden');
 if(!['patient','reception'].includes(g.role)||g.role==='patient'&&!demoIds.includes(g.patientId))throw Error('Forbidden');
 return service({db,uid,check,role:g.role,patientId:g.patientId,grantId,now},body);
}
async function service({db,uid,check,role,patientId,grantId,now},b){
 const col=n=>db.collection('professionalSandbox/'+uid+'/'+n),at=()=>now().toISOString(),today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now());
 const future=s=>{const current=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now()).replace(' ','T');return s.date+'T'+s.start>current&&s.date<=addDays(today(),90);};
 const audit=(tx,action,details)=>tx.create(col('audit').doc(),{actorUid:role==='owner'?uid:null,actorGrant:grantId??null,actorRole:role,action,at:at(),...details});
 const patient=async(tx,p)=>{if(!demoIds.includes(p))throw Error('Forbidden');const s=await read(tx,col('patients').doc(p));if(!s.exists||s.data().synthetic!==true)throw Error('Forbidden');return s;};
 const finance=(p,a)=>col('patients').doc(p).collection('finance').doc('portal_'+a);
 const day=d=>col('agendaDays').doc(d);
 const index=s=>{const a=s.exists?s.data().slots:[];if(!Array.isArray(a)||a.some(x=>!id(x.id)||!/^\d{2}:\d{2}$/.test(x.start)||!/^\d{2}:\d{2}$/.test(x.end)))throw Error('Invalid agenda index');return a;};
 const owner=()=>{if(role!=='owner')throw Error('Forbidden');};
 const staff=()=>{if(!['owner','reception'].includes(role))throw Error('Forbidden');};
 const transaction=fn=>db.runTransaction(async tx=>{await check(tx);return fn(tx);});
 const access=(p)=>{if(role==='patient'&&p!==patientId)throw Error('Forbidden');};
 const dateRange=()=>{if(!validDate(b.from)||!validDate(b.to)||b.to<b.from||Date.parse(b.to)-Date.parse(b.from)>90*86400000)throw Error('Invalid range');};
 if(b.action==='portal_info'){await check();return {role,patientId:role==='patient'?patientId:null,synthetic:true};}
 if(b.action==='portal_invite'){
  owner();if(!['patient','reception'].includes(b.role))throw Error('Invalid role');
  const token=uid+'.'+randomBytes(32).toString('base64url'),key=hash(token);
  return transaction(async tx=>{if(b.role==='patient')await patient(tx,b.patientId);const space=await tx.get(db.doc('productionProfessionalWorkspaces/'+uid));if(!space.exists)throw Error('Forbidden');const grantEpoch=space.data().grantEpoch||0;const expiresAt=new Date(now().getTime()+7*86400000).toISOString();tx.create(col('portalGrants').doc(key),{role:b.role,patientId:b.role==='patient'?b.patientId:null,active:true,grantEpoch,synthetic:true,expiresAt,createdAt:at()});audit(tx,'portal_grant_created',{grantId:key,role:b.role});return {token,expiresAt};});
 }
 if(b.action==='portal_grants'){owner();await check();const s=await col('portalGrants').orderBy('createdAt','desc').limit(100).get();return {grants:s.docs.map(d=>({id:d.id,role:d.data().role,patientId:d.data().patientId,active:d.data().active,expiresAt:d.data().expiresAt}))};}
 if(b.action==='portal_revoke'){owner();if(!/^[a-f0-9]{64}$/.test(b.id||''))throw Error('Invalid grant');return transaction(async tx=>{const ref=col('portalGrants').doc(b.id),g=await tx.get(ref);if(!g.exists)throw Error('Forbidden');tx.update(ref,{active:false,revokedAt:at()});audit(tx,'portal_grant_revoked',{grantId:b.id});return {ok:true};});}
 if(b.action==='portal_slot_add'){
  owner();const slot=validateSlot(b);if(!future(slot)||!Number.isInteger(b.cents)||b.cents<0||b.cents>1000000)throw Error('Invalid slot');
  const key=slot.date+'_'+slot.start.replace(':','')+'_'+slot.end.replace(':','');
  return transaction(async tx=>{const r=col('portalSlots').doc(key),s=await tx.get(r),di=await tx.get(day(slot.date));if(s.exists||index(di).some(a=>overlap(a,slot)))throw Error('Invalid conflict');tx.create(r,{...slot,cents:b.cents,status:'open',synthetic:true,createdAt:at()});audit(tx,'portal_slot_created',{slotId:key});return {ok:true,id:key};});
 }
 if(b.action==='portal_slot_close'){owner();if(!id(b.id))throw Error('Invalid slot');return transaction(async tx=>{const r=col('portalSlots').doc(b.id),s=await tx.get(r);if(!s.exists||s.data().status!=='open')throw Error('Invalid slot');tx.update(r,{status:'closed'});audit(tx,'portal_slot_closed',{slotId:b.id});return {ok:true};});}
 if(b.action==='portal_slots'){dateRange();await check();const q=await col('portalSlots').where('date','>=',b.from).where('date','<=',b.to).orderBy('date').limit(501).get();if(q.docs.length>500)throw Error('Invalid range');const rows=q.docs.filter(d=>d.data().synthetic===true&&d.data().status==='open'&&future(d.data()));const days=new Map();await Promise.all([...new Set(rows.map(d=>d.data().date))].map(async d=>days.set(d,index(await day(d).get()))));return {slots:rows.filter(d=>!days.get(d.data().date).some(a=>overlap(a,d.data()))).map(d=>safe(d))};}
 if(b.action==='portal_bookings'){
  dateRange();await check();let q=col('agenda').where('date','>=',b.from).where('date','<=',b.to).orderBy('date').limit(1801);const s=await q.get();if(s.docs.length>1800)throw Error('Invalid range');return {bookings:s.docs.filter(d=>d.data().synthetic===true&&d.data().portalBooking===true&&(role!=='patient'||d.data().patientId===patientId)).map(d=>safe(d))};
 }
 if(b.action==='portal_book'){
  if(!id(b.slotId))throw Error('Invalid slot');const p=role==='patient'?patientId:b.patientId;access(p);
  return transaction(async tx=>{await patient(tx,p);const sr=col('portalSlots').doc(b.slotId),ss=await tx.get(sr);if(!ss.exists||ss.data().synthetic!==true||ss.data().status!=='open'||!future(ss.data()))throw Error('Invalid slot');const s=ss.data(),dr=day(s.date),di=await tx.get(dr),xs=index(di);if(xs.length>=40||xs.some(a=>overlap(a,s)))throw Error('Invalid conflict');
   const a=col('agenda').doc(),data={date:s.date,start:s.start,end:s.end,type:s.type,cents:s.cents,patientId:p,status:'scheduled',version:0,portalBooking:true,slotId:b.slotId,synthetic:true,createdAt:at(),updatedAt:at()};tx.create(a,data);tx.set(dr,{slots:[...xs,{id:a.id,start:s.start,end:s.end}]});tx.update(sr,{status:'booked',appointmentId:a.id});tx.create(finance(p,a.id),{cents:s.cents,date:s.date,status:'pending',synthetic:true,appointmentId:a.id,createdAt:at()});audit(tx,'portal_booking_created',{appointmentId:a.id,patientId:p});return {ok:true,id:a.id};
  });
 }
 if(b.action==='portal_change'){
  if(!id(b.id)||!Number.isInteger(b.version)||!['confirmed','completed','no_show','cancelled','reschedule'].includes(b.status))throw Error('Invalid appointment');
  if(role==='patient'&&!['confirmed','cancelled','reschedule'].includes(b.status))throw Error('Forbidden');
  return transaction(async tx=>{
   const ar=col('agenda').doc(b.id),as=await tx.get(ar);if(!as.exists||as.data().portalBooking!==true||as.data().synthetic!==true)throw Error('Forbidden');const a=as.data();access(a.patientId);await patient(tx,a.patientId);if(a.version!==b.version)throw Error('Invalid agenda version');
   const reschedule=b.status==='reschedule',cancel=b.status==='cancelled';if(reschedule?!['scheduled','confirmed'].includes(a.status):!transitions[a.status]?.includes(b.status))throw Error('Invalid agenda status');if(role==='patient'&&!future(a))throw Error('Invalid slot');
   const oldSlot=col('portalSlots').doc(a.slotId),oldSnap=await tx.get(oldSlot),fr=finance(a.patientId,b.id),fs=await tx.get(fr);if(!oldSnap.exists||oldSnap.data().appointmentId!==b.id||!fs.exists||fs.data().synthetic!==true)throw Error('Invalid booking integrity');
   if((cancel||reschedule)&&fs.data().status!=='pending')throw Error('Invalid finance state');
   let patch={status:b.status,version:a.version+1,updatedAt:at()};
   if(cancel||reschedule){
    const od=day(a.date),os=await tx.get(od),oldIndex=index(os).filter(x=>x.id!==b.id);let newSlot,newDay,newIndex,s;
    if(reschedule){if(!id(b.slotId)||b.slotId===a.slotId)throw Error('Invalid slot');newSlot=col('portalSlots').doc(b.slotId);const ns=await tx.get(newSlot);if(!ns.exists||ns.data().status!=='open'||ns.data().synthetic!==true||!future(ns.data()))throw Error('Invalid slot');s=ns.data();newDay=day(s.date);newIndex=s.date===a.date?oldIndex:index(await tx.get(newDay));if(newIndex.length>=40||newIndex.some(x=>overlap(x,s)))throw Error('Invalid conflict');
      patch={...patch,date:s.date,start:s.start,end:s.end,type:s.type,cents:s.cents,slotId:b.slotId,status:'scheduled'};if(s.date!==a.date)tx.set(od,{slots:oldIndex});tx.set(newDay,{slots:[...newIndex,{id:b.id,start:s.start,end:s.end}]});tx.update(newSlot,{status:'booked',appointmentId:b.id});tx.update(fr,{date:s.date,cents:s.cents});
    }else{tx.set(od,{slots:oldIndex});tx.update(fr,{status:'cancelled',cancelledAt:at()});}
    tx.update(oldSlot,{status:future(a)?'open':'closed',appointmentId:null});
   }
   tx.update(ar,patch);audit(tx,'portal_booking_changed',{appointmentId:b.id,patientId:a.patientId,previous:a.status,next:patch.status});return {ok:true};
  });
 }
 throw Error('Forbidden');
}

