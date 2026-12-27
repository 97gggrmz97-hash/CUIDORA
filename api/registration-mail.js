import {drainClinicalNotices,noticeReady} from '../modules/enrollment/clinical-notices.mjs';
import {timingSafeEqual} from 'node:crypto';
import {drain,ready} from '../modules/enrollment/notify.mjs';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 const key=process.env.CRON_SECRET,actual=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+key);
 if(req.method!=='GET'||!key||key.length<32||actual.length!==expected.length||!timingSafeEqual(actual,expected))return res.status(401).end();
 if(process.env.VERCEL_ENV!=='production'||!ready()&&!noticeReady())return res.status(503).end();
 try{
  const config=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON);
  if(config.project_id!=='cuidora-99c77')throw Error();
  const {getApps,initializeApp,cert}=await import('firebase-admin/app');
  const {getFirestore}=await import('firebase-admin/firestore');
  const {getAuth}=await import('firebase-admin/auth');
  const app=getApps().find(a=>a.name==='cuidora-mail')||initializeApp({credential:cert(config)},'cuidora-mail');
  const deps={db:getFirestore(app),auth:getAuth(app)};await drain(deps);if(process.env.CUIDORA_REAL_CLINICAL_ENABLED==='true'&&process.env.CUIDORA_CLINICAL_REVIEWED==='true')await drainClinicalNotices(deps);
  return res.status(204).end();
 }catch{return res.status(503).end()}
}
