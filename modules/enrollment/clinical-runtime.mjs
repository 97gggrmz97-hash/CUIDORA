// Never use emulator endpoints or synthetic credentials in the clinical HTTP API.
export function clinicalRuntime(env=process.env){
 if(env.VERCEL_ENV!=='production'||env.FIRESTORE_EMULATOR_HOST||env.FIREBASE_AUTH_EMULATOR_HOST)return {ready:false,enabled:false};
 if(!/^[0-9a-fA-F]{64}$/.test(env.CUIDORA_CLINICAL_KEY_V1||''))return {ready:false,enabled:false};
 let config;
 try{config=JSON.parse(env.FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON||'{}')}catch{return {ready:false,enabled:false}}
 if(config?.project_id!=='cuidora-99c77'||typeof config.client_email!=='string'||!config.client_email.endsWith('.iam.gserviceaccount.com')||typeof config.private_key!=='string'||!config.private_key.startsWith('-----BEGIN PRIVATE KEY-----'))return {ready:false,enabled:false};
 return {ready:true,enabled:env.CUIDORA_REAL_CLINICAL_ENABLED==='true'&&env.CUIDORA_CLINICAL_REVIEWED==='true',config};
}
