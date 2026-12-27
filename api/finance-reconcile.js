import {timingSafeEqual} from 'node:crypto';
import {clinicalRuntime} from '../modules/enrollment/clinical-runtime.mjs';
import {drainFinanceReconciliation,reconcileOnlinePayment} from '../modules/enrollment/finance-real.mjs';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 const runtime=clinicalRuntime();if(!runtime.enabled)return res.status(503).end();
 const cron=req.method==='GET';
 if(cron){const secret=process.env.CRON_SECRET,received=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+secret);if(!secret||secret.length<32||received.length!==expected.length||!timingSafeEqual(received,expected))return res.status(401).end();}
 else if(req.method!=='POST'||!req.headers['x-signature']||!req.headers['x-request-id']||typeof req.query?.['data.id']!=='string'||req.query.type!=='order')return res.status(400).end();
 try{
  const {getApps,initializeApp,cert}=await import('firebase-admin/app'),{getFirestore}=await import('firebase-admin/firestore'),{getAuth}=await import('firebase-admin/auth');
  const app=getApps().find(a=>a.name==='cuidora-finance')||initializeApp({credential:cert(runtime.config)},'cuidora-finance'),deps={db:getFirestore(app),auth:getAuth(app)};
  if(cron){const result=await drainFinanceReconciliation(deps);return res.status(200).json(result);}
  await reconcileOnlinePayment({...deps,orderId:req.query['data.id'],webhook:{requestId:req.headers['x-request-id'],signature:req.headers['x-signature']}});
  return res.status(200).end();
 }catch(e){return res.status(e.message==='Forbidden'?403:503).end()}
}
