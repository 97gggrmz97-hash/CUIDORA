import {test} from 'node:test';
import assert from 'node:assert/strict';
import {approvedCounts} from './approved-counts.mjs';
test('real regional count omits pending and non-production profiles, deduplicates locations, suppresses groups below five',()=>{
 const profiles=Array.from({length:6},(_,i)=>({uid:'u'+i,environment:'production',status:'approved',profession:i===0?'Psicologia':'Fonoaudiologia',locations:[{state:'ES',city:'Vitória'},{state:'ES',city:'Vitoria'},{state:'ES',city:'Serra'},{state:'MG',city:'Vitória'}]}));
 profiles.push({...profiles[0]}, {...profiles[0],uid:'pending',status:'pending'}, {...profiles[0],uid:'demo',environment:'homologation'});
 const {rows}=approvedCounts(profiles);
 assert.equal(rows.find(x=>x.city==='Vitória'&&x.specialty==='Todas').count,6);
 assert.equal(rows.find(x=>x.city==='Serra'&&x.specialty==='Fonoaudiologia').count,5);
 assert(!rows.some(x=>x.specialty==='Psicologia'));assert(rows.every(x=>Object.keys(x).sort().join(',')==='city,count,specialty,uf'));
});
