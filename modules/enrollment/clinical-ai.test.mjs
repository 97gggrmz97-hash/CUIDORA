import test from 'node:test';
import assert from 'node:assert/strict';
import {createClinicalEngine,claudeAdapter} from '../ai/clinical-engine.mjs';
const scope={tenantId:'test-clinic',patientId:'fictional',actorId:'test-professional'};
const record={id:'r1',text:'Registro fictício de sessão.',status:'finalized'};
const output={summary:'Rascunho fictício',suggestions:['Revisar objetivo'],limitations:['Dados limitados'],sourceIds:['r1']};
function setup(overrides={}){
 const saved=[],events=[];
 const generate=createClinicalEngine({authorize:async()=>scope,loadContext:async()=>({...scope,records:[record]}),complete:async()=>output,saveDraft:async(s,d)=>{saved.push(d);return {...d,id:'d1'}},audit:async(s,e)=>events.push(e),...overrides});
 return {generate,saved,events};
}
for(const kind of ['therapy','next_session','home','progress']){
 test('clinical draft '+kind,async()=>{const {generate,saved,events}=setup();const draft=await generate({actor:{},patientId:'fictional',kind});assert.equal(draft.status,'pending_review');assert.equal(saved.length,1);assert.equal(events[0].action,'clinical_ai_draft_created');});
}
test('rejects mismatched clinic before calling AI',async()=>{const {generate}=setup({loadContext:async()=>({...scope,tenantId:'other',records:[record]}),complete:async()=>assert.fail('AI called')});await assert.rejects(generate({actor:{},patientId:'fictional',kind:'therapy'}),/Context mismatch/);});
test('rejects fabricated record references',async()=>{const {generate,saved}=setup({complete:async()=>({...output,sourceIds:['unknown']})});await assert.rejects(generate({actor:{},patientId:'fictional',kind:'therapy'}),/Invalid AI output/);assert.equal(saved.length,0);});
test('Claude adapter parses synthetic response',async()=>{const complete=claudeAdapter({apiKey:'fake',model:'fake',fetchImpl:async()=>({ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify(output)}]})})});assert.deepEqual(await complete({system:'test',input:'test'}),output);});
