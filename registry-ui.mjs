const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x};
const btn=(label,fn)=>{const b=el('button',label,'secondary');b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){alert(e.message)}finally{b.disabled=false}};return b};
const core=[['Nome completo','name','text',true],['Data de nascimento','birthDate','date',true],['Nome preferido ou social','preferredName'],['CPF','cpf'],['Sexo','sex'],['Profissão','occupation'],['Escola','school']];
const contact=[['Telefone com DDD','phone','tel'],['WhatsApp com DDD','whatsapp','tel'],['E-mail','email','email']];
const location=[['CEP','cep'],['Logradouro','address'],['Número','number'],['Complemento','complement'],['Bairro','neighborhood'],['Cidade','city'],['UF','state']];
const extra=[['Preferência de contato','contactPreference'],['Nome do contato de emergência','emergencyName'],['Telefone de emergência','emergencyPhone','tel'],['Convênio','insurance'],['Carteirinha','insuranceNumber'],['Encaminhado por','referral']];
const guardian=[['Nome do responsável','name','text',true],['Vínculo com o paciente','relationship','text',true],['CPF do responsável','cpf'],...contact,...location,['Representante legal','legalRepresentative','checkbox'],['Responsável financeiro','financial','checkbox']];
function group(parent,title,items,values){
 const section=el('fieldset',null,'reg-grid');section.append(el('legend',title));parent.append(section);
 for(const [label,key,type='text',required] of items){
  const l=el('label',label+(required?' *':'')),i=el('input');i.name=key;i.type=type;i.required=!!required;
  if(type==='checkbox'){i.checked=values[key]===true;l.prepend(i)}
  else{i.value=typeof values[key]==='string'?values[key]:'';i.maxLength=({cpf:14,state:2,cep:9,address:300,number:20})[key]||160;l.append(i)}
  if(['cpf','cep'].includes(key))i.inputMode='numeric';
  if(type==='date')i.max=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
  section.append(l);
 }
 return section;
}
const values=root=>Object.fromEntries([...root.querySelectorAll('input[name]')].map(i=>[i.name,i.type==='checkbox'?i.checked:i.value]));
export function registrationForm(root,{initial={},submit,create=true,portal=false,onDraft,modeControls,readModes,recovery,recovered=false,getVersion=()=>0}){
 const f=el('form',null,'reg-form'),message=el('p','','reg-status');message.setAttribute('role','status');f.autocomplete='off';
 f.append(el('p','Os campos com * são obrigatórios. Informe apenas dados necessários ao atendimento.'));
 const basic=el('div');f.append(basic);
 const first=group(basic,'Identificação',core,initial);
 const age=el('span','');first.append(age);
 group(basic,'Contato',contact,initial);
 const sections=el('details');sections.append(el('summary','Endereço, emergência e convênio'));basic.append(sections);
 group(sections,'Endereço',location,initial);group(sections,'Informações adicionais',extra,initial);
 const people=el('div');let under=false;
 const add=(data={})=>{
  if(people.children.length>=10)return;
  const block=group(people,'Responsável',guardian,data);
  block.append(btn('Remover do formulário',()=>{block.remove();change()}));
 };
 const birth=first.querySelector('[name=birthDate]');
 function calc(auto=false){
  const now=birth.max,day=birth.value;
  const years=day?Number(now.slice(0,4))-Number(day.slice(0,4))-(now.slice(5)<day.slice(5)?1:0):null;
  under=years!==null&&years>=0&&years<18;
  age.textContent=years===null?'':years<0?'Confira o nascimento':years+' ano(s)'+(under?' • Requer representante legal':'');
  if(auto&&create&&under&&!people.children.length)add({legalRepresentative:true});
 }
 if(create){
  f.append(people,btn('Adicionar responsável',()=>{add();change()}));
  for(const g of initial.guardians||[])add(g);
 }
 calc();birth.addEventListener('input',()=>calc(true));
 const settings=el('details');settings.append(el('summary','Modalidades, exames e áreas de atendimento'));
 if(!portal){modeControls(settings,initial);f.append(settings)}
 const confirmation=el('input');
 if(portal){confirmation.type='checkbox';confirmation.required=true;const l=el('label','Confirmo que sou o paciente adulto ou seu representante legal e solicito o cadastro.');l.prepend(confirmation);f.append(l)}
 const data=()=>({...values(basic),...(create?{guardians:[...people.children].map(values)}:{}),...(portal?{confirmed:confirmation.checked}:readModes(f))});
 const send=el('button',portal?'Enviar para conferência':create?'Salvar paciente e abrir prontuário':'Salvar alterações');send.type='submit';
 let dirty=recovered?1:0,saved=0,timer,chain=Promise.resolve(),closed=false;
 function change(){
  if(!onDraft||closed)return;
  dirty++;recovery?.write(getVersion(),data()).catch(()=>{});message.textContent='Alterações pendentes.';clearTimeout(timer);timer=setTimeout(()=>flush().catch(()=>{}),650);
 }
 function flush(){
  clearTimeout(timer);
  chain=chain.catch(()=>{}).then(async()=>{
   if(!onDraft||closed||dirty===saved)return;
   const n=dirty;message.textContent='Salvando…';await onDraft(data());saved=n;if(dirty===saved)await recovery?.clear().catch(()=>{});else await recovery?.write(getVersion(),data()).catch(()=>{});message.textContent='Rascunho salvo.';
  });
  return chain.catch(e=>{message.textContent='Rascunho não salvo. '+e.message;throw e});
 }
 function warn(ev){if(!closed&&dirty!==saved){ev.preventDefault();ev.returnValue=''}}
 const online=()=>flush().catch(()=>{});
 function close(){closed=true;clearTimeout(timer);window.removeEventListener('beforeunload',warn);window.removeEventListener('online',online)}
 if(onDraft){
  window.addEventListener('beforeunload',warn);window.addEventListener('online',online);recovery?.control(f,()=>recovery.write(getVersion(),data()).catch(()=>{}));f.oninput=change;f.onchange=change;
  if(initial.name||initial.birthDate)message.textContent='Rascunho recuperado.';
  f.append(btn('Salvar rascunho',async()=>{change();await flush()}));
 }
 f.addEventListener('invalid',ev=>{const d=ev.target.closest('details');if(d)d.open=true},true);
 f.append(message,send);root.append(f);
 f.onsubmit=async ev=>{
  ev.preventDefault();if(send.disabled||closed)return;
  send.disabled=true;f.inert=true;
  try{
   const payload=data();
   if(create&&under&&!payload.guardians.some(g=>g.legalRepresentative))throw Error('Inclua um representante legal para o menor.');
   await flush();await submit(payload);close();
  }catch(err){message.textContent=err.message;message.scrollIntoView({block:'nearest'})}
  finally{send.disabled=false;f.inert=false}
 };
 return {flush,close,form:f};
}
export function guardianEditor(root,entries,enabled,save){
 function open(g){
  const f=el('form',null,'reg-form'),grid=group(f,'Dados do responsável',guardian,g||{});
  const send=el('button','Salvar responsável'),note=el('p');send.type='submit';f.append(note,send,btn('Cancelar',()=>f.remove()));
  f.onsubmit=async e=>{e.preventDefault();send.disabled=true;try{await save(g?'guardian_update':'guardian_add',{...values(grid),guardianId:g?.id,version:g?.version||0})}catch(err){note.textContent=err.message}finally{send.disabled=false}};
  root.append(f);grid.querySelector('input').focus();
 }
 for(const g of entries){
  const box=el('article',null,'draft');box.append(el('h4',g.name+' • '+g.relationship),el('p',[g.phone,g.whatsapp,g.email,g.legalRepresentative?'Representante legal':'',g.financial?'Responsável financeiro':'',g.active===false?'Arquivado':''].filter(Boolean).join(' · ')));
  if(enabled){
   box.append(btn(g.active===false?'Revisar e reativar':'Editar responsável',()=>open(g)));
   if(g.active!==false)box.append(btn('Arquivar',async()=>{if(confirm('Arquivar este responsável, mantendo o histórico?'))await save('guardian_archive',{guardianId:g.id,version:g.version||0})}));
  }
  root.append(box);
 }
 if(enabled)root.append(btn('Adicionar responsável',()=>open(null)));
}
export function intakePanel(root,api,onOpen){
 const panel=el('details');panel.append(el('summary','Convites e solicitações do portal'));
 const mail=el('input'),info=el('p'),items=el('div'),l=el('label','E-mail do paciente adulto ou representante legal');
 mail.type='email';mail.required=true;l.append(mail);
 async function refresh(){
  const d=await api('intake_list');items.replaceChildren();
  for(const i of d.items){
   const box=el('article',null,'draft');box.append(el('h4',i.mail),el('p',({invited:'Convite pendente',pending:'Aguardando conferência',linked:'Vínculo confirmado'})[i.status]));
   if(i.values){
    const p=i.values.patient;
    box.append(el('strong',p.name+' • '+p.birthDate.split('-').reverse().join('/')));
    for(const [title,key] of [...core,...contact,...location,...extra])if(p[key])box.append(el('p',title+' — '+p[key]));
    for(const g of i.values.guardians)box.append(el('p',[g.name,g.relationship,g.email,g.phone,g.legalRepresentative?'Representante legal':''].filter(Boolean).join(' • ')));
    const approve=async existing=>{
     if(!confirm('Conferiu a identidade e a representação legal? Confirme apenas após verificar os dados.'))return;
     const result=await api('intake_approve',{id:i.id,confirmed:true,existing});await onOpen(result.id);
    };
    box.append(btn('Aprovar e criar prontuário',()=>approve(null)),btn('Vincular a prontuário existente',async()=>{
     const id=prompt('Informe o código exibido nos dados do paciente. Os dados já cadastrados serão mantidos.');
     if(id?.trim())await approve(id.trim());
    }));
   }
   if(i.patient)box.append(btn('Abrir paciente',()=>onOpen(i.patient)));
   box.append(btn(i.status==='pending'?'Recusar solicitação':'Revogar vínculo ou convite',async()=>{if(confirm('Confirmar sem apagar o prontuário?')){await api('intake_cancel',{id:i.id});await refresh()}}));items.append(box);
  }
  if(!items.childElementCount)items.append(el('p','Nenhuma solicitação.'));
 }
 panel.append(l,btn('Gerar convite',async()=>{
  if(!mail.reportValidity())return;
  const result=await api('intake_invite',{email:mail.value});
  const code=el('input');code.readOnly=true;code.value=result.code;code.onclick=()=>code.select();
  info.replaceChildren('Envie o código em canal privado. Válido por 72 horas, para uso único. ',code);
  await refresh();
 }),info,btn('Atualizar solicitações',refresh),items);
 panel.ontoggle=()=>{if(panel.open)refresh().catch(e=>info.textContent=e.message)};
 root.append(panel);
}
