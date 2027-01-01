import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizePolicy,validateManualPolicyReview} from './rules-review.mjs';
test('manual exact-policy review is bounded to an exact commit, hash, project and short window',()=>{
 const now=Date.parse('2026-12-27T23:00:00Z'),ctx={project:'cuidora-99c77',commit:'a'.repeat(40),digest:'b'.repeat(64),now};
 const r={kind:'firebase-console-exact-policy-review',project:ctx.project,commit:ctx.commit,digest:ctx.digest,activeVersion:'2026-12-07 23:49 console',reviewedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+60000).toISOString()};
 const valid=(p={},c={})=>validateManualPolicyReview(JSON.stringify({...r,...p}),{...ctx,...c});
 assert(valid());for(const patch of [{project:'other'},{commit:'c'.repeat(40)},{digest:'c'.repeat(64)},{activeVersion:''},{reviewedAt:new Date(now+1000).toISOString()},{expiresAt:new Date(now).toISOString()},{expiresAt:new Date(now+21*60000).toISOString()},{reviewedAt:'invalid'},{kind:'automatic'}])assert(!valid(patch));
 assert(!valid({}, {commit:undefined}));assert(!validateManualPolicyReview('true',ctx));assert(!validateManualPolicyReview('{}',ctx));
});
test('policy comparison preserves whitespace and comments inside strings',()=>{
 assert.equal(normalizePolicy("allow read: if false; // test\n"),"allowread:iffalse;");
 assert.notEqual(normalizePolicy("allow read: if role == 'a b';"),normalizePolicy("allow read: if role == 'ab';"));
 assert.equal(normalizePolicy("role == 'a//b';"),"role=='a//b';");
});
