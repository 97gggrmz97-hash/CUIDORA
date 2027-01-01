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

test('complete restore rehearsed in a reserved namespace without touching source paths',async()=>{
 const root='projects/cuidora-99c77/databases/(default)/documents',data=new Map([['clinical/a',{a:{stringValue:'input'}}]]),saved=new Map(),store={put:async(k,v)=>saved.set(k,v),get:async k=>saved.get(k)},key=randomBytes(32);
 const source={root,collections:async p=>({collectionIds:p===''?['clinical']:[]}),documents:async()=>({documents:[{name:root+'/clinical/a',fields:data.get('clinical/a')}]}),insert:async(p,f)=>{assert(p.startsWith('clinicalRecoveryDrills/'));assert(!data.has(p));data.set(p,f)},read:async p=>({fields:data.get(p)})};
 const {manifest}=await backupFirestore({api:source,key,store});
 const {restoreNamespace}=await import('./firestore-full.mjs');const namespace='clinicalRecoveryDrills/12345678-1234-1234-1234-123456789abc';
 assert.deepEqual(await restoreNamespace({manifestPath:manifest,store,key,api:source,namespace}),{verified:true,count:1,scope:'real-firestore-isolated-namespace'});
 assert.deepEqual(data.get(namespace+'/clinical/a'),data.get('clinical/a'));await assert.rejects(restoreNamespace({manifestPath:manifest,store,key,api:source,namespace:'clinical/a'}));
});
