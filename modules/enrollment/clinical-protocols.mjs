import {pack,unpack} from './clinical-storage.mjs';
import {createHash} from 'node:crypto';
import {modeItems,modes,validateAssessment,validateAnalysis,assessmentSummary} from './abfw.mjs';
import {isObservation} from './abfw-observation.mjs';
import {createAbfwLibrary} from './abfw-library.mjs';
import {sessionInfo} from './clinical-storage.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const str=(x,max,required=false)=>{if(typeof x!=='string'||x.length>max||required&&!x.trim())throw Error('Invalid protocol');return x.trim()};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const forbidden=()=>{throw Error('Forbidden')};
export const protocolLibraryActions=new Set(['protocol_list','protocol_publish']);
export const protocolPatientActions=new Set(['protocol_apply','protocol_draft','protocol_get','abfw_license','abfw_load','abfw_save','abfw_finalize','abfw_get_record','abfw_image_get','abfw_image_put','abfw_images_batch','abfw_images_status']);
export function validateTemplate(b){
 if(!Array.isArray(b.fields)||!b.fields.length||b.fields.length>80||b.licensed!==true)throw Error('Invalid protocol');
 const used=new Set();
 const fields=b.fields.map(f=>{
  if(!id(f.key)||used.has(f.key)||!['text','number','choice','boolean'].includes(f.type))throw Error('Invalid protocol');used.add(f.key);
  const field={key:f.key,label:str(f.label,150,true),required:f.required===true,type:f.type};
  if(f.type==='number'){if(!Number.isFinite(f.min)||!Number.isFinite(f.max)||f.min>f.max||Math.abs(f.min)>1e9||Math.abs(f.max)>1e9)throw Error('Invalid protocol');Object.assign(field,{min:f.min,max:f.max,unit:str(f.unit||'',30)});}
  if(f.type==='choice'){if(!Array.isArray(f.options)||f.options.length<2||f.options.length>20)throw Error('Invalid protocol');field.options=f.options.map(x=>str(x,100,true));if(new Set(field.options).size!==field.options.length)throw Error('Invalid protocol');}
  return field;
 });
 return {title:str(b.title,120,true),edition:str(b.edition,120,true),reference:str(b.reference,500,true),fields};
}
export function validateAnswers(template,answers,final=false){
 if(!answers||typeof answers!=='object'||Array.isArray(answers)||Object.keys(answers).some(k=>!template.fields.some(f=>f.key===k)))throw Error('Invalid protocol answers');
 const entries=[];
 for(const f of template.fields){
  const v=Object.hasOwn(answers,f.key)?answers[f.key]:null;
  if(v===null||v===''){if(final&&f.required)throw Error('Invalid protocol answers');continue;}
  if(f.type==='number'?(typeof v!=='number'||!Number.isFinite(v)||v<f.min||v>f.max):f.type==='choice'?!f.options.includes(v):f.type==='boolean'?typeof v!=='boolean':typeof v!=='string'||v.length>4000)throw Error('Invalid protocol answers');
  entries.push([f.key,v]);
 }
 return Object.fromEntries(entries);
}
export async function clinicalProtocols({db,uid,check,now,ref=null,permission=null,log,library=createAbfwLibrary()},b){
 const base='clinicalWorkspaces/'+uid,at=()=>now().toISOString(),col=n=>db.collection(base+'/'+n);
 const txrun=fn=>db.runTransaction(async tx=>{const [a]=await check(tx),clinicId=a.data().clinic?.id||null;return fn(tx,clinicId,a.data())});
 if(protocolLibraryActions.has(b.action)){
  return txrun(async(tx,clinic)=>{
   if(b.action==='protocol_list'){const q=await tx.get(col('protocolTemplates').limit(201));if(q.docs.length>200)throw Error('Invalid protocol limit');return {templates:q.docs.filter(d=>d.data().clinicId===clinic&&d.data().ownerUid===uid).map(d=>({id:d.id,...unpack(d.ref.path,d.data())}))};}
   const data=validateTemplate(b);if(!id(b.operationId)||b.operationId.length<16)throw Error('Invalid request');
   const key=hash([uid,clinic,b.operationId]),r=col('protocolTemplates').doc(key),s=await tx.get(r);
   if(s.exists){if(s.data().clinicId!==clinic||JSON.stringify(unpack(r.path,s.data()).template)!==JSON.stringify(data))throw Error('Invalid request');return {id:key};}
   const q=await tx.get(col('protocolTemplates').limit(200));if(q.docs.length>=200)throw Error('Invalid protocol limit');
   tx.create(r,{ownerUid:uid,clinicId:clinic,createdAt:at(),...pack(r.path,{template:data})});log(tx,'protocol_template_created',null,{templateId:key});return {id:key};
  });
 }
 if(!ref||!permission||!protocolPatientActions.has(b.action))forbidden();
 const run=fn=>txrun(async(tx,clinic,a)=>{const p=await permission(tx);return fn(tx,clinic,p,a)});
 const meta=(a,kind,recordType)=>({kind,recordType,modality:'assessment',status:'finalized',authorUid:uid,createdAt:at(),specialty:null});
 const finalized=(tx,a,r,data,p)=>{tx.create(r,{...meta(a,data.kind,data.recordType),...pack(r.path,{...data,authorName:a.displayName||a.name||'',authorRegistration:[a.council,a.region,a.registration].filter(Boolean).join(' ')})});tx.update(ref,{lastRecordAt:at(),updatedAt:at()});log(tx,data.recordType+'_finalized',ref.id,{recordId:r.id});};
 if(b.action.startsWith('protocol_'))return run(async(tx,clinic,p,a)=>{
  if(!id(b.templateId))throw Error('Invalid protocol');const t=col('protocolTemplates').doc(b.templateId),ts=await tx.get(t);if(!ts.exists||ts.data().ownerUid!==uid||ts.data().clinicId!==clinic)forbidden();
  const template=unpack(t.path,ts.data()).template,r=ref.collection('protocolDrafts').doc(b.templateId),s=await tx.get(r),prev=s.exists?unpack(r.path,s.data()):null;
  const version=prev?.version||0;
  if(b.action==='protocol_get')return {version,draft:prev?.status==='draft'?prev.draft:null};
  if(p.status!=='active')forbidden();if(b.version!==version)throw Error('Invalid version');
  const final=b.action==='protocol_apply';if(final&&b.confirmed!==true)throw Error('Invalid confirmation');
  const draft={answers:validateAnswers(template,b.answers,final),interpretation:str(b.interpretation||'',6000,final),session:sessionInfo(b,now(),final)};
  if(final){const record=ref.collection('records').doc();const fields=Object.fromEntries(template.fields.filter(f=>Object.hasOwn(draft.answers,f.key)).map(f=>[f.label,String(draft.answers[f.key])+(f.unit?' '+f.unit:'')]));finalized(tx,a,record,{kind:'protocol',recordType:'custom_protocol',templateId:b.templateId,template,session:draft.session,fields:{...fields,'Interpretação profissional':draft.interpretation}},p);tx.set(r,{version:version+1,status:'finalized',recordId:record.id});return {id:record.id,version:version+1};}
  tx.set(r,{version:version+1,status:'draft',...pack(r.path,{draft})});log(tx,'protocol_draft_saved',ref.id);return {version:version+1};
 });
 const licenseRef=col('protocolLicenses').doc('abfw');
 if(b.action==='abfw_license')return run(async(tx,clinic,p)=>{
  if(p.status!=='active'||b.licensed!==true)forbidden();tx.set(licenseRef,{ownerUid:uid,clinicId:clinic,at:at(),...pack(licenseRef.path,{edition:str(b.edition,120,true),reference:str(b.reference,500,true)})});log(tx,'abfw_license_attested',ref.id);return {ok:true};
 });
 const licensed=async(tx,clinic)=>{const s=await tx.get(licenseRef);if(!s.exists||s.data().ownerUid!==uid||s.data().clinicId!==clinic||!s.data().protectedV1)forbidden();return unpack(licenseRef.path,s.data())};
 if(b.action==='abfw_load')return run(async(tx,clinic)=>{
  const s=await tx.get(licenseRef);if(!s.exists||s.data().ownerUid!==uid||s.data().clinicId!==clinic||!s.data().protectedV1)return {licensed:false,forms:{}};
  const docs=await Promise.all(modes.map(m=>tx.get(ref.collection('abfwDrafts').doc(m))));
  return {licensed:true,forms:Object.fromEntries(docs.map((d,i)=>[modes[i],d.exists?unpack(d.ref.path,d.data()):{}]))};
 });
 if(b.action==='abfw_images_status')return run(async(tx,clinic,p)=>{
  await licensed(tx,clinic);if(p.status!=='active')forbidden();
  const query=col('abfwImages').limit(153);const q=await tx.get(typeof query.select==='function'?query.select('ownerUid','clinicId','mode','index'):query),counts={naming:0,vocabulary:0};
  // No image bytes returned: report imports from the licensed professional's own account.
  const known=new Map(['naming','vocabulary'].flatMap(m=>Array.from({length:modeItems(m).length},(_,i)=>[hash([m,i]),m])));for(const d of q.docs){const x=d.data(),mode=known.get(d.id);if(x.ownerUid===uid&&x.clinicId===clinic&&mode===x.mode&&Number.isInteger(x.index))counts[mode]++;}
  return {counts,expected:{naming:34,vocabulary:118}};
 });
 if(b.action==='abfw_images_batch'){
  if(!['naming','vocabulary'].includes(b.mode)||b.licensed!==true||!Array.isArray(b.images)||!b.images.length||b.images.length>8||new Set(b.images.map(x=>x?.index)).size!==b.images.length)throw Error('Invalid ABFW batch');
  for(const x of b.images){if(!x||!Number.isInteger(x.index)||x.index<0||x.index>=modeItems(b.mode).length||typeof x.jpeg!=='string'||x.jpeg.length>85000||!/^[A-Za-z0-9+/]+={0,2}$/.test(x.jpeg))throw Error('Invalid ABFW image');const v=Buffer.from(x.jpeg,'base64');if(v.length<100||v[0]!==255||v[1]!==216||v.at(-2)!==255||v.at(-1)!==217)throw Error('Invalid ABFW image');}
  return run(async(tx,clinic,p)=>{
   await licensed(tx,clinic);if(p.status!=='active')forbidden();
   for(const x of b.images){const image=col('abfwImages').doc(hash([b.mode,x.index]));tx.set(image,{clinicId:clinic,ownerUid:uid,mode:b.mode,index:x.index,...pack(image.path,{jpeg:x.jpeg})});}
   log(tx,'abfw_images_batch_imported',ref.id,{mode:b.mode,count:b.images.length});return {ok:true,count:b.images.length};
  });
 }
 if(['abfw_image_get','abfw_image_put'].includes(b.action)){
  if(!['naming','vocabulary'].includes(b.mode)||!Number.isInteger(b.index)||b.index<0||b.index>=modeItems(b.mode).length)throw Error('Invalid ABFW');
  const image=col('abfwImages').doc(hash([b.mode,b.index]));
  const result=await run(async(tx,clinic,p)=>{
   await licensed(tx,clinic);if(p.status!=='active')forbidden();const s=await tx.get(image);
   if(b.action==='abfw_image_get')return {jpeg:s.exists&&s.data().ownerUid===uid&&s.data().clinicId===clinic?unpack(image.path,s.data()).jpeg:null};
   if(b.licensed!==true||typeof b.jpeg!=='string'||b.jpeg.length>85000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.jpeg))throw Error('Invalid ABFW image');
   const bytes=Buffer.from(b.jpeg,'base64');if(bytes.length<100||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('Invalid ABFW image');
   tx.set(image,{clinicId:clinic,ownerUid:uid,mode:b.mode,index:b.index,...pack(image.path,{jpeg:b.jpeg})});log(tx,'abfw_image_imported',ref.id,{mode:b.mode,index:b.index});return {ok:true};
  });
  if(b.action==='abfw_image_get'&&!result.jpeg)return {jpeg:await library(b.mode,b.index)};
  return result;
 }
 return run(async(tx,clinic,p,a)=>{
  const license=await licensed(tx,clinic);
  if(b.action==='abfw_get_record'){if(!id(b.recordId))throw Error('Invalid ABFW');const r=ref.collection('records').doc(b.recordId),s=await tx.get(r);if(!s.exists||s.data().recordType!=='abfw_assessment')forbidden();const v=unpack(r.path,s.data());return {rows:v.rows,analysis:v.analysis,edition:v.edition};}
  if(p.status!=='active'||!modes.includes(b.mode))forbidden();
  const r=ref.collection('abfwDrafts').doc(b.mode),s=await tx.get(r),prev=s.exists?unpack(r.path,s.data()):null,version=prev?.version||0;
  if(b.draftVersion!==version)throw Error('Invalid version');
  const final=b.action==='abfw_finalize';
  if(final&&b.confirmed!==true)throw Error('Invalid confirmation');
  const rows=validateAssessment(b.mode,b.rows,final),analysis=validateAnalysis(b.analysis),position=b.position;
  if(!Number.isInteger(position)||position<0||position>=rows.length)throw Error('Invalid ABFW');
  if(final){
   const summary=assessmentSummary(b.mode,rows,null),record=ref.collection('records').doc();
   finalized(tx,a,record,{kind:'abfw',recordType:'abfw_assessment',mode:b.mode,edition:license.edition,rows,analysis,summary,fields:{'Modalidade':b.mode,'Edição':license.edition,'Interpretação clínica':(isObservation(b.mode)?rows[0].interpretation:analysis.inventory)||'Registro descritivo; interpretação conforme manual da edição.'}},p);
   tx.set(r,{version:version+1,status:'finalized',recordId:record.id,...pack(r.path,{rows,position,analysis})});return {id:record.id,version:version+1,summary};
  }
  tx.set(r,{version:version+1,status:'draft',...pack(r.path,{rows,position,analysis})});log(tx,'abfw_draft_saved',ref.id);return {version:version+1};
 });
}

