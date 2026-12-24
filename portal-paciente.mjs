import {portalPanel} from '/portal-booking-panel.mjs?v=1';
const $=id=>document.getElementById(id);let token=null;
async function api(action,body={}){const r=await fetch('/api/patient-portal',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,...body}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
function exit(){token=null;$('portal').replaceChildren();$('access').hidden=false;$('exit').hidden=true;$('credential').value='';$('status').textContent='Acesso encerrado.';}
$('exit').onclick=exit;
$('access').onsubmit=async e=>{e.preventDefault();const b=$('access').querySelector('button');b.disabled=true;try{token=$('credential').value.trim();$('credential').value='';const d=await api('portal_info');await portalPanel({root:$('portal'),api,role:d.role});$('access').hidden=true;$('exit').hidden=false;$('status').textContent='Acesso fictício autorizado.';}catch(e){exit();$('status').textContent=e.message;}finally{b.disabled=false;}};
window.addEventListener('pageshow',e=>{if(e.persisted)exit();});
