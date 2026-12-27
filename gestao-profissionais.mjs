import {authenticate,enroll} from './modules/enrollment/factor.mjs';
import {account,adminPanel,btn} from './modules/enrollment/account-ui.mjs?v=35';
const key='AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug';
let second=false;
import {renderDemo} from '/demo-panel.mjs?v=44';
import {authMessage} from '/modules/enrollment/auth-messages.mjs';
const $=id=>document.getElementById(id),admin=document.body.dataset.mode==='admin',homologation=document.body.dataset.mode==='homologation';let token=null;
const message=x=>$('status').textContent=x;
function el(tag,value){const e=document.createElement(tag);if(value!=null)e.textContent=value;return e;}
async function api(action,params={}){const r=await fetch('/api/professional-enrollment',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,...params}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}

function factor(){
 const b=btn(second?'Autenticação em duas etapas ativa':'Ativar autenticação em duas etapas',async()=>{
  if(!confirm('Tenha um aplicativo autenticador disponível. Ao ativar, você precisará dele para entrar e deverá iniciar uma nova sessão.'))return;
  await enroll(key,token);
  showLogin();message('Autenticação ativada. Entre novamente.');
 });
 b.disabled=second;
 return b;
}
async function render(after=null){
 const current=token;
 const d=await api(admin?'list':'my_profile',after?{after}:{});
 if(!current||current!==token)return;
 const root=$('content');root.replaceChildren();
 if(admin){adminPanel(root,d,api,()=>render(after),factor,render);return}
 const openAccount=async()=>{
  if(token!==current)return;
  const dialog=el('dialog');dialog.className='account-dialog';root.append(dialog);
  dialog.onclose=()=>dialog.remove();
  const fill=async()=>{
   const latest=await api('my_profile');
   dialog.replaceChildren(btn('Voltar ao painel',()=>dialog.close()));
   account(dialog,latest,api,fill,factor);
  };
  try{await fill();if(dialog.isConnected)dialog.showModal()}catch(e){dialog.remove();alert(e.message)}
 };
 const standalone=()=>{
  root.replaceChildren();
  const container=el('main');root.append(container);
  container.append(btn('Sair',showLogin));account(container,d,api,()=>render(),factor);
 };
 if(d.status!=='approved'){standalone();return}
 if(homologation&&(d.clinicalEnabled||d.clinicalStatus==='mfa_required')){standalone();root.prepend(el('p','Conta com atendimento real. Use exclusivamente a área profissional oficial.'));return}
 if(!homologation&&!d.clinicalEnabled){standalone();root.prepend(el('p',d.clinicalStatus==='mfa_required'?'Ative a autenticação em duas etapas e entre novamente para acessar a clínica.':d.clinicalStatus==='account_pending'?'Seu cadastro está aprovado. Solicite à administração a liberação individual do atendimento.':'Atendimento clínico temporariamente bloqueado. Seu cadastro profissional está disponível; não insira dados de pacientes.'));return}
 try{await renderDemo(root,token,{...d,openAccount})}
 catch(e){standalone();root.prepend(el('p','Área de atendimento indisponível. Seu cadastro continua acessível.'))}
}
function showWorkspace(){if(admin){$('login').hidden=true;$('logout').hidden=false;message('Acesso autorizado.');return;}$('auth-screen').hidden=true;$('workspace-screen').hidden=false;document.body.classList.add('workspace-active');document.title='CUIDORA — Área de trabalho';message('');window.scrollTo(0,0);}
function showLogin(){token=null;$('content').replaceChildren();$('password').value='';if(admin){$('login').hidden=false;$('logout').hidden=true;message('Sessão encerrada.');return;}$('workspace-screen').hidden=true;$('auth-screen').hidden=false;document.body.classList.remove('workspace-active');document.title='CUIDORA — Área profissional';message('');window.scrollTo(0,0);$('email').focus();}
$('login').onsubmit=async e=>{e.preventDefault();const submit=$('login').querySelector('button[type="submit"],button:not([type])');if(submit)submit.disabled=true;try{const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:$('email').value.trim(),password:$('password').value,returnSecureToken:true}),cache:'no-store'});const d=await r.json();$('password').value='';if(!r.ok)throw Error(authMessage(d.error?.message,'signInWithPassword'));second=Boolean(d.mfaPendingCredential);token=(await authenticate(key,d)).idToken;await render();if(token)showWorkspace();}catch(e){token=null;$('content').replaceChildren();message(e.message);}finally{if(submit)submit.disabled=false;}};
$('logout').onclick=showLogin;
window.addEventListener('pageshow',e=>{if(e.persisted)showLogin();});
$('show-password').onchange=()=>{$('password').type=$('show-password').checked?'text':'password';};
$('reset-password').onclick=async()=>{if(!$('email').reportValidity())return;const b=$('reset-password');b.disabled=true;try{const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestType:'PASSWORD_RESET',email:$('email').value.trim()}),cache:'no-store'});const d=await r.json();if(!r.ok&&!['EMAIL_NOT_FOUND','INVALID_LOGIN_CREDENTIALS'].includes(d.error?.message))throw Error(authMessage(d.error?.message,'sendOobCode'));$('password').value='';message('Se houver uma conta elegível, você receberá um link de recuperação por e-mail. Confira também o spam. Depois, volte aqui e entre com a nova senha.');}catch(e){message(e.message)}finally{b.disabled=false;}};



