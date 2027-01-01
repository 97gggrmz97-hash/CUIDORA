import {pack,unpack} from './clinical-storage.mjs';
import {createClinicalEngine,claudeAdapter} from '../ai/clinical-engine.mjs';
import {createHash} from 'node:crypto';
import {validDate} from './agenda.mjs';
import {aiContextScope,structuredContext} from './ai-context.mjs';
export const clinicalAIActions=new Set(['ai_real_list','ai_real_authorize','ai_real_generate','ai_real_manual','ai_real_review']);
export const planKinds={therapy:'Plano terapêutico',next_session:'Próxima sessão',monthly:'Planejamento mensal',home:'Atividades domiciliares',progress:'Análise de evoluções'};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const str=(v,n,required=true)=>{if(typeof v!=='string'||v.length>n||required&&!v.trim())throw Error('Invalid plan');return v.trim()};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const deny=()=>{throw Error('Forbidden')};
export function realAIReady(env=process.env){return env.CUIDORA_AI_REAL_ENABLED==='true'&&env.CUIDORA_AI_STRUCTURED_ENABLED==='true'&&!!(env.ANTHROPIC_API_KEY||env.CLAUDE_API_KEY)&&!!(env.ANTHROPIC_MODEL||env.CLAUDE_MODEL)}
export function planContent(b){
 if(!Object.hasOwn(planKinds,b.kind))throw Error('Invalid plan');
 if(!Array.isArray(b.suggestions)||!b.suggestions.length||b.suggestions.length>40||!Array.isArray(b.limitations)||b.limitations.length>40)throw Error('Invalid plan');
 let period=null;
 if(b.kind==='monthly'){if(typeof b.period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.period)||!validDate(b.period+'-01'))throw Error('Invalid plan');period=b.period;}
 if(b.kind==='next_session'){if(!validDate(b.period))throw Error('Invalid plan');period=b.period;}
 return {kind:b.kind,period,summary:str(b.summary,10000),suggestions:b.suggestions.map(x=>str(x,4000)),limitations:b.limitations.map(x=>str(x,4000))};
}
export async function clinicalAI({db,uid,ref,check,permission,now,log,env=process.env,complete},b){
 if(!clinicalAIActions.has(b.action))deny();
 const at=()=>now().toISOString(),authRef=ref.collection('aiSettings').doc('authorization'),plans=ref.collection('clinicalPlans');
 const txrun=fn=>db.runTransaction(async tx=>{const [a,w]=await check(tx),p=await permission(tx);return fn(tx,{p,a:a.data(),epoch:w.data().grantEpoch||0,clinic:a.data().clinic?.id||null})});
 const active=ctx=>{if(ctx.p.status!=='active')deny()};
 const readSources=async(tx,ids)=>{
  if(!Array.isArray(ids)||ids.length<1||ids.length>20||new Set(ids).size!==ids.length||ids.some(v=>!id(v)))throw Error('Invalid plan sources');
  const docs=await Promise.all(ids.map(v=>tx.get(ref.collection('records').doc(v))));
  if(docs.some(d=>!d.exists||d.data().status!=='finalized'||!d.data().protectedV1))deny();
  return docs;
 };
 const consent=async(tx,ctx)=>{
  const s=await tx.get(authRef),x=s.data();
  if(!s.exists||x.active!==true||x.scope!==aiContextScope||x.epoch!==ctx.epoch||x.clinicId!==ctx.clinic||Date.parse(x.expiresAt)<=now().getTime())deny();
  return x;
 };
 if(b.action==='ai_real_list')return txrun(async(tx,ctx)=>{
  const s=await tx.get(authRef),q=await tx.get(plans.orderBy('createdAt','desc').limit(100));
  const r=await tx.get(ref.collection('records').orderBy('createdAt','desc').limit(100));
  const x=s.data();const authorization=s.exists&&x.active===true&&x.scope===aiContextScope&&x.epoch===ctx.epoch&&x.clinicId===ctx.clinic&&Date.parse(x.expiresAt)>now().getTime();
  return {enabled:realAIReady(env),authorized:authorization,expiresAt:authorization?x.expiresAt:null,plans:q.docs.filter(d=>d.data().protectedV1).map(d=>({id:d.id,...unpack(d.ref.path,d.data())})),sources:r.docs.filter(d=>d.data().status==='finalized'&&d.data().protectedV1).map(d=>({id:d.id,kind:d.data().kind,createdAt:d.data().createdAt}))};
 });
 if(b.action==='ai_real_authorize')return txrun(async(tx,ctx)=>{
  active(ctx);if(typeof b.active!=='boolean'||b.confirmed!==true||(b.active&&b.scope!==aiContextScope))throw Error('Invalid confirmation');
  const reference=str(b.reference,500);const expiresAt=new Date(now().getTime()+90*86400000).toISOString();
  tx.set(authRef,{active:b.active,scope:aiContextScope,epoch:ctx.epoch,clinicId:ctx.clinic,expiresAt,updatedAt:at(),...pack(authRef.path,{reference})});log(tx,b.active?'ai_authorization_recorded':'ai_authorization_revoked',ref.id);return {ok:true};
 });
 if(b.action==='ai_real_review')return txrun(async(tx,ctx)=>{
  active(ctx);if(!id(b.id)||!['approve','discard'].includes(b.decision)||b.confirmed!==true)throw Error('Invalid plan');
  const r=plans.doc(b.id),s=await tx.get(r);if(!s.exists||!s.data().protectedV1)deny();
  const previous=unpack(r.path,s.data());if(previous.status!=='pending_review'||previous.version!==b.version)throw Error('Invalid version');
  const approved=b.decision==='approve';
  if(!approved){tx.update(r,{status:'discarded',version:previous.version+1,reviewedAt:at()});log(tx,'clinical_plan_discarded',ref.id,{planId:r.id});return {ok:true};}
  const data=planContent({...b,kind:previous.kind,period:previous.period});
  if(previous.sourceIds.length)await readSources(tx,previous.sourceIds);
  const record=ref.collection('records').doc(),fields={'Tipo':planKinds[data.kind],'Período':data.period||'',Resumo:data.summary,Propostas:data.suggestions.join('\n'),Limitações:data.limitations.join('\n'),'Origem':previous.origin==='claude'?'Sugestão de IA revisada e aprovada':'Elaboração profissional'};
  tx.create(record,{kind:'clinical_plan',recordType:'clinical_plan',status:'finalized',modality:'therapy',specialty:null,authorUid:uid,createdAt:at(),...pack(record.path,{fields,plan:data,sourceIds:previous.sourceIds,authorName:ctx.a.displayName||ctx.a.name||'',authorRegistration:[ctx.a.council,ctx.a.region,ctx.a.registration].filter(Boolean).join(' ')})});
  tx.update(r,{...pack(r.path,{...previous,...data,reviewedBy:uid,recordId:record.id,originalSuggestion:{summary:previous.summary,suggestions:previous.suggestions,limitations:previous.limitations}}),status:'approved',version:previous.version+1,reviewedAt:at()});
  tx.update(ref,{lastRecordAt:at(),updatedAt:at()});log(tx,'clinical_plan_approved',ref.id,{planId:r.id,recordId:record.id});return {ok:true,recordId:record.id};
 });
 if(!id(b.operationId)||b.operationId.length<16||!Object.hasOwn(planKinds,b.kind))throw Error('Invalid plan');
 const operation=plans.doc(hash([uid,ref.id,b.operationId]));
 if(b.action==='ai_real_manual')return txrun(async(tx,ctx)=>{
  active(ctx);const data=planContent(b),s=await tx.get(operation);
  if(s.exists){if(s.data().requestHash!==hash([data,b.sourceIds||[]]))throw Error('Invalid request');return {id:operation.id};}
  const sourceIds=b.sourceIds||[];if(sourceIds.length)await readSources(tx,sourceIds);
  tx.create(operation,{kind:data.kind,status:'pending_review',version:0,createdAt:at(),requestHash:hash([data,sourceIds]),...pack(operation.path,{...data,sourceIds,origin:'manual'})});log(tx,'clinical_plan_created',ref.id,{planId:operation.id});return {id:operation.id};
 });
 if(!realAIReady(env))throw Error('AI privacy review required');
 if(b.scope!==aiContextScope||b.confirmed!==true)throw Error('Invalid plan sources');
 const records=structuredContext(b.sources),sourceIds=b.sources.map(s=>s.id);
 const period=planContent({kind:b.kind,period:b.period,summary:'x',suggestions:['x'],limitations:[]}).period;
 const requestHash=hash([b.kind,period,b.sources]);
 const prepared=await txrun(async(tx,ctx)=>{
  active(ctx);const grant=await consent(tx,ctx);await readSources(tx,sourceIds);
  const old=await tx.get(operation);if(old.exists){if(old.data().requestHash!==requestHash)throw Error('Invalid request');return {existing:true,status:old.data().status};}
  const quota=ref.collection('aiQuota').doc(at().slice(0,10)),q=await tx.get(quota),count=q.data()?.count||0;
  if(count>=10)throw Error('Invalid AI daily limit');
  tx.set(quota,{count:count+1});tx.create(operation,{kind:b.kind,requestHash,createdAt:at(),status:'generating',version:0,...pack(operation.path,{sourceIds,period,origin:'claude'})});log(tx,'ai_generation_requested',ref.id,{planId:operation.id});
  return {epoch:ctx.epoch,clinic:ctx.clinic,authorizationStamp:grant.updatedAt};
 });
 if(prepared.existing)return {id:operation.id,status:prepared.status};
 try{
  const provider=complete||claudeAdapter({apiKey:env.ANTHROPIC_API_KEY||env.CLAUDE_API_KEY,model:env.ANTHROPIC_MODEL||env.CLAUDE_MODEL});
  let result;
  const engine=createClinicalEngine({authorize:async()=>({tenantId:'local',patientId:'local',actorId:'professional'}),loadContext:async()=>({tenantId:'local',patientId:'local',records}),complete:req=>provider(req),saveDraft:async(_,draft)=>{result=draft;return {id:operation.id}},audit:async()=>{},beforeComplete:async()=>txrun(async(tx,ctx)=>{active(ctx);const grant=await consent(tx,ctx);if(ctx.epoch!==prepared.epoch||ctx.clinic!==prepared.clinic||grant.updatedAt!==prepared.authorizationStamp)deny();})});
  await engine({actor:'professional',patientId:'local',kind:b.kind});
  const data=planContent({...result,kind:b.kind,period});
  const cited=result.sourceIds.map(alias=>sourceIds[Number(alias.slice(1))-1]);
  if(!cited.length)throw Error('Invalid AI output');
  return await txrun(async(tx,ctx)=>{
   active(ctx);const grant=await consent(tx,ctx);if(ctx.epoch!==prepared.epoch||ctx.clinic!==prepared.clinic||grant.updatedAt!==prepared.authorizationStamp)deny();
   await readSources(tx,sourceIds);const s=await tx.get(operation);if(!s.exists||s.data().status!=='generating'||s.data().requestHash!==requestHash)deny();
   tx.update(operation,{status:'pending_review',...pack(operation.path,{...data,sourceIds:[...new Set(cited)],origin:'claude'})});log(tx,'clinical_ai_draft_created',ref.id,{planId:operation.id});return {id:operation.id,status:'pending_review'};
  });
 }catch(err){
  if(ref.path.startsWith('clinicalValidation/')&&env.VERCEL_ENV==='production'){const known=['Forbidden','Invalid AI output','Invalid plan','Context mismatch','Invalid AI daily limit','Invalid AI output','Invalid clinical context'];const status=/^Claude HTTP (\d{3})$/.exec(String(err.message||''));console.log('CUIDORA_CHECK AI_FIXTURE_ERROR_'+(status?'HTTP_'+status[1]:known.includes(err.message)?err.message.toUpperCase().replace(/[^A-Z0-9]+/g,'_'):String(err.code||err.constructor?.name||'ERROR').replace(/[^A-Za-z0-9_-]/g,'').slice(0,40)));}
  await txrun(async(tx,ctx)=>{const s=await tx.get(operation);if(s.exists&&s.data().status==='generating'&&s.data().requestHash===requestHash&&ctx.epoch===prepared.epoch&&ctx.clinic===prepared.clinic){tx.update(operation,{status:'failed'});log(tx,'ai_generation_failed',ref.id,{planId:operation.id})}}).catch(()=>{});
  throw Error('AI generation unavailable');
 }
}

