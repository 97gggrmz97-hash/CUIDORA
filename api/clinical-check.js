import {initializeApp,getApps,cert} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(process.env.VERCEL_ENV!=='preview'||req.method!=='GET'||createHash('sha256').update(String(req.query?.check||'')).digest('hex')!=='44352efb7d846f559edbf757373b23385dba177c477124a3c2b0fad583e391a3')return res.status(404).end();
 try{
 const cfg=JSON.parse(process.env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON);
 if(cfg.project_id!=='cuidora-99c77')throw Error('project');
 const app=getApps().find(a=>a.name==='cuidora-check')||initializeApp({credential:cert(cfg),projectId:cfg.project_id},'cuidora-check');
 const uid=process.env.CUIDORA_TEST_ADMIN_UID;
 if(!uid)return res.status(503).json({configured:false});
 const user=await getAuth(app).getUser(uid);
 const db=getFirestore(app);
 const docs=[];
 for(const clinic of ['Clinica-teste','clinica-teste','Clínica-teste','clínica-teste']){
 const snap=await db.doc('tenants/'+clinic+'/staff/'+uid).get();
 if(snap.exists){const d=snap.data();docs.push({clinic,rolePresent:Object.hasOwn(d,'role'),roleExact:d.role==='clinic_admin',roleType:typeof d.role,activePresent:Object.hasOwn(d,'active'),activeType:typeof d.active,activeTrue:d.active===true,activeFalse:d.active===false,activeStringTrue:d.active==='true',activeStringFalse:d.active==='false',fieldCount:Object.keys(d).length});}
 }
 return res.json({verified:user.emailVerified,disabled:user.disabled,claimsMatch:user.customClaims?.cuidora_role==='clinic_admin',docs,claudeConfigured:!!(process.env.ANTHROPIC_API_KEY||process.env.CLAUDE_API_KEY)});
 }catch(e){return res.status(503).json({errorCode:String(e.code||'unknown').slice(0,40)});}
}
