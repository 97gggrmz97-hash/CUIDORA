import {randomUUID,createHash} from 'node:crypto';
import {seal,restore} from './crypto.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const segment=x=>encodeURIComponent(x);
export function firestoreRest({project,token,send=fetch}){
 if(!/^[a-z][a-z0-9-]+$/.test(project)||!token)throw Error('Backup configuration');
 const root='projects/'+project+'/databases/(default)/documents',base='https://firestore.googleapis.com/v1/'+root;
 const request=async(url,options={})=>{const r=await send(url,{...options,redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Firestore backup request failed: '+r.status);return r.json()};
 const path=p=>p?p.split('/').map(segment).join('/'):'';
 return {root,async collections(parent,readTime,pageToken){return request(base+(parent?'/'+path(parent):'')+':listCollectionIds',{method:'POST',body:JSON.stringify({readTime,pageSize:100,...(pageToken?{pageToken}:{})})})},
 async documents(parent,col,readTime,pageToken){const q=new URLSearchParams({readTime,showMissing:'true',pageSize:'100'});if(pageToken)q.set('pageToken',pageToken);return request(base+'/'+[path(parent),segment(col)].filter(Boolean).join('/')+'?'+q)},
 async insert(p,fields){return request(base+'/'+path(p)+'?currentDocument.exists=false',{method:'PATCH',body:JSON.stringify({fields})})},
 async read(p){return request(base+'/'+path(p))}
 };
}
export async function* walkFirestore(api,readTime,parent=''){
 let cursor;
 do{const page=await api.collections(parent,readTime,cursor);for(const col of page.collectionIds||[]){let next;
  do{const result=await api.documents(parent,col,readTime,next);for(const d of result.documents||[]){
   if(!d.name.startsWith(api.root+'/'))throw Error('Invalid document path');
   const path=d.name.slice(api.root.length+1);
   if(path!==[parent,col,path.split('/').at(-1)].filter(Boolean).join('/'))throw Error('Invalid document traversal');
   if(d.fields!==undefined||d.createTime!==undefined)yield {path,fields:d.fields||{}};
   yield* walkFirestore(api,readTime,path);
  }next=result.nextPageToken;}while(next);
 }cursor=page.nextPageToken;}while(cursor);
}
export async function backupFirestore({api,key,store,readTime=new Date(Date.now()-10000).toISOString(),maxMs=220000,now=Date.now}){
 const started=now(),id=randomUUID(),prefix='clinical-full/'+id+'/',parts=[];let rows=[],size=0,count=0;
 const check=()=>{if(now()-started>maxMs)throw Error('Backup exceeded runtime; no completion manifest written')};
 const flush=async()=>{if(!rows.length)return;check();const number=parts.length,body={id,number,rows},snapshot=seal(body,key),name=prefix+number+'.json';await store.put(name,snapshot);const restored=restore(await store.get(name),key);if(digest(restored)!==digest(body))throw Error('Backup roundtrip mismatch');parts.push({name,digest:snapshot.digest,count:rows.length});rows=[];size=0;};
 for await(const row of walkFirestore(api,readTime)){check();const n=Buffer.byteLength(JSON.stringify(row));if(n>5e6)throw Error('Backup document exceeds size');if(size+n>2e6)await flush();rows.push(row);size+=n;count++;}
 await flush();check();
 const manifest={id,version:1,source:api.root,readTime,count,parts,completedAt:new Date().toISOString()};
 const snapshot=seal(manifest,key);const name=prefix+'complete.json';await store.put(name,snapshot);if(digest(restore(await store.get(name),key))!==digest(manifest))throw Error('Manifest verification failed');return {id,count,parts:parts.length,manifest:name,readTime,restoration:'encrypted-chunks-roundtrip-verified'};
}
export async function restoreIsolated({manifestPath,store,key,target,sourceProject='cuidora-99c77',readTime=new Date().toISOString()}){
 const m=restore(await store.get(manifestPath),key);
 if(!m.source.startsWith('projects/'+sourceProject+'/')||target.root===m.source||!target.root.startsWith('projects/cuidora-restore-')||!Array.isArray(m.parts))throw Error('Forbidden restore target');
 for await(const existing of walkFirestore(target,readTime))throw Error('Restore target is not empty');
 // Verify every chunk before performing any writes.
 let count=0;const seen=new Set();for(const [i,p] of m.parts.entries()){
  const snapshot=await store.get(p.name),part=restore(snapshot,key);if(snapshot.digest!==p.digest||part.id!==m.id||part.number!==i||part.rows.length!==p.count)throw Error('Invalid backup chunk');
  for(const row of part.rows){if(!row.path||seen.has(row.path))throw Error('Invalid backup document');seen.add(row.path);count++}
 }if(count!==m.count)throw Error('Invalid backup count');
 for(const p of m.parts){const snapshot=await store.get(p.name);if(snapshot.digest!==p.digest)throw Error('Invalid backup chunk');for(const row of restore(snapshot,key).rows){
  await target.insert(row.path,row.fields);const r=await target.read(row.path);if(digest(sort(r.fields||{}))!==digest(sort(row.fields)))throw Error('Restoration mismatch');
 }}
 return {count,verified:true};
}
function sort(x){return Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x}


// Real, temporary restore rehearsal inside a reserved, server-only namespace.
// This does not replace an independent-project disaster recovery exercise.
export async function restoreNamespace({manifestPath,store,key,api,namespace,maxMs=180000,now=Date.now}){
 const started=now(),m=restore(await store.get(manifestPath),key);
 if(m.source!==api.root||!/^clinicalRecoveryDrills\/[a-f0-9-]{36}$/.test(namespace)||!Array.isArray(m.parts))throw Error('Invalid restore namespace');
 const rows=[],seen=new Set();
 for(const [i,p] of m.parts.entries()){
  const envelope=await store.get(p.name),part=restore(envelope,key);
  if(envelope.digest!==p.digest||part.id!==m.id||part.number!==i||part.rows.length!==p.count)throw Error('Invalid backup chunk');
  for(const row of part.rows){if(typeof row.path!=='string'||row.path.split('/').length%2!==0||seen.has(row.path)||!row.fields||typeof row.fields!=='object')throw Error('Invalid restore document');seen.add(row.path);rows.push(row);}
 }
 if(rows.length!==m.count)throw Error('Invalid restore count');
 for(let i=0;i<rows.length;i+=5){
  if(now()-started>maxMs)throw Error('Restore rehearsal timed out');
  await Promise.all(rows.slice(i,i+5).map(async row=>{const path=namespace+'/'+row.path;await api.insert(path,row.fields);const r=await api.read(path);if(digest(sort(r.fields||{}))!==digest(sort(row.fields)))throw Error('Restore rehearsal mismatch');}));
 }
 return {verified:true,count:rows.length,scope:'real-firestore-isolated-namespace'};
}
