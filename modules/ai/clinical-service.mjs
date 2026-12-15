import {createClinicalEngine,claudeAdapter} from './clinical-engine.mjs';
import {createReviewService} from './review.mjs';
import {createClinicalStore} from './clinical-store.mjs';
export function createClinicalService({auth,db,complete,now,uuid,bootstrapAdminUid}) {
 const aiAvailable=typeof complete==='function';
 const unavailable=async()=>{throw Error('Clinical AI not configured')};
 const store=createClinicalStore({auth,db,now,uuid,bootstrapAdminUid});
 const generate=createClinicalEngine({authorize:store.authorize,loadContext:store.loadContext,saveDraft:store.saveDraft,complete:complete??unavailable,audit:store.audit,beforeComplete:store.consumeQuota});
 const review=createReviewService({authorize:store.authorize,transaction:store.transaction});
 return {store,generate:aiAvailable?generate:unavailable,review,aiAvailable};
}
export async function createProductionClinicalService(env=process.env) {
 const credential=env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON;
 const apiKey=env.ANTHROPIC_API_KEY || env.CLAUDE_API_KEY;
 const model=env.ANTHROPIC_MODEL || env.CLAUDE_MODEL;
 if(!credential) throw Error('Clinical Firebase not configured');
 // Require a dedicated clinical service account, never fall back to a backup-only identity.
 const {initializeApp,getApps,cert}=await import('firebase-admin/app');
 const {getAuth}=await import('firebase-admin/auth');
 const {getFirestore}=await import('firebase-admin/firestore');
 const serviceAccount=JSON.parse(credential);
 if(serviceAccount.project_id !== 'cuidora-99c77' || !serviceAccount.client_email || !serviceAccount.private_key) throw Error('Clinical Firebase identity mismatch');
 const app=getApps().find(app=>app.name==='cuidora-clinical') ?? initializeApp({credential:cert(serviceAccount),projectId:serviceAccount.project_id},'cuidora-clinical');
 return createClinicalService({auth:getAuth(app),db:getFirestore(app),bootstrapAdminUid:env.VERCEL_ENV==='preview'?env.CUIDORA_TEST_ADMIN_UID:undefined,complete:apiKey&&model?claudeAdapter({apiKey,model}):undefined});
}
