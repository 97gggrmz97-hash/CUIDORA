import test from 'node:test';import assert from 'node:assert/strict';import {management} from './management.mjs';
test('owner only approval, isolated individual workspace, no clinical grants',async()=>{const data=new Map([['productionProfessionalApplications/pro',{email:'pro@example.com',displayName:'Fictício',environment:'production',status:'pending',council:'CRFA',region:'6',registration:'123'}]]);const doc=path=>({path,get:async()=>({exists:data.has(path),data:()=>data.get(path)})});const db={doc,collection:path=>({doc:()=>doc(path+'/audit1'),limit:()=>({get:async()=>({docs:[{id:'pro',data:()=>data.get('productionProfessionalApplications/pro')}]})})}),runTransaction:async fn=>fn({get:r=>r.get(),create:(r,v)=>data.set(r.path,v),update:(r,v)=>data.set(r.path,{...data.get(r.path),...v})})};const auth={verifyIdToken:async uid=>({uid,email:uid+'@example.com',email_verified:true}),getUser:async uid=>({email:uid+'@example.com',emailVerified:true})};const run=management({auth,db,ownerUid:'owner'});await assert.rejects(run('pro',{action:'list'}));await assert.rejects(run('other',{action:'approve',uid:'pro',reference:'test'}));assert.equal((await run('pro',{action:'my_profile'})).status,'pending');await run('owner',{action:'approve',uid:'pro',reference:'test'});assert.equal((await run('pro',{action:'my_profile'})).status,'approved');assert.equal(data.get('productionProfessionalWorkspaces/pro').clinicalEnabled,false);assert.equal(data.get('productionProfessionalWorkspaces/pro').ownerUid,'pro');await assert.rejects(run('owner',{action:'approve',uid:'pro',reference:'test'}));});

test('clinical workspace status distinguishes global gate, individual grant, and MFA',async()=>{
 const names=['VERCEL_ENV','CUIDORA_REAL_CLINICAL_ENABLED','CUIDORA_CLINICAL_REVIEWED','CUIDORA_CLINICAL_KEY_V1','FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON','FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST'];
 const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,{VERCEL_ENV:'production',CUIDORA_REAL_CLINICAL_ENABLED:'true',CUIDORA_CLINICAL_REVIEWED:'false',CUIDORA_CLINICAL_KEY_V1:'aa'.repeat(32),FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:'cuidora-99c77',client_email:'test@cuidora-99c77.iam.gserviceaccount.com',private_key:'-----BEGIN PRIVATE KEY-----\nfictitious'})});
  delete process.env.FIRESTORE_EMULATOR_HOST;delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
  let granted=true,mfa=false;
  const auth={verifyIdToken:async()=>({uid:'pro',email:'pro@example.test',email_verified:true,firebase:mfa?{sign_in_second_factor:'totp'}:{}}),getUser:async()=>({email:'pro@example.test',emailVerified:true})};
  const db={doc:path=>({get:async()=>({exists:true,data:()=>path.includes('Applications')?{uid:'pro',email:'pro@example.test',status:'approved',environment:'production'}:{ownerUid:'pro',environment:'production',clinicalEnabled:granted}})})};
  const run=()=>management({auth,db})('test',{action:'my_profile'});
  let result=await run();assert.equal(result.clinicalStatus,'platform_pending');assert.equal(result.clinicalEnabled,false);
  process.env.CUIDORA_CLINICAL_REVIEWED='true';granted=false;assert.equal((await run()).clinicalStatus,'account_pending');
  granted=true;result=await run();assert.equal(result.clinicalStatus,'mfa_required');assert.equal(result.clinicalEnabled,false);
  mfa=true;result=await run();assert.equal(result.clinicalStatus,'enabled');assert.equal(result.clinicalEnabled,true);
  process.env.VERCEL_ENV='preview';assert.equal((await run()).clinicalEnabled,false);
 }finally{for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
