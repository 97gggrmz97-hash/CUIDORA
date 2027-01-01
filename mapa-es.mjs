import {authenticate} from './modules/enrollment/factor.mjs';
import {cities} from './modules/maps/municipalities.mjs';
import {indicators,mapUrl} from './modules/maps/indicators.mjs';
const key='AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug', $=id=>document.getElementById(id);
for(const city of cities)$('city').add(new Option(city,city));
let data=null,generation=0;
function render(){
 const city=$('city').value, specialty=$('specialty').value||'Todas',query=encodeURIComponent((city?city+', ':'')+'Espírito Santo, Brasil');
 $('map').src=mapUrl(city,$('layer').value);$('external').href='https://www.google.com/maps/search/?api=1&query='+query;
 $('rows').replaceChildren();
 if(!data){$('metrics').textContent='Indicadores indisponíveis sem autenticação.';return}
 const stats=indicators(data.rows,{city,specialty});
 $('metrics').textContent='Registros nos grupos exibidos: '+stats.professionals+' • Municípios com contagem exibida: '+stats.coveredMunicipalities+' de 78.';
 for(const row of stats.groups){const tr=document.createElement('tr');for(const value of [row.city,row.count]){const td=document.createElement('td');td.textContent=String(value);tr.append(td)}$('rows').append(tr)}
 if(!stats.groups.length)$('metrics').textContent='Nenhum grupo com o mínimo de cinco profissionais neste filtro. Não significa ausência de profissionais.';
}
for(const id of ['city','specialty','layer'])$(id).addEventListener('change',render);
render();
$('login').onclick=async()=>{
 const seq=++generation;data=null;render();$('login').disabled=true;$('status').textContent='Autenticando…';
 try{
  const response=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+key,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({email:$('email').value.trim(),password:$('password').value,returnSecureToken:true})});
  $('password').value='';const auth=await response.json();if(!response.ok)throw Error('Credenciais inválidas');
  const token=(await authenticate(key,auth)).idToken;
  const r=await fetch('/api/professional-enrollment',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'regional_counts'}),cache:'no-store'});
  if(!r.ok)throw Error('Acesso administrativo com segundo fator obrigatório');
  const value=await r.json();if(seq!==generation)return;data=value;
  $('specialty').replaceChildren(new Option('Todas',''));for(const x of data.specialties)$('specialty').add(new Option(x,x));
  $('status').textContent='Dados reais autorizados.';render();
 }catch(err){if(seq===generation){data=null;render();$('status').textContent=err.message}}finally{if(seq===generation)$('login').disabled=false;}
};
$('logout').onclick=()=>{generation++;data=null;$('password').value='';$('email').value='';$('login').disabled=false;$('specialty').replaceChildren(new Option('Todas',''));$('status').textContent='Sessão encerrada.';render();};
window.addEventListener('pageshow',ev=>{if(ev.persisted)$('logout').click()});
