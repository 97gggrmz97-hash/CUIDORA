import {documentsPanel} from './clinical-documents-panel.mjs';
import {realFinancePanel} from './real-finance-panel.mjs';
import {realBookingPanel} from './real-booking-panel.mjs?v=1';
import {registrationForm} from './registry-ui.mjs?v=42';
import {receptionPanel} from './reception-panel.mjs';
import {authenticate,enroll} from './modules/enrollment/factor.mjs';
import {authMessage} from './modules/enrollment/auth-messages.mjs';
const key='AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug';
const $=id=>document.getElementById(id);
let token=null,session=0;
async function call(action,params={}){
 const r=await fetch('/api/patient-records',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({action,...params}),cache:'no-store'});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Cadastro indisponível.');return data;
}
async function auth(action,values){
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:'+action+'?key='+key,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values),cache:'no-store'});
 const data=await r.json();if(!r.ok)throw Error(authMessage(data.error?.message,action));
 return action==='signInWithPassword'?authenticate(key,data):data;
}
const msg=text=>$('reg-message').textContent=text;
function exit(){
 session++;token=null;$('reg-reception').replaceChildren();$('reg-booking').replaceChildren();$('reg-password').value='';$('reg-code').value='';$('reg-body').replaceChildren();$('reg-list').replaceChildren();
 $('reg-auth').hidden=false;$('reg-session').hidden=true;msg('');
}
async function requests(){
 const seq=session,d=await call('my_requests');if(seq!==session)return;
 $('reg-list').replaceChildren();$('reg-booking').replaceChildren();
 for(const item of d.requests){
  const row=document.createElement('section');row.className='draft';
  const p=document.createElement('p');p.textContent=[item.patientName,item.professionalName,new Date(item.at).toLocaleDateString('pt-BR'),({linked:'Vínculo confirmado',pending:'Em conferência',cancelled:'Solicitação ou vínculo encerrado',inactive:'Vínculo inativo'})[item.status]].filter(Boolean).join(' • ');
  row.append(p);
  if(item.status==='linked'&&item.id){
   const b=document.createElement('button');b.type='button';b.textContent='Meus agendamentos';b.className='secondary';
   b.onclick=async()=>{
    b.disabled=true;
    try{
     const access=await call('real_booking_access',{requestId:item.id});
     if(seq!==session||!b.isConnected)return;
     const panel=$('reg-booking');panel.replaceChildren();
     const heading=document.createElement('h2');heading.textContent=access.patientName+' • '+access.professionalName;panel.append(heading);
     const linkedApi=(action,body)=>{if(seq!==session)throw Error('Sessão encerrada.');return call(action,{...body,requestId:item.id})};
     await realBookingPanel({root:panel,api:linkedApi});
     await documentsPanel({root:panel,api:linkedApi});
     if(access.financialAuthorized)await realFinancePanel({root:panel,api:linkedApi});
    }catch(err){if(seq===session)msg(err.message)}finally{b.disabled=false}
   };row.append(b);
  }
  $('reg-list').append(row);
 }
 if(!d.requests.length)$('reg-list').textContent='Nenhuma solicitação enviada.';
}

function start(){
 $('reg-body').replaceChildren();
 registrationForm($('reg-body'),{portal:true,submit:async payload=>{
  const code=$('reg-code').value.trim();if(!code)throw Error('Informe o código do convite.');
  await call('submit_intake',{...payload,code});
  $('reg-code').value='';$('reg-body').replaceChildren();msg('Solicitação enviada. Aguarde a conferência pela profissional.');await requests();
 }});
}
$('reg-auth').onsubmit=async ev=>{
 ev.preventDefault();const action=ev.submitter?.value||'login';
 const email=$('reg-email').value.trim(),password=$('reg-password').value;
 $('reg-auth').inert=true;
 try{
  if(action==='create'&&password.length<12)throw Error('Use ao menos 12 caracteres para criar sua senha.');
  const account=await auth(action==='create'?'signUp':'signInWithPassword',{email,password,returnSecureToken:true});
  const user=(await auth('lookup',{idToken:account.idToken})).users?.[0];
  if(!user?.emailVerified){
   if(action==='create'||action==='resend')await auth('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:account.idToken});
   msg('Confirme seu e-mail e entre novamente. Confira também a pasta de spam.');return;
  }
  session++;token=account.idToken;await requests();$('reg-auth').hidden=true;$('reg-session').hidden=false;msg('');
 }catch(e){token=null;msg(e.message)}finally{$('reg-password').value='';$('reg-auth').inert=false}
};
$('reg-recover').onclick=async()=>{
 if(!$('reg-email').reportValidity())return;
 try{await auth('sendOobCode',{requestType:'PASSWORD_RESET',email:$('reg-email').value.trim()})}catch{}
 msg('Se a conta for elegível, confira as instruções de recuperação no e-mail.');
};
$('reg-mfa').onclick=async()=>{try{await enroll(key,token);exit();msg('Segundo fator ativado. Entre novamente com o código do autenticador.')}catch(err){msg(err.message)}};
$('reg-desk').onclick=async()=>{try{await receptionPanel({root:$('reg-reception'),api:call});}catch(err){msg(err.message)}};
$('reg-out').onclick=exit;$('reg-start').onclick=start;
$('reg-update').onclick=()=>requests().catch(e=>msg(e.message));
window.addEventListener('pagehide',exit);
call('portal_status').then(d=>{
 if(d.enabled){$('reg-auth').hidden=false;msg('Use o e-mail informado à profissional. Para menores, o representante legal deve fazer a solicitação.')}
 else msg('Pré-cadastro clínico ainda indisponível. Aguarde a liberação para informar dados reais.');
}).catch(()=>msg('Cadastro temporariamente indisponível.'));

