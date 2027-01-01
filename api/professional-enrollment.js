import {deliver,drain} from '../modules/enrollment/notify.mjs';
import {management} from '../modules/enrollment/management.mjs';
import {enrollment} from '../modules/enrollment/store.mjs';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'Método não permitido'});
 if(process.env.VERCEL_ENV!=='production')return res.status(503).json({error:'Cadastro real disponível somente no domínio oficial'});
 if(!req.headers['content-type']?.startsWith('application/json')||Number(req.headers['content-length']||0)>370000)return res.status(400).json({error:'Solicitação inválida'});
 const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];
 if(!token)return res.status(401).json({error:'Autenticação necessária'});
 let stage='request',operation='other';
 try{
 const body=typeof req.body==='string'?JSON.parse(req.body):req.body;if(!body||JSON.stringify(body).length>(body.action==='asset'?370000:24000))throw Error('Invalid profile');
 operation=['status','submit','my_profile','list'].includes(body.action)?body.action:'other';
 stage='configuration';
 const config=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');if(config.project_id!=='cuidora-99c77')throw Error('Configuration');
 stage='sdk';
 const {initializeApp,getApps,cert}=await import('firebase-admin/app');const {getAuth}=await import('firebase-admin/auth');const {getFirestore}=await import('firebase-admin/firestore');
 const app=getApps().find(a=>a.name==='cuidora-enrollment')||initializeApp({credential:cert(config),projectId:config.project_id},'cuidora-enrollment');
 const deps={mail:true,auth:getAuth(app),db:getFirestore(app)};
 const execute=!['status','submit'].includes(body.action)?management({...deps,ownerUid:process.env.CUIDORA_PRODUCTION_OWNER_UID}):enrollment(deps);
 stage='operation';
 const {notification,...out}=await execute(token,body);
 if(notification)await deliver(deps,notification).catch(()=>{});
 if(body.action==='list'&&!body.after)await drain(deps,1).catch(()=>{});
 return res.status(200).json(out);
 }catch(e){const m=typeof e?.message==='string'?e.message:'Unknown';
 if(m!=='Unauthorized'&&m!=='Verify email'&&m!=='Forbidden'&&!m.startsWith('Invalid ')){
  const known=['auth/user-not-found','auth/insufficient-permission','auth/internal-error','app/invalid-credential','app/invalid-app-argument','permission-denied','unavailable','deadline-exceeded','resource-exhausted',4,7,8,13,14,16];
  const code=known.includes(e?.code)?e.code:'unclassified';
  console.warn('CUIDORA_ENROLLMENT_FAILURE',JSON.stringify({stage,operation,code}));
 }
 return res.status(m==='Unauthorized'?401:m==='Verify email'||m==='Forbidden'?403:m.startsWith('Invalid ')?422:503).json({error:m==='Verify email'?'Confirme seu e-mail antes de enviar':m==='Forbidden'?'Acesso não autorizado para esta operação':m==='Invalid identity'?'Informe um CPF válido e a data de nascimento.':m==='Invalid recent'?'Entre novamente para alterar documentos pessoais.':m==='Invalid revision'?'O cadastro mudou. Atualize e revise antes de confirmar.':m==='Invalid details'?'Confira telefone com DDD, CEP, data e documentos.':m==='Invalid private'?'Documentos pessoais ainda não estão liberados.':m==='Invalid action'?'Operação inválida ou cadastro já analisado':m==='Invalid duplicate'?'Registro profissional já vinculado':m==='Invalid council'?'Confira o conselho correspondente à profissão':m==='Invalid registration'?'Informe o número do registro sem o nome do conselho ou da região':m==='Invalid registration state'?'Selecione a UF do registro':m==='Invalid locations'?'Informe pelo menos uma cidade e seu estado':m==='Invalid areas'?'Selecione ou descreva pelo menos uma área de atuação':m==='Invalid profile'?'Confira os campos obrigatórios do cadastro':m==='Unauthorized'?'Sessão inválida':'Cadastro temporariamente indisponível'});}
}

