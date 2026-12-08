import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {collect,encrypt,decrypt,PROJECT} from './firebase-snapshot.mjs';
const uid='u1ePjPzhUlgmsS5gLVGhxVzNFBo2';
const base='projects/'+PROJECT+'/databases/(default)/documents';
const readTime='2026-12-08T03:00:00.000Z';
const doc={name:base+'/homologacao/'+uid+'/diagnosticos/teste',fields:{kind:{stringValue:'synthetic'},state:{stringValue:'created'}},createTime:readTime,updateTime:readTime};
function mock({outside=false,empty=false,bad=false}={}){
 return async(input,opts)=>{
  const u=new URL(input),path=decodeURIComponent(u.pathname).slice(4);
  if(opts.method==='POST'){
   const b=JSON.parse(opts.body);assert.equal(b.readTime,readTime);
   if(path===base+':listCollectionIds')return Response.json({collectionIds:empty?[]:[outside?'pacientes':'homologacao']});
   if(path===base+'/homologacao/'+uid+':listCollectionIds')return Response.json({collectionIds:['diagnosticos']});
   if(path===doc.name+':listCollectionIds')return Response.json({collectionIds:[]});
  }else{
   assert.equal(u.searchParams.get('readTime'),readTime);assert.equal(u.searchParams.get('showMissing'),'true');
   if(path===base+'/homologacao')return Response.json({documents:[{name:base+'/homologacao/'+uid}]});
   if(path===base+'/homologacao/'+uid+'/diagnosticos')return Response.json({documents:[bad?{...doc,fields:{nome:{stringValue:'ficticio'}}}:doc]});
  }
  throw Error('Unexpected mock path');
 };
}
test('scans nested synthetic document with missing parent',async()=>{
 const data=await collect('mock',{fetcher:mock(),readTime});
 assert.equal(data.documents.length,1);assert.equal(data.documents[0].path,'homologacao/'+uid+'/diagnosticos/teste');
 const key=randomBytes(32),s=encrypt(data,key);assert.deepEqual(decrypt(s,key),data);
 assert.throws(()=>decrypt(s,randomBytes(32)));
 const tag=Buffer.from(s.tag,'base64');tag[0]^=1;assert.throws(()=>decrypt({...s,tag:tag.toString('base64')},key));
});
test('empty database reported without invented records',async()=>{assert.equal((await collect('mock',{fetcher:mock({empty:true}),readTime})).documents.length,0);});
test('unknown collection denied',async()=>assert.rejects(collect('mock',{fetcher:mock({outside:true}),readTime}),/OUTSIDE_HOMOLOGATION/));
test('unexpected fields denied',async()=>assert.rejects(collect('mock',{fetcher:mock({bad:true}),readTime}),/OUTSIDE_HOMOLOGATION/));
test('scan limit fails rather than reporting partial success',async()=>assert.rejects(collect('mock',{fetcher:mock(),readTime,maxCalls:1}),/SCAN_LIMIT/));
