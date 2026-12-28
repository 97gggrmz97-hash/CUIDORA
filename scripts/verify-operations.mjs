import {cert,initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {get,put} from '@vercel/blob';
import {randomUUID} from 'node:crypto';
import {firestoreRest,backupFirestore,restoreNamespace,restoreIsolated} from '../backup/firestore-full.mjs';
import {unpack} from '../modules/enrollment/clinical-storage.mjs';
import {createAbfwLibrary} from '../modules/enrollment/abfw-library.mjs';
import {seal} from '../backup/crypto.mjs';
const report=s=>console.log('CUIDORA_CHECK '+s);
async function main(){
 if(process.env.VERCEL_ENV!=='production')return;
 const config=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');if(config.project_id!=='cuidora-99c77')throw Error('Invalid production project');
 const credential=cert(config),app=initializeApp({credential,projectId:config.project_id},'operations-verification'),db=getFirestore(app);
 try{
  // Only approved profiles and merchant config are read, no record contents are logged and no charge is created.
  const profiles=await db.collection('productionProfessionalApplications').where('status','==','approved').limit(2001).get();
  if(profiles.size>2000)throw Error('Merchant verification limit');
  const clinics=new Set(),verified=new Set();let connected=0,valid=0,failed=0,webhook=0;
  for(let i=0;i<profiles.docs.length;i+=6)await Promise.all(profiles.docs.slice(i,i+6).map(async d=>{
   const p=d.data();if(p.environment!=='production'||p.uid!==d.id||p.clinic?.role!=='professional'||!p.clinic?.id)return;
   clinics.add(p.clinic.id);const r=db.doc('clinicalWorkspaces/'+d.id+'/financeConfig/merchant'),snap=await r.get();if(!snap.exists)return;
   const x=snap.data();if(x.ownerUid!==d.id||x.clinicId!==p.clinic.id||x.synthetic!==false||!x.protectedV1){failed++;return}
   connected++;try{const t=unpack(r.path,x).accessToken;if(!/^APP_USR-[A-Za-z0-9_-]{20,250}$/.test(t))throw Error();
    const res=await fetch('https://api.mercadopago.com/users/me',{headers:{Authorization:'Bearer '+t},redirect:'error',signal:AbortSignal.timeout(9500)});
    if(!res.ok)throw Error();const u=await res.json();if(String(u.id)!==x.merchantId||u.site_id!=='MLB')throw Error();valid++;verified.add(p.clinic.id);if(x.webhookConfigured===true)webhook++;
   }catch{failed++;}
  }));
  report('MERCHANT_CLINICS_'+clinics.size+'_VERIFIED_CLINICS_'+verified.size+'_CONNECTED_'+connected+'_VALID_'+valid+'_FAILED_'+failed+'_WEBHOOK_'+webhook);
  const library=createAbfwLibrary();let naming=0;for(let i=0;i<34;i+=6){const batch=await Promise.allSettled(Array.from({length:Math.min(6,34-i)},(_,j)=>library('naming',i+j)));naming+=batch.filter(x=>x.status==='fulfilled'&&x.value).length;}report('PRIVATE_ABFW_NAMING_'+naming+'_OF_34');
  if(process.env.CUIDORA_FULL_DRILL_ONCE!=='true')return;
  const key=Buffer.from(process.env.CUIDORA_RECORD_BACKUP_KEY_V1||'','base64');if(key.length!==32||!process.env.BLOB_READ_WRITE_TOKEN)throw Error('Invalid backup configuration');
  const store={put:(name,data)=>put(name,JSON.stringify(data),{access:'private',contentType:'application/json'}),get:async name=>{const r=await get(name,{access:'private',useCache:false});if(!r||r.statusCode!==200)throw Error('Read failed');return JSON.parse(await new Response(r.stream).text())}};
  const api=firestoreRest({project:config.project_id,token:(await credential.getAccessToken()).access_token});
  const backup=await backupFirestore({api,key,store});report('FULL_FIRESTORE_BACKUP_VERIFIED_DOCS_'+backup.count+'_PARTS_'+backup.parts);
  if(process.env.CUIDORA_RESTORE_SERVICE_ACCOUNT_JSON){
   const rc=JSON.parse(process.env.CUIDORA_RESTORE_SERVICE_ACCOUNT_JSON);if(!/^cuidora-restore-[a-z0-9-]+$/.test(rc.project_id||''))throw Error('Invalid isolated restore project');
   const target=firestoreRest({project:rc.project_id,token:(await cert(rc).getAccessToken()).access_token});const result=await restoreIsolated({manifestPath:backup.manifest,key,store,target});report('INDEPENDENT_PROJECT_RESTORE_VERIFIED_DOCS_'+result.count);
  }else{
   const root=db.collection('clinicalRecoveryDrills').doc(randomUUID());
   await root.create({kind:'isolated-restore-rehearsal',at:new Date().toISOString()});
   try{const result=await restoreNamespace({manifestPath:backup.manifest,key,store,api,namespace:root.path});report('REAL_NAMESPACE_RESTORE_VERIFIED_DOCS_'+result.count);await store.put('clinical-full/'+backup.id+'/restore-verification.json',seal({scope:result.scope,count:result.count,verified:true,at:new Date().toISOString()},key));}
   finally{await db.recursiveDelete(root);if((await root.get()).exists)throw Error('Restore fixture cleanup failed');report('REAL_NAMESPACE_RESTORE_CLEANUP_OK');}
  }
 }finally{await deleteApp(app);}
}
main().catch(e=>{const http=/request failed: (\d{3})/.exec(String(e.message||''));report('OPERATIONS_VERIFY_FAILED'+(http?'_HTTP_'+http[1]:''));process.exitCode=1});
