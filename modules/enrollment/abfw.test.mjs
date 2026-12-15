import test from 'node:test';
import assert from 'node:assert/strict';
import {modeItems,validateAssessment,assessmentSummary,validateAnalysis,ageMonths} from './abfw.mjs';
import {demoService} from './demo-clinical.mjs';
const phonology=(mode='naming')=>modeItems(mode).map(()=>({status:'produced',transcription:'teste',notes:'',retry:'',correct:3,omission:1,substitution:0,distortion:0}));
const vocab=()=>modeItems('vocabulary').map(()=>({category:'DVU',transcription:'teste',typology:'',notes:''}));
test('ABFW lists, completed assessment, partial data and exact references',()=>{
 assert.equal(modeItems('naming').length,34);assert.equal(modeItems('imitation').length,39);assert.equal(modeItems('vocabulary').length,118);
 assert.equal(assessmentSummary('naming',validateAssessment('naming',phonology(),true)).pcc,75);
 const rows=phonology();rows[0]=null;assert.equal(validateAssessment('naming',rows)[0],null);assert.throws(()=>validateAssessment('naming',rows,true));
 const v=validateAssessment('vocabulary',vocab(),true);assert.equal(assessmentSummary('vocabulary',v,48).groups[0].percent.DVU,100);assert.deepEqual(assessmentSummary('vocabulary',v,48).groups[0].reference,[50,10,40]);assert.equal(assessmentSummary('vocabulary',v,49).groups[0].reference,null);
 v[0]={category:'PS',transcription:'',typology:'',notes:''};assert.throws(()=>validateAssessment('vocabulary',v,true));assert.doesNotThrow(()=>validateAssessment('vocabulary',v,false));assert.throws(()=>validateAnalysis({traditional:{x:{initial:'',final:''}}}));assert.equal(ageMonths('2020-12-16','2026-12-15'),71);
});
test('ABFW isolated account library, draft versioning, final record, Claude review and historic preservation',async()=>{
 const m=new Map();for(const uid of ['a','b']){m.set('productionProfessionalApplications/'+uid,{status:'approved',email:uid+'@example.com'});m.set('productionProfessionalWorkspaces/'+uid,{ownerUid:uid,environment:'production',clinicalEnabled:false});}
 let counter=0;
 const doc=path=>({path,id:path.split('/').at(-1),get:async()=>({exists:m.has(path),data:()=>structuredClone(m.get(path))}),collection:name=>collection(path+'/'+name)});
 const collection=path=>({doc:id=>doc(path+'/'+(id||'d'+(++counter))),orderBy(){return this},limit(){return this},get:async()=>({docs:[...m].filter(([k])=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')).map(([k,v])=>({id:k.split('/').at(-1),data:()=>structuredClone(v)}))})});
 const db={doc,collection,runTransaction:async fn=>fn({get:r=>r.get(),create:(r,v)=>m.set(r.path,structuredClone(v)),set:(r,v)=>m.set(r.path,structuredClone(v)),update:(r,v)=>m.set(r.path,{...m.get(r.path),...structuredClone(v)})})};
 const auth={verifyIdToken:async uid=>({uid,email:uid+'@example.com',email_verified:true}),getUser:async uid=>({email:uid+'@example.com',emailVerified:true})};
 const run=demoService({auth,db,now:()=>new Date('2026-12-15T12:00:00Z'),complete:async ({input})=>{const x=JSON.parse(input);assert.equal(x.samples[0].summary.pcc,75);return {summary:'Parecer fictício',suggestions:['Revisar registros'],limitations:['Sem diagnóstico']};}});
 await run('a',{action:'add_demo_patient',patientId:'demo1'});await run('a',{action:'record',patientId:'demo1',scenario:'language'});await run('a',{action:'demo_profile_save',patientId:'demo1',displayName:'João Exemplo',birthDate:'2022-12-15',sex:'male',guardian:'mother'});
 const bytes=Buffer.alloc(120);bytes[0]=255;bytes[1]=216;bytes[2]=255;bytes[118]=255;bytes[119]=217;const jpeg=bytes.toString('base64');
 await assert.rejects(run('a',{action:'abfw_image_put',index:0,jpeg}));await run('a',{action:'abfw_image_put',index:0,jpeg,licensed:true});assert.equal((await run('a',{action:'abfw_image_get',index:0})).jpeg,jpeg);assert.equal((await run('b',{action:'abfw_image_get',index:0})).jpeg,null);await assert.rejects(run('c',{action:'abfw_image_get',index:0}));
 const rows=phonology();const draft=await run('a',{action:'abfw_save',patientId:'demo1',mode:'naming',rows,position:3,draftVersion:0});assert.equal(draft.version,1);const loaded=await run('a',{action:'abfw_load',patientId:'demo1'});assert.equal(loaded.forms.naming.position,3);assert.deepEqual(loaded.forms.naming.rows,rows);await assert.rejects(run('a',{action:'abfw_save',patientId:'demo1',mode:'naming',rows,position:2,draftVersion:0}),/draft version/);await assert.rejects(run('b',{action:'abfw_load',patientId:'demo1'}));
 const result=await run('a',{action:'abfw_finalize',patientId:'demo1',mode:'naming',rows,position:3,draftVersion:1});assert.equal(result.summary.pcc,75);const hist=await run('a',{action:'history',patientId:'demo1'});assert.equal(hist.records.length,2);assert.ok(hist.records.some(r=>r.recordType==='abfw_assessment'&&!r.rows));assert.equal((await run('a',{action:'abfw_get_record',patientId:'demo1',recordId:result.id})).rows.length,34);
 const report=await run('a',{action:'abfw_analyze',patientId:'demo1',recordIds:[result.id]});assert.equal(report.status,'pending_review');await run('a',{action:'abfw_review',patientId:'demo1',recordId:report.id,decision:'approve',summary:'Revisado'});assert.equal((await run('a',{action:'history',patientId:'demo1'})).records.find(r=>r.id===report.id).status,'approved');await assert.rejects(run('b',{action:'abfw_analyze',patientId:'demo1',recordIds:[result.id]}));
});

import {createAbfwLibrary} from './abfw-library.mjs';
test('private library authenticates server-side and validates item and content',async()=>{const bytes=Buffer.alloc(120);bytes[0]=255;bytes[1]=216;bytes[118]=255;bytes[119]=217;let count=0;const load=createAbfwLibrary({token:'test-only',request:async(url,opts)=>{count++;assert.ok(url.endsWith('/abfw/naming/33.jpg'));assert.equal(opts.headers.Authorization,'Bearer test-only');assert.equal(opts.redirect,'error');return new Response(bytes,{headers:{'content-type':'image/jpeg'}});}});assert.equal(await load('naming',33),bytes.toString('base64'));assert.equal(await load('naming',34),null);assert.equal(await load('vocabulary',0),null);assert.equal(count,1);});
