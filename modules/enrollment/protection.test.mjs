import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {seal,readSealed,identity} from './vault.mjs';
import {currentGrant,patientService} from './patient-records.mjs';
import {enqueue,deliver} from './notify.mjs';
function env(t,name,value){
 const old=process.env[name];process.env[name]=value;
 t.after(()=>{if(old===undefined)delete process.env[name];else process.env[name]=old});
}
test('encrypted identity and proof stay bound to the account and document',t=>{
 env(t,'CUIDORA_REGISTRATION_KEY_V1',randomBytes(32).toString('hex'));
 const value=identity({cpf:'123.456.789-09',birth:'1990-01-01'});
 const x=seal('one','identity',value);
 assert.deepEqual(readSealed('one','identity',x),value);
 assert(!JSON.stringify(x).includes(value.cpf));
 assert(!JSON.stringify(x).includes(value.birth));
 assert.throws(()=>readSealed('two','identity',x));
 assert.throws(()=>readSealed('one','proof',x));
 assert.throws(()=>identity({...value,cpf:'11111111111'}));
 assert.throws(()=>identity({...value,birth:'1990-02-31'}));
 assert.throws(()=>identity({...value,cpf:'12345678910'}));
});
const snap=d=>({exists:!!d,data:()=>d});
const app=(uid,clinic='A',role='professional')=>snap({uid,email:uid+'@example.test',status:'approved',environment:'production',clinic:{id:clinic,role}});
const space=(ownerUid,grantEpoch=1)=>snap({ownerUid,grantEpoch,environment:'production',clinicalEnabled:true});
test('only the named professional in the same clinic can read while consent and both memberships remain valid',()=>{
 const g={active:true,scope:'clinical_read_only',clinicId:'A',recipientUid:'two',ownerEpoch:1,recipientEpoch:1,expiresAt:'2026-12-30T00:00:00Z'};
 const allowed=(a=app('two'),w=space('two'),o=app('one'),s=space('one'),grant=g)=>currentGrant(snap(grant),'two',a,w,o,s,'one','2026-12-26T00:00:00Z');
 assert(allowed());
 for(const role of ['reception','admin','owner','unknown'])assert(!allowed(app('two','A',role)));
 assert(!allowed(app('two','B')));
 assert(!allowed(undefined,space('two',2)));
 assert(!allowed(undefined,undefined,app('one','B')));
 assert(!allowed(undefined,undefined,undefined,space('one',3)));
 for(const change of [{scope:'admin'},{active:false},{expiresAt:'2020-01-01'},{recipientUid:'one'}])assert(!allowed(undefined,undefined,undefined,undefined,{...g,...change}));
});
test('authenticated accounts cannot choose another workspace, access as reception, or skip MFA',async()=>{
 const auth={verifyIdToken:async uid=>({uid,email:uid+'@example.test',email_verified:true,firebase:uid==='noFactor'?{}:{sign_in_second_factor:'totp'}}),getUser:async uid=>({email:uid+'@example.test',emailVerified:true})};
 const paths=[];
 const db={doc:path=>({get:async()=>{
   const [kind,uid]=path.split('/');
   if(kind==='productionProfessionalApplications')return app(uid,'A',uid==='desk'?'reception':'professional');
   if(kind==='productionProfessionalWorkspaces')return space(uid);
   return snap(null);
 }}),collection:path=>({orderBy(){return this},limit(){return this},get:async()=>{paths.push(path);return {docs:[]}}})};
 const run=patientService({db,auth,enabled:true});
 for(const uid of ['desk','noFactor'])await assert.rejects(run(uid,{action:'list'}),/Forbidden/);
 for(const uid of ['one','two']){
  paths.length=0;await run(uid,{action:'list',ownerUid:'other',clinicId:'B'});
  assert.equal(paths.length,2);assert(paths.every(x=>x.startsWith('clinicalWorkspaces/'+uid+'/')));
 }
});
test('transactional mail uses only verified addresses, omits private data and does not resend accepted events',async t=>{
 env(t,'RESEND_API_KEY','demo');env(t,'CUIDORA_EMAIL_FROM','app@example.test');
 let row,ref={id:'fixture',update:async patch=>Object.assign(row,patch)};
 const tx={get:async()=>snap(row),update:(_,p)=>Object.assign(row,p),create:(_,p)=>{row=p}};
 const db={doc:()=>ref,runTransaction:fn=>fn(tx)},auth={getUser:async()=>({emailVerified:true,email:'one@example.test'})};
 let sent=0;const send=async(_,o)=>{sent++;const body=JSON.parse(o.body);assert.deepEqual(body.to,['one@example.test']);assert(!body.text.includes('12345678909'));return {ok:true,json:async()=>({id:'test'})}};
 enqueue(tx,db,'one','one@example.test','approve',1,new Date().toISOString());
 await deliver({auth,db},ref,send);await deliver({auth,db},ref,send);
 assert.equal(row.status,'accepted');assert.equal(sent,1);
 enqueue(tx,db,'one','other@example.test','approve',2,new Date().toISOString());
 await deliver({auth,db},ref,send);assert.equal(row.status,'cancelled');assert.equal(sent,1);
});
