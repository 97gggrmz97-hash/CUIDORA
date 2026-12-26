import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authenticate,enroll} from './factor.mjs';
test('second factor requires a completed challenge and rejects incomplete sessions',async t=>{
 const previous=globalThis.prompt;
 t.after(()=>{if(previous===undefined)delete globalThis.prompt;else globalThis.prompt=previous});
 const challenge={mfaInfo:[{totpInfo:{},mfaEnrollmentId:'test'}],mfaPendingCredential:'demo'};
 await assert.rejects(authenticate('test',{}));
 globalThis.prompt=()=>null;
 await assert.rejects(authenticate('test',challenge));
 globalThis.prompt=()=>'123456';
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  calls.push(JSON.parse(opts.body));
  return {ok:true,json:async()=>url.includes(':start')?{totpSessionInfo:{sessionInfo:'demo',sharedSecretKey:'example'}}:{idToken:'verified'}};
 });
 await enroll('test','fake');
 assert.equal(calls[1].totpVerificationInfo.sessionInfo,'demo');
 assert.equal((await authenticate('test',challenge)).idToken,'verified');
 assert.equal(calls[2].mfaEnrollmentId,'test');
});
