import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {pack,unpack,sessionInfo,draftId,sameWorkspace} from './clinical-storage.mjs';
import {clinicalFields} from './patient-records.mjs';
test('clinical fields encrypted for one patient and record only',t=>{
 const previous=process.env.CUIDORA_CLINICAL_KEY_V1;
 process.env.CUIDORA_CLINICAL_KEY_V1=randomBytes(32).toString('hex');
 t.after(()=>{if(previous===undefined)delete process.env.CUIDORA_CLINICAL_KEY_V1;else process.env.CUIDORA_CLINICAL_KEY_V1=previous});
 const path='example/patients/one/records/first';
 const record={fields:{complaint:'Queixa de exemplo'}};
 const value=pack(path,record);
 assert(!JSON.stringify(value).includes('Queixa de exemplo'));
 assert.deepEqual(unpack(path,value),record);
 assert.throws(()=>unpack('example/patients/two/records/first',value));
});
test('anamnesis drafts survive partial entry and preserve structured fields on finalization',()=>{
 const a={kind:'anamnesis',fields:{question_child_0_6:'Não se aplica'}};
 assert.equal(clinicalFields(a,true).fields.question_child_0_6,'Não se aplica');
 assert.throws(()=>clinicalFields(a));
 assert.throws(()=>clinicalFields({...a,confirmed:true}));
 a.fields.complaint='Fictícia';
 assert.equal(clinicalFields({...a,confirmed:true}).fields.question_child_0_6,'Não se aplica');
 assert.notEqual(draftId(a),draftId({...a,supersedes:'prior'}));
});
test('evolution requires valid appointment times and preserves professional observations',()=>{
 const b={kind:'evolution',session:{date:'2026-01-01',start:'13:00',end:'13:35'},confirmed:true,fields:{observations:'Teste',progress:'Exemplo',next:'Próxima sessão'}};
 const now=new Date('2026-01-02T12:00:00Z');
 assert.equal(sessionInfo(b,now,true).end,'13:35');
 assert.equal(clinicalFields(b).fields.next,'Próxima sessão');
 b.session.end='12:00';assert.throws(()=>sessionInfo(b,now,true));
 b.session.date='2026-02-31';assert.throws(()=>sessionInfo(b,now,false));
});
test('individual patients stay scoped after clinic changes',()=>{
 const p={ownerUid:'one',clinicId:'A'};
 assert(sameWorkspace(p,{clinic:{id:'A'}},'one'));
 assert(!sameWorkspace(p,{clinic:{id:'B'}},'one'));
 assert(!sameWorkspace(p,{clinic:{id:'A'}},'two'));
 assert(!sameWorkspace(p,{},'one'));
});
