import {configured,saveIdentity,seal,readSealed} from './vault.mjs';
import {enqueue,ready} from './notify.mjs';
import {details} from './details.mjs';
const professions={Fonoaudiologia:'CRFA',Medicina:'CRM',Psicologia:'CRP',Fisioterapia:'CREFITO',Enfermagem:'COREN',Nutrição:'CRN',Odontologia:'CRO','Terapia ocupacional':'CREFITO'};
const states='AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const uidValid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
function field(p,k,max){if(typeof p[k]!=='string'||!p[k].trim()||p[k].trim().length>max)throw Error('Invalid profile');return p[k].trim();}
export function profile(p){
 const displayName=field(p,'displayName',120),profession=field(p,'profession',60),council=field(p,'council',20).toUpperCase(),registration=field(p,'registration',40).toUpperCase(),region=field(p,'region',40),state=field(p,'state',2).toUpperCase();
 if(!Object.hasOwn(professions,profession)||professions[profession]!==council)throw Error('Invalid council');
 if(!/^[0-9A-Z./ -]{2,40}$/.test(registration)||!/[0-9]/.test(registration))throw Error('Invalid registration');
 if(!states.includes(state))throw Error('Invalid registration state');
 if(!Array.isArray(p.locations)||!p.locations.length||p.locations.length>20)throw Error('Invalid locations');
 const locations=p.locations.map(l=>{if(!l||typeof l!=='object')throw Error('Invalid locations');const city=field(l,'city',100),state=field(l,'state',2).toUpperCase();if(!states.includes(state))throw Error('Invalid locations');return {city,state};});
 if(!Array.isArray(p.areas)||!p.areas.length||p.areas.length>30||p.areas.some(a=>typeof a!=='string'||!a.trim()||a.trim().length>160))throw Error('Invalid areas');
 const areas=[...new Set(p.areas.map(a=>a.trim()))];
 const specialty=typeof p.specialty==='string'?p.specialty.trim():'';
 if(specialty.length>160||p.acknowledged!==true)throw Error('Invalid profile');
 return {displayName,profession,council,registration,region,state,locations,areas,specialty,extras:details(p.extras,false),schemaVersion:3};
}
export function enrollment({auth,db,mail=false,now=()=>new Date()}){
 return async function submit(token,body){
 if(typeof token!=='string'||token.length>5000)throw Error('Unauthorized');
 let claims;try{claims=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
 if(!uidValid(claims.uid)||claims.email_verified!==true||typeof claims.email!=='string')throw Error('Verify email');
 const user=await auth.getUser(claims.uid);if(user.disabled||!user.emailVerified||user.email!==claims.email||user.customClaims?.cuidora_role||user.customClaims?.cuidora_tenant_id)throw Error('Forbidden');
 const ref=db.doc('productionProfessionalApplications/'+claims.uid);
 if(body.action==='status'){const s=await ref.get();return {status:s.exists?s.data().status:'not_submitted'};}
 if(body.action!=='submit')throw Error('Invalid profile');
 const p=profile(body.profile||{});
 return db.runTransaction(async tx=>{const old=await tx.get(ref);if(old.exists)return {status:old.data().status};const at=now().toISOString();
 if(body.identity)saveIdentity(tx,db,claims.uid,body.identity,at);
 const notification=mail?enqueue(tx,db,claims.uid,user.email,'submit',0,at):null;
 tx.create(ref,{hasIdentity:!!body.identity,...p,uid:claims.uid,email:user.email,status:'pending',environment:'production',privacyVersion:'2026-12-26',createdAt:at});return {status:'pending',...(notification?{notification}:{})};});
 };
}

