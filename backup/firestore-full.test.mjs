import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import {backupFirestore,restoreIsolated} from './firestore-full.mjs';
test('backup includes missing ancestors and nested attachment documents; verifies isolated restoration',async()=>{
 const root='projects/cuidora-99c77/databases/(default)/documents',data=new Map([['clinical/a/records/one',{a:{stringValue:'example'}}],['clinical/a/records/one/pdf/part',{bytes:{bytesValue:'YWJj'}}]]);
 const source={root,collections:async p=>({collectionIds:p===''?['clinical']:p==='clinical/a'?['records']:p==='clinical/a/records/one'?['pdf']:[]}),documents:async(p,c)=>({documents:p===''?[{name:root+'/clinical/a'}]:[...data].filter(([k])=>k.startsWith(p+'/'+c+'/')&&k.split('/').length===p.split('/').length+2).map(([k,fields])=>({name:root+'/'+k,fields}))})};
 const saved=new Map(),store={put:async(k,v)=>saved.set(k,v),get:async k=>saved.get(k)},key=randomBytes(32);
 const report=await backupFirestore({api:source,key,store});assert.equal(report.count,2);
 const restored=new Map(),target={root:'projects/cuidora-restore-test/databases/(default)/documents',collections:async()=>({collectionIds:[]}),insert:async(p,f)=>restored.set(p,f),read:async p=>({fields:restored.get(p)})};
 assert.deepEqual(await restoreIsolated({manifestPath:report.manifest,key,store,target}),{count:2,verified:true});assert.deepEqual(restored,data);
 await assert.rejects(restoreIsolated({manifestPath:report.manifest,key:randomBytes(32),store,target}));
 await assert.rejects(restoreIsolated({manifestPath:report.manifest,key,store,target:source}),/Forbidden/);
});
