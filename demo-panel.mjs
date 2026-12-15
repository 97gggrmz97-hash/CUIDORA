export async function renderDemo(root,token){
 const el=(tag,text)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;return x;};
 const section=el('section');section.className='draft';root.append(section);
 const status=el('p');status.setAttribute('role','status');
 async function api(action,params={}){const r=await fetch('/api/professional-demo',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,...params}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
 const button=(text,fn)=>{const b=el('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();status.textContent='Operação concluída.';}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};return b;};
 let current='';
 function select(options){const s=el('select');for(const [v,label] of options){const o=el('option',label);o.value=v;s.append(o);}return s;}
 async function refresh(){
  const data=await api('dashboard');section.replaceChildren(el('h2','Ambiente individual de demonstração'),el('p','Apenas cenários fictícios predefinidos. Não é permitido inserir dados reais de pacientes.'),status);
  section.append(el('h3','Dashboard'),el('p',data.patients.length+' pacientes fictícios • '+data.agenda.length+' atendimentos de demonstração'));
  const p=select(data.availablePatients.map(x=>[x.id,x.displayName]));section.append(el('h3','Pacientes'),p,button('Cadastrar paciente fictício',async()=>{await api('add_demo_patient',{patientId:p.value});current=p.value;await refresh();}));
  if(!data.patients.length)return;
  const choice=select(data.patients.map(x=>[x.id,x.displayName]));if(data.patients.some(x=>x.id===current))choice.value=current;current=choice.value;choice.onchange=()=>{current=choice.value;void refresh().catch(e=>status.textContent=e.message);};section.append(choice);
  const date=el('input');date.type='date';const start=el('input');start.type='time';const end=el('input');end.type='time';
  for(const [input,label] of [[date,'Data'],[start,'Início'],[end,'Término']])input.setAttribute('aria-label',label);
  section.append(el('h3','Agenda'),date,start,end,button('Agendar atendimento fictício',async()=>{await api('schedule',{patientId:current,date:date.value,start:start.value,end:end.value});await refresh();}));
  for(const a of data.agenda)section.append(el('p',a.date+' • '+a.start+'–'+a.end+' • '+(data.patients.find(p=>p.id===a.patientId)?.displayName||'Paciente fictício')));
  const scenario=select([['language','Articulação R e L'],['fluency','Fluência'],['attention','Atenção e troca de turno'],['improvement','Participação em linguagem']]);
  section.append(el('h3','Prontuário e evolução'),scenario,button('Registrar evolução fictícia',async()=>{await api('record',{patientId:current,scenario:scenario.value});await refresh();}));
  const history=await api('history',{patientId:current});for(const r of history.records){const item=el('article');item.className='draft';item.append(el('strong',r.origin==='ai_approved'?'Plano aprovado':'Evolução fictícia'),el('p',r.text||r.summary||''));for(const s of r.suggestions||[])item.append(el('p',s));section.append(item);}
  const kind=select([['therapy','Plano terapêutico'],['next_session','Próxima sessão'],['home','Plano domiciliar'],['progress','Análise da evolução']]);section.append(el('h3','Assistente Claude'),kind,button('Gerar rascunho fictício',async()=>{await api('generate',{patientId:current,kind:kind.value});await refresh();}));
  for(const d of history.drafts){const item=el('article');item.className='draft';item.append(el('strong',d.kind+' • '+d.status),el('p',d.summary));for(const s of [...(d.suggestions||[]),...(d.limitations||[])])item.append(el('p',s));if(d.status==='pending_review')for(const [decision,label] of [['approve','Aprovar rascunho fictício'],['discard','Descartar']])item.append(button(label,async()=>{await api('review',{patientId:current,draftId:d.id,version:d.version,decision});await refresh();}));section.append(item);}
  section.append(el('h3','Módulos em preparação'),el('p','Avaliações específicas, documentos, financeiro e prontuários reais ainda não liberados.'));
 }
 try{await refresh();}catch(e){section.replaceChildren(el('p',e.message));}
}