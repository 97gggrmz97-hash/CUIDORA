const apiKey='AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug'; // Public Firebase Web configuration, never a server secret.
const $=id=>document.getElementById(id);
let idToken=null;let selectedId=null;
function message(s){$('status').textContent=s;}
function element(tag,text,cls){const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;}
async function api(action,data={}){
 if(!idToken)throw Error('Sessão encerrada');
 const response=await fetch('/api/clinical-ai',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+idToken},body:JSON.stringify({action,...data}),cache:'no-store',credentials:'same-origin'});
 const payload=await response.json().catch(()=>({error:'Resposta inválida'}));
 if(!response.ok){const msg=typeof payload.error==='string'?payload.error:response.status===503?'Servidor clínico indisponível: verifique a configuração Firebase.':'Falha de comunicação (HTTP '+response.status+')';const err=Error(msg);err.status=response.status;throw err;}
 return payload.result;
}
async function withFeedback(task){try{message('Processando…');await task();message('Operação concluída.')}catch(e){message('Não foi possível concluir: '+e.message)}}
async function patients(){
 const all=await api('patients');const select=$('patients');select.replaceChildren();
 for(const p of all){const opt=element('option',p.displayName);opt.value=p.id;select.append(opt)}
 selectedId=all.some(p=>p.id===selectedId)?selectedId:all[0]?.id??null;select.value=selectedId??'';
 await details();
}
async function details(){
 $('records').replaceChildren();$('drafts').replaceChildren();
 if(!selectedId)return;
 const patientId=selectedId;const session=idToken;
 const [records,drafts]=await Promise.all([api('records',{patientId}),api('drafts',{patientId})]);
 if(selectedId!==patientId||idToken!==session)return;
 for(const r of records) $('records').append(renderRecord(r));
 for(const draft of drafts)renderDraft(draft,patientId);
}
const kindNames={therapy:'Plano terapêutico',next_session:'Planejamento da próxima sessão',home:'Plano domiciliar',progress:'Análise da evolução'};
function renderRecord(r){
 const li=element('li',null,'clinical-record');
 li.append(element('div',r.origin==='ai_approved'?'Plano aprovado por profissional':'Evolução registrada','muted'));
 if(r.createdAt&&Number.isFinite(Date.parse(r.createdAt)))li.append(element('div',new Date(r.createdAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),'muted'));
 if(r.session){const t=r.session;li.append(element('h3','Sessão nº '+t.number),element('p',String(t.date).split('-').reverse().join('/')+' • '+t.start+' às '+t.end+' • '+t.durationMinutes+' min','session-meta'));}
 if(r.origin!=='ai_approved'){li.append(element('p',r.text||r.summary||'(sem conteúdo)'));return li;}
 li.append(element('h3',kindNames[r.kind]||'Plano clínico'));
 let content=r;
 if(typeof r.summary!=='string'&&typeof r.text==='string'){try{const parsed=JSON.parse(r.text);if(parsed&&typeof parsed==='object'&&typeof parsed.summary==='string')content=parsed;}catch{}}
 li.append(element('h4','Resumo'),element('p',content.summary||r.text||'(sem conteúdo)'));
 for(const [key,label] of [['suggestions','Objetivos e estratégias'],['limitations','Limitações e cuidados']]){
 if(!Array.isArray(content[key])||!content[key].length)continue;
 li.append(element('h4',label));const list=element('ul');for(const item of content[key])if(typeof item==='string')list.append(element('li',item));li.append(list);
 }
 if(Array.isArray(r.sourceIds)&&r.sourceIds.length){const source=element('details');source.append(element('summary','Registros de origem'),element('p',r.sourceIds.join(', '),'muted'));li.append(source);}
 return li;
}
function renderDraft(d,patientId){
 const root=element('article',null,'draft');
 root.append(element('div',(kindNames[d.kind]||d.kind)+' • '+({pending_review:'Aguardando revisão',approved:'Aprovado',discarded:'Descartado'}[d.status]||d.status),'tag'));
 const summary=element('textarea');summary.value=d.summary||'';summary.rows=4;summary.disabled=d.status!=='pending_review';summary.setAttribute('aria-label','Resumo da proposta');
 const suggestions=element('textarea');suggestions.value=(d.suggestions||[]).join('\n');suggestions.rows=4;suggestions.disabled=d.status!=='pending_review';suggestions.setAttribute('aria-label','Sugestões, uma por linha');
 const limitations=element('textarea');limitations.value=(d.limitations||[]).join('\n');limitations.rows=2;limitations.disabled=d.status!=='pending_review';limitations.setAttribute('aria-label','Limitações, uma por linha');
 root.append(element('p','Resumo (edite antes de aprovar)','muted'),summary,element('p','Sugestões (uma por linha)','muted'),suggestions,element('p','Limitações','muted'),limitations,element('p','Registros utilizados: '+(d.sourceIds||[]).join(', '),'muted'));
 if(d.status==='pending_review'){
  const bar=element('div',null,'row');
  const approve=element('button','Aprovar e registrar');const discard=element('button','Descartar','secondary');
  const send=async decision=>withFeedback(async()=>{
   const edited=decision==='approve'?{summary:summary.value,suggestions:suggestions.value.split('\n').map(s=>s.trim()).filter(Boolean),limitations:limitations.value.split('\n').map(s=>s.trim()).filter(Boolean)}:undefined;
   await api('review',{patientId,draftId:d.id,version:d.version,decision,edited});await details();
  });
  approve.addEventListener('click',()=>send('approve'));discard.addEventListener('click',()=>send('discard'));bar.append(approve,discard);root.append(bar);
 }
 $('drafts').append(root);
}
$('login').addEventListener('submit',e=>{e.preventDefault();void withFeedback(async()=>{
 const password=$('password').value;$('password').value='';
 const response=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(apiKey),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:$('email').value,password,returnSecureToken:true}),cache:'no-store'});
 if(!response.ok)throw Error('Credenciais não autorizadas');
 const session=await response.json();idToken=session.idToken;
 try{await api('patients')}catch(e){if(e.status!==403)throw e;const account=await firebaseAuth('lookup',{idToken});if(account.users?.[0]?.emailVerified!==true){await firebaseAuth('sendOobCode',{requestType:'VERIFY_EMAIL',idToken});idToken=null;throw Error('Confirme o e-mail enviado e entre novamente.');}const verified=await firebaseAuth('signInWithPassword',{email:$('email').value,password,returnSecureToken:true});idToken=verified.idToken;try{await api('activate_professional')}catch(activation){if(activation.status!==403)throw activation;try{await api('bootstrap_test_admin')}catch{throw activation}}const fresh=await firebaseAuth('signInWithPassword',{email:$('email').value,password,returnSecureToken:true});idToken=fresh.idToken;}
 await patients();const me=await api('whoami');$('professional-admin').hidden=me.role!=='clinic_admin';$('login-panel').hidden=true;$('workspace').hidden=false;
})});
$('logout').addEventListener('click',()=>{idToken=null;selectedId=null;$('professional-list').replaceChildren();$('professional-admin').hidden=true;$('workspace').hidden=true;$('login-panel').hidden=false;$('records').replaceChildren();$('drafts').replaceChildren();message('Sessão local encerrada.');});
$('patients').addEventListener('change',()=>{selectedId=$('patients').value;void withFeedback(details)});
$('refresh').addEventListener('click',()=>void withFeedback(patients));
$('create-patient').addEventListener('submit',e=>{e.preventDefault();void withFeedback(async()=>{await api('patient_create',{displayName:$('new-patient').value});$('new-patient').value='';await patients()})});
$('configure').addEventListener('submit',e=>{e.preventDefault();void withFeedback(async()=>{if(!selectedId)throw Error('Selecione um paciente');const uids=$('uids').value.split(',').map(s=>s.trim()).filter(Boolean);await api('patient_configure',{patientId:selectedId,professionalUids:uids,aiEnabled:$('enable-ai').checked,authorizationReference:$('authorization-ref').value});await details()})});
$('add-record').addEventListener('submit',e=>{e.preventDefault();void withFeedback(async()=>{if(!selectedId)throw Error('Selecione um paciente');await api('record_add',{patientId:selectedId,text:$('record-text').value,aiSummary:$('record-summary').value,session:{date:$('session-date').value,start:$('session-start').value,end:$('session-end').value}});$('record-text').value='';$('record-summary').value='';$('session-start').value='';$('session-end').value='';updateDuration();await details()})});
$('generate').addEventListener('submit',e=>{e.preventDefault();void withFeedback(async()=>{if(!selectedId)throw Error('Selecione um paciente');await api('generate',{patientId:selectedId,kind:$('kind').value});await details()})});

async function firebaseAuth(action,body){
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:'+action+'?key='+encodeURIComponent(apiKey),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit'});
 if(!r.ok)throw Error('Operação de autenticação não autorizada');
 return r.json();
}
$('register').addEventListener('submit',e=>{e.preventDefault();void (async()=>{try{
 const password=$('reg-password').value;$('reg-password').value='';
 const session=await firebaseAuth('signUp',{email:$('reg-email').value,password,returnSecureToken:true});
 await firebaseAuth('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:session.idToken});
 message('Conta criada. Confirme o e-mail e depois solicite acesso.');
 }catch(e){message(e.message)}})()});
$('reg-request').addEventListener('click',()=>void (async()=>{try{
 if(!$('register').reportValidity())return;
 const password=$('reg-password').value;$('reg-password').value='';
 const session=await firebaseAuth('signInWithPassword',{email:$('reg-email').value,password,returnSecureToken:true});
 const r=await fetch('/api/clinical-ai',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.idToken},body:JSON.stringify({action:'submit_professional',profile:{displayName:$('reg-name').value,profession:$('reg-profession').value,council:$('reg-council').value,registration:$('reg-license').value,specialty:$('reg-specialty').value,state:$('reg-state').value,city:$('reg-city').value,telephone:$('reg-phone').value,testAcknowledged:$('reg-test').checked}}),cache:'no-store',credentials:'same-origin'});
 if(!r.ok){const p=await r.json().catch(()=>({}));throw Error(typeof p.error==='string'?p.error:'Solicitação não aceita. Confirme o e-mail ou consulte o administrador.');}
 message('Solicitação registrada. Aguarda aprovação administrativa.');
 }catch(e){message(e.message)}})());

function localClock(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute};}
function updateDuration(){const a=$('session-start').value,b=$('session-end').value;const mins=s=>Number(s.slice(0,2))*60+Number(s.slice(3));const d=mins(b)-mins(a);$('session-duration').textContent=a&&b?(d>0?'Duração real: '+d+' minutos':'Término deve ser posterior ao início.'):'Informe os horários reais.';}
$('session-date').value=localClock().date;
for(const id of ['session-start','session-end'])$(id).addEventListener('input',updateDuration);
$('session-start-now').addEventListener('click',()=>{const t=localClock();$('session-date').value=t.date;$('session-start').value=t.time;$('session-end').value='';updateDuration();});
$('session-end-now').addEventListener('click',()=>{const t=localClock();if($('session-date').value!==t.date){message('Informe manualmente o término para a data selecionada.');return;}$('session-end').value=t.time;updateDuration();});

$('reg-profession').addEventListener('change',()=>{$('reg-council').value=({Fonoaudiologia:'CRFa',Medicina:'CRM',Psicologia:'CRP',Fisioterapia:'CREFITO',Terapia_ocupacional:'CREFITO',Enfermagem:'COREN',Nutricao:'CRN',Odontologia:'CRO'})[$('reg-profession').value]});
async function refreshProfessionals(){
 const session=idToken;const directory=await api('professional_directory');
 if(session!==idToken)return;
 const root=$('professional-list');root.replaceChildren();
 const section=(title,items,application)=>{
  root.append(element('h3',title));
  if(!items.length)root.append(element('p','Nenhum registro.','muted'));
  for(const p of items){
   const card=element('article',null,'draft');
   card.append(element('strong',p.displayName||'Profissional'),element('p',[p.profession,p.specialty,p.council,p.registration,p.state,p.city,p.email,p.telephone].filter(Boolean).join(' • ')),element('p','UID: '+p.id,'muted'),element('p',application?p.status:(p.active?'Ativo':'Suspenso'),'tag'));
   const choices=application?(p.status==='pending'?['approve','reject']:[]):[p.active?'suspend':'reactivate'];
   const evidence=element('input');evidence.placeholder='Referência da verificação fictícia';evidence.maxLength=160;
   if(choices.includes('approve'))card.append(evidence);
   for(const decision of choices){
    const b=element('button',({approve:'Aprovar',reject:'Recusar',suspend:'Suspender',reactivate:'Reativar'})[decision],'secondary');b.type='button';
    b.addEventListener('click',()=>void withFeedback(async()=>{if(session!==idToken)throw Error('Sessão encerrada');if(!confirm('Confirmar '+b.textContent+'?'))return;await api('professional_decision',{uid:p.id,decision,verificationReference:evidence.value});await refreshProfessionals()}));card.append(b);
   }
   root.append(card);
  }
 };
 section('Solicitações de cadastro',directory.applications,true);
 section('Profissionais vinculados',directory.staff,false);
}
$('professional-refresh').addEventListener('click',()=>void withFeedback(refreshProfessionals));
