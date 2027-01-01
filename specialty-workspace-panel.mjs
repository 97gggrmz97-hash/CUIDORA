import {abfwPanel} from './abfw-panel.mjs';
import {aiContextScope,aiDomains,aiObservations} from './modules/enrollment/ai-context.mjs';
const e=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const label=(box,title,node)=>{const l=e('label',title);l.append(node);box.append(l);return node};
const input=(type='text',value='')=>{const n=e(type==='textarea'?'textarea':'input');if(type!=='textarea')n.type=type;n.value=value??'';return n};
const select=opts=>{const n=e('select');for(const [v,t] of opts){const o=e('option',t);o.value=v;n.append(o)}return n};
const button=(title,fn,notice)=>{const n=e('button',title,'secondary');n.type='button';n.onclick=async()=>{n.disabled=true;notice.textContent='';try{await fn()}catch(err){notice.textContent=err.message}finally{n.disabled=false}};return n};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const card=title=>{const c=e('section',null,'draft');c.append(e('h3',title));return c};
export async function abfwWorkspace({root,api,patientId,history,registerAutosave}){
 const notice=e('p');root.append(notice);
 const d=await api('abfw_load',{patientId});
 if(!d.licensed){
  root.append(e('p','Use somente a edição e os materiais originais para os quais possui licença. O registro não substitui o manual da avaliação.'));
  const edition=label(root,'Edição / versão',input()),reference=label(root,'Referência da licença ou autorização de uso',input());
  root.append(button('Confirmar autorização e abrir ABFW',async()=>{if(!edition.value.trim()||!reference.value.trim()||!confirm('Confirmo que tenho direito de utilizar os instrumentos e figuras digitais.'))return;await api('abfw_license',{patientId,edition:edition.value,reference:reference.value,licensed:true});root.replaceChildren();await abfwWorkspace({root,api,patientId,history,registerAutosave})},notice));return;
 }
 root.append(abfwPanel({el:e,card,api,current:patientId,history,birthDate:null,registerAutosave,real:true}));
}
export async function protocolWorkspace({root,api,patientId,registerAutosave}){
 const notice=e('p');notice.setAttribute('role','status');root.append(notice);
 const library=card('Biblioteca individual de protocolos'),title=label(library,'Nome do protocolo',input()),edition=label(library,'Versão / edição',input()),reference=label(library,'Fonte, autoria ou referência de autorização',input()),fields=e('div'),draft=e('div');
 library.append(e('p','Crie uma versão imutável. Para alterar um protocolo, publique uma nova versão. Apenas instrumentos próprios ou licenciados.'),fields);
 let definitions=[],active=null,dirty=false,closed=false,flight=Promise.resolve(),timer;
 function addField(){const row=e('div',null,'draft'),name=label(row,'Pergunta / medida',input()),type=label(row,'Tipo',select([['text','Texto'],['number','Número'],['choice','Escolha única'],['boolean','Sim / não']])),required=label(row,'Obrigatório',input('checkbox')),min=label(row,'Mínimo',input('number','0')),max=label(row,'Máximo',input('number','100')),unit=label(row,'Unidade',input()),options=label(row,'Opções separadas por ponto e vírgula',input());const def={name,type,required,min,max,unit,options};definitions.push(def);const sync=()=>{for(const n of [min,max,unit])n.parentElement.hidden=type.value!=='number';options.parentElement.hidden=type.value!=='choice'};type.onchange=sync;sync();row.append(button('Remover campo',async()=>{definitions=definitions.filter(x=>x!==def);row.remove()},notice));fields.append(row)}
 addField();
 library.append(button('+ Campo',async()=>{if(definitions.length<80)addField()},notice),button('Publicar versão',async()=>{
  if(!confirm('Confirmo autoria ou licença para utilizar este instrumento.'))return;
  const payload={title:title.value,edition:edition.value,reference:reference.value,licensed:true,operationId:crypto.randomUUID(),fields:definitions.map((x,i)=>({key:'f'+(i+1),label:x.name.value,type:x.type.value,required:x.required.checked,min:Number(x.min.value),max:Number(x.max.value),unit:x.unit.value,options:x.options.value.split(';').map(s=>s.trim()).filter(Boolean)}))};
  await api('protocol_publish',payload);notice.textContent='Versão publicada.';await load();
 },notice));
 const pick=label(root,'Aplicar versão',select([]));root.append(library,draft);
 let templates=[];
 async function load(){templates=(await api('protocol_list')).templates;const prev=pick.value;pick.replaceChildren();for(const t of templates){const o=e('option',t.template.title+' • '+t.template.edition);o.value=t.id;pick.append(o)}if(templates.some(t=>t.id===prev))pick.value=prev}
 const flush=()=>{clearTimeout(timer);flight=flight.catch(()=>{}).then(async()=>{if(!active||!dirty||closed)return;const a=active;dirty=false;try{const r=await api('protocol_draft',{patientId,templateId:a.id,version:a.version,...a.read()});a.version=r.version;notice.textContent='Rascunho salvo.'}catch(err){dirty=true;notice.textContent=err.message;throw err}});return flight};
 const change=()=>{dirty=true;clearTimeout(timer);timer=setTimeout(()=>flush().catch(()=>{}),600)};
 registerAutosave?.({flush,close:()=>{closed=true;clearTimeout(timer)}});
 root.insertBefore(button('Abrir protocolo',async()=>{
  await flush();const t=templates.find(x=>x.id===pick.value);if(!t)throw Error('Crie ou selecione um protocolo.');const r=await api('protocol_get',{patientId,templateId:t.id});draft.replaceChildren(e('h3',t.template.title),e('p','Versão: '+t.template.edition+' • '+t.template.reference));const vals=r.draft?.answers||{},nodes=[];
  for(const f of t.template.fields){let n;if(f.type==='choice')n=select([['','Não registrado'],...f.options.map(v=>[v,v])]);else if(f.type==='boolean')n=select([['','Não registrado'],['true','Sim'],['false','Não']]);else n=input(f.type==='number'?'number':'textarea');n.value=vals[f.key]??'';if(f.type==='number'){n.min=f.min;n.max=f.max;n.step='any'}n.required=f.required;label(draft,f.label+(f.unit?' ('+f.unit+')':''),n);n.oninput=change;nodes.push([f,n])}
  const date=label(draft,'Data',input('date',r.draft?.session?.date||today())),interpretation=label(draft,'Interpretação profissional',input('textarea',r.draft?.interpretation));date.oninput=interpretation.oninput=change;
  active={id:t.id,version:r.version,read:()=>({answers:Object.fromEntries(nodes.filter(([f,n])=>n.value!=='').map(([f,n])=>[f.key,f.type==='number'?Number(n.value):f.type==='boolean'?n.value==='true':n.value])),interpretation:interpretation.value,session:{date:date.value}})};
  draft.append(button('Salvar rascunho',flush,notice),button('Finalizar no prontuário',async()=>{if(!confirm('Confirmo a revisão e interpretação profissional.'))return;await flush();await api('protocol_apply',{patientId,templateId:active.id,version:active.version,...active.read(),confirmed:true});active=null;dirty=false;draft.replaceChildren(e('p','Protocolo finalizado e armazenado no histórico.'))},notice));
 },notice),library);
 await load();
}
const kinds={therapy:'Plano terapêutico',next_session:'Próxima sessão',monthly:'Planejamento mensal',home:'Atividades domiciliares',progress:'Análise de evoluções'};
const lines=s=>s.split('\n').map(x=>x.trim()).filter(Boolean);
function planEditor(box,prior={}){
 const summary=label(box,'Síntese e objetivos',input('textarea',prior.summary)),suggestions=label(box,'Estratégias / atividades (uma por linha)',input('textarea',(prior.suggestions||[]).join('\n'))),limitations=label(box,'Limitações, segurança e pontos a reavaliar (um por linha)',input('textarea',(prior.limitations||[]).join('\n')));
 return ()=>({summary:summary.value,suggestions:lines(suggestions.value),limitations:lines(limitations.value)});
}
export async function clinicalPlansPanel({root,api,patientId,active}){
 const message=e('p');message.setAttribute('role','status');root.append(message);
 const call=(action,b={})=>api(action,{patientId,...b}),results=e('div'),settings=card('Privacidade e autorização para IA'),compose=card('Novo planejamento profissional');
 root.append(settings,compose,results);
 let data;
 async function refresh(){
  data=await call('ai_real_list');settings.replaceChildren(e('h3','Privacidade e autorização para IA'),e('p',data.enabled?'Claude disponível para contexto estruturado, sem texto livre ou identificadores.':'Claude clínica não liberada. O planejamento manual permanece disponível.'),e('p',data.authorized?'Autorização registrada até '+data.expiresAt.slice(0,10):'Sem autorização válida.'));
  if(active){const reference=label(settings,'Referência da autorização ou revogação registrada',input());settings.append(button(data.authorized?'Revogar autorização':'Registrar autorização para uso de IA',async()=>{if(!reference.value.trim()||!confirm('Confirma a decisão documentada do paciente ou responsável sobre o uso de descritores clínicos sem identificação pela API comercial da Anthropic (Claude)?'))return;await call('ai_real_authorize',{active:!data.authorized,confirmed:true,scope:aiContextScope,reference:reference.value});await refresh()},message))}
  results.replaceChildren(e('h3','Planejamentos e revisões'));
  for(const p of data.plans){const c=card(kinds[p.kind]||p.kind);c.append(e('p',p.origin==='claude'?'Claude • '+p.status:'Profissional • '+p.status));if(p.period)c.append(e('p',p.period));if(p.status==='pending_review'&&active){const read=planEditor(c,p);c.append(button('Aprovar e registrar no prontuário',async()=>{if(!confirm('Confirma a revisão clínica, alterações e responsabilidade pelo conteúdo?'))return;await call('ai_real_review',{id:p.id,version:p.version,decision:'approve',confirmed:true,...read()});await refresh()},message),button('Descartar sugestão',async()=>{if(!confirm('Descartar este rascunho?'))return;await call('ai_real_review',{id:p.id,version:p.version,decision:'discard',confirmed:true});await refresh()},message))}
  else if(p.status==='approved'){c.append(e('p',p.summary));for(const x of p.suggestions||[])c.append(e('p',x));for(const x of p.limitations||[])c.append(e('p','Limite: '+x));
   if(p.kind==='home'&&active)c.append(button('Compartilhar atividade aprovada no portal',async()=>{
    const d=await call('documents_list');if(!d.links.length)throw Error('Vincule o paciente ou responsável antes de compartilhar.');
    const recipient=label(c,'Destinatário autorizado',select(d.links.map(x=>[x.id,x.email]))),body=label(c,'Orientações a enviar (revise antes de publicar)',input('textarea',[p.summary,...p.suggestions,...(p.limitations||[])].join('\n')));body.maxLength=12000;
    c.append(button('Publicar versão revisada',async()=>{if(!confirm('Confirma o conteúdo e o destinatário?'))return;await call('document_publish',{requestId:recipient.value,category:'activity',title:'Atividades domiciliares',body:body.value,confirmed:true});message.textContent='Orientação publicada no portal autorizado.';recipient.parentElement.remove();body.parentElement.remove()},message));
   },message));
  }
  else if(p.status==='generating')c.append(e('p','Solicitação em processamento. Atualize a lista antes de repetir.'));
  else if(p.status==='failed')c.append(e('p','A geração não foi concluída. Nenhum plano foi aprovado.'));
  results.append(c)}
 }
 await refresh();
 if(!active){compose.hidden=true;return}
 const kind=label(compose,'Tipo',select(Object.entries(kinds))),period=label(compose,'Período / data',input('date')),manual=card('Elaboração manual'),read=planEditor(manual),sourceBox=card('Registros finalizados — fontes'),editorNodes=[];
 const sync=()=>{period.parentElement.hidden=!['monthly','next_session'].includes(kind.value);period.type=kind.value==='monthly'?'month':'date';period.value=kind.value==='monthly'?today().slice(0,7):today()};kind.onchange=sync;sync();
 for(const s of data.sources){const row=e('details');row.append(e('summary',s.kind+' • '+String(s.createdAt).slice(0,10)));const checked=label(row,'Usar como fonte',input('checkbox')),domain=label(row,'Domínio clínico',select([['','Selecione'],...Object.entries(aiDomains)])),observation=label(row,'Observação registrada e conferida',select([['','Selecione'],...Object.entries(aiObservations)]));sourceBox.append(row);editorNodes.push({s,checked,domain,observation})}
 const payload=()=>({kind:kind.value,period:period.value||null});
 manual.append(button('Salvar plano manual para revisão',async()=>{await call('ai_real_manual',{...payload(),...read(),sourceIds:editorNodes.filter(x=>x.checked.checked).map(x=>x.s.id),operationId:crypto.randomUUID()});message.textContent='Plano criado. Revise e aprove abaixo.';await refresh()},message));
 const ai=card('Gerar sugestão com Claude'),approved=label(ai,'Confirmo que os descritores correspondem aos registros selecionados e que há autorização documentada para o tratamento pela Anthropic. Revisarei o rascunho antes de utilizá-lo.',input('checkbox'));
 ai.append(e('p','A API recebe apenas as categorias escolhidas e referências temporárias (R1, R2…). Não recebe nomes, datas, identificadores, prontuário integral ou texto livre. A Anthropic pode reter chamadas à API conforme suas políticas comerciais. A revisão e aprovação da profissional são obrigatórias.'),button('Gerar rascunho',async()=>{if(!data.enabled||!data.authorized)throw Error('A IA precisa estar liberada e autorizada.');if(!approved.checked)throw Error('Confirme a desidentificação e autorização.');const sources=editorNodes.filter(x=>x.checked.checked).map(x=>({id:x.s.id,domain:x.domain.value,observation:x.observation.value}));await call('ai_real_generate',{...payload(),sources,scope:aiContextScope,confirmed:true,operationId:crypto.randomUUID()});approved.checked=false;message.textContent='Solicitação registrada. Revise o resultado.';await refresh()},message));
 compose.append(sourceBox,manual,ai,button('Atualizar lista',refresh,message));
}

