// Explicit integration check for a deployment build. No HTTP handler or access to existing records.
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {initializeApp,cert,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {enrollment} from '../modules/enrollment/store.mjs';
import {management} from '../modules/enrollment/management.mjs';
import {configured,readSealed} from '../modules/enrollment/vault.mjs';
import assert from 'node:assert/strict';
const report=msg=>console.log('CUIDORA_CHECK '+msg);
let stage='configuration',app,firestore,auth,root;
const created=[];
function totp(secret,epoch=Date.now()){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,acc=0;const bytes=[];
 for(const ch of secret.replace(/=+$/,'').toUpperCase()){
  const value=alphabet.indexOf(ch);if(value<0)throw Error('Invalid TOTP encoding');
  acc=(acc<<5)|value;bits+=5;if(bits>=8){bits-=8;bytes.push((acc>>bits)&255)}
 }
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(epoch/30000)));
 const digest=createHmac('sha1',Buffer.from(bytes)).update(counter).digest(),offset=digest.at(-1)&15;
 return String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
async function checkFactor(key,idToken,email,password,auth,uid){
 const request=async(version,path,payload)=>{
  const response=await fetch('https://identitytoolkit.googleapis.com/'+version+'/accounts'+path+'?key='+key,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
  const value=await response.json();if(!response.ok)throw Error('MFA request rejected');return value;
 };
 const s=(await request('v2','/mfaEnrollment:start',{idToken,totpEnrollmentInfo:{}})).totpSessionInfo;
 assert(s?.sharedSecretKey&&s.sessionInfo);
 const usedAt=Date.now();await request('v2','/mfaEnrollment:finalize',{idToken,displayName:'Validation only',totpVerificationInfo:{sessionInfo:s.sessionInfo,verificationCode:totp(s.sharedSecretKey,usedAt)}});
 const start=await request('v1',':signInWithPassword',{email,password,returnSecureToken:true});
 assert(!start.idToken&&start.mfaPendingCredential);const f=start.mfaInfo?.find(v=>v.totpInfo!=null);assert(f?.mfaEnrollmentId);
 const wait=(Math.floor(usedAt/30000)+1)*30000-Date.now()+1000;if(wait>0)await new Promise(r=>setTimeout(r,wait));
 const result=await request('v2','/mfaSignIn:finalize',{mfaPendingCredential:start.mfaPendingCredential,mfaEnrollmentId:f.mfaEnrollmentId,totpVerificationInfo:{verificationCode:totp(s.sharedSecretKey)}});
 const verified=await auth.verifyIdToken(result.idToken,true);assert.equal(verified.uid,uid);assert.equal(verified.firebase?.sign_in_second_factor,'totp');
 report('ACTUAL_TOTP_ENROLL_SIGNIN_VERIFIED');return result.idToken;
}

// Live Firebase client probes on new isolated, non-clinical marker documents only.
// Never read or enumerate existing patient records. Return codes only; clean up even if rules are unexpectedly permissive.
async function checkDirectDenials(project,users,tokens,db){
 const marker=randomUUID(), paths=[
  'clinicalWorkspaces/'+users[0]+'/patients/'+marker,
  'clinicalWorkspaces/'+users[0]+'/patients/'+marker+'/records/'+marker,
  'clinicalWorkspaces/'+users[0]+'/audit/'+marker,
  'clinicalWorkspaces/'+users[0]+'/appointments/'+marker,
  'productionProfessionalApplications/'+users[0]+'/privateImages/'+marker,
  'productionProfessionalWorkspaces/'+users[0]+'/validation/'+marker,
  'homologacao/'+users[0]+'/diagnosticos/'+marker
 ];
 const refs=paths.map(p=>db.doc(p)), created=[];
 try{
  for(const ref of refs){await ref.create({validationOnly:true,marker});created.push(ref)}
  const base='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/';
  const probes=paths.flatMap(path=>[null,...tokens].flatMap(token=>['GET','PATCH'].map(method=>({path,token,method}))));
  for(let n=0;n<probes.length;n+=8){
   const results=await Promise.allSettled(probes.slice(n,n+8).map(async({path,token,method})=>{
    const headers={...(token?{Authorization:'Bearer '+token}:{}),...(method==='PATCH'?{'Content-Type':'application/json'}:{})};
    const response=await fetch(base+path,{method,headers,...(method==='PATCH'?{body:JSON.stringify({fields:{validationOnly:{booleanValue:true}}})}:{}),signal:AbortSignal.timeout(12000)});
    // A denied Firebase REST request must be 403; other failures do not establish protection.
    await response.body?.cancel();
    assert.equal(response.status,403);
   }));
   for(const result of results)if(result.status==='rejected')throw result.reason;
  }
  report('LIVE_FIRESTORE_CLIENT_DENIALS_OK_'+probes.length);
 }finally{
  const results=await Promise.allSettled(created.map(ref=>ref.delete()));
  if(results.some(r=>r.status!=='fulfilled'))throw Error('Direct-denial marker cleanup failed');
  report('LIVE_FIRESTORE_CLIENT_MARKERS_REMOVED');
 }
}

async function check(){
 if(process.env.VERCEL_ENV!=='production'){report('PREVIEW_NO_DATA');return}
 const config=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');
 if(config.project_id!=='cuidora-99c77'||!configured())throw Error();
 const credential=cert(config);
 app=initializeApp({credential,projectId:config.project_id},'registration-check');
 firestore=getFirestore(app);auth=getAuth(app);
 const key=(await readFile('cadastro.mjs','utf8')).match(/const key='([^']+)'/)[1];
 root=firestore.collection('registrationValidation').doc(randomUUID());
 const db={doc:path=>firestore.doc(root.path+'/'+path),collection:path=>firestore.collection(root.path+'/'+path),runTransaction:fn=>firestore.runTransaction(fn)};
 const session=[],testCredentials=[];
 for(let i=0;i<2;i++){
  stage='create-'+i;
  const email='cuidora-'+randomUUID()+'@example.invalid',password=randomBytes(32).toString('base64url')+'X8!';
  const user=await auth.createUser({email,password,emailVerified:true,displayName:'Validação temporária CUIDORA'});
  created.push(user.uid);testCredentials.push({email,password});
  stage='login-'+i;
  const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+key,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true}),signal:AbortSignal.timeout(12000)});
  const data=await r.json();
  if(!r.ok||!data.idToken){report('AUTH '+(data.error?.message||'unknown').split(' ')[0].replace(/[^A-Z_]/g,'').slice(0,50));throw Error()}
  assert.equal((await auth.verifyIdToken(data.idToken,true)).uid,user.uid);
  session.push(data.idToken);
 }
 report('TWO_DISTINCT_LOGINS');
 stage='direct-client-denial';await checkDirectDenials(config.project_id,created,session,firestore);
 stage='write';
 const register=enrollment({auth,db}),run=management({auth,db,ownerUid:created[1]});
 for(let i=0;i<2;i++){
  await register(session[i],{action:'submit',identity:{cpf:'12345678909',birth:'1990-01-01'},profile:{displayName:'Teste '+i,profession:'Fonoaudiologia',council:'CRFA',registration:'00'+i,region:'6',state:'ES',areas:['Voz'],locations:[{city:'Teste',state:'ES'}],acknowledged:true}});
 }
 stage='read';
 const snap=await db.doc('productionProfessionalApplications/'+created[0]+'/privateImages/identity').get();
 assert(!JSON.stringify(snap.data()).includes('1990-01-01'));
 assert.equal(readSealed(created[0],'identity',snap.data()).birth,'1990-01-01');
 const one=await run(session[0],{action:'my_profile'});
 assert.equal(one.displayName,'Teste 0');assert(one.hasIdentity);
 assert.equal((await run(session[1],{action:'my_profile'})).displayName,'Teste 1');
 await assert.rejects(run(session[0],{action:'list'}),/Forbidden/);
 await assert.rejects(run(session[0],{action:'approve',uid:created[1],reference:'test'}),/Forbidden/);
 const list=await run(session[1],{action:'list'});
 assert.equal(list.applications.length,2);assert(!/1990-01-01|12345678909/.test(JSON.stringify(list)));
 report('VAULT_AND_ROLES_OK');
 stage='proof';
 const image='data:image/jpeg;base64,'+Buffer.concat([Buffer.from([255,216,255]),randomBytes(140),Buffer.from([255,217])]).toString('base64');
 await run(session[0],{action:'asset',revision:0,kind:'proof',image});
 await assert.rejects(run(session[0],{action:'view_asset',uid:created[1],kind:'proof'}),/Forbidden/);
 assert.equal((await run(session[1],{action:'view_asset',uid:created[0],kind:'proof'})).image,image);
 stage='review';
 await run(session[1],{action:'approve',uid:created[0],reference:'Teste',revision:1});
 await run(session[1],{action:'suspend',uid:created[0],reason:'Teste',revision:2});
 await assert.rejects(run(session[0],{action:'asset',kind:'proof',image,revision:3}),/Forbidden/);
 await run(session[1],{action:'restore',uid:created[0],reason:'Teste',revision:3});
 assert.equal((await run(session[0],{action:'my_profile'})).clinicalEnabled,false);
 report('PROOF_REVIEW_RESTORE_OK');
 stage='mfa-status';
 const required=process.env.CUIDORA_REAL_CLINICAL_ENABLED==='true'||process.env.CUIDORA_CLINICAL_REVIEWED==='true';
 let factorConfigured=false;
 try{
  const cfg=await fetch('https://identitytoolkit.googleapis.com/admin/v2/projects/'+config.project_id+'/config',{headers:{Authorization:'Bearer '+(await credential.getAccessToken()).access_token},signal:AbortSignal.timeout(8000)});
  const settings=cfg.ok?(await cfg.json()):null;
  factorConfigured=settings?.subtype==='IDENTITY_PLATFORM'&&settings?.mfa?.providerConfigs?.some(p=>p.totpProviderConfig&&p.state==='ENABLED');
  report(!cfg.ok?'MFA_CONFIG_UNAVAILABLE':factorConfigured?'TOTP_ENABLED':'TOTP_NOT_CONFIRMED');
 }catch{report('MFA_CONFIG_UNAVAILABLE')}
 if(factorConfigured){stage='mfa-signin';const adminToken=await checkFactor(key,session[1],testCredentials[1].email,testCredentials[1].password,auth,created[1]);await assert.rejects(run(session[0],{action:'regional_counts'}),/Forbidden/);if(required){const result=await run(adminToken,{action:'regional_counts'});assert.equal(result.rows.length,0);report('REGIONAL_AGGREGATES_AUTHORIZED_SMALL_GROUPS_SUPPRESSED');}}
 else if(required)throw Error('MFA configuration not verified');
}
try{await check()}catch(e){
 report('FAILED '+stage+' '+String(e.code||'unknown').replace(/[^a-zA-Z0-9/_-]/g,'').slice(0,55));process.exitCode=1;
}finally{
 let removed=true;
 for(const uid of created){
  try{await auth.deleteUser(uid)}catch{try{await auth.updateUser(uid,{disabled:true});await auth.deleteUser(uid)}catch{removed=false}}
 }
 if(created.length)report(removed?'ACCOUNT_CLEANUP_OK':'ACCOUNT_CLEANUP_FAILED');
 if(root&&stage!=='configuration'&& !/^(login|create)-/.test(stage)){
  try{await firestore.recursiveDelete(root);report('FIXTURE_CLEANUP_OK')}catch{removed=false;report('FIXTURE_CLEANUP_FAILED')}
 }
 if(!removed)process.exitCode=1;
 if(app)await deleteApp(app);
}

