import {registrationForm} from './registry-ui.mjs?v=42';
import {authenticate} from './modules/enrollment/factor.mjs';
import {authMessage} from './modules/enrollment/auth-messages.mjs';
const key='AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug';
const $=id=>document.getElementById(id);
let token=null;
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
 token=null;$('reg-password').value='';$('reg-code').value='';$('reg-body').replaceChildren();$('reg-list').replaceChildren();
 $('reg-auth').hidden=false;$('reg-session').hidden=true;msg('');
}
async function requests(){
 const d=await call('my_requests');$('reg-list').replaceChildren();
 for(const item of d.requests){
  const p=document.createElement('p');p.textContent=new Date(item.at).toLocaleDateString('pt-BR')+' • '+({linked:'Vínculo confirmado',pending:'Em conferência',cancelled:'Solicitação ou vínculo encerrado',inactive:'Vínculo inativo'})[item.status];
  $('reg-list').append(p);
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
  token=account.idToken;await requests();$('reg-auth').hidden=true;$('reg-session').hidden=false;msg('');
 }catch(e){token=null;msg(e.message)}finally{$('reg-password').value='';$('reg-auth').inert=false}
};
$('reg-recover').onclick=async()=>{
 if(!$('reg-email').reportValidity())return;
 try{await auth('sendOobCode',{requestType:'PASSWORD_RESET',email:$('reg-email').value.trim()})}catch{}
 msg('Se a conta for elegível, confira as instruções de recuperação no e-mail.');
};
$('reg-out').onclick=exit;$('reg-start').onclick=start;
$('reg-update').onclick=()=>requests().catch(e=>msg(e.message));
window.addEventListener('pagehide',exit);
call('portal_status').then(d=>{
 if(d.enabled){$('reg-auth').hidden=false;msg('Use o e-mail informado à profissional. Para menores, o representante legal deve fazer a solicitação.')}
 else msg('Pré-cadastro clínico ainda indisponível. Não informe dados reais na demonstração.');
}).catch(()=>msg('Cadastro temporariamente indisponível.'));
