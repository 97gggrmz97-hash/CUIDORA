import test from 'node:test';
import assert from 'node:assert/strict';
import {intake,minor,patientFields,guardianFields,fold} from './registry.mjs';
const now=new Date('2026-12-26T12:00:00Z');
const child={name:'Criança fictícia',birthDate:'2020-02-29'};
const rep={name:'Adulto fictício',relationship:'Responsável',legalRepresentative:true,whatsapp:'(27) 99999-0000'};
test('birthday in Brazil and legal representative',()=>{
 assert(minor('2008-12-27',now));assert(!minor('2008-12-26',now));
 assert.throws(()=>intake(child,now),/minor/);
 assert.throws(()=>intake({...child,guardians:[{...rep,legalRepresentative:false}]},now),/minor/);
 assert.equal(intake({...child,guardians:[rep]},now).guardians[0].whatsapp,'27999990000');
});
test('patient and guardian data validation',()=>{
 for(const patch of [{cpf:'11111111111'},{cep:'1'},{phone:'invalid'},{birthDate:'2023-02-29'},{state:'XX'},{email:'sem-arroba'}])assert.throws(()=>patientFields({...child,...patch},now));
 assert.equal(patientFields({...child,cpf:'123.456.789-09',cep:'29800-000'},now).cpf,'12345678909');
 assert.throws(()=>guardianFields({...rep,whatsapp:''}));
 assert.throws(()=>intake({...child,cpf:'12345678909',guardians:[{...rep,cpf:'12345678909'}]},now));
 assert.equal(fold('  José  da Silva '),'jose da silva');
});
test('caller cannot grant status or set owner in registration',()=>{
 const p=patientFields({...child,ownerUid:'somebody',status:'closed',clinicalEnabled:true},now);
 assert.equal(p.ownerUid,undefined);assert.equal(p.status,undefined);assert.equal(p.clinicalEnabled,undefined);
});
