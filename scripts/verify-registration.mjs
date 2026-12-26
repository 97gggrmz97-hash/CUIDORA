// Explicit integration check for a deployment build. No HTTP handler or access to existing records.
import {randomBytes,randomUUID} from 'node:crypto';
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
 const session=[];
 for(let i=0;i<2;i++){
  stage='create-'+i;
  const email='cuidora-'+randomUUID()+'@example.invalid',password=randomBytes(32).toString('base64url')+'X8!';
  const user=await auth.createUser({email,password,emailVerified:true,displayName:'Validação temporária CUIDORA'});
  created.push(user.uid);
  stage='login-'+i;
  const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+key,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true}),signal:AbortSignal.timeout(12000)});
  const data=await r.json();
  if(!r.ok||!data.idToken){report('AUTH '+(data.error?.message||'unknown').split(' ')[0].replace(/[^A-Z_]/g,'').slice(0,50));throw Error()}
  assert.equal((await auth.verifyIdToken(data.idToken,true)).uid,user.uid);
  session.push(data.idToken);
 }
 report('TWO_DISTINCT_LOGINS');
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
 try{
  const cfg=await fetch('https://identitytoolkit.googleapis.com/admin/v2/projects/'+config.project_id+'/config',{headers:{Authorization:'Bearer '+(await credential.getAccessToken()).access_token},signal:AbortSignal.timeout(8000)});
  const settings=cfg.ok?(await cfg.json()).mfa:null;
  report(!cfg.ok?'MFA_CONFIG_UNAVAILABLE':settings?.providerConfigs?.some(p=>p.totpProviderConfig&&p.state==='ENABLED')?'TOTP_ENABLED':'TOTP_NOT_CONFIRMED');
 }catch{report('MFA_CONFIG_UNAVAILABLE')}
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
