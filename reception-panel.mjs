import {agendaPanel} from '/agenda-panel.mjs?v=3';
import {realBookingPanel} from '/real-booking-panel.mjs?v=2';
const e=(tag,t,cls)=>{const x=document.createElement(tag);if(t!=null)x.textContent=t;if(cls)x.className=cls;return x};
function button(t,fn,msg){const b=e('button',t,'secondary');b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(err){msg.textContent=err.message}finally{b.disabled=false}};return b}
export async function receptionGrants({root,api}){
 const c=e('section',null,'work-card'),status=e('p'),rows=e('div'),email=e('input'),days=e('input');email.type='email';email.placeholder='E-mail verificado da recepcionista';days.type='number';days.value=90;days.min=1;days.max=365;
 c.append(e('h2','Acessos da recepção'),e('p','Conta independente com e-mail verificado e segundo fator ativo. Permissão somente de agenda.'),email,days,button('Autorizar acesso',async()=>{
  if(!email.reportValidity()||!days.reportValidity()||!confirm('Autorizar esta conta a gerenciar a agenda?'))return;
  await api('reception_grant',{email:email.value,days:Number(days.value),confirmed:true});email.value='';await list();
 },status),status,rows);root.append(c);
 async function list(){rows.replaceChildren();for(const g of (await api('reception_grants')).grants){const a=e('article',null,'draft');a.append(e('p',g.email+' • '+(g.active?'Até '+g.expiresAt.slice(0,10):'Revogado')));if(g.active)a.append(button('Revogar',async()=>{await api('reception_revoke',{uid:g.uid});await list()},status));rows.append(a)}}
 try{await list()}catch(err){status.textContent=err.message}
}
export async function receptionPanel({root,api}){
 const {grants}=await api('reception_access');const status=e('p'),body=e('div'),chooser=e('select');root.replaceChildren(e('h2','Recepção'),status);
 if(!grants.length){status.textContent='Nenhum acesso autorizado. Solicite à profissional.';return}
 for(const g of grants){const o=e('option',g.professionalName);o.value=g.ownerUid;chooser.append(o)}
 root.append(chooser,button('Agenda',()=>open(false),status),button('Agendamentos online',()=>open(true),status),body);
 async function open(portal){const professionalUid=chooser.value,desk=(action,params={})=>api(action,{...params,professionalUid});body.replaceChildren();
 const first=await desk('reception_patients');let patients=first.patients,next=first.next;
 // Avoid selecting a patient from a partial list accidentally.
 for(let i=0;next&&i<20;i++){const page=await desk('reception_patients',{after:next});patients.push(...page.patients);next=page.next;}
 if(next)status.textContent='Lista limitada aos primeiros 2.100 pacientes. Consulte a profissional para os demais.';
 if(portal)await realBookingPanel({root:body,api:(a,p)=>desk(a.replace('real_portal_','reception_portal_'),p),owner:true,reception:true,patients});
 else await agendaPanel({root:body,api:(a,p)=>desk('reception_'+a,p),patients,openPatient:null,openOnline:()=>open(true)});
 }
 chooser.onchange=()=>open(false).catch(err=>status.textContent=err.message);await open(false);
}
