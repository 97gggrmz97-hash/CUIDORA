import test from 'node:test';
import assert from 'node:assert/strict';
import {modeItems,modes,validateAssessment,assessmentSummary} from './abfw.mjs';
import {observationDraft} from './abfw-observation.mjs';
const prag={...observationDraft('pragmatics'),duration:120,context:'Technical fixture',interpretation:'Reviewed test measurement',manualChecked:true,childActs:12,partnerActs:8,channels:{verbal:10,vocal:2,gestural:4},functions:[{label:'Category A',count:9},{label:'Category B',count:3}]};
const flu={...observationDraft('fluency'),duration:60,context:'Technical fixture',interpretation:'Reviewed test measurement',manualChecked:true,words:100,syllables:200,commonTotal:5,stutteringTotal:3,disfluencies:[{kind:'common',label:'Category C',count:5},{kind:'stuttering',label:'Category D',count:3}]};
test('new ABFW observations are separate and have clinician-coded descriptive metrics',()=>{
 assert.equal(modes.length,5);assert.equal(modeItems('vocabulary').length,118);assert.equal(modeItems('pragmatics').length,1);assert.equal(modeItems('fluency').length,1);
 const p=assessmentSummary('pragmatics',validateAssessment('pragmatics',[prag],true));
 assert.equal(p.actsPerMinute,6);assert.equal(p.participation,60);assert.equal(p.channels.verbal.percent,83.33);
 const f=assessmentSummary('fluency',validateAssessment('fluency',[flu],true));
 assert.equal(f.wordsPerMinute,100);assert.equal(f.syllablesPerMinute,200);assert.equal(f.discontinuity,4);assert.equal(f.stutteringFrequency,1.5);
 assert.equal(assessmentSummary('fluency',[null]).discontinuity,null);
 assert.equal(assessmentSummary('pragmatics',[null]).participation,null);
});
test('observations reject invalid or incomplete final values, accept unfinished versioned drafts',()=>{
 for(const mode of ['pragmatics','fluency']){assert.deepEqual(validateAssessment(mode,[null]),[null]);assert.doesNotThrow(()=>validateAssessment(mode,[observationDraft(mode)]));assert.throws(()=>validateAssessment(mode,[observationDraft(mode)],true));}
 for(const x of [{...prag,manualChecked:false},{...prag,duration:0},{...prag,childActs:11},{...prag,channels:{...prag.channels,verbal:13}},{...prag,functions:[{label:'A',count:6},{label:'a',count:6}]}])assert.throws(()=>validateAssessment('pragmatics',[x],true));
 for(const x of [{...flu,commonTotal:-1},{...flu,syllables:0},{...flu,words:201},{...flu,stutteringTotal:4},{...flu,disfluencies:[{kind:'unknown',label:'A',count:5}]}])assert.throws(()=>validateAssessment('fluency',[x],true));
});
