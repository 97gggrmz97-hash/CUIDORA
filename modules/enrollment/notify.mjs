import {createHash} from 'node:crypto';
const messages={
 submit:'Recebemos sua solicitação de cadastro.',approve:'Seu cadastro foi aprovado.',correct:'Há uma solicitação de correção.',reject:'Sua solicitação foi recusada.',
 edit:'Recebemos suas alterações.',suspend:'O acesso foi suspenso.',restore:'Seu acesso foi reativado.',
 invite:'Há um convite de clínica aguardando sua decisão.',join:'Seu vínculo foi confirmado.',decline:'O convite foi recusado.',leave:'O vínculo foi encerrado.',remove:'Um vínculo ou convite foi removido.',
 enable:'A situação do seu acesso clínico mudou.',disable:'A situação do seu acesso clínico mudou.'
};
export const ready=()=>Boolean(process.env.RESEND_API_KEY&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(process.env.CUIDORA_EMAIL_FROM||''));
const collection='professionalMailOutbox';
const digest=value=>createHash('sha256').update(value).digest('hex');
export function enqueue(tx,db,uid,email,action,revision,at){
 if(!Object.hasOwn(messages,action))return null;
 const ref=db.doc(collection+'/'+digest(JSON.stringify([uid,revision,action,at])));
 tx.create(ref,{uid,recipient:digest(email),action,at,attempts:0,due:at,status:'pending'});
 return ref;
}
export async function deliver({db,auth},ref,send=fetch,now=Date.now()){
 if(!ready()||!ref)return;
 const job=await db.runTransaction(async tx=>{
  const doc=await tx.get(ref);if(!doc.exists)return;
  const j=doc.data();
  if(j.status!=='pending'||!(Date.parse(j.due)<=now)||!Object.hasOwn(messages,j.action))return;
  if(j.attempts>=6||now-Date.parse(j.at)>7*86400000||(j.firstAttempt&&now-Date.parse(j.firstAttempt)>=23*3600000)){tx.update(ref,{status:'expired',due:null});return}
  tx.update(ref,{firstAttempt:j.firstAttempt||new Date(now).toISOString(),attempts:j.attempts+1,due:new Date(now+Math.min(3600000,120000*2**j.attempts)).toISOString()});
  return j;
 });
 if(!job)return;
 try{
  const u=await auth.getUser(job.uid);
  if(!u.emailVerified||!u.email||digest(u.email)!==job.recipient||u.disabled){
   await ref.update({status:'cancelled',due:null});return;
  }
  const r=await send('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),
   headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'cuidora-'+ref.id},
   body:JSON.stringify({from:process.env.CUIDORA_EMAIL_FROM,to:[u.email],subject:'CUIDORA | Atualização do cadastro profissional',
   text:messages[job.action]+'\n\nConsulte Meu cadastro no painel profissional.\nhttps://cuidora.vercel.app/painel-profissional.html\n\nNão responda com documentos ou senhas.'})});
  if(r.ok&&(await r.json()).id)await ref.update({status:'accepted',due:null,acceptedAt:new Date().toISOString()});
  else if(r.status===429)await ref.update({firstAttempt:null});
 }catch{/* Retain the retry time. Never log recipients, keys or mail bodies. */}
}
export async function drain(deps,batch=15){
 if(!ready())return;
 const now=new Date().toISOString();
 const jobs=await deps.db.collection(collection).where('due','<=',now).orderBy('due').limit(batch).get();
 for(const d of jobs.docs)await deliver(deps,d.ref);
}
