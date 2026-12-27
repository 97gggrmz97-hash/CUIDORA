// Run on a trusted workstation, with separate credentials for the empty restore project.
import {get} from '@vercel/blob';
import {cert} from 'firebase-admin/app';
import {firestoreRest,restoreIsolated} from '../backup/firestore-full.mjs';
const config=JSON.parse(process.env.CUIDORA_RESTORE_SERVICE_ACCOUNT_JSON||'{}'),manifestPath=process.argv[2],key=Buffer.from(process.env.CUIDORA_RECORD_BACKUP_KEY_V1||'','base64');
if(!manifestPath||!/^clinical-full\/[a-f0-9-]+\/complete\.json$/.test(manifestPath)||!/^cuidora-restore-[a-z0-9-]+$/.test(config.project_id||'')||key.length!==32)throw Error('Invalid isolated restore configuration');
const target=firestoreRest({project:config.project_id,token:(await cert(config).getAccessToken()).access_token});
const store={get:async name=>{const r=await get(name,{access:'private',useCache:false});if(!r||r.statusCode!==200)throw Error('Read failed');return JSON.parse(await new Response(r.stream).text())}};
console.log(await restoreIsolated({manifestPath,store,key,target}));
