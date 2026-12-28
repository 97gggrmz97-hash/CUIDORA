// Production publication may expose only the locked UI until every mandatory gate is verified.
import {clinicalRuntime} from '../modules/enrollment/clinical-runtime.mjs';
import {createClinicalEngine,claudeAdapter} from '../modules/ai/clinical-engine.mjs';
import {spawnSync} from 'node:child_process';
const env=process.env,report=s=>console.log('CUIDORA_CHECK '+s);
if(env.VERCEL_ENV==='production'){
 const runtime=clinicalRuntime(env);
 if(!runtime.ready)throw Error('Clinical runtime configuration invalid');
 const requested=env.CUIDORA_REAL_CLINICAL_ENABLED==='true'||env.CUIDORA_CLINICAL_REVIEWED==='true';
 const result=spawnSync(process.execPath,['scripts/registration-readiness.mjs'],{stdio:'inherit',timeout:60000});
 if(requested&&(!runtime.enabled||result.status!==0))throw Error('Clinical release blocked by preflight');
 report(runtime.enabled?'CLINICAL_RELEASE_GATES_VERIFIED':'CLINICAL_LOCKED_PUBLICATION');
 const scan=spawnSync('npm',['audit','--omit=dev','--json'],{encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024});
 let counts;try{counts=JSON.parse(scan.stdout).metadata.vulnerabilities}catch{}
 report(counts?'DEPENDENCY_AUDIT_HIGH_'+counts.high+'_CRITICAL_'+counts.critical+'_MODERATE_'+counts.moderate:'DEPENDENCY_AUDIT_UNAVAILABLE');
 if(requested&&(!counts||counts.high||counts.critical))throw Error('Clinical release blocked by dependency audit');

 const key=env.ANTHROPIC_API_KEY||env.CLAUDE_API_KEY,model=env.ANTHROPIC_MODEL||env.CLAUDE_MODEL;
 const aiRequested=env.CUIDORA_AI_REAL_ENABLED==='true'||env.CUIDORA_AI_STRUCTURED_ENABLED==='true';
 let aiPassed=false;
 if(key&&model){
  const started=Date.now();
  try{
   const run=createClinicalEngine({
    authorize:async()=>({tenantId:'synthetic',actorId:'synthetic',patientId:'synthetic'}),
    loadContext:async()=>({patientId:'synthetic',tenantId:'synthetic',records:[{id:'R1',status:'finalized',text:'Cenário inteiramente inventado: atividade de nomeação de objetos; participação observada. Sem informações pessoais.'}]}),
    complete:claudeAdapter({apiKey:key,model}),saveDraft:async(_,d)=>({id:'synthetic',...d}),audit:async()=>{}
   });
   const out=await run({actor:'synthetic',patientId:'synthetic',kind:'progress'});
   aiPassed=out.status==='pending_review'&&out.sourceIds.includes('R1')&&out.suggestions.length>0;
   report(aiPassed?'CLAUDE_SYNTHETIC_OK_MS_'+(Date.now()-started):'CLAUDE_SYNTHETIC_INVALID');
  }catch(e){const code=/^Claude HTTP (\d{3})$/.exec(e.message)?.[1];report(code?'CLAUDE_HTTP_'+code:'CLAUDE_SYNTHETIC_FAILED');}
 }else report('CLAUDE_NOT_CONFIGURED');
 if(aiRequested&&(!runtime.enabled||!aiPassed||env.CUIDORA_AI_REAL_ENABLED!=='true'||env.CUIDORA_AI_STRUCTURED_ENABLED!=='true'))throw Error('AI release blocked');
 report(env.RESEND_API_KEY&&env.CUIDORA_EMAIL_FROM?'EMAIL_CONFIG_PRESENT_UNVERIFIED':'EMAIL_NOT_CONFIGURED');
 report(env.CUIDORA_WHATSAPP_TOKEN&&env.CUIDORA_WHATSAPP_PHONE_ID&&env.CUIDORA_WHATSAPP_API_VERSION&&env.CUIDORA_WHATSAPP_TEMPLATE?'WHATSAPP_CONFIG_PRESENT_UNVERIFIED':'WHATSAPP_NOT_CONFIGURED');
}

