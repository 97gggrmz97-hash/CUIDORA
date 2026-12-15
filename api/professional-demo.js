import {demoService} from '../modules/enrollment/demo-clinical.mjs';
import {claudeAdapter} from '../modules/ai/clinical-engine.mjs';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'Método não permitido'});
 if(process.env.VERCEL_ENV!=='production')return res.status(503).json({error:'Ambiente indisponível'});
 if(!req.headers['content-type']?.startsWith('application/json')||Number(req.headers['content-length']||0)>96000)return res.status(400).json({error:'Solicitação inválida'});
 const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];if(!token)return res.status(401).json({error:'Autenticação necessária'});
 try{const body=typeof req.body==='string'?JSON.parse(req.body):req.body;if(!body||JSON.stringify(body).length>96000)throw Error('Invalid action');
 const c=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}');if(c.project_id!=='cuidora-99c77')throw Error('Configuration');
 const {initializeApp,getApps,cert}=await import('firebase-admin/app');const {getAuth}=await import('firebase-admin/auth');const {getFirestore}=await import('firebase-admin/firestore');
 const app=getApps().find(a=>a.name==='cuidora-demo')||initializeApp({credential:cert(c),projectId:c.project_id},'cuidora-demo');
 const key=process.env.ANTHROPIC_API_KEY||process.env.CLAUDE_API_KEY,model=process.env.ANTHROPIC_MODEL||process.env.CLAUDE_MODEL;
 const complete=key&&model?claudeAdapter({apiKey:key,model}):undefined;
 return res.status(200).json(await demoService({auth:getAuth(app),db:getFirestore(app),complete})(token,body));
 }catch(e){const m=e.message;return res.status(m==='Unauthorized'?401:m==='Forbidden'?403:m==='Daily limit'?429:m.startsWith('Invalid')?422:503).json({error:m==='Unauthorized'?'Sessão inválida':m==='Forbidden'?'Acesso negado':m==='Invalid cycle state'?'Planejamento já existente ou alterado; atualize a página':m==='Invalid general plan'?'Selecione um plano geral aprovado':m==='Invalid monthly output'?'A resposta da IA não apresentou todas as sessões esperadas; tente novamente':m==='Invalid conflict'?'Já existe atendimento neste horário':m==='Invalid clinical context'?'Registre uma evolução fictícia antes de gerar':m==='Invalid AI unavailable'?'IA não configurada ou tipo inválido':m==='Daily limit'?'Limite diário de demonstração atingido':m==='Invalid draft version'?'Rascunho alterado em outra sessão. Não sobrescreva; consulte o registro salvo.':m==='Invalid metrics'?'Confira as contagens: acertos sem auxílio, com auxílio e erros devem somar as tentativas.':m==='Invalid family detail'?'Confira o complemento do histórico familiar (até 160 caracteres).':m==='Invalid anamnesis email'?'Informe o e-mail quando selecionar Sim.':m.startsWith('Invalid anamnesis field: ')?'Confira o campo: '+m.slice('Invalid anamnesis field: '.length):m.startsWith('Invalid anamnesis')?'Confira os campos de anamnese.':m.startsWith('Invalid')?'Confira os dados da demonstração':'Operação indisponível'});}
}