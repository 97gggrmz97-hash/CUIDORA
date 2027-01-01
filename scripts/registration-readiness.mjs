// Run explicitly during a production build. Does not upgrade subscriptions or change user enrollments.
import {cert,initializeApp,deleteApp} from 'firebase-admin/app';
import {getSecurityRules} from 'firebase-admin/security-rules';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {normalizePolicy,validateManualPolicyReview} from '../modules/enrollment/rules-review.mjs';
const report=s=>console.log('CUIDORA_CHECK '+s);
async function failure(response,label){
 let reason='';try{const e=(await response.json()).error;reason=e?.details?.find(d=>typeof d.reason==='string')?.reason||e?.status||'';}catch{}
 report(label+'_HTTP_'+response.status+(/^[A-Z0-9_]{1,60}$/.test(reason)?'_'+reason:''));
}
async function main(){
 if(process.env.VERCEL_ENV!=='production')return;
 const sa=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');
 if(sa.project_id!=='cuidora-99c77')throw Error('configuration');
 const credential=cert(sa),app=initializeApp({credential,projectId:sa.project_id},'registration-readiness');
 try{
  try{
   let rules,iamDenied=false;
   try{
   try{rules=await getSecurityRules(app).getFirestoreRuleset()}
   catch{
    // Read the active release directly for a sanitized diagnosis; do not mutate Cloud IAM or rules.
    const headers={Authorization:'Bearer '+(await credential.getAccessToken()).access_token};
    const base='https://firebaserules.googleapis.com/v1/';
    const release=await fetch(base+'projects/'+sa.project_id+'/releases/cloud.firestore',{headers,signal:AbortSignal.timeout(10000)});
    if(!release.ok){await failure(release,'CLIENT_RULES_RELEASE');iamDenied=release.status===403;throw Error('Rules release unavailable')}
    const active=(await release.json()).rulesetName;
    if(!/^projects\/cuidora-99c77\/rulesets\/[A-Za-z0-9_-]+$/.test(active||''))throw Error('Unexpected rules release');
    const retrieved=await fetch(base+active,{headers,signal:AbortSignal.timeout(10000)});
    if(!retrieved.ok){await failure(retrieved,'CLIENT_RULES_READ');iamDenied=retrieved.status===403;throw Error('Rules source unavailable')}
    const r=await retrieved.json();rules={source:r.source?.files};
   }
   }catch(err){if(!iamDenied)throw err;}
   const normalize=normalizePolicy;
   const expected=normalize(await readFile(new URL('../firestore.rules',import.meta.url),'utf8'));
   if(rules){
    const files=rules.source.map(x=>normalize(x.content.toString()));
    const matches=files.length===1&&files[0]===expected;
    report(matches?'CLIENT_RULES_MATCH_VERSIONED_POLICY':'CLIENT_RULES_REVIEW_REQUIRED');
    if(!matches)process.exitCode=1;
   }else{
    // An independently inspected active console release is accepted only for a specific
    // source commit and short review window. The build still MUST pass the live
    // unauthenticated and authenticated Firestore denial checks and integration tests.
    const digest=createHash('sha256').update(expected).digest('hex');
    const verified=iamDenied&&validateManualPolicyReview(process.env.CUIDORA_MANUAL_RULES_REVIEW,{project:sa.project_id,commit:process.env.VERCEL_GIT_COMMIT_SHA,digest,now:Date.now()});
    report(verified?'CLIENT_RULES_MANUAL_CONSOLE_REVIEW_VERIFIED':'CLIENT_RULES_UNAVAILABLE');
    if(!verified)process.exitCode=1;
   }
  }catch(e){const code=String(e?.code||'').split('/').at(-1);report('CLIENT_RULES_UNAVAILABLE'+(/^[a-z0-9_-]{1,40}$/.test(code)?'_'+code.toUpperCase():''));process.exitCode=1}
  const url='https://identitytoolkit.googleapis.com/admin/v2/projects/'+sa.project_id+'/config';
  const headers={Authorization:'Bearer '+(await credential.getAccessToken()).access_token,'Content-Type':'application/json'};
  const read=async()=>{
   const result=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});
   if(!result.ok)throw Error();
   return result.json();
  };
  const cfg=await read();
  if(cfg.subtype!=='IDENTITY_PLATFORM'){
   report(cfg.subtype==='FIREBASE_AUTH'?'FIREBASE_AUTH_ONLY':'IDENTITY_PLATFORM_NOT_CONFIRMED');process.exitCode=1;return;
  }
  const enabled=c=>c.mfa?.providerConfigs?.some(p=>p.totpProviderConfig&&p.state==='ENABLED');
  if(enabled(cfg)){report('TOTP_ENABLED');return}
  if(!process.argv.includes('--enable-totp')&&process.env.CUIDORA_BOOTSTRAP_TOTP!=='true'){report('TOTP_OFF');process.exitCode=1;return}
  const providers=cfg.mfa?.providerConfigs||[];
  const existing=providers.find(p=>p.totpProviderConfig);
  if(providers.filter(p=>p.totpProviderConfig).length>1){report('EXISTING_TOTP_CONFIGURATION_REVIEW');process.exitCode=1;return}
  const providerConfigs=existing?providers.map(p=>p===existing?{...p,state:'ENABLED'}:p):[...providers,{state:'ENABLED',totpProviderConfig:{adjacentIntervals:1}}];
  const mfa={...cfg.mfa,providerConfigs};
  if(mfa.state==='DISABLED'||mfa.state==='STATE_UNSPECIFIED')mfa.state='ENABLED';
  const response=await fetch(url+'?updateMask=mfa',{headers:{...headers,'X-Goog-User-Project':sa.project_id},method:'PATCH',body:JSON.stringify({mfa}),signal:AbortSignal.timeout(10000)});
  if(!response.ok){await failure(response,'TOTP_UPDATE');process.exitCode=1;return}
  const ok=enabled(await read());report(ok?'TOTP_ENABLED':'TOTP_UNAVAILABLE');if(!ok)process.exitCode=1;
 }finally{await deleteApp(app)}
}
main().catch(()=>{report('READINESS_UNAVAILABLE');process.exitCode=1});

