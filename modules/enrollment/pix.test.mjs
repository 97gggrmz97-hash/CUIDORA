import test from 'node:test';import assert from 'node:assert/strict';
import {pixConfig,pixPayload,crc16,pixQr} from './pix.mjs';
import {validateProvider,whatsappBody} from './notice-providers.mjs';
const fixture={keyType:'evp',key:'00000000-0000-4000-8000-000000000000',name:'TESTE QR',city:'VITORIA',confirmed:true};
test('Pix TLV, BRL, amount, stable txid, CRC reference vector and offline QR',()=>{
 assert.equal(crc16('123456789'),'29B1');
 const p=pixPayload(pixConfig(fixture),12345,'TESTE123');assert.equal(p,'00020126580014br.gov.bcb.pix013600000000-0000-4000-8000-0000000000005204000053039865406123.455802BR5908TESTE QR6007VITORIA62120508TESTE123630431FE');
 assert.match(Buffer.from(pixQr(p).split(',')[1],'base64').toString(),/^<svg[^>]+viewBox="0 0 \d+ \d+"/);
 assert.throws(()=>pixConfig({...fixture,confirmed:false}));assert.throws(()=>pixConfig({...fixture,key:'invalid'}));assert.throws(()=>pixPayload(fixture,0,'TESTE123'));assert.throws(()=>pixConfig({...fixture,keyType:'cpf',key:'11111111111'}));assert.throws(()=>pixConfig({...fixture,keyType:'email',key:'a'.repeat(80)+'@x.com'}));
});
test('Resend verifies accepted send only to authenticated professional, no unverified result',async()=>{
 const b={channel:'email',token:'re_synthetic123456789',from:'sender@example.invalid',confirmed:true};
 let request;
 const p=await validateProvider(b,{email:'owner@example.invalid',send:async (url,opts)=>{request={url,...opts};return {ok:true,json:async()=>({id:'test'})}}});
 assert.equal(p.from,b.from);assert.deepEqual(JSON.parse(request.body).to,['owner@example.invalid']);assert.equal(request.url,'https://api.resend.com/emails');
 await assert.rejects(validateProvider(b,{email:'owner@example.invalid',send:async()=>({ok:false})}),/Invalid/);
});
test('WhatsApp validation checks phone membership and approved fixed utility template, rejects unapproved',async()=>{
 const b={channel:'whatsapp',token:'synthetic-token-123456789',phoneId:'123456789',wabaId:'234567891',version:'v27.0',template:'cuidora_agenda',confirmed:true};const template={name:b.template,language:'pt_BR',status:'APPROVED',category:'UTILITY',components:[{type:'BODY',text:whatsappBody}]};
 const send=(t,phone=b.phoneId)=>async url=>({ok:true,json:async()=>({data:url.includes('phone_numbers')?[{id:phone}]:[t]})});
 assert.equal((await validateProvider(b,{send:send(template)})).phoneId,b.phoneId);await assert.rejects(validateProvider(b,{send:send({...template,status:'PENDING'})}),/Invalid/);await assert.rejects(validateProvider(b,{send:send(template,'999999999')}),/Invalid/);
});
