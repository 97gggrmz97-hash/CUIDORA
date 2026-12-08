import {createSign,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
export const PROJECT='cuidora-99c77';
const base='projects/'+PROJECT+'/databases/(default)/documents';
const origin='https://firestore.googleapis.com/v1/';
const allowed=new Set(['u1ePjPzhUlgmsS5gLVGhxVzNFBo2','6jjL5ZsJR1PeRBZpY5ngJmmZnTC2']);
const encPath=p=>p.split('/').map(encodeURIComponent).join('/');
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
function fail(code){throw new Error(code);}
export async function accessToken(account,fetcher=fetch){
 if(account?.project_id!==PROJECT||!account.client_email?.endsWith('@'+PROJECT+'.iam.gserviceaccount.com')||!account.private_key)fail('GOOGLE_IDENTITY_INVALID');
 const now=Math.floor(Date.now()/1000);
 const input=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:account.client_email,scope:'https://www.googleapis.com/auth/datastore',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+600});
 const signature=createSign('RSA-SHA256').update(input).end().sign(account.private_key,'base64url');
 const res=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:input+'.'+signature}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)fail('GOOGLE_AUTH_FAILED');const out=await res.json();if(!out.access_token)fail('GOOGLE_AUTH_FAILED');return out.access_token;
}
export async function collect(token,{fetcher=fetch,readTime=new Date(Date.now()-3000).toISOString(),maxDocs=500,maxCalls=200,maxBytes=2_000_000}={}){
 const docs=[],seen=new Set();let calls=0,bytes=0;
 async function req(path,method='GET',body){
  if(++calls>maxCalls)fail('SCAN_LIMIT');
  const r=await fetcher(origin+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000),cache:'no-store'});
  if(!r.ok)fail('FIRESTORE_READ_'+r.status);return r.json();
 }
 async function pages(load,key,visit){
  let cursor;const cursors=new Set();
  do{const r=await load(cursor);if(r[key]!==undefined&&!Array.isArray(r[key]))fail('INVALID_RESPONSE');for(const item of r[key]??[])await visit(item);cursor=r.nextPageToken;if(cursor){if(cursors.has(cursor))fail('PAGINATION_LOOP');cursors.add(cursor);}}while(cursor);
 }
 async function walk(parent,depth){
  await pages(cursor=>req(encPath(parent)+':listCollectionIds','POST',{pageSize:100,readTime,...(cursor?{pageToken:cursor}:{})}),'collectionIds',async col=>{
   if((depth===0&&col!=='homologacao')||(depth===1&&col!=='diagnosticos')||depth>1)fail('OUTSIDE_HOMOLOGATION');
   await pages(cursor=>req(encPath(parent+'/'+col)+'?'+new URLSearchParams({pageSize:'100',showMissing:'true',readTime,...(cursor?{pageToken:cursor}:{})})),'documents',async doc=>{
    const prefix=parent+'/'+col+'/';if(typeof doc.name!=='string'||!doc.name.startsWith(prefix)||doc.name.slice(prefix.length).includes('/')||seen.has(doc.name))fail('INVALID_DOCUMENT');
    seen.add(doc.name);if(seen.size>maxDocs)fail('SCAN_LIMIT');
    const id=doc.name.slice(prefix.length);
    if(depth===0){if(!allowed.has(id)||doc.createTime||doc.updateTime||Object.keys(doc.fields??{}).length)fail('OUTSIDE_HOMOLOGATION');}
    else{
     const f=doc.fields;
     if(!f||Object.keys(f).length!==2||Object.keys(f.kind??{}).length!==1||Object.keys(f.state??{}).length!==1||f.kind?.stringValue!=='synthetic'||!['created','updated'].includes(f.state?.stringValue)||!doc.createTime||!doc.updateTime)fail('OUTSIDE_HOMOLOGATION');
     const row={path:doc.name.slice(base.length+1),fields:f,createTime:doc.createTime,updateTime:doc.updateTime};bytes+=Buffer.byteLength(JSON.stringify(row));if(bytes>maxBytes)fail('SCAN_LIMIT');docs.push(row);
    }
    await walk(doc.name,depth+1);
   });
  });
 }
 await walk(base,0);
 docs.sort((a,b)=>a.path.localeCompare(b.path));
 return {version:1,project:PROJECT,database:'(default)',scope:'synthetic-only',readTime,documents:docs};
}
const aad=Buffer.from('CUIDORA:firebase:server-backup:v1');
export function encrypt(data,key){
 if(!Buffer.isBuffer(key)||key.length!==32)fail('KEY_INVALID');
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(aad);
 const ciphertext=Buffer.concat([c.update(JSON.stringify(data),'utf8'),c.final()]);
 return {version:1,algorithm:'AES-256-GCM',iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
export function decrypt(s,key){
 if(s?.version!==1||s.algorithm!=='AES-256-GCM'||!Buffer.isBuffer(key)||key.length!==32)fail('KEY_INVALID');
 const iv=Buffer.from(s.iv,'base64'),tag=Buffer.from(s.tag,'base64');if(iv.length!==12||tag.length!==16)fail('ENVELOPE_INVALID');
 const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(aad);d.setAuthTag(tag);
 return JSON.parse(Buffer.concat([d.update(Buffer.from(s.ciphertext,'base64')),d.final()]).toString('utf8'));
}
