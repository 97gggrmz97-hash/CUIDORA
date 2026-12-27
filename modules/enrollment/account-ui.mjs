import {optional,modes} from './details.mjs';
const state={pending:'Em análise',approved:'Aprovado',rejected:'Recusado',correction:'Correção solicitada',suspended:'Suspenso',not_submitted:'Ainda não enviado'};
export const statusLabel=v=>state[v]||'Consulte a administração';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n};
function btn(text,fn){
 const b=el('button',text);b.type='button';
 b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){alert(e.message)}finally{b.disabled=false}};
 return b;
}
function field(root,title,value='',type='text',max=160){
 const l=el('label',title),i=el('input');i.type=type;i.value=value;i.maxLength=max;l.append(i);root.append(l);return i;
}
export function extraFields(root,values={},allow=false){
 const block=el('details'),inputs={},checks=[];
 block.append(el('summary','Contato e atendimento • opcional'));
 const grid=el('div');grid.className='account-grid';block.append(grid);
 for(const [k,[title,type,max]] of Object.entries(optional)){
  if(['cpf','birth'].includes(k)&&!allow)continue;
  inputs[k]=field(grid,title,values[k]||'',type,max);
 }
 for(const m of modes){
  const check=field(grid,m,m,'checkbox');check.checked=values.modes?.includes(m)||false;checks.push(check);
 }
 root.append(block);
 return ()=>({...Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.value.trim()])),modes:checks.filter(x=>x.checked).map(x=>x.value)});
}
function summary(root,p){
 const e=p.extras||{};
 for(const t of [[p.profession,p.council,p.registration,p.region,p.state].filter(Boolean).join(' · '),
 (p.locations||[]).map(x=>x.city+'/'+x.state).join(', '),(p.areas||[]).join(', '),p.specialty,
 ...Object.entries(optional).map(([k,[n]])=>e[k]?n+' — '+e[k]:''),e.modes?.join(', ')]){
  if(t)root.append(el('p',t));
 }
}
function history(root,p){
 if(!p.history?.length)return;
 const log=el('details');log.append(el('summary','Histórico de avisos'));
 for(const h of p.history)log.append(el('p',new Date(h.at).toLocaleString('pt-BR')+' · '+h.notice+(h.reason?' — '+h.reason:'')));
 const latest=p.history[0];root.append(el('strong',latest.notice+(latest.reason?' — '+latest.reason:'')),log);
}
function editor(root,p,save,allow){
 const f=el('form'),d=p.proposal||p,values={};
 f.className='account-edit';
 const grid=el('div');grid.className='account-grid';f.append(grid);
 for(const [k,title] of Object.entries({displayName:'Nome completo',profession:'Profissão',council:'Conselho',registration:'Número de registro',region:'Região ou seção',state:'UF do registro',specialty:'Qualificações (opcional)'})){
  const i=field(grid,title,d[k]);i.required=k!=='specialty';values[k]=i;
 }
 const list=(title,lines)=>{
  const l=el('label',title),t=el('textarea');t.value=lines.join('\n');t.required=true;t.rows=3;l.append(t);f.append(l);
  return ()=>t.value.split('\n').map(s=>s.trim()).filter(Boolean);
 };
 const locations=list('Locais de atendimento, um por linha. Exemplo Vitória/ES',(d.locations||[]).map(x=>x.city+'/'+x.state));
 const areas=list('Áreas de atuação, uma por linha',d.areas||[]);
 const extras=extraFields(f,d.extras,allow);
 const ok=field(f,'Confirmo as informações e solicito a revisão.','','checkbox');ok.required=true;
 const send=el('button','Enviar para análise');send.type='submit';
 const error=el('p');error.setAttribute('role','alert');
 f.append(send,btn('Cancelar edição',()=>f.remove()),error);
 f.onsubmit=async ev=>{
  ev.preventDefault();send.disabled=true;
  try{
   const profile=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v.value.trim()]));
   profile.locations=locations().map(l=>{const a=l.split('/');if(a.length!==2)throw Error('Informe cidade e UF separadas por /.');return {city:a[0],state:a[1]}});
   await save('edit',{profile:{...profile,areas:areas(),extras:extras(),acknowledged:ok.checked}});
  }catch(e){error.textContent=e.message}finally{send.disabled=false}
 };
 root.append(f);values.displayName.focus();
}
function card(root,p){
 const box=el('article');box.className='account-card';
 box.append(el('h2',p.displayName),el('p',p.email),el('strong',statusLabel(p.status)+(p.review?' · Alteração — '+statusLabel(p.review):'')));
 summary(box,p);
 if(p.proposal){const details=el('details');details.open=true;details.append(el('summary','Alterações solicitadas'));summary(details,p.proposal);box.append(details)}
 if(p.clinic)box.append(el('p','Profissional vinculado a '+p.clinic.name+' ('+p.clinic.id+')'));
 if(p.invitation)box.append(el('p','Convite para '+p.invitation.name+' ('+p.invitation.id+')'));
 history(box,p);root.append(box);return box;
}
function command(p,api,refresh){
 return async(action,params={})=>{
  await api(action,{uid:p.uid,revision:p.revision,...params});
  await refresh();
 };
}
async function jpeg(file){
 if(!file||!['image/jpeg','image/png'].includes(file.type)||file.size>5000000)throw Error('Escolha uma imagem JPG ou PNG de até 5 MB.');
 const bitmap=await createImageBitmap(file);
 const canvas=el('canvas'),scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
 canvas.width=Math.round(scale*bitmap.width);canvas.height=Math.round(scale*bitmap.height);
 const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 const image=canvas.toDataURL('image/jpeg',.78);
 if(image.length>350000)throw Error('Escolha uma imagem menor.');
 return image;
}
export function account(root,p,api,refresh,factor){
 const box=card(root,p),save=command(p,api,refresh);
 if(p.status==='suspended')return;
 box.append(btn('Editar cadastro',()=>{if(!box.querySelector('form'))editor(box,p,save,false)}));
 if(p.status==='approved'){
  box.append(el('p','Carimbo para conferência • '+p.displayName+' · '+p.council+' '+p.region+' / '+p.registration));
  if(p.invitation)box.append(btn('Aceitar vínculo',()=>save('join')),btn('Recusar convite',()=>save('decline')));
  if(p.clinic)box.append(btn('Sair da clínica',()=>confirm('Encerrar o vínculo e invalidar códigos do portal?')&&save('leave')));
 }
 box.append(factor());
 if(p.privateAllowed){
  const section=el('details');section.append(el('summary','Documentos protegidos'));
  section.append(el('p',p.hasIdentity?'CPF e nascimento salvos. Para substituí-los, preencha os dois campos.':'Informe CPF e data de nascimento para identificação profissional. Os valores não aparecem na lista administrativa.'));
  const cpf=field(section,'CPF','','text',14),birth=field(section,'Data de nascimento','','date');
  cpf.inputMode='numeric';cpf.autocomplete='off';birth.autocomplete='off';
  section.append(btn('Salvar dados protegidos',async()=>{
    if(!cpf.value||!birth.value)throw Error('Preencha os dois campos.');
    await save('identity',{identity:{cpf:cpf.value,birth:birth.value}});
    cpf.value='';birth.value='';
  }));
  section.append(el('p','Envie apenas o comprovante do conselho, em JPG ou PNG de até 5 MB. A administração pode consultá-lo para validar o registro.'));
  box.append(section);
  for(const [kind,label] of Object.entries({proof:'Comprovante do conselho'})){
   const i=field(section,label,'','file');i.accept='image/jpeg,image/png';
   section.append(btn('Salvar '+label.toLowerCase(),async()=>save('asset',{kind,image:await jpeg(i.files[0])})));
   if(p.assets?.[kind])section.append(btn('Remover '+label.toLowerCase(),()=>confirm('Remover imagem?')&&save('asset',{kind,image:null})));
  }
 }
}
export function adminPanel(root,d,api,refresh,factor,next){
 root.append(factor(),el('p',d.clinicalReady?'Plataforma clínica habilitada. A liberação individual exige segundo fator e registro profissional conferido.':'A liberação clínica geral aguarda validação de segurança.'),el('p',d.mailReady?'Envio de avisos por e-mail configurado.':'E-mail aguardando configuração do remetente. Avisos disponíveis no painel.'));
 const search=field(root,'Filtrar esta página por nome, e-mail ou situação','','search');
 const list=el('div');root.append(list);
 search.oninput=()=>{for(const c of list.children)c.hidden=!c.textContent.toLowerCase().includes(search.value.toLowerCase())};
 if(!d.applications.length)list.append(el('p','Nenhuma solicitação.'));
 for(const p of d.applications){
  const box=card(list,p),save=command(p,api,refresh);
  const reason=(name,action)=>btn(name,async()=>{
   const note=prompt(name+' — informe o motivo que o profissional verá.');
   if(note===null)return;
   if(!note.trim()||note.length>500)throw Error('Informe um motivo de até 500 caracteres.');
   await save(action,{reason:note});
  });
  if(p.assets?.proof&&d.privateAllowed)box.append(btn('Consultar comprovante',async()=>{
   const img=el('img');img.alt='Comprovante profissional';img.src=(await api('view_asset',{uid:p.uid,kind:'proof'})).image;box.append(img);
  }));
  if(p.status==='pending'||p.status==='approved'&&p.review==='pending'){
   box.append(el('p','Confira o registro no conselho antes de aprovar. A aprovação não libera atendimento clínico.'));
   if((p.proposal||p).council==='CRFA'){
    const link=el('a','Consultar registro no Conselho Federal de Fonoaudiologia');
    link.href='https://fonoaudiologia.org.br/buscar-profissionais-por-regiao/';
    link.target='_blank';link.rel='noopener noreferrer';box.append(link);
   }
   const ref=field(box,'Referência da conferência no conselho');
   box.append(btn('Aprovar cadastro',()=>{
    if(!ref.value.trim())throw Error('Registre a referência da conferência.');
    if(confirm('Aprovar os dados de '+p.displayName+'?'))return save('approve',{reference:ref.value});
   }),reason('Solicitar correção','correct'),reason('Recusar solicitação','reject'));
  }
  if(p.status==='approved'){
   box.append(reason('Suspender acesso','suspend'));
   if(p.clinic||p.invitation)box.append(reason('Remover vínculo ou convite','remove'));
   else{
    const section=el('details');section.append(el('summary','Vincular a uma clínica'));
    const id=field(section,'Código único da clínica (letras, números, hífen ou sublinhado)','','text',128),name=field(section,'Nome da clínica','','text',100);
    section.append(btn('Convidar profissional',()=>save('invite',{clinicId:id.value.trim(),name:name.value.trim()})));box.append(section);
   }
   if(d.clinicalReady)box.append(reason('Liberar atendimento após validação','enable'),reason('Desativar atendimento clínico','disable'));
  }
  if(p.status==='suspended')box.append(reason('Reativar sem acesso clínico','restore'));
 }
 if(d.next)root.append(btn('Próxima página',()=>next(d.next)));
 root.append(btn('Atualizar lista',()=>next(null)));
}
export {btn};

