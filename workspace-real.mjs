import {noticeSettingsPanel} from '/notice-settings-panel.mjs';
import {clinicalRequest} from './clinical-request.mjs';
import {agendaPanel} from '/agenda-panel.mjs?v=2';
import {receptionGrants} from '/reception-panel.mjs';
import {realFinancePanel} from '/real-finance-panel.mjs';
import {realBookingPanel} from '/real-booking-panel.mjs?v=1';
import {renderPatientPanel} from '/patient-panel.mjs?v=44';
import {addDays} from '/modules/enrollment/agenda.mjs';
export async function renderWorkspace(root,token,profile={}){
 if(profile.clinicalEnabled!==true)throw Error('Atendimento clínico não autorizado.');
 const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x;};
 const shell=el('section',null,'work-shell'),nav=el('nav',null,'work-nav'),main=el('div',null,'work-main'),status=el('p',null,'work-status');status.setAttribute('role','status');
 const toggle=el('button','☰ Menu','secondary work-toggle');toggle.type='button';toggle.setAttribute('aria-expanded','false');toggle.onclick=()=>{const open=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));};
 shell.append(toggle,nav,main);root.append(shell);
 let activeAutosave=null,current='',patientOpen=false,view='Início',data,busy=false;
 const menus=['Início','Agenda','Pacientes','Portal do paciente','Recepção','Financeiro','Indicadores','Auditoria'];
 const navPaths={"Início":"M3 10l9-7 9 7v10H3z M9 20v-7h6v7","Agenda":"M4 6h16v15H4z M4 10h16 M8 3v6 M16 3v6","Pacientes":"M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M14 7a4 4 0 1 1-8 0a4 4 0 1 1 8 0 M17 4a4 4 0 0 1 0 8 M20 21v-2a4 4 0 0 0-3-4","Financeiro":"M3 5h18v14H3z M3 9h18 M16 15h2","Indicadores":"M3 3v18h18 M7 16v-5 M12 16V7 M17 16v-9","Configurações":"M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4"};
 Object.assign(navPaths,{'Voltar':'M19 12H5 M12 19l-7-7 7-7','Suporte':'M3 12a9 9 0 0 1 18 0v5a3 3 0 0 1-3 3h-4 M3 12v4h4v-5H3 M21 12v4h-4v-5h4','Sair':'M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5'});
 function navIcon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','nav-icon');svg.setAttribute('aria-hidden','true');const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',navPaths[name]||'M4 4h16v16H4z');svg.append(p);return svg;}
 const api=(action,params={})=>clinicalRequest('/api/patient-records',token,{action,...params});
 const setBusy=value=>{busy=value;nav.setAttribute('aria-busy',String(value));for(const b of nav.querySelectorAll('button.work-link,button.work-active'))b.disabled=value;};
 const button=(text,fn,cls)=>{const b=el('button',text,cls);b.type='button';b.onclick=async()=>{if(busy)return;setBusy(true);b.disabled=true;try{status.textContent='Processando…';await fn();status.textContent='Concluído.';}catch(e){status.textContent=e.message;}finally{setBusy(false);b.disabled=false;}};return b;};
 const card=(title)=>{const c=el('section',null,'work-card');c.append(el('h3',title));return c;};
 const go=async(v,t)=>{if(activeAutosave){await activeAutosave.flush();activeAutosave.close();activeAutosave=null;}patientOpen=v==='Pacientes'&&Boolean(t&&current);view=v;nav.classList.remove('open');toggle.setAttribute('aria-expanded','false');await refresh();};
 const localDate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function metric(parent,label,value){const c=card(label);c.append(el('strong',String(value),'work-number'));parent.append(c);}
 async function indicators(parent,home=false){
  const day=localDate(),from=home?day:day.slice(0,7)+'-01',to=home?day:addDays(new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7),1)).toISOString().slice(0,10),-1);
  let rows;try{rows=(await api('agenda_list',{from,to})).appointments;}catch{parent.append(el('p','Indicadores da agenda temporariamente indisponíveis.','work-status'));return}
  const c=card(home?'Agenda de hoje':'Atendimentos no mês'),metrics=el('div',null,'work-metrics');c.append(el('p',from.split('-').reverse().join('/')+(home?'':' a '+to.split('-').reverse().join('/')),'muted'),metrics);
  metric(metrics,'Agendados e confirmados',rows.filter(a=>['scheduled','confirmed'].includes(a.status)).length);
  metric(metrics,'Realizados',rows.filter(a=>a.status==='completed').length);
  metric(metrics,'Faltas',rows.filter(a=>a.status==='no_show').length);
  if(!home)metric(metrics,'Cancelados',rows.filter(a=>a.status==='cancelled').length);
  c.append(el('p','Contagens obtidas da agenda da sua clínica; registros vinculados à conta autenticada.','muted'));parent.append(c);
 }
 async function refresh(){
  const d=await api('list');data={patients:d.patients.map(p=>({...p,displayName:p.name})),next:d.next};
  const brand=el('div',null,'workspace-brand');brand.append(el('strong','CUIDORA'),el('span','ÁREA DE TRABALHO'));nav.replaceChildren(brand);for(const v of menus){const b=button(v,()=>go(v),view===v?'work-active':'work-link');b.replaceChildren(navIcon(v),el('span',v));b.setAttribute('aria-current',view===v?'page':'false');b.disabled=busy;nav.append(b);}
  const footer=el('div',null,'work-nav-footer');
  const support=el('a',null,'work-link work-support');support.href='https://wa.me/5527996542382?text='+encodeURIComponent('Olá! Preciso de suporte técnico da CUIDORA.');support.target='_blank';support.rel='noopener noreferrer';support.replaceChildren(navIcon('Suporte'),el('span','Suporte'));support.setAttribute('aria-label','Suporte técnico pelo WhatsApp');if(profile.openAccount){
 const me=button('Meu cadastro',profile.openAccount,'work-link');
 footer.append(me);
}
footer.append(support);
  const exit=el('button',null,'work-link work-exit');exit.type='button';exit.replaceChildren(navIcon('Sair'),el('span','Sair'));exit.onclick=async()=>{if(busy){status.textContent='Aguarde a conclusão da operação antes de sair.';return;}if(activeAutosave){try{await activeAutosave.flush();activeAutosave.close()}catch(err){status.textContent=err.message;return}}document.getElementById('logout').click();};footer.append(exit);nav.append(footer);
  main.replaceChildren(el('p','PRONTUÁRIO DEFINITIVO • acesso autorizado','work-notice'),status);const heading=el('div',null,'work-module-heading');heading.append(el('h2',view==='Início'?'Área de trabalho':view));if(view!=='Início'){const back=button('Voltar',()=>go('Início'),'secondary work-return');back.replaceChildren(navIcon('Voltar'),el('span','Voltar'));back.setAttribute('aria-label','Voltar à área de trabalho inicial');back.title='Voltar à área de trabalho';heading.append(back);}main.append(heading);
 if(view==='Início'&&profile.openAccount&&profile.history?.length){
  const note=el('div',null,'work-notice');
  note.append(el('strong',profile.history[0].notice+' '),button('Ver avisos do cadastro',profile.openAccount,'secondary'));
  main.append(note);
 }
 if(view==='Início'){noticeSettingsPanel({root:main,api});const c=card('Acesso rápido');c.append(button('Abrir agenda',()=>go('Agenda')),button('Pacientes e prontuários',()=>go('Pacientes'),'secondary'),button('Agendamentos online',()=>go('Portal do paciente'),'secondary'));main.append(c);await indicators(main,true);return;}
 if(view==='Indicadores'){await indicators(main);return;}
 if(view==='Auditoria'){
  const c=card('Atividade do seu prontuário e cadastro'),rows=el('div'),more=el('div');c.append(el('p','Eventos da clínica atual, sem conteúdo de prontuário.','muted'),rows,more);main.append(c);
  async function load(after){const d=await api('audit_page',after?{after}:{});for(const x of d.events){rows.append(el('p',new Date(x.at).toLocaleString('pt-BR')+' • '+x.action.replaceAll('_',' ')));}if(!rows.childElementCount)rows.append(el('p','Nenhum evento neste recorte.'));more.replaceChildren();if(d.next)more.append(button('Carregar eventos anteriores',()=>load(d.next),'secondary'));}
  await load();return;
 }
 const getPatients=()=>{let next=data.next,patients=[...data.patients];return {patients,loadPatients:async()=>{if(next){const p=await api('list',{after:next});patients.push(...p.patients);next=p.next;}return patients;}}};
 const openPatient=async id=>{current=id;await go('Pacientes','Dados')};
 if(view==='Recepção'){await receptionGrants({root:main,api});return;}
 if(view==='Financeiro'){await realFinancePanel({root:main,api,owner:true,...getPatients()});return;}
 if(view==='Portal do paciente'){await realBookingPanel({root:main,api,owner:true,openPatient,...getPatients()});return;}
 if(view==='Agenda'){await agendaPanel({root:main,api,patients:data.patients,openOnline:()=>go('Portal do paciente'),openPatient});return;}
 if(view==='Pacientes'){await renderPatientPanel(main.appendChild(el('div')),token,patientOpen?current:null,handle=>{activeAutosave=handle});return;}
 }
 try{await refresh()}catch(err){shell.remove();throw err}
}
