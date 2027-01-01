import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
export function configured(){
 return /^[0-9a-f]{64}$/i.test(process.env.CUIDORA_REGISTRATION_KEY_V1||'');
}
function key(){
 if(!configured())throw Error('Invalid private');
 return Buffer.from(process.env.CUIDORA_REGISTRATION_KEY_V1,'hex');
}
function context(uid,kind){return Buffer.from(JSON.stringify(['CUIDORA','registration',1,uid,kind]))}
export function seal(uid,kind,value){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
 cipher.setAAD(context(uid,kind));
 const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
 return {v:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:ciphertext.toString('base64')};
}
export function readSealed(uid,kind,record){
 if(record.v!==1)throw Error('Invalid private');
 const decipher=createDecipheriv('aes-256-gcm',key(),Buffer.from(record.iv,'base64'),{authTagLength:16});
 decipher.setAAD(context(uid,kind));
 decipher.setAuthTag(Buffer.from(record.tag,'base64'));
 return JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.data,'base64')),decipher.final()]).toString('utf8'));
}
export function identity(raw,now=new Date()){
 const bad=()=>{throw Error('Invalid identity')};
 if(typeof raw?.cpf!=='string'||!/^([0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})$/.test(raw.cpf.trim()))bad();
 const cpf=raw.cpf.replace(/\D/g,'');
 if(/^(\d)\1+$/.test(cpf))bad();
 for(let n=9;n<=10;n++){
  const sum=[...cpf.slice(0,n)].reduce((v,d,i)=>v+Number(d)*(n+1-i),0);
  if((sum*10%11)%10!==Number(cpf[n]))bad();
 }
 const birth=raw.birth;
 if(typeof birth!=='string'||!/^\d{4}-\d\d-\d\d$/.test(birth)||!Number.isFinite(Date.parse(birth))||new Date(birth).toISOString().slice(0,10)!==birth||birth<'1900-01-01'||birth>=now.toISOString().slice(0,10))bad();
 return {cpf,birth};
}
export function saveIdentity(tx,db,uid,raw,at){
 const data=identity(raw,new Date(at));
 tx.set(db.doc('productionProfessionalApplications/'+uid+'/privateImages/identity'),{...seal(uid,'identity',data),at});
}
