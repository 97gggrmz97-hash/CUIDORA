
import {createClinicalEngine,claudeAdapter} from '../ai/clinical-engine.mjs';
import {createReviewService} from '../ai/review.mjs';
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const fixedPatients=[{id:'demo1',displayName:'Paciente fictício 01'},{id:'demo2',displayName:'Paciente fictício 02'}];
const scenarios=Object.freeze({
 language:'Paciente fictício com dificuldade de articulação de R e L; objetivo de melhorar inteligibilidade. Não há avaliação quantitativa.',
 fluency:'Paciente fictício apresenta disfluências no início das palavras; não há diagnóstico nem dados quantitativos.',
 attention:'Paciente fictício demonstrou dificuldade de permanência em atividade e alternância de turnos.',
 improvement:'Em cenário fictício, observou-se maior participação na atividade de linguagem, sem medidas padronizadas.'
});
const kinds=new Set(['therapy','next_session','home','progress']);
const dateValid=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const timeValid=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const minutes=x=>Number(x.slice(0,2))*60+Number(x.slice(3));
export function demoService({auth,db,complete,now=()=>new Date()}){
 async function access(token){
  let c;try{c=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
  if(!valid(c.uid)||c.email_verified!==true)throw Error('Forbidden');
  const u=await auth.getUser(c.uid);if(u.disabled||!u.emailVerified||u.email!==c.email||u.customClaims?.cuidora_role||u.customClaims?.cuidora_tenant_id)throw Error('Forbidden');
  const a=db.doc('productionProfessionalApplications/'+c.uid),w=db.doc('productionProfessionalWorkspaces/'+c.uid);
  const check=async tx=>{const [app,space]=await Promise.all([tx?tx.get(a):a.get(),tx?tx.get(w):w.get()]);if(!app.exists||app.data().status!=='approved'||app.data().email!==u.email||!space.exists||space.data().ownerUid!==c.uid||space.data().environment!=='production'||space.data().clinicalEnabled!==false)throw Error('Forbidden');};
  await check();return {uid:c.uid,check};
 }
 return async(token,body)=>{
  const {uid,check}=await access(token);
  // No caller-supplied workspace path, no real patients and no free-text clinical inputs.
  const base='professionalSandbox/'+uid;
  const collection=name=>db.collection(base+'/'+name);
  const patientId=body.patientId;
  const patientValid=fixedPatients.some(p=>p.id===patientId);
  const scope={tenantId:uid,actorId:uid,patientId};
  const at=()=>now().toISOString();
  const audit=(tx,action,extra={})=>tx.create(collection('audit').doc(),{actorUid:uid,action,at:at(),...extra});
  if(body.action==='dashboard'){
   const [patients,agenda]=await Promise.all([collection('patients').limit(2).get(),collection('agenda').orderBy('date','asc').limit(100).get()]);
   return {patients:patients.docs.map(d=>({id:d.id,displayName:d.data().displayName})),agenda:agenda.docs.map(d=>({id:d.id,...d.data()})),availablePatients:fixedPatients,clinicalEnabled:false};
  }
  if(body.action==='add_demo_patient'){
   if(!patientValid)throw Error('Invalid patient');
   return db.runTransaction(async tx=>{await check(tx);const ref=collection('patients').doc(patientId);const p=await tx.get(ref);if(!p.exists){tx.create(ref,{displayName:fixedPatients.find(x=>x.id===patientId).displayName,synthetic:true,createdAt:at()});audit(tx,'demo_patient_added',{patientId});}return {ok:true};});
  }
  async function requirePatient(tx){if(!patientValid)throw Error('Invalid patient');const p=await (tx?tx.get(collection('patients').doc(patientId)):collection('patients').doc(patientId).get());if(!p.exists||p.data().synthetic!==true)throw Error('Forbidden');}
  if(body.action==='schedule'){
   if(!dateValid(body.date)||!timeValid(body.start)||!timeValid(body.end)||minutes(body.end)<=minutes(body.start))throw Error('Invalid schedule');
   return db.runTransaction(async tx=>{await check(tx);await requirePatient(tx);const day=collection('agendaDays').doc(body.date),d=await tx.get(day);const slots=d.exists?d.data().slots:[];if(!Array.isArray(slots)||slots.length>=40||slots.some(s=>minutes(body.start)<minutes(s.end)&&minutes(body.end)>minutes(s.start)))throw Error('Invalid conflict');const ref=collection('agenda').doc();tx.create(ref,{patientId,date:body.date,start:body.start,end:body.end,status:'scheduled',synthetic:true});tx.set(day,{slots:[...slots,{start:body.start,end:body.end,id:ref.id}]});audit(tx,'demo_schedule_created',{patientId});return {ok:true};});
  }
  const records=()=>collection('patients').doc(patientId).collection('records');
  const drafts=()=>collection('patients').doc(patientId).collection('drafts');
  if(body.action==='record'){
   if(!Object.hasOwn(scenarios,body.scenario))throw Error('Invalid scenario');
   return db.runTransaction(async tx=>{await check(tx);await requirePatient(tx);const r=records().doc();tx.create(r,{text:scenarios[body.scenario],status:'finalized',origin:'manual',recordType:body.recordType==='assessment'?'assessment':'evolution',synthetic:true,createdAt:at()});audit(tx,'demo_record_created',{patientId});return {ok:true};});
  }
  if(body.action==='history'){await requirePatient();const [r,d]=await Promise.all([records().orderBy('createdAt','desc').limit(50).get(),drafts().orderBy('createdAt','desc').limit(30).get()]);return {records:r.docs.map(x=>({id:x.id,...x.data()})),drafts:d.docs.map(x=>({id:x.id,...x.data()}))};}
  const authorize=async()=>{await check();await requirePatient();return scope;};
  if(body.action==='generate'){
   if(!kinds.has(body.kind)||typeof complete!=='function')throw Error('Invalid AI unavailable');
   const generate=createClinicalEngine({authorize,loadContext:async()=>{const r=await records().orderBy('createdAt','desc').limit(50).get();return {tenantId:uid,patientId,records:r.docs.filter(x=>x.data().origin==='manual'&&x.data().synthetic===true&&Object.values(scenarios).includes(x.data().text)).map(x=>({id:x.id,text:x.data().text,status:'finalized'}))};},complete,
    beforeComplete:async()=>db.runTransaction(async tx=>{await check(tx);await requirePatient(tx);const q=collection('quota').doc(at().slice(0,10)),p=await tx.get(q),n=p.exists?p.data().count:0;if(!Number.isSafeInteger(n)||n>=10)throw Error('Daily limit');tx.set(q,{count:n+1});}),
    saveDraft:async(_,draft)=>db.runTransaction(async tx=>{await check(tx);await requirePatient(tx);const ref=drafts().doc();const d={...draft,tenantId:uid,patientId,version:0,synthetic:true,createdAt:at()};tx.create(ref,d);audit(tx,'demo_ai_generated',{patientId,draftId:ref.id});return {id:ref.id,...d};}),audit:async()=>{}});
   return generate({actor:{uid},patientId,kind:body.kind});
  }
  if(body.action==='review'){
   if(!valid(body.draftId))throw Error('Invalid draft');
   const review=createReviewService({authorize,transaction:fn=>db.runTransaction(async tx=>fn({
    assertPermission:async()=>{await check(tx);await requirePatient(tx);},
    getDraft:async(_,id)=>{const d=await tx.get(drafts().doc(id));return d.exists?d.data():null;},
    appendRecord:async(_,item)=>tx.create(records().doc(),{...item,origin:'ai_approved',synthetic:true,createdAt:at()}),
    updateDraft:async(_,id,patch)=>tx.update(drafts().doc(id),patch),
    audit:async(_,item)=>audit(tx,item.action,{patientId,draftId:item.draftId})
   }))});
   return review({actor:{uid},patientId,draftId:body.draftId,version:body.version,decision:body.decision});
  }
  throw Error('Invalid action');
 };
}
