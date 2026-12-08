import {root,auth,request,fields} from './diagnostico.mjs';
import {seal,unseal} from './backup-crypto.mjs';
const $=id=>document.getElementById(id);
let previousUrl;
const form=$('backup-form');
function assert(ok,msg){if(!ok)throw Error(msg);}
function log(msg){const p=document.createElement('p');p.textContent=msg;$('backup-result').append(p);}
async function login(password){
 const r=await request(auth,'POST',null,{email:'teste01@example.com',password,returnSecureToken:true});
 assert(r.ok,'Login de teste não aprovado (HTTP '+r.status+').');
 const s=await r.json();assert(typeof s.idToken==='string'&&typeof s.localId==='string','Sessão inválida.');return s;
}
function sameFields(a,b){return a?.kind?.stringValue===b?.kind?.stringValue&&a?.state?.stringValue===b?.state?.stringValue&&Object.keys(a??{}).length===2;}
async function cleanup(doc,token){
 const d=await request(doc,'DELETE',token),r=await request(doc,'GET',token);
 return d.ok&&r.status===404;
}
form.addEventListener('submit',async e=>{
 e.preventDefault();const mode=e.submitter?.value;
 $('backup-result').replaceChildren();
 for(const b of form.querySelectorAll('button'))b.disabled=true;
 $('run').disabled=true;if($('crossrun'))$('crossrun').disabled=true;
 let password=$('backup-password').value,pass=$('backup-phrase').value,session,doc;
 $('backup-password').value='';$('backup-phrase').value='';
 try{
  assert(pass.length>=16,'Use uma frase exclusiva de backup com no mínimo 16 caracteres.');
  let payload;
  if(mode==='restore'){
   const file=$('backup-file').files[0];assert(file&&file.size<=20000,'Selecione o arquivo de backup criptografado (até 20 KB).');
   payload=await unseal(JSON.parse(await file.text()),pass);
   log('OK: arquivo autenticado e descriptografado.');
  }
  session=await login(password);password='';
  log('OK: autenticação Firebase.');
  const collection=root+'/homologacao/'+encodeURIComponent(session.localId)+'/diagnosticos';
  if(mode==='backup'){
   const id='backup-'+crypto.randomUUID(),path=collection+'/'+id;
   const c=await request(collection+'?documentId='+id,'POST',session.idToken,fields('created'));
   assert(c.ok,'Criação da origem falhou (HTTP '+c.status+').');doc=path;
   const r=await request(path,'GET',session.idToken);assert(r.ok,'Leitura da origem falhou.');
   const data=await r.json();assert(sameFields(data.fields,fields('created').fields),'Origem inválida.');
   log('OK: registro fictício lido do Firestore.');
   payload={version:1,project:'cuidora-99c77',scope:'synthetic-only',uid:session.localId,source:id,fields:data.fields};
   const envelope=await seal(payload,pass),restored=await unseal(envelope,pass);
   assert(sameFields(restored.fields,payload.fields)&&restored.uid===payload.uid&&restored.source===payload.source,'Conferência da criptografia falhou.');
   let bad=false;try{await unseal(envelope,pass+'!');}catch{bad=true;}assert(bad,'Chave incorreta não bloqueada.');
   const tampered={...envelope,ciphertext:(envelope.ciphertext[0]==='A'?'B':'A')+envelope.ciphertext.slice(1)};
   bad=false;try{await unseal(tampered,pass);}catch{bad=true;}assert(bad,'Adulteração não bloqueada.');
   log('OK: AES-256-GCM; senha incorreta e adulteração rejeitadas.');
   if(previousUrl)URL.revokeObjectURL(previousUrl);
   previousUrl=URL.createObjectURL(new Blob([JSON.stringify(envelope)],{type:'application/json'}));
   const a=$('backup-download');a.href=previousUrl;a.download='cuidora-backup-'+id+'.json';a.hidden=false;
   log('OK: arquivo criptografado gerado. Baixe-o antes de restaurar.');
  }else if(mode==='restore'){
   assert(payload.uid===session.localId,'O arquivo pertence a outra conta.');
   const original=await request(collection+'/'+encodeURIComponent(payload.source),'GET',session.idToken);
   assert(original.status===404,'Origem ainda existe ou não foi possível verificar sua ausência.');
   const id='restore-'+crypto.randomUUID(),path=collection+'/'+id;
   const c=await request(collection+'?documentId='+id,'POST',session.idToken,{fields:payload.fields});
   assert(c.ok,'Restauração falhou (HTTP '+c.status+').');doc=path;
   const r=await request(path,'GET',session.idToken);assert(r.ok&&sameFields((await r.json()).fields,payload.fields),'Conteúdo restaurado diverge.');
   log('OK: restauração em novo documento e conferência de integridade.');
  }else throw Error('Operação inválida.');
 }catch(err){log('FALHA: '+err.message);}
 finally{
  password='';pass='';
  if(doc&&session){try{log(await cleanup(doc,session.idToken)?'OK: documento fictício removido e ausência confirmada.':'ATENÇÃO: limpeza não confirmada.');}catch{log('ATENÇÃO: limpeza não confirmada.');}}
  session=null;for(const b of form.querySelectorAll('button'))b.disabled=false;$('run').disabled=false;if($('crossrun'))$('crossrun').disabled=false;
 }
});
