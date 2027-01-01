// Bounded requests: never replay a mutation automatically after an uncertain outcome.
export async function clinicalRequest(url,token,body){
 let response;
 try{
  response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(70000)});
 }catch(e){throw Error(e.name==='TimeoutError'?'O servidor demorou a responder. Confira se a operação foi registrada antes de repetir. O rascunho permanece disponível quando salvo.':'Conexão indisponível. Confira a internet e tente novamente.',{cause:e});}
 let data;try{data=await response.json()}catch{throw Error('Resposta indisponível. Atualize a consulta antes de repetir qualquer gravação.');}
 if(!response.ok)throw Object.assign(Error(data.error||'Operação indisponível'),{similar:data.similar===true,status:response.status});
 return data;
}
