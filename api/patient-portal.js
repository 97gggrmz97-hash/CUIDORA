import {portalGuest} from '../modules/enrollment/portal-booking.mjs';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');if(req.method!=='POST')return res.status(405).json({error:'Método não permitido'});
 if(process.env.VERCEL_ENV!=='production')return res.status(503).json({error:'Ambiente indisponível'});
 if(!req.headers['content-type']?.startsWith('application/json')||Number(req.headers['content-length']||0)>12000)return res.status(400).json({error:'Solicitação inválida'});
 try{const credential=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1],body=typeof req.body==='string'?JSON.parse(req.body):req.body;
 if(!credential||!body||Buffer.byteLength(JSON.stringify(body))>12000)throw Error('Forbidden');
 const c=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');if(c.project_id!=='cuidora-99c77')throw Error('Configuration');
 const {initializeApp,getApps,cert}=await import('firebase-admin/app'),{getAuth}=await import('firebase-admin/auth'),{getFirestore}=await import('firebase-admin/firestore');
 const app=getApps().find(a=>a.name==='cuidora-demo')||initializeApp({credential:cert(c),projectId:c.project_id},'cuidora-demo');
 return res.status(200).json(await portalGuest({db:getFirestore(app),auth:getAuth(app)},credential,body));
 }catch(e){const m=e.message;return res.status(m==='Forbidden'?403:m.startsWith('Invalid')?422:503).json({error:m==='Forbidden'?'Acesso não autorizado ou expirado':m==='Invalid conflict'?'Horário indisponível':m==='Invalid finance state'?'Há pagamento registrado: consulte a clínica':m==='Invalid agenda version'?'Registro alterado; atualize a lista':m.startsWith('Invalid')?'Confira o horário e a situação do atendimento':'Operação indisponível'});}
}
