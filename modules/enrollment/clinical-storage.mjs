import {randomBytes,createHash} from 'node:crypto';
import {seal,restore} from '../../backup/crypto.mjs';
const key=()=>{const hex=process.env.CUIDORA_CLINICAL_KEY_V1||'';if(!/^[a-fA-F0-9]{64}$/.test(hex))throw Error('Invalid key');return Buffer.from(hex,'hex')};
export function pack(path,data){
 return {protectedV1:seal({path,salt:randomBytes(16).toString('hex'),data},key())};
}
export function unpack(path,document){
 if(!document.protectedV1)return document;
 const {protectedV1,...index}=document;
 const value=restore(protectedV1,key());
 if(value.path!==path)throw Error('Forbidden');
 return {...value.data,...index};
}
export function draftId(b){
 return createHash('sha256').update(JSON.stringify([b.kind,b.modality||'therapy',['assessment','exam'].includes(b.kind)?b.specialty:null,b.supersedes||null])).digest('hex');
}
export function sessionInfo(b,now,final){
 const {date='',start='',end=''}=b.session||{};
 if(typeof date!=='string'||typeof start!=='string'||typeof end!=='string')throw Error('Invalid session');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(now);
 if(date&&(!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>today))throw Error('Invalid session');
 if([start,end].some(v=>v&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)))throw Error('Invalid session');
 if(final&&(!date||((b.kind==='evolution'||start||end)&&(!start||!end||end<=start))))throw Error('Invalid session');
 return {date,start,end};
}
export function sameWorkspace(p,profile,uid){
 return p.ownerUid===uid&&(p.clinicId||null)===(profile.clinic?.id||null);
}
