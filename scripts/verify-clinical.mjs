// Scoped Firestore integration test with fictitious users and simulated authentication.
// No real account is provisioned and no production workspace is enabled.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp,cert,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {put,get,del,list} from '@vercel/blob';
import {patientService} from '../modules/enrollment/patient-records.mjs';
import {addDays} from '../modules/enrollment/agenda.mjs';
import {pack,unpack} from '../modules/enrollment/clinical-storage.mjs';
import {seal,restore} from '../backup/crypto.mjs';
const report=value=>console.log('CUIDORA_CHECK '+value);
let stage='config';
async function run(){
 if(process.env.VERCEL_ENV!=='production')return;
 const config=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');
 if(config.project_id!=='cuidora-99c77')throw Error();
 const app=initializeApp({credential:cert(config),projectId:config.project_id},'clinical-integration');
 const fs=getFirestore(app),root=fs.collection('clinicalValidation').doc(randomUUID());
 const db={doc:path=>fs.doc(root.path+'/'+path),collection:path=>fs.collection(root.path+'/'+path),runTransaction:fn=>fs.runTransaction(fn)};
 const auth={verifyIdToken:async uid=>({uid,email:uid+'@example.invalid',email_verified:true,firebase:{sign_in_second_factor:'simulated'}}),
 getUser:async uid=>({uid,email:uid+'@example.invalid',emailVerified:true}),getUserByEmail:async email=>auth.getUser(email.split('@')[0])};
 let blob;
 try{
  stage='prepare';
  for(const [uid,clinic,role] of [['one','A','professional'],['two','B','professional'],['desk','A','reception'],['peer','A','professional']]){
   await db.doc('productionProfessionalApplications/'+uid).create({environment:'production',uid,email:uid+'@example.invalid',displayName:'Fictício '+uid,status:'approved',clinic:{id:clinic,role}});
   await db.doc('productionProfessionalWorkspaces/'+uid).create({ownerUid:uid,environment:'production',clinicalEnabled:true});
  }
  const invoke=patientService({auth,db,enabled:true});
  const call=(action,b={})=>invoke('one',{action,...b});
  stage='create';
  const guardian={name:'Responsável teste',phone:'0000000000',email:'family@example.invalid',relationship:'Teste',legalRepresentative:true};
  const child={name:'Paciente fictício',birthDate:'2018-03-15',guardians:[guardian],cpf:'12345678909'};
  await assert.rejects(call('create',{...child,guardians:[]}),/Invalid minor/);
  await call('registration_save',{version:0,draft:child});
  assert.equal((await call('registration_get')).draft.guardians[0].name,guardian.name);
  await assert.rejects(call('registration_save',{version:0,draft:child}),/Invalid version/);
  const args={...child,requestId:randomUUID(),draftVersion:1};
  const {id}=await call('create',args);
  assert.equal((await call('create',args)).id,id);
  assert.equal((await call('registration_get')).draft,null);
  await assert.rejects(call('create',{...child,name:'Nome diferente'}),/Invalid duplicate cpf/);
  await assert.rejects(call('create',{...child,cpf:''}),/Invalid similar/);
  const first=(await call('detail',{patientId:id})).guardians[0];
  await assert.rejects(call('guardian_archive',{patientId:id,guardianId:first.id,version:0}),/Invalid minor/);
  await call('guardian_update',{...guardian,patientId:id,guardianId:first.id,version:0,financial:true});
  assert.equal((await call('detail',{patientId:id})).guardians[0].financial,true);
  const summary=await call('detail',{patientId:id,summaryOnly:true});
  assert.equal(summary.records.length,0);assert.equal(summary.guardians.length,1);
  const trail=await call('audit_page');assert(trail.events.some(x=>x.action==='patient_created'));assert(trail.events.every(x=>!('patientId' in x)));
  report('REGISTRATION_GUARDIANS_DRAFT_DUPLICATE_OK');
  stage='portal';
  const {code}=await call('intake_invite',{email:guardian.email});
  const submission={...child,action:'submit_intake',code,confirmed:true};
  await assert.rejects(invoke('stranger',submission),/Invalid contact/);
  await invoke('family',submission);
  await assert.rejects(invoke('family',submission),/Forbidden/);
  const pending=(await call('intake_list')).items[0];
  assert.equal(pending.status,'pending');
  await assert.rejects(invoke('two',{action:'intake_approve',id:pending.id,confirmed:true}),/Forbidden/);
  const linked=await call('intake_approve',{id:pending.id,existing:id,confirmed:true});
  assert.equal(linked.id,id);
  assert.equal((await invoke('family',{action:'my_requests'})).requests[0].status,'linked');
  await assert.rejects(invoke('family',{action:'detail',ownerUid:'one',patientId:id}),/Forbidden/);
  await call('intake_cancel',{id:pending.id});
  assert.equal((await invoke('family',{action:'my_requests'})).requests[0].status,'cancelled');
  const other=await call('intake_invite',{email:'other@example.invalid'});
  await invoke('other',{action:'submit_intake',code:other.code,name:'Teste adulto',birthDate:'1991-01-01',email:'other@example.invalid',confirmed:true});
  const incoming=(await call('intake_list')).items[0];
  const approved=await call('intake_approve',{id:incoming.id,confirmed:true});
  assert.notEqual(approved.id,id);
  report('PORTAL_ADULT_CHILD_LINK_REVOKE_OK');
  stage='real-booking';
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const bookingDay=addDays(today,2),range={from:today,to:addDays(today,7)};
  const slot=await call('real_portal_publish',{date:bookingDay,start:'09:00',end:'09:40',type:'therapy',cents:15000});
  const requestId=incoming.id;
  const book={action:'real_booking_book',requestId,slotId:slot.id,operationId:randomUUID()};
  await assert.rejects(invoke('stranger',book),/Forbidden/);
  assert.equal((await invoke('other',{action:'real_booking_slots',requestId,...range})).slots[0].id,slot.id);
  const reservation=await invoke('other',book);
  assert.deepEqual(await invoke('other',book),reservation);
  assert.equal((await call('agenda_list',range)).appointments.find(x=>x.id===reservation.id).patientId,approved.id);
  assert.equal((await invoke('two',{action:'agenda_list',...range})).appointments.length,0);
  const ledger=db.doc('clinicalWorkspaces/one/patients/'+approved.id+'/finance/portal_'+reservation.id);
  assert.equal((await ledger.get()).data().status,'pending');
  stage='optional-pix-firestore';
  const pixKey='00000000-0000-4000-8000-000000000000';
  assert((await call('finance_pix_save',{keyType:'evp',key:pixKey,name:'TESTE QR',city:'VITORIA',confirmed:true})).ok);
  assert(!JSON.stringify((await db.doc('clinicalWorkspaces/one/financeConfig/pix').get()).data()).includes(pixKey));
  assert.equal((await invoke('two',{action:'finance_pix_status'})).active,false);
  const pixId='portal_'+reservation.id;
  const qr=await invoke('other',{action:'portal_finance_pix_payload',id:pixId,requestId});
  assert(qr.payload.includes('5406150.00')&&qr.qr.startsWith('data:image/svg+xml;base64,'));
  await assert.rejects(invoke('stranger',{action:'portal_finance_pix_payload',id:pixId,requestId}),/Forbidden/);
  await assert.rejects(invoke('two',{action:'finance_pix_payload',id:pixId}),/Forbidden/);
  assert.equal((await ledger.get()).data().status,'pending');
  await call('finance_pix_disable',{confirmed:true});
  assert.equal((await call('finance_pix_status')).active,false);
  await assert.rejects(invoke('other',{action:'portal_finance_pix_payload',id:pixId,requestId}),/Invalid Pix/);
  assert.equal((await call('notice_provider_status')).email.active,false);
  assert.equal((await invoke('two',{action:'notice_provider_status'})).whatsapp.active,false);
  report('OPTIONAL_PIX_FIRESTORE_ENCRYPTED_ISOLATED_NO_CHARGE_OK');
  stage='real-booking';
  await invoke('other',{action:'real_booking_change',requestId,id:reservation.id,version:0,status:'cancelled',operationId:randomUUID()});
  assert.equal((await ledger.get()).data().status,'cancelled');
  assert.equal((await db.doc('clinicalWorkspaces/one/agendaDays/'+bookingDay).get()).data().slots.length,0);
  report('REAL_PORTAL_FIRESTORE_TRANSACTIONS_OK');
  stage='registration-lab';
  await db.doc('productionProfessionalApplications/lab').create({uid:'lab',displayName:'Teste',status:'approved',email:'lab@example.invalid',environment:'production'});
  await db.doc('productionProfessionalWorkspaces/lab').create({ownerUid:'lab',clinicalEnabled:false,environment:'production'});
  const lab=patientService({auth,db,sandbox:true});
  const ex=await lab('lab',{action:'create',...child});
  assert((await db.doc('registrationSandbox/lab/patients/'+ex.id).get()).exists);
  assert(!(await db.doc('clinicalWorkspaces/lab/patients/'+ex.id).get()).exists);
  await assert.rejects(invoke('lab',{action:'list'}),/Forbidden/);
  await assert.rejects(lab('one',{action:'list'}),/Forbidden/);
  report('REGISTRATION_LAB_ISOLATION_OK');

  const patientId=id,base={patientId},patient=db.doc('clinicalWorkspaces/one/patients/'+id);
  assert(!(await patient.get()).data().name);
  assert((await call('list')).patients.some(p=>p.name==='Paciente fictício'));
  stage='autosave';
  const a={patientId,kind:'anamnesis',session:{date:'2026-01-01'},fields:{complaint:'Fictícia',question_child_0_6:'Não se aplica'},version:0,requestId:randomUUID()};
  assert.equal((await call('draft_save',a)).version,1);
  assert.equal((await call('draft_save',a)).version,1);
  await assert.rejects(call('draft_save',{...a,requestId:randomUUID()}),/Invalid version/);
  const reload=patientService({auth,db,enabled:true});
  assert.equal((await reload('one',{...base,kind:'anamnesis',action:'draft_get'})).draft.fields.question_child_0_6,'Não se aplica');
  assert.equal((await call('detail',base)).records.length,0);
  stage='finalize';
  const finish={...a,version:1,requestId:randomUUID(),confirmed:true};
  const final=await call('record_add',finish);
  assert.equal((await call('record_add',finish)).recordId,final.recordId);
  assert.equal((await call('draft_get',a)).draft,null);
  await call('record_add',{...finish,supersedes:final.recordId,version:0,requestId:randomUUID(),fields:{complaint:'Complemento fictício'}});
  const evolution={patientId,kind:'evolution',version:0,requestId:randomUUID(),session:{date:'2026-01-02',start:'13:00',end:'13:45'},fields:{observations:'Atividade teste',progress:'Exemplo'},confirmed:true};
  await call('record_add',evolution);
  const d=await reload('one',{action:'detail',patientId});
  assert.equal(d.records.length,3);assert.equal(d.guardians.length,1);
  assert.equal(d.records[0].session.end,'13:45');assert.equal(d.records[1].supersedes,final.recordId);
  assert.equal(d.records[2].fields.complaint,'Fictícia');
  assert.equal((await call('history',{patientId,after:d.records[0].id})).records.length,2);
  report('CLINICAL_CREATE_DRAFT_RELOAD_FINALIZE_HISTORY_OK');
  stage='clinical-report';
  const reportArgs={patientId,operationId:randomUUID(),title:'Relatório de validação',purpose:'Validação técnica',summary:'Cenário de teste sem dados clínicos verdadeiros',conclusion:'Registro de teste conferido',recommendations:'',sourceIds:[final.recordId],confirmed:true};
  await assert.rejects(call('report_save',{...reportArgs,sourceIds:[randomUUID()]}),/Invalid report sources/);
  const issued=await call('report_save',reportArgs);
  assert.equal((await call('report_save',reportArgs)).id,issued.id);
  await assert.rejects(call('report_save',{...reportArgs,summary:'Alterado'}),/Invalid request/);
  const listing=await call('report_list',{patientId});const doc=listing.reports.find(r=>r.id===issued.id);
  assert(doc);assert.equal(doc.sourceReferences[0].id,final.recordId);assert.equal(doc.summary,reportArgs.summary);
  assert((await call('detail',{patientId})).records.some(r=>r.id===issued.id&&r.kind==='clinical_report'));
  await assert.rejects(invoke('two',{action:'report_list',patientId,ownerUid:'one'}),/Forbidden/);
  report('REAL_FIRESTORE_REPORT_FINALIZED_REFERENCED_PRIVATE_OK');
  stage='abfw-library';
  await assert.rejects(call('abfw_images_status',{patientId}),/Forbidden/);
  await call('abfw_license',{patientId,edition:'Teste isolado',reference:'Fixture técnica, sem material protegido',licensed:true});
  const fakeImage='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0iiiigD//2Q=='; // an original blank JPEG, not a clinical stimulus
  for(let i=0;i<118;i+=8)await call('abfw_images_batch',{patientId,mode:'vocabulary',licensed:true,images:Array.from({length:Math.min(8,118-i)},(_,j)=>({index:i+j,jpeg:fakeImage}))});
  assert.equal((await call('abfw_images_status',{patientId})).counts.vocabulary,118);
  assert.equal((await call('abfw_image_get',{patientId,mode:'vocabulary',index:117})).jpeg,fakeImage);
  await assert.rejects(invoke('two',{action:'abfw_image_get',patientId,ownerUid:'one',mode:'vocabulary',index:117}),/Forbidden/);
  await assert.rejects(call('abfw_image_get',{patientId,mode:'pragmatics',index:0}),/Invalid ABFW/);
  report('ABFW_PRIVATE_118_IMAGES_BATCH_WRITE_RELOAD_SCOPE_OK');
  stage='abfw-observations';
  const samples=[
   ['pragmatics',{duration:120,context:'Technical test',transcription:'',interpretation:'Reviewed isolated fixture',manualChecked:true,childActs:12,partnerActs:8,channels:{verbal:10,vocal:2,gestural:4},functions:[{label:'Fixture',count:12}]},'actsPerMinute',6],
   ['fluency',{duration:60,context:'Technical test',transcription:'',interpretation:'Reviewed isolated fixture',manualChecked:true,words:100,syllables:200,commonTotal:5,stutteringTotal:3,disfluencies:[{kind:'common',label:'Fixture A',count:5},{kind:'stuttering',label:'Fixture B',count:3}]},'discontinuity',4]
  ];
  for(const [mode,row,metric,value] of samples){
   const args={patientId,mode,rows:[row],position:0,analysis:{},draftVersion:0};
   assert.equal((await call('abfw_save',args)).version,1);
   assert.deepEqual((await call('abfw_load',{patientId})).forms[mode].rows,[row]);
   await assert.rejects(call('abfw_finalize',{...args,draftVersion:1}),/confirmation/);
   const finalized=await call('abfw_finalize',{...args,draftVersion:1,confirmed:true});assert.equal(finalized.summary[metric],value);
   assert.deepEqual((await call('abfw_get_record',{patientId,recordId:finalized.id})).rows,[row]);
   await assert.rejects(invoke('two',{action:'abfw_get_record',patientId,recordId:finalized.id}),/Forbidden/);
   await assert.rejects(call('abfw_save',{...args,draftVersion:0}),/version/);
  }
  report('ABFW_PRAGMATICS_FLUENCY_FIRESTORE_FINALIZED_ISOLATED_OK');
  stage='real-ai';
  if(process.env.CUIDORA_AI_REAL_ENABLED==='true'&&process.env.CUIDORA_AI_STRUCTURED_ENABLED==='true'){
   const ai={patientId,kind:'therapy',operationId:randomUUID(),sources:[{id:final.recordId,domain:'language',observation:'assisted'}],scope:'structured_clinical_context_v1',confirmed:true};
   stage='real-ai-denial';await assert.rejects(call('ai_real_generate',ai),/Forbidden/);
   stage='real-ai-consent';await call('ai_real_authorize',{patientId,active:true,confirmed:true,scope:'structured_clinical_context_v1',reference:'Autorização de teste, sem dados pessoais'});
   stage='real-ai-generate';const generated=await call('ai_real_generate',ai);assert.equal(generated.status,'pending_review');
   stage='real-ai-list';const plans=await call('ai_real_list',{patientId}),draft=plans.plans.find(p=>p.id===generated.id);
   assert(draft&&draft.origin==='claude'&&draft.sourceIds.includes(final.recordId));
   stage='real-ai-review';await call('ai_real_review',{patientId,id:draft.id,version:draft.version,decision:'approve',confirmed:true,summary:draft.summary,suggestions:draft.suggestions,limitations:draft.limitations});
   assert((await call('ai_real_list',{patientId})).plans.some(p=>p.id===draft.id&&p.status==='approved'));
   stage='real-ai-revoke';await call('ai_real_authorize',{patientId,active:false,confirmed:true,reference:'Revogação do teste'});
   await assert.rejects(call('ai_real_generate',{...ai,operationId:randomUUID()}),/Forbidden/);
   report('REAL_CLAUDE_STRUCTURED_CONSENT_DRAFT_APPROVAL_REVOCATION_OK');
  }


  stage='isolation';
  for(const uid of ['two','desk','peer'])await assert.rejects(invoke(uid,{action:'detail',patientId,ownerUid:'one'}),/Forbidden/);
  const grant={patientId,reference:'Teste fictício',confirmed:true,days:1};
  await assert.rejects(call('share',{...grant,email:'two@example.invalid'}),/Invalid recipient/);
  await call('share',{...grant,email:'peer@example.invalid'});
  const shared=await invoke('peer',{action:'detail',patientId,ownerUid:'one'});
  assert(shared.readOnly);assert.equal(shared.guardians.length,0);
  await assert.rejects(invoke('peer',{...evolution,ownerUid:'one',action:'record_add'}),/Forbidden/);
  await call('revoke',{patientId,recipientUid:'peer'});
  await assert.rejects(invoke('peer',{action:'detail',patientId,ownerUid:'one'}),/Forbidden/);
  report('CLINICAL_ROLES_CLINICS_REVOKE_OK');
  stage='backup-key';
  const key=Buffer.from(process.env.CUIDORA_RECORD_BACKUP_KEY_V1||'','base64');
  const source={synthetic:true,patient:d.patient,guardians:d.guardians,records:d.records};
  const encrypted=JSON.stringify(seal(source,key));
  stage='isolated-restore';
  const isolated=db.doc('isolated/'+id);
  await isolated.create(pack(isolated.path,restore(JSON.parse(encrypted),key)));
  assert.deepEqual(unpack(isolated.path,(await isolated.get()).data()),source);
  report('ISOLATED_FIRESTORE_RESTORE_OK');
  stage='blob-put';
  blob=await put('homologation/clinical-'+randomUUID()+'.json',encrypted,{access:'private',contentType:'application/json',token:process.env.BLOB_READ_WRITE_TOKEN});
  stage='blob-read';
  let restored;
  for(const delay of [0,1200,3000]){
   if(delay)await new Promise(done=>setTimeout(done,delay));
   const download=await get(blob.pathname,{access:'private',useCache:false,token:process.env.BLOB_READ_WRITE_TOKEN});
   if(download?.statusCode===200){
    stage='decrypt';
    restored=restore(JSON.parse(await new Response(download.stream).text()),key);break;
   }
  }
  assert(restored);
  stage='restore-commit';
  const dest=db.doc('recovered/'+id);
  await dest.create(pack(dest.path,restored));
  assert.deepEqual(unpack(dest.path,(await dest.get()).data()),source);
  report('CLINICAL_SAMPLE_PRIVATE_RESTORE_OK');
 }finally{
  const retry=async(fn,name)=>{
   for(let i=0;i<3;i++){
    try{await fn();report(name+'_OK');return}
    catch(err){
     report(name+'_RETRY_'+String(err.code||err.constructor?.name).replace(/[^A-Za-z0-9_-]/g,'').slice(0,40));
     await new Promise(done=>setTimeout(done,1000*(i+1)));
    }
   }
   throw Error('cleanup');
  };
  async function cleanupTestBlobs(){
   const token=process.env.BLOB_READ_WRITE_TOKEN;
   const result=await list({prefix:'homologation/clinical-',limit:40,token});
   const paths=new Set([blob.pathname]);
   const key=Buffer.from(process.env.CUIDORA_RECORD_BACKUP_KEY_V1,'base64');
   for(const item of result.blobs){
    if(!/^homologation\/clinical-[a-f0-9-]{36}\.json$/.test(item.pathname)||paths.has(item.pathname))continue;
    const file=await get(item.pathname,{token,access:'private',useCache:false});
    if(file?.statusCode!==200)continue;
    let data;try{data=restore(JSON.parse(await new Response(file.stream).text()),key)}catch{continue}
    if(data.synthetic===true&&data.patient?.name==='Paciente fictício'&&data.patient.ownerUid==='one'&&data.records?.length===3&&data.records[2]?.fields?.complaint==='Fictícia')paths.add(item.pathname);
   }
   await del([...paths],{token});
  }
  const cleanup=await Promise.allSettled([retry(()=>fs.recursiveDelete(root),'FIRESTORE_CLEANUP'),...(blob?[retry(cleanupTestBlobs,'BLOB_CLEANUP')]:[])]);
  await deleteApp(app);
  if(cleanup.some(x=>x.status==='rejected'))throw Error('cleanup');
  report('CLINICAL_FIXTURES_REMOVED');
 }
}
run().catch(e=>{report('FAILED '+stage+' '+String(e.code||e.constructor?.name||'unknown').replace(/[^a-zA-Z0-9/_-]/g,'').slice(0,60));if(stage.startsWith('real-ai')){const allowed=['Forbidden','Invalid plan','Invalid plan sources','Invalid plan sources','Invalid confirmation','Invalid version','AI generation unavailable','AI privacy review required','Invalid AI output'];if(allowed.includes(e.message))report('AI_DIAGNOSTIC_'+e.message.toUpperCase().replace(/[^A-Z0-9]+/g,'_'));}if(/Invalid key/.test(e.message))report('INVALID_BACKUP_KEY');if(/private access|private store/i.test(e.message))report('PRIVATE_STORAGE_UNAVAILABLE');if(/token|unauthorized/i.test(e.message))report('STORAGE_AUTH_REQUIRED');process.exitCode=1});
