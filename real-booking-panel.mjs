import {addDays} from '/modules/enrollment/agenda.mjs';
const labels={scheduled:'Agendado',confirmed:'Confirmado',completed:'Realizado',no_show:'Faltou',cancelled:'Cancelado'};
const types={therapy:'Terapia',assessment:'Avaliação',exam:'Exame',consult:'Consulta',return:'Retorno'};
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateLabel=d=>d.split('-').reverse().join('/');
export async function realBookingPanel({root,api,owner=false,reception=false,patients=[],openPatient,loadPatients}){
 const e=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const section=e('section',null,'work-card'),feedback=e('p',null,'work-status'),results=e('div'),controls=e('div',null,'agenda-toolbar');
 feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
 let busy=false,moving=null;const attempts=new Map();
 function button(text,fn,cls='secondary'){
  const b=e('button',text,cls);b.type='button';b.onclick=async()=>{
   if(busy||!section.isConnected)return;
   busy=true;section.inert=true;feedback.textContent='Aguarde…';
   try{await fn();if(feedback.textContent==='Aguarde…')feedback.textContent='';}catch(err){feedback.textContent=err.message;}finally{busy=false;section.inert=false;}
  };return b;
 }
 const input=(type,value)=>{const n=e('input');n.type=type;n.value=value;return n};
 const label=(text,n)=>{const l=e('label',text);l.append(n);return l};
 const select=options=>{const s=e('select');for(const [v,t] of options){const o=e('option',t);o.value=v;s.append(o)}return s};
 const prefix=owner?'real_portal_':'real_booking_';
 const send=(a,p={})=>api(prefix+a,p);
 async function mutation(action,params){
  const key=JSON.stringify([action,params]);
  if(!attempts.has(key))attempts.set(key,crypto.randomUUID());
  const r=await send(action,{...params,operationId:attempts.get(key)});
  attempts.delete(key);return r;
 }
 const from=input('date',today()),to=input('date',addDays(today(),30));
 section.append(e('h2',owner?'Agendamentos online':'Meus atendimentos'),feedback);
 if(owner&&!reception){
  const date=input('date',today()),start=input('time','09:00'),end=input('time','09:40'),type=select(Object.entries(types)),price=input('number','0');price.min='0';price.max='10000';price.step='0.01';
  const publish=e('section',null,'draft');publish.append(e('h3','Disponibilizar horário'),label('Data',date),label('Início',start),label('Término',end),label('Atendimento',type),label('Valor em R$',price),
   button('Publicar horário',async()=>{
    if(!date.value||!start.value||!end.value||price.value===''||!price.reportValidity())throw Error('Preencha data, horários e valor.');
    await send('publish',{date:date.value,start:start.value,end:end.value,type:type.value,cents:Math.round(Number(price.value)*100)});
    feedback.textContent='Horário disponibilizado.';await refresh();
   },''));
  section.append(publish);
 }
 const patient=select([['','Selecione o paciente']]);
 function updatePatients(){
  const value=patient.value;
  patient.replaceChildren();
  for(const [v,t] of [['','Selecione o paciente'],...patients.filter(p=>p.status==='active').map(p=>[p.id,p.displayName||p.name])]){
   const o=e('option',t);o.value=v;patient.append(o);
  }patient.value=value;
 }
 if(owner){
  updatePatients();section.append(label('Paciente para agendamento manual pelo portal',patient));
  if(loadPatients)section.append(button('Carregar mais pacientes',async()=>{patients=await loadPatients();updatePatients();}));
  const portal=e('a','Abrir portal do paciente');portal.href='/portal-paciente.html';portal.target='_blank';portal.rel='noopener noreferrer';section.append(portal);
 }
 controls.append(label('De',from),label('Até',to),button('Atualizar',refresh));section.append(controls,results);root.append(section);
 async function refresh(){
  if(!from.value||!to.value)throw Error('Informe o período.');
  const range={from:from.value,to:to.value},[slots,bookings]=await Promise.all([send('slots',range),send('list',range)]);
  if(!section.isConnected)return;
  results.replaceChildren(e('h3','Horários disponíveis'));
  if(moving)results.append(e('p','Selecione o novo horário. Confira o valor antes de confirmar.'),button('Desistir do reagendamento',async()=>{moving=null;await refresh()}));
  if(!slots.slots.length)results.append(e('p','Nenhum horário publicado no período.'));
  for(const s of slots.slots){
   const row=e('article',null,'draft');row.append(e('strong',dateLabel(s.date)+' • '+s.start+'–'+s.end),e('p',(types[s.type]||s.type)+' • '+money(s.cents)));
   if(s.available!==false)row.append(button(moving?'Escolher novo horário':'Agendar',async()=>{
    if(!moving&&owner&&!patient.value)throw Error('Selecione um paciente ativo.');
    if(!confirm((moving?'Reagendar':'Agendar')+' para '+dateLabel(s.date)+', '+s.start+', valor '+money(s.cents)+'?'))return;
    if(moving){await mutation('change',{id:moving.id,version:moving.version,status:'reschedule',slotId:s.id});moving=null;}
    else await mutation('book',{slotId:s.id,...(owner?{patientId:patient.value}:{})});
    feedback.textContent='Agendamento registrado.';await refresh();
   },''));
   else row.append(e('p','Indisponível: há um atendimento nesta faixa.'));
   if(owner&&!reception)row.append(button('Retirar horário',async()=>{await send('close',{id:s.id});await refresh()}));
   results.append(row);
  }
  results.append(e('h3','Atendimentos agendados'));
  if(!bookings.bookings.length)results.append(e('p','Nenhum atendimento no período.'));
  for(const a of bookings.bookings){
   const row=e('article',null,'draft');
   row.append(e('strong',dateLabel(a.date)+' • '+a.start+'–'+a.end),e('p',[a.patientName,types[a.type],labels[a.status],money(a.cents)].filter(Boolean).join(' • ')));
   const change=(status,text)=>button(text,async()=>{
    if(status==='cancelled'&&!confirm('Cancelar este atendimento? O histórico será preservado.'))return;
    await mutation('change',{id:a.id,version:a.version,status});feedback.textContent='Situação atualizada.';await refresh();
   });
   if(['scheduled','confirmed'].includes(a.status)){
    if(a.status==='scheduled')row.append(change('confirmed','Confirmar'));
    row.append(button('Reagendar',async()=>{moving=a;await refresh()}),change('cancelled','Cancelar'));
    if(owner)row.append(change('completed','Registrar realizado'),change('no_show','Registrar falta'));
   }
   if(owner&&openPatient)row.append(button('Abrir prontuário',()=>openPatient(a.patientId)));
   results.append(row);
  }
 }
 try{await refresh()}catch(err){feedback.textContent=err.message;}
}
