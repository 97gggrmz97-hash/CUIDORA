import test from 'node:test';
import assert from 'node:assert/strict';
import {createClinicalService} from './clinical-service.mjs';
import {createClinicalApi} from './api-handler.mjs';
import {claudeAdapter} from './clinical-engine.mjs';

function memory(){
 const map=new Map();let serial=0;
 const makeDoc=(path)=>({
  id:path.split('/').at(-1),path,
  async get(){return snap(path)},
  async create(value){if(map.has(path))throw Error('Exists');map.set(path,structuredClone(value))},
  async update(patch){if(!map.has(path))throw Error('Not found');map.set(path,{...map.get(path),...structuredClone(patch)})},
  collection(name){return makeCollection(path+'/'+name)}
 });
 const snap=(path)=>({id:path.split('/').at(-1),exists:map.has(path),data:()=>structuredClone(map.get(path))});
 const makeCollection=(path)=>({
  doc(id){return makeDoc(path+'/'+(id||`new_${++serial}`))},
  async add(val){const ref=this.doc();await ref.create(val);return ref},
  orderBy(){return this},limit(n){return {...this,async get(){return {docs:[...map.keys()].filter(k=>k.startsWith(path+'/')&&k.slice(path.length+1).indexOf('/')===-1).map(snap).slice(0,n)}}}},
  async get(){return {docs:[...map.keys()].filter(k=>k.startsWith(path+'/')&&k.slice(path.length+1).indexOf('/')===-1).map(snap)}}
 });
 return {
  map,doc:makeDoc,collection:makeCollection,
  async runTransaction(fn){
   const writes=[];
   const tx={get:async ref=>snap(ref.path),create:(ref,doc)=>writes.push(()=>{if(map.has(ref.path))throw Error('Exists');map.set(ref.path,structuredClone(doc))}),update:(ref,doc)=>writes.push(()=>{if(!map.has(ref.path))throw Error('Not found');map.set(ref.path,{...map.get(ref.path),...structuredClone(doc)})}),set:(ref,doc)=>writes.push(()=>map.set(ref.path,{...map.get(ref.path),...structuredClone(doc)}))};
   const value=await fn(tx);writes.forEach(f=>f());return value;
  }
 };
}
function setup(){
 const db=memory();
 const actors={alice:{uid:'alice',tenantId:'tenant_a',role:'professional'},bob:{uid:'bob',tenantId:'tenant_b',role:'professional'},admin:{uid:'admin',tenantId:'tenant_a',role:'clinic_admin'}};
 for(const a of Object.values(actors))db.map.set(`tenants/${a.tenantId}/staff/${a.uid}`,{active:true,role:a.role});
 db.map.set('tenants/tenant_a/patients/p1',{displayName:'Paciente fictício',professionalUids:['alice'],aiEnabled:true,active:true});
 db.map.set('tenants/tenant_b/patients/p1',{displayName:'Outro paciente fictício',professionalUids:['bob'],aiEnabled:true,active:true});
 db.map.set('tenants/tenant_a/patients/p2',{displayName:'Paciente sem permissão',professionalUids:[],aiEnabled:false,active:true});
 let claudeCalls=0;let input;
 const auth={async verifyIdToken(token,checkRevoked){assert.equal(checkRevoked,true);const actor=actors[token.replace('testing-token-','')];if(!actor)throw Error('Unauthorized');return {uid:actor.uid,cuidora_tenant_id:actor.tenantId,cuidora_role:actor.role}}};
 const complete=async call=>{claudeCalls++;input=call.input;return {summary:'Rascunho fictício',suggestions:['Brincadeira segura'],limitations:['Necessita validação'],sourceIds:['new_1']}};
 const service=createClinicalService({auth,db,complete,now:()=>new Date('2026-12-14T12:00:00Z')});
 return {db,service,actors,get calls(){return claudeCalls},get input(){return input}};
}
test('isolates patient access and restricts unverified AI use',async()=>{
 const {service,actors}=setup();
 await assert.rejects(service.store.authorize(actors.alice,'p2','clinical_ai'));
 await assert.rejects(service.store.authorize(actors.alice,'p1-other','clinical_ai'));
 await assert.rejects(service.store.authorize(actors.bob,'p2','clinical_record'));
});
test('record uses only separately curated summary for Claude',async()=>{
 const ctx=setup();
 const record=await ctx.service.store.addRecord(ctx.actors.alice,'p1','Nota restrita identificável: paciente fictício do profissional','Resumo não identificável de fala e linguagem');
 assert.equal(record.status,'finalized');
 const c=await ctx.service.store.loadContext({tenantId:'tenant_a',patientId:'p1',actorId:'alice',role:'professional'});
 assert.equal(c.records.length,1);
 assert.equal(c.records[0].text,'Resumo não identificável de fala e linguagem');
 assert.ok(!JSON.stringify(c).includes('Nota restrita'));
});
test('Claude draft remains pending then approval creates immutable clinical record and audit',async()=>{
 const ctx=setup();
 await ctx.service.store.addRecord(ctx.actors.alice,'p1','Anotação interna','Resumo fictício');
 const draft=await ctx.service.generate({actor:ctx.actors.alice,patientId:'p1',kind:'therapy'});
 assert.equal(draft.status,'pending_review');
 assert.equal(ctx.calls,1);
 assert.ok(!ctx.input.includes('Anotação interna'));
 const result=await ctx.service.review({actor:ctx.actors.alice,patientId:'p1',draftId:draft.id,version:0,decision:'approve',edited:{summary:'Plano revisado',suggestions:['Jogo adaptado'],limitations:['Monitorar']}});
 assert.equal(result.status,'approved');
 const records=await ctx.service.store.listRecords(ctx.actors.alice,'p1');
 assert.equal(records.length,2);
 assert.ok(records.some(r=>r.origin==='ai_approved'&&r.authorId==='alice'&&r.summary==='Plano revisado'));
 await assert.rejects(ctx.service.review({actor:ctx.actors.alice,patientId:'p1',draftId:draft.id,version:0,decision:'approve'}));
 assert.ok([...ctx.db.map.keys()].some(k=>k.includes('/audit/')));
});
test('discard does not create clinical record',async()=>{
 const ctx=setup();
 await ctx.service.store.addRecord(ctx.actors.alice,'p1','Nota','Resumo fictício');
 const draft=await ctx.service.generate({actor:ctx.actors.alice,patientId:'p1',kind:'home'});
 const result=await ctx.service.review({actor:ctx.actors.alice,patientId:'p1',draftId:draft.id,version:0,decision:'discard'});
 assert.equal(result.status,'discarded');
 assert.equal((await ctx.service.store.listRecords(ctx.actors.alice,'p1')).length,1);
});
test('all 4 AI functions available',async()=>{
 for (const kind of ['therapy','next_session','home','progress']){
  const ctx=setup();await ctx.service.store.addRecord(ctx.actors.alice,'p1','Nota','Resumo fictício');
  const draft=await ctx.service.generate({actor:ctx.actors.alice,patientId:'p1',kind});
  assert.equal(draft.kind,kind);
 }
});
test('unauthenticated or forbidden requests blocked at API boundary',async()=>{
 const ctx=setup();const handler=createClinicalApi({loadService:async()=>ctx.service});
 const req={method:'POST',headers:{'content-type':'application/json'},body:{action:'patients'}};
 const mkres=()=>({headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(v){this.body=v}});
 const no=mkres();await handler(req,no);assert.equal(no.code,401);
 const forbidden=mkres();await handler({...req,headers:{...req.headers,authorization:'Bearer testing-token-bob'},body:{action:'records',patientId:'p2'}},forbidden);assert.equal(forbidden.code,403);
 const yes=mkres();await handler({...req,headers:{...req.headers,authorization:'Bearer testing-token-alice'}},yes);assert.equal(yes.code,200);
});
test('Claude adapter sends server-side key and parses structured output',async()=>{
 let seen;const adapter=claudeAdapter({apiKey:'secret-in-test',model:'test-model',fetchImpl:async(url,opts)=>{seen={url,opts};return{ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify({summary:'Teste',suggestions:[],limitations:[],sourceIds:[]})}]})}}});
 const result=await adapter({system:'system',input:'input'});
 assert.equal(result.summary,'Teste');assert.equal(seen.url,'https://api.anthropic.com/v1/messages');assert.equal(seen.opts.headers['x-api-key'],'secret-in-test');
});
test('patient AI must be explicitly enabled with authorization reference',async()=>{
 const ctx=setup();
 await assert.rejects(ctx.service.store.authorize(ctx.actors.admin,'p2','clinical_ai'));
 await assert.rejects(ctx.service.store.configurePatient(ctx.actors.alice,'p1',{aiEnabled:true,authorizationReference:'ref1'}));
 await ctx.service.store.configurePatient(ctx.actors.admin,'p2',{aiEnabled:true,authorizationReference:'autorizacao-ficticia'});
 const scope=await ctx.service.store.authorize(ctx.actors.admin,'p2','clinical_ai');assert.equal(scope.patientId,'p2');
});

test('revoked authorization blocks pending draft persistence',async()=>{const ctx=setup();const scope=await ctx.service.store.authorize(ctx.actors.alice,'p1','clinical_ai');await ctx.db.doc('tenants/tenant_a/patients/p1').update({aiEnabled:false});await assert.rejects(ctx.service.store.saveDraft(scope,{kind:'therapy',status:'pending_review',summary:'Fictício'}),/Forbidden/);assert.equal([...ctx.db.map.keys()].filter(k=>k.includes('/aiDrafts/')).length,0);});
test('revoked permission blocks approval',async()=>{const ctx=setup();await ctx.service.store.addRecord(ctx.actors.alice,'p1','Nota fictícia','Resumo fictício');const draft=await ctx.service.generate({actor:ctx.actors.alice,patientId:'p1',kind:'therapy'});await ctx.db.doc('tenants/tenant_a/patients/p1').update({aiEnabled:false});await assert.rejects(ctx.service.review({actor:ctx.actors.alice,patientId:'p1',draftId:draft.id,version:0,decision:'approve'}),/Forbidden/);assert.equal((await ctx.service.store.listRecords(ctx.actors.alice,'p1')).length,1);});

test('professional applications require verified email and never grant clinical privileges',async()=>{
 const ctx=setup();
 const auth={verifyIdToken:async(token)=>({uid:'new_prof',email_verified:token==='verified-test-token'})};
 const {store}=createClinicalService({auth,db:ctx.db,complete:async()=>{throw Error('not used')}});
 await assert.rejects(store.requestRegistration('unverified-test-token',{displayName:'Fictício',professionalRegistration:'TESTE'}),/Forbidden/);
 const out=await store.requestRegistration('verified-test-token',{displayName:'Fictício',professionalRegistration:'TESTE'});
 assert.equal(out.status,'pending');
 assert.equal(ctx.db.map.get('professionalApplications/new_prof').status,'pending');
 assert.ok(![...ctx.db.map.keys()].some(k=>k.endsWith('/staff/new_prof')));
 await assert.rejects(store.authenticate('verified-test-token'),/Forbidden/);
 await assert.rejects(store.requestRegistration('verified-test-token',{displayName:'Fictício',professionalRegistration:'TESTE'}));
});
test('records remain accessible when AI is disabled',async()=>{
 const ctx=setup();await ctx.service.store.addRecord(ctx.actors.alice,'p1','Nota fictícia','Resumo fictício');
 await ctx.db.doc('tenants/tenant_a/patients/p1').update({aiEnabled:false});
 assert.equal((await ctx.service.store.listRecords(ctx.actors.alice,'p1')).length,1);
 assert.deepEqual(await ctx.service.store.listDrafts(ctx.actors.alice,'p1'),[]);
});

test('Firebase clinical workflow remains operational without Claude configuration',async()=>{const ctx=setup();const auth={verifyIdToken:async()=>({uid:'alice',cuidora_tenant_id:'tenant_a',cuidora_role:'professional'})};const service=createClinicalService({auth,db:ctx.db});assert.equal(service.aiAvailable,false);const actor=await service.store.authenticate('testing-token-alice');await service.store.addRecord(actor,'p1','Nota fictícia','Resumo fictício');assert.equal((await service.store.listRecords(actor,'p1')).length,1);await assert.rejects(service.generate({actor,patientId:'p1',kind:'therapy'}),/Clinical AI not configured/);assert.equal([...ctx.db.map.keys()].filter(k=>k.includes('/aiDrafts/')||k.includes('/aiUsage/')).length,0);});

test('manual record and audit persist together',async()=>{const ctx=setup();const r=await ctx.service.store.addRecord(ctx.actors.alice,'p1','Nota fictícia','Resumo fictício');assert.ok(ctx.db.map.has('tenants/tenant_a/patients/p1/records/'+r.id));assert.ok([...ctx.db.map.values()].some(x=>x.action==='record_created'&&x.recordId===r.id));});

test('bootstrap restricted to existing active synthetic administrator',async()=>{const ctx=setup(),uid='synthetic_admin',email='admin@example.com';let changed=null;const auth={verifyIdToken:async token=>({uid:token==='correct-test-token'?uid:'other',email,email_verified:true,firebase:{sign_in_provider:'password'}}),getUser:async()=>({email,emailVerified:true,customClaims:{retained:true}}),setCustomUserClaims:async(id,claims)=>{assert.equal(id,uid);changed=claims}};const {store}=createClinicalService({auth,db:ctx.db});await assert.rejects(store.bootstrapTestAdmin('correct-test-token'),/Forbidden/);await ctx.db.doc('tenants/Clinica-teste/staff/'+uid).create({active:true,role:'clinic_admin'});await assert.rejects(store.bootstrapTestAdmin('incorrect-test-token'),/Forbidden/);assert.equal(changed,null);assert.equal((await store.bootstrapTestAdmin('correct-test-token')).activated,true);assert.deepEqual(changed,{retained:true,cuidora_tenant_id:'Clinica-teste',cuidora_role:'clinic_admin'});});

test('owner-authorized preview repair requires exact UID, verified identity and existing active staff',async()=>{const ctx=setup(),uid='owner_test',email='owner@example.com';let claims=null;const auth={verifyIdToken:async token=>({uid:token==='owner-test-token'?uid:'other',email,email_verified:true,firebase:{sign_in_provider:'password'}}),getUser:async()=>({email,emailVerified:true}),setCustomUserClaims:async(id,c)=>{assert.equal(id,uid);claims=c}};const {store}=createClinicalService({auth,db:ctx.db,bootstrapAdminUid:uid});const ref=ctx.db.doc('tenants/Clinica-teste/staff/'+uid);await assert.rejects(store.bootstrapTestAdmin('owner-test-token'),/Forbidden/);await ref.create({active:false,role:'incorrect'});await assert.rejects(store.bootstrapTestAdmin('owner-test-token'),/Forbidden/);await ref.update({active:true});await ctx.db.doc('tenants/Clinica-teste/staff/other').create({active:true,role:'incorrect'});await assert.rejects(store.bootstrapTestAdmin('other-test-token'),/Forbidden/);assert.equal(claims,null);await store.bootstrapTestAdmin('owner-test-token');assert.equal((await ref.get()).data().role,'clinic_admin');assert.equal(claims.cuidora_role,'clinic_admin');});

test('owner recovery repairs missing or string true active, never false or string false',async()=>{const ctx=setup(),uid='owner_repair',email='owner@example.com';const auth={verifyIdToken:async()=>({uid,email,email_verified:true,firebase:{sign_in_provider:'password'}}),getUser:async()=>({email,emailVerified:true}),setCustomUserClaims:async()=>{}};const {store}=createClinicalService({auth,db:ctx.db,bootstrapAdminUid:uid});const ref=ctx.db.doc('tenants/Clinica-teste/staff/'+uid);await ref.create({role:'clinic_admin',active:'false'});await assert.rejects(store.bootstrapTestAdmin('owner-test-token'),/Forbidden/);await ref.update({active:false});await assert.rejects(store.bootstrapTestAdmin('owner-test-token'),/Forbidden/);await ref.update({active:'true'});await store.bootstrapTestAdmin('owner-test-token');assert.equal((await ref.get()).data().active,true);ctx.db.map.set(ref.path,{role:'clinic_admin'});await store.bootstrapTestAdmin('owner-test-token');assert.equal((await ref.get()).data().active,true);});

test('session timing is persisted, numbered, audited and passed to AI without dates or raw notes',async()=>{const ctx=setup();const store=ctx.service.store;const a=ctx.actors.alice;for(const [end,duration] of [['13:40',40],['13:50',50],['13:20',20]]){const r=await store.addRecord(a,'p1','Nota privada','Resumo fictício',{date:'2026-12-15',start:'13:00',end});assert.equal(r.session.durationMinutes,duration);}const records=await store.listRecords(a,'p1');assert.deepEqual(records.map(r=>r.session.number),[1,2,3]);assert.equal(records[0].session.date,'2026-12-15');const scope=await store.authorize(a,'p1','clinical_ai');const context=await store.loadContext(scope);assert.equal(context.records[0].durationMinutes,40);assert.ok(!JSON.stringify(context).includes('2026-12-15'));assert.ok([...ctx.db.map.values()].some(r=>r.action==='record_created'&&r.sessionNumber===3));for(const timing of [{date:'2026-02-30',start:'13:00',end:'13:40'},{date:'2026-12-15',start:'13:00',end:'12:40'},{date:'2026-12-15',start:'25:00',end:'26:00'}])await assert.rejects(store.addRecord(a,'p1','Nota','Resumo',timing),/Invalid session timing/);await assert.rejects(store.addRecord(ctx.actors.bob,'p2','Nota','Resumo',{date:'2026-12-15',start:'13:00',end:'13:40'}),/Forbidden/);assert.equal((await store.listRecords(a,'p1')).length,3);});

test('professional enrollment, tenant scoped approval, activation, suspension and duplicate license',async()=>{
 const db=memory(),tenant='Clinica-teste',admin={uid:'manager',tenantId:tenant,role:'clinic_admin'},outside={uid:'outside',tenantId:'other',role:'clinic_admin'};
 for(const a of [admin,outside])await db.doc('tenants/'+a.tenantId+'/staff/'+a.uid).create({role:'clinic_admin',active:true});
 const users={new_prof:{email:'test@example.com',emailVerified:true},duplicate:{email:'duplicate@example.com',emailVerified:true}};
 const auth={verifyIdToken:async t=>{const uid=t.replace('verified-token-','');return {uid,email:users[uid].email,email_verified:true,...users[uid].customClaims}},getUser:async uid=>users[uid],setCustomUserClaims:async(uid,c)=>{users[uid].customClaims=c}};
 const {store}=createClinicalService({auth,db});
 const profile={displayName:'Teste fictício',profession:'Fonoaudiologia',council:'CRFa',registration:'TESTE-123',state:'ES',city:'Cidade fictícia',specialty:'Linguagem',testAcknowledged:true};
 const token='verified-token-new_prof';
 await store.submitProfessional(token,profile);
 await assert.rejects(store.activateProfessional(token),/Forbidden/);
 assert.equal((await store.professionalDirectory(outside)).applications.length,0);
 await assert.rejects(store.decideProfessional(outside,{uid:'new_prof',decision:'approve',verificationReference:'TESTE'}));
 await assert.rejects(store.professionalDirectory({uid:'new_prof',tenantId:tenant,role:'professional'}),/Forbidden/);
 await store.decideProfessional(admin,{uid:'new_prof',decision:'approve',verificationReference:'TESTE'});
 await store.activateProfessional(token);
 assert.equal((await store.authenticate(token)).role,'professional');
 assert.equal((await store.listPatients(await store.authenticate(token))).length,0);
 await store.submitProfessional('verified-token-duplicate',profile);
 await assert.rejects(store.decideProfessional(admin,{uid:'duplicate',decision:'approve',verificationReference:'TESTE'}),/duplicate/);
 await store.decideProfessional(admin,{uid:'new_prof',decision:'suspend'});
 await assert.rejects(store.authenticate(token),/Forbidden/);
 await assert.rejects(store.activateProfessional(token),/Forbidden/);
 await store.decideProfessional(admin,{uid:'new_prof',decision:'reactivate'});
 assert.equal((await store.authenticate(token)).role,'professional');
});
