import test from 'node:test';
import assert from 'node:assert/strict';
import {createClinicalEngine} from './clinical-engine.mjs';
const scope={tenantId:'clinic-a',patientId:'synthetic-patient',actorId:'professional-a'};
function setup(overrides={}){
 const drafts=[];
 const generate=createClinicalEngine({authorize:async()=>scope,loadContext:async()=>({...scope,records:[{id:'r1',text:'Registro fictício de linguagem',status:'finalized'}]}),complete:async()=>({summary:'Rascunho fictício',suggestions:['Atividade supervisionada'],limitations:['Revisão necessária'],sourceIds:['r1']}),saveDraft:async(s,d)=>{drafts.push(d);return {...d,id:'d1'}},audit:async()=>{},...overrides});
 return {generate,drafts};
}
for(const kind of ['therapy','next_session','home','progress']) test('draft '+kind,async()=>{const {generate}=setup();const d=await generate({actor:'a',patientId:scope.patientId,kind});assert.equal(d.status,'pending_review');assert.equal(d.kind,kind);});
test('reject other patient',async()=>{const {generate,drafts}=setup();await assert.rejects(generate({actor:'a',patientId:'other',kind:'therapy'}));assert.equal(drafts.length,0)});
test('reject other clinic context',async()=>{const {generate,drafts}=setup({loadContext:async()=>({...scope,tenantId:'clinic-b'})});await assert.rejects(generate({actor:'a',patientId:scope.patientId,kind:'therapy'}));assert.equal(drafts.length,0)});
test('reject invented source',async()=>{const {generate,drafts}=setup({complete:async()=>({summary:'x',suggestions:[],limitations:[],sourceIds:['invented']})});await assert.rejects(generate({actor:'a',patientId:scope.patientId,kind:'therapy'}));assert.equal(drafts.length,0)});
