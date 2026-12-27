import {addDays,minutes,transitions} from '/modules/enrollment/agenda.mjs';
const statusLabels={scheduled:'Agendado',confirmed:'Confirmado',completed:'Realizado',no_show:'Faltou',cancelled:'Cancelado'};
const typeLabels={therapy:'Terapia',assessment:'Avaliação',exam:'Exame',consult:'Consulta',return:'Retorno'};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const fmt=d=>new Date(d+'T12:00:00Z').toLocaleDateString('pt-BR',{timeZone:'UTC',weekday:'short',day:'2-digit',month:'2-digit'});
function bounds(date,mode){
 if(mode==='day')return [date,date];
 if(mode==='week'){const weekday=new Date(date+'T12:00:00Z').getUTCDay(),start=addDays(date,-((weekday+6)%7));return [start,addDays(start,6)];}
 const first=date.slice(0,7)+'-01',last=new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7),0)).toISOString().slice(0,10);return [first,last];
}
export async function agendaPanel({root,api,patients,openPatient,initialPatient='',onChanged=()=>{},openOnline}){
 const e=(tag,text,cls)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x;};
 const btn=(label,fn,cls='secondary')=>{const b=e('button',label,cls);b.type='button';b.onclick=fn;return b;};
 const select=(items)=>{const s=e('select');for(const [v,t] of items){const o=e('option',t);o.value=v;s.append(o);}return s;};
 const input=(type,value='')=>{const x=e('input');x.type=type;x.value=value;return x;};
 const label=(title,node)=>{const l=e('label',title);l.append(node);return l;};
 const layout=e('section',null,'work-card agenda-card'),toolbar=e('div',null,'agenda-toolbar'),messages=e('p',null,'work-status'),formArea=e('div'),list=e('div'),filters=e('div',null,'agenda-toolbar');
 messages.setAttribute('role','status');layout.append(toolbar,messages,formArea,filters,list);root.append(layout);
 let mode='week',date=today(),patientFilter=initialPatient,statusFilter='',rows=[],loading=false,serial=0,editing=null;
 const dateInput=input('date',date),modeSelect=select([['day','Dia'],['week','Semana'],['month','Mês']]);modeSelect.value=mode;
 const patientSelect=select([['','Todos os pacientes'],...patients.map(p=>[p.id,p.displayName??p.name])]);patientSelect.value=patientFilter;
 const statusSelect=select([['','Todas as situações'],...Object.entries(statusLabels)]);
 const period=e('strong');const refresh=btn('Atualizar',()=>load());
 const shift=n=>{if(mode==='month'){const t=new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1+n,1));date=t.toISOString().slice(0,10);}else date=addDays(date,n*(mode==='week'?7:1));dateInput.value=date;load();};
 toolbar.append(btn('‹ Anterior',()=>shift(-1)),btn('Hoje',()=>{date=today();dateInput.value=date;load();}),btn('Próximo ›',()=>shift(1)),label('Data',dateInput),label('Visualização',modeSelect),refresh,btn('+ Agendar',()=>showForm(null,date),''));
 filters.append(label('Paciente',patientSelect),label('Situação',statusSelect),period);
 dateInput.onchange=()=>{if(dateInput.value){date=dateInput.value;load();}};modeSelect.onchange=()=>{mode=modeSelect.value;load();};patientSelect.onchange=()=>{patientFilter=patientSelect.value;render();};statusSelect.onchange=()=>{statusFilter=statusSelect.value;render();};
 async function mutation(action,payload){if(loading)return false;loading=true;messages.textContent='Salvando…';try{await api(action,payload);onChanged();messages.textContent='Salvo com sucesso.';return true;}catch(err){messages.textContent=err.message;return false;}finally{loading=false;}}
 function showForm(item,day){
  editing=item;formArea.replaceChildren();const box=e('form',null,'agenda-form');const p=select(patients.map(x=>[x.id,x.displayName??x.name])),d=input('date',item?.date??day),start=input('time',item?.start??'08:00'),end=input('time',item?.end??'08:40'),kind=select(Object.entries(typeLabels)),repeat=select([['none','Não repetir'],['weekly','Semanal'],['biweekly','Quinzenal']]),count=input('number','1');count.min='1';count.max='12';count.step='1';count.disabled=true;
  p.value=item?.patientId??(patientFilter||patients[0]?.id||'');kind.value=item?.type??'therapy';
  const dur=e('p');const sync=()=>{dur.textContent=start.value&&end.value?Math.max(0,minutes(end.value)-minutes(start.value))+' minutos':'';};start.onchange=end.onchange=sync;sync();
  repeat.onchange=()=>{count.disabled=repeat.value==='none';count.value=repeat.value==='none'?'1':'4';};
  for(const field of [p,d,start,end])field.required=true;
  box.append(e('h3',item?'Editar atendimento':'Novo atendimento'),label('Paciente',p),label('Data',d),label('Início',start),label('Término',end),label('Tipo de atendimento',kind),dur);
  if(!item)box.append(label('Repetição',repeat),label('Número de ocorrências',count));
  const actions=e('div',null,'agenda-toolbar'),save=e('button',item?'Salvar alterações':'Confirmar agendamento');save.type='submit';actions.append(save,btn('Fechar',()=>{formArea.replaceChildren();editing=null;}));box.append(actions);formArea.append(box);
  box.onsubmit=async ev=>{ev.preventDefault();if(!p.value||!d.value||minutes(end.value)<=minutes(start.value)){messages.textContent='Confira paciente, data e horários.';return;}save.disabled=true;const ok=await mutation(item?'agenda_update':'schedule',{patientId:p.value,date:d.value,start:start.value,end:end.value,type:kind.value,...(item?{id:item.id,version:item.version}:{repeat:repeat.value,count:Number(count.value)})});save.disabled=false;if(ok){formArea.replaceChildren();editing=null;date=d.value;dateInput.value=date;await load();}};
 }
 function itemCard(a){const row=e('article',null,'agenda-event'),name=patients.find(p=>p.id===a.patientId);row.dataset.status=a.status;row.append(e('strong',a.start+'–'+a.end+' • '+(name?.displayName??name?.name??'Paciente')),e('span',typeLabels[a.type]+' · '+statusLabels[a.status],'muted'));const actions=e('div',null,'agenda-toolbar');
  if(openPatient&&(name||a.portalBooking))actions.append(btn('Prontuário',()=>openPatient(a.patientId)));
  if(a.portalBooking){row.append(e('span','Agendamento pelo portal','muted'));if(openOnline)actions.append(btn('Gerenciar no portal',openOnline));row.append(actions);return row;}
  if(['scheduled','confirmed'].includes(a.status))actions.append(btn('Editar / reagendar',()=>showForm(a,a.date)));
  const opts=transitions[a.status]??[];if(opts.length){const s=select([['','Alterar situação'],...opts.map(v=>[v,statusLabels[v]])]);s.setAttribute('aria-label','Alterar situação do atendimento');actions.append(s,btn('Aplicar',async()=>{if(!s.value)return;if(s.value==='cancelled'&&!window.confirm('Cancelar este atendimento? O histórico será preservado.'))return;if(await mutation('agenda_status',{id:a.id,version:a.version,status:s.value}))await load();}));}
  row.append(actions);return row;
 }
 function render(){list.replaceChildren();const [from,to]=bounds(date,mode);period.textContent=fmt(from)+(to===from?'':' – '+fmt(to));const visible=rows.filter(a=>(!patientFilter||a.patientId===patientFilter)&&(!statusFilter||a.status===statusFilter));const upcoming=visible.filter(a=>a.date>=today()&&a.status==='scheduled').length;
 list.append(e('p',visible.length+' atendimento(s) • '+upcoming+' pendente(s) de confirmação','muted'));
 const days=e('div',null,'agenda-days '+(mode==='month'?'agenda-month':''));for(let d=from;d<=to;d=addDays(d,1)){const group=e('section',null,'agenda-day');const head=e('div',null,'agenda-day-head');head.append(e('strong',fmt(d)),btn('+',()=>showForm(null,d)));head.lastChild.setAttribute('aria-label','Agendar em '+fmt(d));group.append(head);const entries=visible.filter(a=>a.date===d);if(!entries.length)group.append(e('p','Livre','muted'));for(const a of entries)group.append(itemCard(a));days.append(group);}list.append(days);}
 async function load(){const seq=++serial;const [from,to]=bounds(date,mode);messages.textContent='Carregando agenda…';try{const r=await api('agenda_list',{from,to});if(seq!==serial)return;rows=r.appointments;messages.textContent='';render();}catch(err){if(seq===serial)messages.textContent=err.message;}}
 if(!patients.length){formArea.append(e('p','Cadastre um paciente para agendar.'));}
 await load();
}
