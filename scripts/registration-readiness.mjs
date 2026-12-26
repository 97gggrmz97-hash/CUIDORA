// Run explicitly during a production build. Does not upgrade subscriptions or change user enrollments.
import {cert,initializeApp,deleteApp} from 'firebase-admin/app';
import {getSecurityRules} from 'firebase-admin/security-rules';
const report=s=>console.log('CUIDORA_CHECK '+s);
async function main(){
 if(process.env.VERCEL_ENV!=='production')return;
 const sa=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');
 if(sa.project_id!=='cuidora-99c77')throw Error('configuration');
 const credential=cert(sa),app=initializeApp({credential,projectId:sa.project_id},'registration-readiness');
 try{
  try{
   const rules=await getSecurityRules(app).getFirestoreRuleset();
   const files=rules.source.map(x=>x.content.toString().replace(/\/\/[^\n]*/g,''));
   const allows=files.join(' ').match(/\ballow\s+[^;]+;/g)||[];
   report(allows.every(rule=>/\bif\s+false\s*;/.test(rule))&&files.length?'CLIENT_RULES_DENY_ALL':'CLIENT_RULES_REVIEW_REQUIRED');
  }catch{report('CLIENT_RULES_UNAVAILABLE')}
  const url='https://identitytoolkit.googleapis.com/admin/v2/projects/'+sa.project_id+'/config';
  const headers={Authorization:'Bearer '+(await credential.getAccessToken()).access_token,'Content-Type':'application/json'};
  const read=async()=>{
   const result=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});
   if(!result.ok)throw Error();
   return result.json();
  };
  const cfg=await read();
  if(cfg.subtype!=='IDENTITY_PLATFORM'){
   report(cfg.subtype==='FIREBASE_AUTH'?'FIREBASE_AUTH_ONLY':'IDENTITY_PLATFORM_NOT_CONFIRMED');return;
  }
  const enabled=c=>c.mfa?.providerConfigs?.some(p=>p.totpProviderConfig&&p.state==='ENABLED');
  if(enabled(cfg)){report('TOTP_ENABLED');return}
  if(!process.argv.includes('--enable-totp')){report('TOTP_OFF');return}
  const providers=cfg.mfa?.providerConfigs||[];
  if(providers.some(p=>p.totpProviderConfig)){report('EXISTING_TOTP_CONFIGURATION_REVIEW');return}
  const mfa={...cfg.mfa,providerConfigs:[...providers,{state:'ENABLED',totpProviderConfig:{adjacentIntervals:1}}]};
  const response=await fetch(url+'?updateMask=mfa',{headers,method:'PATCH',body:JSON.stringify({mfa}),signal:AbortSignal.timeout(10000)});
  report(response.ok&&enabled(await read())?'TOTP_ENABLED':'TOTP_UNAVAILABLE');
 }finally{await deleteApp(app)}
}
main().catch(()=>{report('READINESS_UNAVAILABLE');process.exitCode=1});
