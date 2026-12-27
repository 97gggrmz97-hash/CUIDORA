import test from 'node:test';
import assert from 'node:assert/strict';
import {clinicalRuntime} from './clinical-runtime.mjs';
const env={VERCEL_ENV:'production',CUIDORA_REAL_CLINICAL_ENABLED:'true',CUIDORA_CLINICAL_REVIEWED:'true',CUIDORA_CLINICAL_KEY_V1:'aa'.repeat(32),FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:'cuidora-99c77',client_email:'test@cuidora-99c77.iam.gserviceaccount.com',private_key:'-----BEGIN PRIVATE KEY-----\nfictitious'})};
test('clinical runtime cannot activate on preview, unreviewed configuration, wrong project or emulator',()=>{
 assert.equal(clinicalRuntime(env).enabled,true);
 for(const patch of [{VERCEL_ENV:'preview'},{CUIDORA_CLINICAL_REVIEWED:'false'},{CUIDORA_REAL_CLINICAL_ENABLED:'false'},{CUIDORA_CLINICAL_KEY_V1:'aa'},{CUIDORA_CLINICAL_KEY_V1:env.CUIDORA_CLINICAL_KEY_V1+'zz'},{FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON:'{}'},{FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099'},{FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080'}]){
  assert.equal(clinicalRuntime({...env,...patch}).enabled,false);
 }
});
