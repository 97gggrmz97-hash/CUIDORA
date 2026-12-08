import {put,get,list} from '@vercel/blob';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import assert from 'node:assert/strict';
import {accessToken,collect,encrypt,decrypt} from '../backup/firebase-snapshot.mjs';
const prefix='firebase-homologacao/';
function authorized(req){
 const secret=process.env.CRON_SECRET??'',actual=Buffer.from(req.headers.authorization??''),expected=Buffer.from('Bearer '+secret);
 return secret.length>=32&&actual.length===expected.length&&timingSafeEqual(actual,expected);
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(!authorized(req))return res.status(401).json({error:'Unauthorized'});
 if(req.method!=='GET')return res.status(405).end();
 if(process.env.FIREBASE_BACKUP_ENABLED!=='true')return res.status(503).json({status:'disabled'});
 const token=process.env.FIREBASE_BACKUP_BLOB_TOKEN;
 const key=Buffer.from(process.env.FIREBASE_BACKUP_KEY??'','base64');
 if(!token||key.length!==32||!process.env.FIREBASE_BACKUP_READER_JSON)return res.status(503).json({status:'configuration_missing'});
 const at=new Date().toISOString(),id=at.replace(/[:.]/g,'-')+'-'+randomUUID();
 const options={access:'private',token,contentType:'application/json',addRandomSuffix:false,allowOverwrite:false};
 if(req.query?.mode==='history'){
  try{
   const page=await list({prefix:prefix+'reports/',limit:100,token});
   return res.status(200).json({reports:page.blobs.map(b=>({id:b.pathname.split('/').at(-1),at:b.uploadedAt})),hasMore:page.hasMore});
  }catch{return res.status(503).json({status:'history_unavailable'});}
 }
 let phase='google_auth';
 try{
  const google=await accessToken(JSON.parse(process.env.FIREBASE_BACKUP_READER_JSON));
  phase='scan';
  const data=await collect(google);
  phase='encrypt';
  const envelope=encrypt(data,key);
  phase='store';
  const blob=await put(prefix+'snapshots/'+id+'.json',JSON.stringify(envelope),options);
  phase='verify';
  const download=await get(blob.url,{access:'private',token,useCache:false});
  if(!download||download.statusCode!==200)throw Error('readback_failed');
  const stored=JSON.parse(await new Response(download.stream).text());
  assert.deepEqual(decrypt(stored,key),data);
  phase='report';
  const report={id,at,status:data.documents.length?'verified':'empty_verified',scope:'synthetic-only',count:data.documents.length,readTime:data.readTime,storage:'private',integrity:'verified',restore:'decrypt-only'};
  await put(prefix+'reports/'+id+'.json',JSON.stringify(report),options);
  return res.status(200).json(report);
 }catch{
  const report={id,at,status:'failed',phase,scope:'synthetic-only'};
  try{await put(prefix+'reports/'+id+'.json',JSON.stringify(report),options);}catch{}
  return res.status(503).json(report);
 }
}
