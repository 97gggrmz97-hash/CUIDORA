import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reportContent} from './clinical-reports.mjs';
test('clinical reports require professional confirmation, real source references and substantive content',()=>{
 const b={confirmed:true,operationId:'unique-operation-12345',title:'Relatório',purpose:'Acompanhamento',summary:'Síntese conferida',conclusion:'Conclusão profissional',recommendations:'',sourceIds:['record1']};
 assert.equal(reportContent(b).title,'Relatório');for(const patch of [{confirmed:false},{sourceIds:[]},{sourceIds:['one','one']},{sourceIds:['invalid/path']},{operationId:'short'},{conclusion:''}])assert.throws(()=>reportContent({...b,...patch}));
});
