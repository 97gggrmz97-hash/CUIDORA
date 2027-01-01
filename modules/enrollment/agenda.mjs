const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
export const statuses=['scheduled','confirmed','completed','no_show','cancelled'];
export const types=['therapy','assessment','exam','consult','return'];
export const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
export const addDays=(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
export const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
export const occupies=s=>['scheduled','confirmed','completed','no_show'].includes(s);
export const transitions={scheduled:['confirmed','completed','no_show','cancelled'],confirmed:['scheduled','completed','no_show','cancelled'],completed:[],no_show:[],cancelled:[]};
export const agendaActions=new Set(['schedule','agenda_list','agenda_update','agenda_status']);
export function validateSlot(b){
 if(!validDate(b.date)||!time(b.start)||!time(b.end)||minutes(b.end)<=minutes(b.start)||!types.includes(b.type??'therapy'))throw Error('Invalid schedule');
 return {date:b.date,start:b.start,end:b.end,type:b.type??'therapy'};
}
export function seriesDates(date,repeat='none',count=1){
 if(!validDate(date)||!['none','weekly','biweekly'].includes(repeat)||!Number.isInteger(count)||count<1||count>12||repeat==='none'&&count!==1)throw Error('Invalid recurrence');
 return Array.from({length:count},(_,i)=>addDays(date,i*(repeat==='biweekly'?14:7)));
}
const overlaps=(a,b)=>minutes(a.start)<minutes(b.end)&&minutes(a.end)>minutes(b.start);
function slotsOf(s){const slots=s.exists?s.data().slots:[];if(!Array.isArray(slots)||slots.some(x=>!validId(x.id)||!time(x.start)||!time(x.end)))throw Error('Invalid agenda index');return slots;}
function safeAppointment(doc){const x=doc.data();return {id:doc.id,patientId:x.patientId,date:x.date,start:x.start,end:x.end,type:x.type??'therapy',status:x.status??'scheduled',version:x.version??0,seriesId:x.seriesId??null,portalBooking:x.portalBooking===true};}
export async function agendaAction({db,collection,check,requirePatient,audit,at,synthetic},b){
 if(b.action==='agenda_list'){
  if(!validDate(b.from)||!validDate(b.to)||b.from>b.to||Date.parse(b.to)-Date.parse(b.from)>42*86400000)throw Error('Invalid date range');
  return db.runTransaction(async tx=>{
   await check(tx);
   const q=await tx.get(collection('agenda').where('date','>=',b.from).where('date','<=',b.to).orderBy('date').limit(1801));
   if(q.docs.length>1800)throw Error('Invalid agenda range');
   const appointments=[],allowed=new Map();
   for(const d of q.docs){
    if(d.data().synthetic!==synthetic)continue;
    const p=d.data().patientId;
    if(!allowed.has(p)){
     try{await requirePatient(tx,p,false);allowed.set(p,true);}
     catch(e){if(e.message!=='Forbidden'&&e.message!=='Invalid patient')throw e;allowed.set(p,false);}
    }
    if(allowed.get(p))appointments.push(safeAppointment(d));
   }
   return {appointments:appointments.sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start))};
  });
 }
 if(b.action==='schedule'){
  const slot=validateSlot(b),dates=seriesDates(slot.date,b.repeat??'none',b.count??1);
  const refs=dates.map(()=>collection('agenda').doc()),seriesId=dates.length>1?refs[0].id:null;
  return db.runTransaction(async tx=>{
   await check(tx);await requirePatient(tx,b.patientId,true);
   const days=dates.map(d=>collection('agendaDays').doc(d)),snaps=await Promise.all(days.map(r=>tx.get(r)));
   const indexes=snaps.map(slotsOf);
   // Exact retries return the original appointment IDs; partial or different bookings still conflict.
   const matches=await Promise.all(indexes.map(async (xs,i)=>{
    const hit=xs.find(x=>x.start===slot.start&&x.end===slot.end);
    if(!hit)return null;
    const d=await tx.get(collection('agenda').doc(hit.id)),v=d.data();
    return d.exists&&v.patientId===b.patientId&&v.synthetic===synthetic&&v.date===dates[i]&&v.type===slot.type&&['scheduled','confirmed'].includes(v.status)&&!v.portalBooking?{id:d.id,seriesId:v.seriesId??null}:null;
   }));
   if(matches.every(Boolean)&& (dates.length===1?matches[0].seriesId===null:matches[0].seriesId!==null&&matches.every(x=>x.seriesId===matches[0].seriesId)))return {ok:true,ids:matches.map(x=>x.id)};
   if(indexes.some(xs=>xs.length>=40||xs.some(s=>overlaps(slot,s))))throw Error('Invalid conflict');
   for(let i=0;i<dates.length;i++){
    const ref=refs[i],data={...slot,date:dates[i],patientId:b.patientId,status:'scheduled',version:0,seriesId,synthetic,createdAt:at(),updatedAt:at()};
    tx.create(ref,data);tx.set(days[i],{slots:[...indexes[i],{id:ref.id,start:slot.start,end:slot.end}]});
    audit(tx,'agenda_created',{patientId:b.patientId,appointmentId:ref.id,seriesId});
   }return {ok:true,ids:refs.map(r=>r.id)};
  });
 }
 if(!validId(b.id)||!Number.isInteger(b.version)||b.version<0)throw Error('Invalid appointment');
 return db.runTransaction(async tx=>{
  await check(tx);
  const ref=collection('agenda').doc(b.id),snap=await tx.get(ref);if(!snap.exists||snap.data().synthetic!==synthetic)throw Error('Forbidden');
  if(snap.data().portalBooking===true)throw Error('Invalid portal booking');
  const old=safeAppointment(snap);old.id=b.id;if(old.version!==b.version)throw Error('Invalid agenda version');
  await requirePatient(tx,old.patientId,false);
  let next={...old};
  if(b.action==='agenda_update'){
   if(!['scheduled','confirmed'].includes(old.status))throw Error('Invalid agenda status');
   next={...old,...validateSlot(b),patientId:b.patientId??old.patientId,status:'scheduled'};
   await requirePatient(tx,next.patientId,true);
  }else{
   if(!transitions[old.status]?.includes(b.status))throw Error('Invalid agenda status');
   next.status=b.status;
  }
  const dayKeys=[...new Set([old.date,next.date])],dayRefs=dayKeys.map(d=>collection('agendaDays').doc(d)),daySnaps=await Promise.all(dayRefs.map(r=>tx.get(r)));
  const indexes=daySnaps.map(s=>slotsOf(s).filter(x=>x.id!==b.id));const dest=dayKeys.indexOf(next.date);
  if(occupies(next.status)){if(indexes[dest].length>=40||indexes[dest].some(s=>overlaps(next,s)))throw Error('Invalid conflict');indexes[dest].push({id:b.id,start:next.start,end:next.end});}
  for(let i=0;i<dayRefs.length;i++)tx.set(dayRefs[i],{slots:indexes[i]});
  const {id,...patch}=next;tx.update(ref,{...patch,version:old.version+1,updatedAt:at()});
  audit(tx,b.action==='agenda_update'?'agenda_rescheduled':'agenda_status_changed',{appointmentId:b.id,patientId:next.patientId,previous:{date:old.date,start:old.start,end:old.end,status:old.status,patientId:old.patientId},next:{date:next.date,start:next.start,end:next.end,status:next.status}});
  return {ok:true,version:old.version+1};
 });
}
