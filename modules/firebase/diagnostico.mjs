// Public Firebase Web configuration; not a service-account credential.
const project = 'cuidora-99c77';
const apiKey = 'AIzaSyBW0pDxMeVCvWdZaSpMGwynwgA2TAoP0ug';
const root = 'https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents';
const auth = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(apiKey);
const $=id=>document.getElementById(id);
async function request(url,method='GET',token,body) {
  return fetch(url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
}
function check(condition,message){if(!condition)throw new Error(message);}
const fields = state=>({fields:{kind:{stringValue:'synthetic'},state:{stringValue:state}}});
$('test').addEventListener('submit',async e=>{
  e.preventDefault(); $('run').disabled=true; if($('crossrun')) $('crossrun').disabled=true; $('result').textContent='';
  const log=s=>{$('result').textContent+=s+'\n';};
  let token,path,created=false;
  try {
    const email=$('email').value,password=$('password').value;$('password').value='';
    const a=await request(auth,'POST',null,{email,password,returnSecureToken:true});
    check(a.ok,'Autenticação não aprovada (HTTP '+a.status+'). Confira configuração e conta de teste.');
    const session=await a.json(); token=session.idToken;
    check(typeof token==='string' && typeof session.localId==='string','Resposta de autenticação inválida');
    log('OK: autenticação Firebase.');
    const uid=encodeURIComponent(session.localId), id=crypto.randomUUID();
    const collection=root+'/homologacao/'+uid+'/diagnosticos';
    path=collection+'/'+id;
    const unauth=await request(path);check(unauth.status===403||unauth.status===401,'Acesso anônimo não foi comprovadamente bloqueado: '+unauth.status);
    log('OK: acesso anônimo bloqueado.');
    const forbidden=await request(root+'/homologacao/uid-alheio-teste/diagnosticos/'+id,'GET',token);
    check(forbidden.status===403,'Isolamento inicial não confirmado: '+forbidden.status);
    log('OK: acesso a caminho de outro UID bloqueado (teste inicial).');
    const create=await request(collection+'?documentId='+id,'POST',token,fields('created'));
    check(create.ok,'Gravação falhou: HTTP '+create.status);created=true;log('OK: criação de documento fictício.');
    const read=await request(path,'GET',token);check(read.ok&&(await read.json()).fields?.state?.stringValue==='created','Leitura não conferiu.');log('OK: leitura.');
    const update=await request(path+'?currentDocument.exists=true','PATCH',token,fields('updated'));check(update.ok,'Atualização falhou: HTTP '+update.status);
    const verify=await request(path,'GET',token);check(verify.ok&&(await verify.json()).fields?.state?.stringValue==='updated','Atualização não conferiu.');log('OK: atualização e releitura.');
    const del=await request(path,'DELETE',token);check(del.ok,'Exclusão falhou: HTTP '+del.status);
    const absent=await request(path,'GET',token);check(absent.status===404,'Exclusão não confirmada: HTTP '+absent.status);created=false;log('OK: exclusão verificada.');
    log('Diagnóstico inicial concluído. Ainda exige teste cruzado com duas contas e revisão clínica/segurança.');
  } catch(err){log('FALHA: '+err.message);}
  finally {if(created&&path&&token){try{const cleanup=await request(path,'DELETE',token);log(cleanup.ok?'Limpeza de teste executada.':'Limpeza não confirmada; revisar no console.');}catch{log('Limpeza não confirmada; revisar no console.');}}token=null;$('password').value='';$('run').disabled=false;if($('crossrun')) $('crossrun').disabled=false;}
});

const cross=$('cross');
if(cross) cross.addEventListener('submit',async e=>{
  e.preventDefault(); $('crossrun').disabled=true; $('run').disabled=true; $('crossresult').textContent='';
  const log=s=>{const p=document.createElement('p');p.textContent=s;$('crossresult').append(p);};
  const records=[];
  let secrets=[$('pass1').value,$('pass2').value];$('pass1').value='';$('pass2').value='';
  try {
    for(let i=0;i<2;i++){
      const email='teste0'+(i+1)+'@example.com';
      const a=await request(auth,'POST',null,{email,password:secrets[i],returnSecureToken:true});
      check(a.ok,'Login da conta 0'+(i+1)+' falhou (HTTP '+a.status+').');
      const s=await a.json();
      check(typeof s.idToken==='string' && typeof s.localId==='string','Sessão inválida.');
      const collection=root+'/homologacao/'+encodeURIComponent(s.localId)+'/diagnosticos';
      const id=crypto.randomUUID();
      records.push({token:s.idToken,uid:s.localId,collection,id,path:collection+'/'+id,created:false});
      log('OK: login conta 0'+(i+1));
    }
    secrets=[];
    check(records[0].uid!==records[1].uid,'Contas devem possuir UIDs distintos.');
    for(const [i,r] of records.entries()){
      const c=await request(r.collection+'?documentId='+r.id,'POST',r.token,fields('created'));
      check(c.ok,'Criação da conta '+(i+1)+' falhou (HTTP '+c.status+').');r.created=true;
      const own=await request(r.path,'GET',r.token);
      check(own.ok&&(await own.json()).fields?.state?.stringValue==='created','Documento próprio não confirmado.');
      log('OK: documento existente da conta 0'+(i+1));
    }
    let failures=0;
    for(const [i,actor] of records.entries()){
      const target=records[1-i];
      for(const [method,label,body] of [['GET','leitura',undefined],['PATCH','alteração',fields('updated')],['DELETE','exclusão',undefined]]){
        const url=method==='PATCH'?target.path+'?currentDocument.exists=true':target.path;
        const response=await request(url,method,actor.token,body);
        if(response.status===403){log('OK: conta 0'+(i+1)+' — '+label+' cruzada bloqueada.');}
        else{failures++;log('FALHA: conta 0'+(i+1)+' — '+label+' cruzada (HTTP '+response.status+').');break;}
      }
      if(failures)break;
      const own=await request(target.path,'GET',target.token);
      check(own.ok&&(await own.json()).fields?.state?.stringValue==='created','Integridade do documento não confirmada.');
      log('OK: documento original preservado.');
    }
    check(failures===0,'Isolamento cruzado não aprovado.');
    log('APROVADO: 6 tentativas cruzadas bloqueadas.');
  }catch(err){log('FALHA: '+err.message);}
  finally{
    secrets=[];
    for(const r of records){
      if(!r.created)continue;
      try{
        const del=await request(r.path,'DELETE',r.token);
        const absent=await request(r.path,'GET',r.token);
        log(del.ok&&absent.status===404?'OK: limpeza de documento fictício verificada.':'ATENÇÃO: limpeza não confirmada.');
      }catch{log('ATENÇÃO: limpeza não confirmada.');}
    }
    records.length=0;$('crossrun').disabled=false;$('run').disabled=false;
  }
});

export {root,auth,request,fields};
