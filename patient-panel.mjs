import {clinicalReportPanel} from './clinical-report-panel.mjs';
import {clinicalRequest} from './clinical-request.mjs';
import {specialtySchemas} from './modules/enrollment/specialty-data.mjs';
import {abfwWorkspace,protocolWorkspace,clinicalPlansPanel} from './specialty-workspace-panel.mjs';
import {draftRecovery} from './draft-recovery.mjs';
import {documentsPanel} from './clinical-documents-panel.mjs';
import {registrationForm,guardianEditor,intakePanel} from '/registry-ui.mjs?v=42';
import {questions,allQuestions} from '/modules/enrollment/record-questions.mjs';
import {anamnesisType} from '/modules/enrollment/home-plan.mjs';
import {consentTitle,clauses} from '/modules/enrollment/consent.mjs';
import {modalities,exams,areas,assessmentFields,examFields,therapyReady} from '/modules/enrollment/modalities.mjs';
// Patient UI is only mounted when the server reports a validated clinical workspace.
export async function renderPatientPanel(root,token,initialPatient=null,attach=()=>{},sandbox=false){
 let draft=null;
 const closeDraft=()=>{draft?.close();draft=null};
 const flush=async()=>{if(draft)await draft.flush()};
 attach({flush:async()=>{if(busy)throw Error('Aguarde a operação em andamento.');await flush()},close:closeDraft});
 const e=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const status=e('p','','work-status');status.setAttribute('role','status');let selected=null,busy=false;
 const setBusy=value=>{busy=value;const tabs=root.querySelector('.work-tabs');if(tabs){tabs.setAttribute('aria-busy',String(value));for(const b of tabs.querySelectorAll('button'))b.disabled=value;}};
 const call=(action,body={})=>clinicalRequest('/api/patient-records',token,{action,...body,sandbox});
 const button=(label,fn,secondary=false)=>{const b=e('button',label,secondary?'secondary':undefined);b.type='button';b.onclick=async()=>{if(busy)return;setBusy(true);b.disabled=true;status.textContent='';try{await fn();}catch(err){status.textContent=err.message;}finally{setBusy(false);b.disabled=false;}};return b;};
 const field=(form,label,key,type='text',value='',required=false)=>{const l=e('label',label),n=e(type==='textarea'?'textarea':'input');if(type!=='textarea')n.type=type;n.name=key;n.value=value||'';n.required=required;n.maxLength=type==='textarea'?6000:160;l.append(n);form.append(l);return n;};
 const form=(parent,fields,action,initial={},extra=null)=>{const f=e('form');for(const [label,key,type,required] of fields)field(f,label,key,type,initial[key],required);if(extra)extra(f);const b=e('button','Salvar');b.type='submit';f.append(b);f.onsubmit=async ev=>{ev.preventDefault();if(busy)return;setBusy(true);b.disabled=true;try{await action(Object.fromEntries(new FormData(f)),f);}catch(err){status.textContent=err.message;}finally{setBusy(false);b.disabled=false;}};parent.append(f);return f;};
 const labels={active:'Ativo',suspended:'Suspenso',closed:'Encerrado',anamnesis:'Anamnese',assessment:'Avaliação',evolution:'Evolução',exam:'Exame',abfw:'ABFW',protocol:'Protocolo personalizado',clinical_plan:'Planejamento clínico',clinical_report:'Relatório clínico'};
 const clinical={anamnesis:[['Queixa principal','complaint'],['Histórico','history'],['Desenvolvimento','development'],['Saúde','health'],['Comunicação','communication'],['Alimentação','feeding'],['Escolarização','school'],['Objetivos','goals'],['Complementos','custom']],assessment:[['Observações','observations'],['Achados','findings'],['Objetivos','goals'],['Conduta','conduct'],['Complementos','custom']],evolution:[['Atividades e intervenções realizadas','observations'],['Resposta e progresso observado','progress'],['Plano para a próxima sessão','next'],['Achados','findings'],['Objetivos','goals'],['Conduta','conduct'],['Complementos','custom']]};
 function modeControls(f,initial={}){for(const [key,catalog,label] of [['modalities',modalities,'Modalidades de atendimento'],['exams',exams,'Exames e testes'],['areas',areas,'Áreas de acompanhamento']]){const group=e('fieldset');group.append(e('legend',label));for(const [v,title] of Object.entries(catalog)){const l=e('label',title),n=e('input');n.type='checkbox';n.name=key;n.value=v;n.checked=(initial[key]??(key==='modalities'?['therapy']:[])).includes(v);l.prepend(n);group.append(l);}f.append(group);} }const readModes=f=>Object.fromEntries(['modalities','exams','areas'].map(k=>[k,new FormData(f).getAll(k)]));
 const base=()=>({patientId:selected.id,ownerUid:selected.ownerUid});
 const card=(title)=>{const c=e('section',undefined,'work-card');c.append(e('h3',title));return c;};
 async function list(){
  await flush();const [d,snapshot]=await Promise.all([call('list'),call('registration_get')]);closeDraft();selected=null;
  root.replaceChildren(status);
  const p=card('Pacientes'),feed=e('div',undefined,'reg-results'),more=e('div'),all=[];
  const search=field(p,'Buscar por nome, telefone ou código','query','search'),filter=e('select');
  filter.setAttribute('aria-label','Filtrar por situação');
  for(const [value,label] of [['','Todas as situações'],['active','Ativos'],['suspended','Suspensos'],['closed','Encerrados']]){
   const o=e('option',label);o.value=value;filter.append(o)
  }
  const open=async x=>{await flush();selected=x;await detail('Dados')};
  const fold=v=>v.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const paint=()=>{
   feed.replaceChildren();const query=fold(search.value.trim());
   for(const x of all){
    if(filter.value&&filter.value!==x.status)continue;
    if(!fold([x.name,x.preferredName,x.phone,x.id].join(' ')).includes(query)&&!(query.replace(/\D/g,'').length>=4&&x.phone?.includes(query.replace(/\D/g,''))))continue;
    const born=x.birthDate?' • '+x.birthDate.split('-').reverse().join('/'):'';
    feed.append(button(x.name+born+' — '+labels[x.status]+(x.shared?' • Compartilhado':''),()=>open(x),true));
   }
   if(!feed.childElementCount)feed.append(e('p',all.length?'Nenhum resultado nesta lista.':'Nenhum paciente cadastrado.'));
  };
  const show=page=>{
   all.push(...page.patients,...page.shared);more.replaceChildren();
   if(page.next)more.append(button('Carregar mais pacientes',async()=>show(await call('list',{after:page.next})),true));
   paint();
  };
  filter.onchange=paint;search.oninput=paint;
  const c=card(sandbox?'Novo paciente fictício':'Novo paciente'),box=e('details');
  box.append(e('summary',snapshot.draft?'Continuar cadastro salvo':'Cadastrar paciente'));
  box.open=!!snapshot.draft||!d.patients.length;
  let version=snapshot.version;
  const recovery=sandbox?null:await draftRecovery(call,'registration').catch(()=>null);
  const recovered=await recovery?.read(version).catch(()=>null);let pendingRegistration=null;
  const requestId=crypto.randomUUID();
  draft=registrationForm(box,{initial:recovered||snapshot.draft||{},modeControls,readModes,recovery,recovered:!!recovered,getVersion:()=>version,
   onDraft:async changes=>{if(pendingRegistration){version=(await call('registration_save',pendingRegistration)).version;pendingRegistration=null;}pendingRegistration={draft:changes,version,requestId:crypto.randomUUID()};version=(await call('registration_save',pendingRegistration)).version;pendingRegistration=null;},
   submit:async payload=>{
    if(busy)throw Error('Aguarde a operação atual.');
    setBusy(true);
    try{
     const out=await savePatient('create',{...payload,draftVersion:version,requestId});
     await recovery?.clear().catch(()=>{});closeDraft();selected={id:out.id};box.remove();
     status.textContent='Paciente salvo.';await detail('Dados');status.textContent='Paciente cadastrado. Prontuário aberto.';
    }finally{setBusy(false)}
   }});
  box.append(button('Descartar rascunho',async()=>{
   if(!confirm('Descartar os dados deste novo cadastro?'))return;
   await flush();await call('registration_clear',{version});await recovery?.clear().catch(()=>{});closeDraft();await list();
  },true));c.append(box);root.append(c);
  if(!sandbox)intakePanel(c,call,id=>open({id}));
  show(d);p.append(filter,feed,more);root.append(p);
 }
 async function savePatient(action,body){
  try{return await call(action,body)}catch(err){
   if(!err.similar||!confirm('Já existe um paciente com nome e nascimento iguais. Confirmou que são duas pessoas diferentes?'))throw err;
   return call(action,{...body,distinct:true});
  }
 }
 async function detail(tab){await flush();const summaryOnly=['Dados','Responsáveis','Documentos e termos','Compartilhamento','Portal do paciente','Plano terapêutico','Protocolos personalizados','Relatórios clínicos'].includes(tab);const d=await call('detail',{...base(),summaryOnly});closeDraft();root.replaceChildren(status);const heading=card(d.patient.name);if(!d.readOnly)heading.append(e('small','Código do paciente • '+selected.id));heading.append(e('p',labels[d.patient.status]+(d.readOnly?' • Somente consulta':'')),button('Lista de pacientes',list,true));if(!d.readOnly&&!sandbox)heading.append(button('Exportar prontuário (JSON)',async()=>{if(!confirm('O arquivo contém dados clínicos sigilosos. Salve somente em local autorizado.'))return;const full=await call('detail',base());const records=[...full.records];let next=full.next;while(next){const page=await call('history',{...base(),after:next});records.push(...page.records);next=page.next;}const terms=(await call('consent_list',base())).terms;const url=URL.createObjectURL(new Blob([JSON.stringify({exportedAt:new Date().toISOString(),patient:full.patient,guardians:full.guardians,records,terms},null,2)],{type:'application/json'}));const a=e('a');a.href=url;a.download='prontuario-'+selected.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);},true));const tabs=e('div',undefined,'work-tabs');tabs.setAttribute('aria-busy',String(busy));for(const t of ['Dados','Responsáveis','Anamnese','Avaliações','Exames e testes','ABFW','Protocolos personalizados','Plano terapêutico','Evoluções','Histórico','Relatórios clínicos','Documentos e termos','Compartilhamento','Portal do paciente']){if((sandbox||d.readOnly)&&['ABFW','Protocolos personalizados','Relatórios clínicos'].includes(t))continue;if(sandbox&&['Documentos e termos','Compartilhamento','Portal do paciente'].includes(t))continue;if(d.readOnly&&['Responsáveis','Documentos e termos','Compartilhamento','Portal do paciente'].includes(t))continue;const b=button(t,()=>detail(t),true);b.setAttribute('aria-pressed',String(t===tab));b.disabled=busy;tabs.append(b);}heading.append(tabs);root.append(heading);const c=card(tab);root.append(c);
 if(tab==='Dados'){if(d.readOnly){c.append(e('p','Nascimento: '+d.patient.birthDate));return;}registrationForm(c,{initial:d.patient,create:false,modeControls,readModes,submit:async changes=>{await savePatient('update',{...base(),...changes,version:d.patient.version});await detail(tab);status.textContent='Alterações salvas.'}});const select=e('select');for(const k of ['active','suspended','closed']){const o=e('option',labels[k]);o.value=k;select.append(o);}select.value=d.patient.status;c.append(select,button('Alterar situação',async()=>{await call('status',{...base(),version:d.patient.version,status:select.value});await detail(tab);}));return;}
 if(tab==='Portal do paciente'){await documentsPanel({root:c,owner:true,api:(action,body)=>call(action,{...base(),...body})});return;}
 if(tab==='Responsáveis'){guardianEditor(c,d.guardians,d.patient.status==='active',async(action,values)=>{await call(action,{...base(),...values});await detail(tab);status.textContent='Responsáveis atualizados.'});return;}
 if(tab==='Compartilhamento'){c.append(e('p','Consulta clínica temporária. Registre a autorização antes de compartilhar.'));for(const g of d.shares){const row=e('article',undefined,'draft');row.append(e('p','Profissional: '+g.recipientUid+' • '+(g.active?'Concedido até '+g.expiresAt:'Revogado')));if(g.active)row.append(button('Revogar',async()=>{await call('revoke',{...base(),recipientUid:g.recipientUid});await detail(tab);},true));c.append(row);}if(d.patient.status==='active')form(c,[['E-mail do profissional','email','email',true],['Referência da autorização','reference','text',true],['Prazo em dias (1–90)','days','number',true],['Confirme autorização: digite SIM','confirm','text',true]],async b=>{await call('share',{...base(),email:b.email,reference:b.reference,days:Number(b.days),confirmed:b.confirm==='SIM'});await detail(tab);});return;}
 if(tab==='Documentos e termos'){c.append(e('p','Consentimento clínico individual. Não autoriza automaticamente compartilhamento, gravações ou processamento externo por IA.'));const terms=await call('consent_list',base());for(const t of terms.terms){const x=e('article',undefined,'draft');x.append(e('h4',consentTitle),e('p',t.date+' • '+({pending_signature:'Aguardando assinatura',signed:'Assinatura registrada',revoked:'Revogado'}[t.status])));x.append(button('Imprimir / salvar PDF',()=>{const doc=e('section',undefined,'print-home');doc.append(e('h1',consentTitle));for(const [k,l] of [['patientName','Paciente'],['birthDate','Nascimento'],['signer','Paciente ou responsável legal'],['cpf','CPF'],['address','Endereço'],['phone','Telefone'],['professionalName','Profissional'],['professionalCouncil','CRFa'],['procedures','Procedimentos propostos']])doc.append(e('p',l+': '+t[k]));for(const paragraph of t.clauses)doc.append(e('p',paragraph));doc.append(e('p',t.place+', '+t.date),e('p','___________________________________'),e('p','Assinatura do paciente ou responsável legal'),e('p','___________________________________'),e('p','Assinatura da profissional responsável'));if(t.status==='revoked')doc.append(e('p','REVOGADO — '+t.revokedAt));document.body.append(doc);try{window.print();}finally{doc.remove();}},true));if(t.status==='pending_signature'&&!t.attachment){const file=e('input');file.type='file';file.accept='application/pdf,.pdf';x.append(file,button('Anexar PDF assinado',async()=>{const a=file.files?.[0];if(!a||a.size>2000000)throw Error('Selecione um PDF de até 2 MB.');const bytes=new Uint8Array(await a.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));await call('consent_attach',{...base(),consentId:t.id,pdf:btoa(binary)});await detail(tab);}));}if(t.attachment){x.append(button('Baixar PDF assinado',async()=>{const r=await call('consent_download',{...base(),consentId:t.id});const bytes=Uint8Array.from(atob(r.pdf),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));const a=e('a');a.href=url;a.download='termo-assinado.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);},true));}if(t.status!=='revoked'&&t.attachment){form(x,[['Referência do documento assinado ou da revogação','reference','text',true]],async b=>{await call('consent_status',{...base(),consentId:t.id,status:t.status==='signed'?'revoked':'signed',reference:b.reference,confirmed:true});await detail(tab);},{},f=>f.append(e('p',t.status==='signed'?'Salvar registro de revogação.':'Salvar somente após conferir o termo efetivamente assinado. Não constitui assinatura eletrônica.')));}c.append(x);}if(d.patient.status==='active'){const f=card('Novo termo de consentimento');for(const paragraph of clauses)f.append(e('p',paragraph));const choose=e('select');for(const [v,l] of [['patient','Próprio paciente adulto'],...d.guardians.filter(g=>g.legalRepresentative&&g.active!==false).map(g=>[g.id,g.name+' — responsável legal'])]){const o=e('option',l);o.value=v;choose.append(o);}f.append(choose,e('p','Nome, CPF, endereço, telefone, cidade e data são recuperados do cadastro. Se faltar informação, complete Dados ou Responsáveis antes de gerar.'));form(f,[['Procedimentos propostos, riscos e alternativas específicos','procedures','textarea',true]],async b=>{await call('consent_create',{...base(),...b,signerType:choose.value==='patient'?'patient':'guardian',guardianId:choose.value});await detail(tab);});c.append(f);}return;}
 if(tab==='ABFW'){await abfwWorkspace({root:c,api:(action,body)=>call(action,{...base(),...body}),patientId:selected.id,history:d,registerAutosave:x=>{draft=x}});return;}
 if(tab==='Protocolos personalizados'){await protocolWorkspace({root:c,api:(action,body)=>call(action,{...base(),...body}),patientId:selected.id,registerAutosave:x=>{draft=x}});return;}
 if(tab==='Relatórios clínicos'){await clinicalReportPanel({root:c,api:(action,body)=>call(action,{...base(),...body}),active:d.patient.status==='active',registerAutosave:x=>{draft=x}});return;}
 if(tab==='Plano terapêutico'){if(sandbox||d.readOnly){c.append(e('p','Planejamento disponível apenas ao profissional responsável no ambiente clínico autorizado.'));return;}await clinicalPlansPanel({root:c,api:(action,body)=>call(action,{...base(),...body}),patientId:selected.id,active:d.patient.status==='active'});return;}
 const kind={Anamnese:'anamnesis',Avaliações:'assessment','Exames e testes':'exam',Evoluções:'evolution'}[tab];
 const names={...Object.fromEntries(Object.values(assessmentFields).flat().map(([l,k])=>[k,l])),...Object.fromEntries(Object.values(examFields).flat().map(([l,k])=>[k,l])),conclusion:'Conclusão profissional',referral:'Retorno ou encaminhamento'};
 const feed=e('div'),earlier=e('div'),slot=e('div');c.append(slot,feed,earlier);
 const paint=rows=>{
  for(const r of rows.filter(r=>!kind||r.kind===kind)){
   const x=e('article',undefined,'draft');
   x.append(e('h4',(labels[r.kind]||r.kind)+(r.specialty?' • '+(exams[r.specialty]||areas[r.specialty]||r.specialty):'')));
   const s=r.session;
   if(s?.date)x.append(e('strong',s.date.split('-').reverse().join('/')+(s.start?' · '+s.start+' – '+s.end:'')));
   x.append(e('p','Registrado em '+new Date(r.createdAt).toLocaleString('pt-BR')+' · '+[r.authorName||r.authorUid,r.authorRegistration].filter(Boolean).join(' · ')));
   if(r.supersedes)x.append(e('p','Complemento do registro '+r.supersedes));
   x.append(e('small','Registro '+r.id));
   for(const [k,v] of Object.entries(r.fields||{}))if(v)x.append(e('p',((clinical[r.kind]||[]).find(y=>y[1]===k)?.[0]||names[k]||allQuestions.find(q=>q.key===k)?.label||k)+': '+v));
   for(const [k,v] of Object.entries(r.measurements||{})){const f=specialtySchemas[r.specialty]?.[k];x.append(e('p',(f?.label||k)+': '+v+(f?.unit?' '+f.unit:'')));}
   if(kind&&!d.readOnly&&d.patient.status==='active')x.append(button('Complementar sem alterar o original',async()=>{
     if(!allowed.includes(r.modality))throw Error('Ative a modalidade deste registro antes de complementar.');
     await activate(r);
   },true));
   feed.append(x);
  }
 };
 const next=cursor=>{
  earlier.replaceChildren();
  if(cursor)earlier.append(button('Ver registros anteriores',async()=>{
    const page=await call('history',{...base(),after:cursor});paint(page.records);next(page.next);
  },true));
  else if(!feed.childElementCount)earlier.append(e('p','Nenhum registro finalizado.'));
 };
 paint(d.records);next(d.next);
 if(!kind||d.readOnly||d.patient.status!=='active')return;
 const allowed=(d.patient.modalities??['therapy']).filter(m=>kind==='exam'?m==='exam':kind==='assessment'?['therapy','assessment'].includes(m):kind==='evolution'?m==='therapy':true);
 if(!allowed.length){slot.append(e('p','Adicione a modalidade correspondente nos dados do paciente.'));return;}
 const chooser=e('select'),special=e('select'),editor=e('div');
 chooser.setAttribute('aria-label','Modalidade');special.setAttribute('aria-label','Especialidade');
 for(const m of allowed){const o=e('option',modalities[m]);o.value=m;chooser.append(o)}
 slot.append(chooser);
 const catalog=kind==='exam'?exams:areas;
 if(['assessment','exam'].includes(kind)){
  for(const k of kind==='exam'?(d.patient.exams??[]):Object.keys(areas)){const o=e('option',catalog[k]);o.value=k;special.append(o)}
  slot.append(special);
 }
 slot.append(editor);
 let current;
 async function activate(prior=null){
  chooser.disabled=special.disabled=true;
  try{
   await flush();
   const modality=prior?.modality||chooser.value,specialty=prior?.specialty||special.value||null;
   const context={...base(),kind,modality,specialty,supersedes:prior?.id||null};
   const result=await call('draft_get',context);
   closeDraft();
   chooser.value=modality;if(specialty)special.value=specialty;
   current=context;editor.replaceChildren();
   const recovery=sandbox?null:await draftRecovery(call,context).catch(()=>null);
   const recovered=await recovery?.read(result.version).catch(()=>null);
   const initial=recovered||result.draft||prior||{},fields=initial.fields||{};
   const specialized=kind==='exam'?examFields[specialty]:kind==='assessment'?assessmentFields[specialty]:[];
   const rows=kind==='exam'?[['Observações','observations'],...specialized,['Conclusão profissional','conclusion'],['Retorno ou encaminhamento','referral'],['Complementos','custom']]:kind==='assessment'?[...clinical.assessment.slice(0,1),...specialized,...clinical.assessment.slice(1)]:clinical[kind];
   if(prior)editor.append(e('p','Complemento • O original será preservado.'),button('Voltar ao novo registro',()=>activate(),true));
   const f=e('form'),note=e('p');note.setAttribute('role','status');
   const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
   field(f,'Data do atendimento','date','date',initial.session?.date||today,true).max=today;
   for(const [l,k] of [['Início','start'],['Término','end']])field(f,l,k,'time',initial.session?.[k],kind==='evolution');
   for(const [i,[l,k]] of rows.entries())field(f,l,k,'textarea',fields[k],i===0||k==='conclusion');
   const measurementNodes=[];
   if(specialized&&specialtySchemas[specialty]){
    const box=e('details');box.append(e('summary','Medidas e observações estruturadas — opcionais'));f.append(box);
    for(const [key,schema] of Object.entries(specialtySchemas[specialty])){
     const l=e('label',schema.label+(schema.unit?' ('+schema.unit+')':'')),n=e(schema.type==='choice'?'select':schema.type==='number'?'input':'textarea');
     if(schema.type==='choice')for(const value of ['',...schema.options]){const o=e('option',value||'Não registrado');o.value=value;n.append(o)}
     if(schema.type==='number'){n.type='number';n.min=schema.min;n.max=schema.max;n.step='any'}else if(schema.type==='text')n.maxLength=3000;
     n.value=initial.measurements?.[key]??'';l.append(n);box.append(l);measurementNodes.push([key,schema,n]);
    }
   }
   if(kind==='anamnesis'){
    const type=Object.keys(fields).find(k=>k.startsWith('question_'))?.split('_')[1]||anamnesisType(d.patient.birthDate,today);
    f.append(e('h4',type==='child'?'Entrevista infantil':'Entrevista adulta'));
    for(const group of questions(type)){
     const part=e('details');part.append(e('summary',group.title));f.append(part);
     for(const {key,label,email} of group.fields){
      if(!email){field(part,label,key,'textarea',fields[key]);continue}
      const l=e('label',label),choice=e('select'),value=fields[key]||'';
      for(const v of ['','Sim','Não','Não se aplica']){const o=e('option',v||'Selecione');o.value=v;choice.append(o)}
      choice.setAttribute('aria-label',label);l.append(choice);part.append(l);
      const input=field(part,'Endereço de e-mail',key,'email',value.includes('@')?value:'');
      choice.value=value.includes('@')?'Sim':value;
      const sync=()=>{input.parentElement.hidden=choice.value!=='Sim';input.required=choice.value==='Sim';input.type=input.required?'email':'hidden';if(!input.required)input.value=choice.value;else if(!input.value.includes('@'))input.value=''};
      choice.onchange=sync;sync();
     }
    }
   }
   const confirm=field(f,'Revisei e confirmo a finalização','confirmed','checkbox','yes',true);
   const send=e('button','Finalizar '+labels[kind].toLowerCase());send.type='submit';
   let version=result.version,dirty=recovered?1:0,saved=0,timer,chain=Promise.resolve(),closed=false,pending=null;
   const snapshot=()=>{
    const {date,start,end,confirmed,...fields}=Object.fromEntries(new FormData(f));
    return {...context,fields,measurements:Object.fromEntries(measurementNodes.filter(([k,s,n])=>n.value!=='').map(([k,s,n])=>[k,s.type==='number'?Number(n.value):n.value])),session:{date,start,end},requestId:crypto.randomUUID()};
   };
   const save=()=>{
    clearTimeout(timer);
    chain=chain.catch(()=>{}).then(async()=>{
     if(closed||saved===dirty)return;
     const seq=dirty;note.textContent='Salvando…';
     if(!pending)pending={seq,payload:{...snapshot(),version}};
     const out=await call('draft_save',pending.payload);
     version=out.version;saved=pending.seq;pending=null;
     if(dirty===saved)await recovery?.clear().catch(()=>{});else {await recovery?.write(version,snapshot()).catch(()=>{});timer=setTimeout(()=>save().catch(()=>{}),600);}
     note.textContent=dirty===saved?'Rascunho salvo no prontuário.':'Alterações pendentes.';
    });
    return chain.catch(err=>{note.textContent='Rascunho não salvo. '+err.message;throw err});
   };
   const unload=ev=>{if(!closed&&dirty!==saved){ev.preventDefault();ev.returnValue=''}};
   const online=()=>save().catch(()=>{});window.addEventListener('online',online);window.addEventListener('beforeunload',unload);
   recovery?.control(f,()=>recovery.write(version,snapshot()).catch(()=>{}));
   draft={flush:save,close(){closed=true;clearTimeout(timer);window.removeEventListener('beforeunload',unload);window.removeEventListener('online',online)}};
   f.oninput=ev=>{if(ev.target===confirm)return;dirty++;recovery?.write(version,snapshot()).catch(()=>{});note.textContent='Alterações pendentes.';clearTimeout(timer);timer=setTimeout(()=>save().catch(()=>{}),600)};
   f.onchange=ev=>{if(ev.target.tagName==='SELECT')f.oninput(ev)};
   f.addEventListener('invalid',ev=>{const g=ev.target.closest('details');if(g)g.open=true},true);
   note.textContent=result.draft?'Rascunho recuperado.':'Salvamento automático ativo.';
   f.append(note,button('Salvar rascunho',save,true),send);editor.append(f);
   f.onsubmit=async ev=>{
    ev.preventDefault();if(busy||closed||!confirm.checked)return;
    setBusy(true);f.inert=true;chooser.disabled=special.disabled=true;
    try{
     await save();if(dirty!==saved)await save();if(dirty!==saved)throw Error('Aguarde a sincronização do rascunho.');
     const out=await call('record_add',{...snapshot(),version,confirmed:true});
     await recovery?.clear().catch(()=>{});closeDraft();editor.replaceChildren(e('p','Registro finalizado. '+out.recordId));
     await detail(kind==='anamnesis'&&['therapy','assessment'].includes(modality)?'Avaliações':'Histórico');
     status.textContent='Registro finalizado e salvo no prontuário.';
    }catch(err){note.textContent=err.message;status.textContent=err.message}
    finally{setBusy(false);f.inert=false;chooser.disabled=special.disabled=false}
   };
  }finally{chooser.disabled=special.disabled=false}
 }
 chooser.onchange=special.onchange=async()=>{
  try{await activate()}catch(err){if(current){chooser.value=current.modality;special.value=current.specialty||''}status.textContent=err.message}
 };
 await activate();

 }
 if(initialPatient){selected={id:initialPatient};try{await detail('Dados');return;}catch(err){selected=null;status.textContent=err.message;}}
 await list();
}


