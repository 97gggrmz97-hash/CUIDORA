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
 const member=db.doc('tenants/Clinica-teste/staff/'+uid);
 const before=await member.get();
 const existing=user.customClaims||{};
 if(user.disabled||!user.emailVerified||!before.exists||
 (existing.cuidora_tenant_id&&existing.cuidora_tenant_id!=='Clinica-teste')||
 (existing.cuidora_role&&existing.cuidora_role!=='clinic_admin'))return res.status(409).json({repair:'identity_or_membership_conflict'});
 const audit=db.doc('tenants/Clinica-teste/audit/owner_schema_repair_20261215');
 const repair=await db.runTransaction(async tx=>{
 const snap=await tx.get(member), done=await tx.get(audit);
 if(!snap.exists)return 'missing';
 const d=snap.data();
 if(done.exists)return d.role==='clinic_admin'&&d.active===true?'already_repaired':'conflict';
 const values=Object.values(d);
 if(values.includes(false)||values.includes('false')||d.active===false||d.role==='professional')return 'suspended_or_conflicting';
 if(!values.includes(true)||!values.includes('clinic_admin'))return 'unexpected_values';
 tx.update(member,{role:'clinic_admin',active:true});
 tx.create(audit,{actorId:uid,action:'owner_authorized_schema_repair',at:new Date().toISOString()});
 return 'repaired';
 });
 if(!['repaired','already_repaired'].includes(repair))return res.status(409).json({repair});
 await getAuth(app).setCustomUserClaims(uid,{...existing,cuidora_tenant_id:'Clinica-teste',cuidora_role:'clinic_admin'});
 const verifiedUser=await getAuth(app).getUser(uid);
 for(const clinic of ['Clinica-teste','clinica-teste','Clínica-teste','clínica-teste']){
 const snap=await db.doc('tenants/'+clinic+'/staff/'+uid).get();
 if(snap.exists){const d=snap.data();docs.push({clinic,rolePresent:Object.hasOwn(d,'role'),roleExact:d.role==='clinic_admin',roleType:typeof d.role,activePresent:Object.hasOwn(d,'active'),activeType:typeof d.active,activeTrue:d.active===true,activeFalse:d.active===false,activeStringTrue:d.active==='true',activeStringFalse:d.active==='false',fieldCount:Object.keys(d).length});}
 }
 return res.json({verified:user.emailVerified,disabled:user.disabled,repair,claimsMatch:verifiedUser.customClaims?.cuidora_role==='clinic_admin',docs,claudeConfigured:!!(process.env.ANTHROPIC_API_KEY||process.env.CLAUDE_API_KEY)});
 }catch(e){return res.status(503).json({errorCode:String(e.code||'unknown').slice(0,40)});}
}
