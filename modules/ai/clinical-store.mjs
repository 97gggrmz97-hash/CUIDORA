// Clinical operations are server-only. No browser can directly read clinical Firestore paths.
// In production the caller supplies firebase-admin Auth and Firestore clients.
const ID = /^[a-zA-Z0-9_-]{1,100}$/;
const ROLES = new Set(['professional', 'clinic_admin']);
const KINDS = new Set(['therapy', 'next_session', 'home', 'progress']);
const MAX_BODY = 60000;
function validId(v) { return typeof v === 'string' && ID.test(v); }
function patientPath(tenantId, patientId) {
  if (!validId(tenantId) || !validId(patientId)) throw new Error('Invalid identifiers');
  return `tenants/${tenantId}/patients/${patientId}`;
}
function redactIdentifiers(value) {
  return value.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[email omitido]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,'[documento omitido]')
    .replace(/(?:\+?55\s*)?\(?\d{2}\)?[\s-]*9?\d{4}[\s-]*\d{4}\b/g,'[telefone omitido]');
}
function sanitizeText(text, max = 8000) {
  if (typeof text !== 'string' || !text.trim() || text.length > max) throw new Error('Invalid text');
  return text.trim();
}
function clinicianAllowed(staff, patient, uid) {
  return staff.role === 'clinic_admin' || (staff.role === 'professional' && Array.isArray(patient.professionalUids) && patient.professionalUids.includes(uid));
}
export function createClinicalStore({ auth, db, now = () => new Date(), uuid = () => crypto.randomUUID(), bootstrapAdminUid }) {
  if (typeof auth?.verifyIdToken !== 'function' || typeof db?.doc !== 'function' || typeof db?.runTransaction !== 'function') throw new Error('Trusted Firestore adapter missing');
  const patientsCollection = (tenant) => db.collection(`tenants/${tenant}/patients`);
  const patientRef = (scope) => db.doc(patientPath(scope.tenantId, scope.patientId));
  async function requestRegistration(token, {displayName,professionalRegistration}) {
    if(typeof token!=='string'||token.length<15||token.length>5000)throw Error('Unauthorized');
    let claims;try{claims=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
    if(!validId(claims.uid)||claims.email_verified!==true)throw Error('Forbidden');
    const name=sanitizeText(displayName,120), registration=sanitizeText(professionalRegistration,80);
    const ref=db.doc('professionalApplications/'+claims.uid);
    await db.runTransaction(async tx=>{
      const existing=await tx.get(ref);
      if(existing.exists)throw Error('Invalid application already exists');
      tx.create(ref,{uid:claims.uid,displayName:name,professionalRegistration:registration,status:'pending',createdAt:now().toISOString()});
    });
    return {status:'pending'};
  }
  // Single synthetic clinic enrollment; no caller-selected tenant or role.
  const enrollmentTenant='Clinica-teste';
  async function verifiedIdentity(token){
    if(typeof token!=='string'||token.length<15||token.length>5000)throw Error('Unauthorized');
    let c;try{c=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
    if(!validId(c.uid)||c.email_verified!==true||typeof c.email!=='string')throw Error('Forbidden');
    const u=await auth.getUser(c.uid);
    if(u.disabled||!u.emailVerified||u.email!==c.email)throw Error('Forbidden');
    return {uid:c.uid,user:u};
  }
  async function submitProfessional(token,input){
    const {uid,user}=await verifiedIdentity(token);
    if(user.customClaims?.cuidora_role)throw Error('Forbidden');
    const field=(k,max)=>sanitizeText(input[k],max);
    const displayName=field('displayName',120), profession=field('profession',60), council=field('council',20).toUpperCase(), registration=field('registration',40).toUpperCase(), state=field('state',2).toUpperCase(), city=field('city',100), specialty=field('specialty',120);
    const councils={Fonoaudiologia:'CRFa',Medicina:'CRM',Psicologia:'CRP',Fisioterapia:'CREFITO',Terapia_ocupacional:'CREFITO',Enfermagem:'COREN',Nutricao:'CRN',Odontologia:'CRO'};
    if(councils[profession]?.toUpperCase()!==council||!['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'].includes(state)||!/^[-A-Z0-9./ ]{2,40}$/.test(registration))throw Error('Invalid professional profile');
    const telephone=typeof input.telephone==='string'?input.telephone.trim():'';
    if(telephone&&!/^\+?[0-9 ()-]{10,22}$/.test(telephone))throw Error('Invalid professional profile');
    if(input.testAcknowledged!==true)throw Error('Invalid professional profile');
    const ref=db.doc('tenants/'+enrollmentTenant+'/applications/'+uid);
    await db.runTransaction(async tx=>{
      const prior=await tx.get(ref),staff=await tx.get(db.doc('tenants/'+enrollmentTenant+'/staff/'+uid));
      if(prior.exists||staff.exists)throw Error('Invalid application already exists');
      tx.create(ref,{uid,displayName,profession,council,registration,state,city,specialty,telephone,email:user.email,status:'pending',createdAt:now().toISOString(),synthetic:true});
    });
    return {status:'pending'};
  }
  async function assertManager(actor,tx){
    if(actor?.role!=='clinic_admin'||!validId(actor.uid)||!validId(actor.tenantId))throw Error('Forbidden');
    const ref=db.doc('tenants/'+actor.tenantId+'/staff/'+actor.uid),snap=await (tx?tx.get(ref):ref.get());
    if(!snap.exists||snap.data().active!==true||snap.data().role!=='clinic_admin')throw Error('Forbidden');
  }
  async function professionalDirectory(actor){
    await assertManager(actor);
    const base='tenants/'+actor.tenantId;
    const [a,b]=await Promise.all([db.collection(base+'/applications').limit(100).get(),db.collection(base+'/staff').limit(100).get()]);
    return {applications:a.docs.map(x=>({id:x.id,...x.data()})),staff:b.docs.filter(x=>x.data().role==='professional').map(x=>({id:x.id,...x.data()}))};
  }
  async function decideProfessional(actor,{uid,decision,verificationReference}){
    await assertManager(actor);
    if(!validId(uid)||uid===actor.uid||!['approve','reject','suspend','reactivate'].includes(decision))throw Error('Invalid professional action');
    const base='tenants/'+actor.tenantId,app=db.doc(base+'/applications/'+uid),member=db.doc(base+'/staff/'+uid);
    let target;
    if(decision==='approve'||decision==='reactivate'){
      target=await auth.getUser(uid);
      if(target.disabled||!target.emailVerified||(target.customClaims?.cuidora_tenant_id&&target.customClaims.cuidora_tenant_id!==actor.tenantId)||(target.customClaims?.cuidora_role&&target.customClaims.cuidora_role!=='professional'))throw Error('Forbidden');
    }
    await db.runTransaction(async tx=>{
      await assertManager(actor,tx);
      const a=await tx.get(app),m=await tx.get(member),at=now().toISOString();
      if(decision==='approve'||decision==='reject'){
        if(!a.exists||a.data().status!=='pending'||m.exists)throw Error('Invalid application state');
        const p=a.data();
        if(decision==='approve'){
          if(p.email!==target.email||p.synthetic!==true)throw Error('Forbidden');
          const evidence=sanitizeText(verificationReference,160);
          const normalized=p.registration.replace(/[^A-Z0-9]/g,'');
          if(!normalized)throw Error('Invalid professional profile');
          const index=db.doc(base+'/professionalLicenses/'+p.council+'_'+p.state+'_'+normalized);
          const existing=await tx.get(index);
          if(existing.exists)throw Error('Invalid duplicate registration');
          tx.create(index,{uid,createdAt:at});
          const {status,createdAt,...profile}=p;
          tx.create(member,{...profile,role:'professional',active:true,approvedBy:actor.uid,approvedAt:at,verificationReference:evidence});
        }
        tx.update(app,{status:decision==='approve'?'approved':'rejected',reviewedBy:actor.uid,reviewedAt:at});
      }else{
        if(!m.exists||m.data().role!=='professional'||(decision==='suspend'?m.data().active!==true:m.data().active!==false))throw Error('Invalid professional action');
        if(decision==='reactivate'&&m.data().email!==target.email)throw Error('Forbidden');
        tx.update(member,{active:decision==='reactivate',statusChangedAt:at,statusChangedBy:actor.uid});
      }
      tx.create(db.collection(base+'/audit').doc(),{actorId:actor.uid,targetUid:uid,action:'professional_'+decision,at});
    });
    return {status:decision};
  }
  async function activateProfessional(token){
    const {uid,user}=await verifiedIdentity(token);
    const existing=user.customClaims||{};
    if((existing.cuidora_tenant_id&&existing.cuidora_tenant_id!==enrollmentTenant)||(existing.cuidora_role&&existing.cuidora_role!=='professional'))throw Error('Forbidden');
    const m=await db.doc('tenants/'+enrollmentTenant+'/staff/'+uid).get();
    if(!m.exists||m.data().active!==true||m.data().role!=='professional'||m.data().email!==user.email)throw Error('Forbidden: Professional pending');
    await auth.setCustomUserClaims(uid,{...existing,cuidora_tenant_id:enrollmentTenant,cuidora_role:'professional'});
    return {activated:true,refreshRequired:true};
  }
  // Explicit bootstrap: only a pre-provisioned administrator of the fixed test clinic, authenticated
  // with Firebase and already authorized in the server-controlled staff document.
  async function bootstrapTestAdmin(token) {
    if(typeof token!=='string'||token.length<15||token.length>5000)throw Error('Unauthorized');
    let claims;try{claims=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
    const uid=claims.uid; let tenantId='Clinica-teste';
    if(!validId(uid)||typeof claims.email!=='string'||claims.firebase?.sign_in_provider!=='password')throw Error('Forbidden');
    if(claims.email_verified!==true)throw Error('Forbidden: Bootstrap email unverified');
    // Resolve only explicitly allowed spelling variants of the synthetic clinic.
    // Never grant privileges without an exact UID match in a server-controlled document.
    const candidates=['Clinica-teste','clinica-teste','Clínica-teste','clínica-teste'];
    const matches=[];
    for(const candidate of candidates){
      const member=await db.doc(`tenants/${candidate}/staff/${uid}`).get();
      if(member.exists)matches.push({candidate,member});
    }
    if(matches.length!==1)throw Error(matches.length?'Forbidden: Bootstrap ambiguous membership':'Forbidden: Bootstrap missing document');
    const {candidate,member:staff}=matches[0];tenantId=candidate;
    const explicitlyProvisioned=validId(bootstrapAdminUid)&&uid===bootstrapAdminUid;
    if(!explicitlyProvisioned&&(typeof staff.data().role!=='string'||staff.data().role.trim()!=='clinic_admin'))throw Error('Forbidden: Bootstrap invalid role');
    const memberData=staff.data();
    // Owner-approved recovery of a malformed test record only. Explicit suspension always wins.
    const recoverableActive=value=>value===true||(explicitlyProvisioned&&(value===undefined||value==='true'));
    if(!recoverableActive(memberData.active))throw Error('Forbidden: Bootstrap inactive membership');
    const user=await auth.getUser(uid);
    if(user.disabled||user.emailVerified!==true||user.email!==claims.email)throw Error('Forbidden: Bootstrap identity mismatch');
    const existing=user.customClaims||{};
    if((existing.cuidora_tenant_id&&existing.cuidora_tenant_id!==tenantId)||(existing.cuidora_role&&existing.cuidora_role!=='clinic_admin'))throw Error('Forbidden: Bootstrap conflicting role');
    if(!validId(tenantId))throw Error('Forbidden');
    if(memberData.role!=='clinic_admin'||memberData.active!==true){
      const memberRef=db.doc(`tenants/${tenantId}/staff/${uid}`);
      await db.runTransaction(async tx=>{
        const current=await tx.get(memberRef);
        if(!current.exists||!recoverableActive(current.data().active)||current.data().active!==memberData.active||current.data().role!==memberData.role||(!explicitlyProvisioned&&(typeof current.data().role!=='string'||current.data().role.trim()!=='clinic_admin')))throw Error('Forbidden');
        tx.update(memberRef,{role:'clinic_admin',active:true});
        tx.create(db.collection(`tenants/${tenantId}/audit`).doc(),{actorId:uid,action:explicitlyProvisioned?'owner_authorized_test_admin_repair':'admin_role_whitespace_repaired',at:now().toISOString()});
      });
    }
    if(existing.cuidora_tenant_id!==tenantId||existing.cuidora_role!=='clinic_admin'){
      await auth.setCustomUserClaims(uid,{...existing,cuidora_tenant_id:tenantId,cuidora_role:'clinic_admin'});
      await db.collection(`tenants/${tenantId}/audit`).add({actorId:uid,action:'synthetic_admin_bootstrap',at:now().toISOString()});
    }
    return {activated:true,refreshRequired:true};
  }
  async function authenticate(token) {
    if (typeof token !== 'string' || token.length < 15 || token.length > 5000) throw new Error('Unauthorized');
    let claims;try{claims=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
    const uid = claims.uid; const tenantId = claims.cuidora_tenant_id;
    if (!validId(uid) || !validId(tenantId) || claims.cuidora_role !== 'professional' && claims.cuidora_role !== 'clinic_admin') throw new Error('Forbidden');
    const staffDoc = await db.doc(`tenants/${tenantId}/staff/${uid}`).get();
    const staff = staffDoc.exists ? staffDoc.data() : null;
    if (!staff || staff.active !== true || !ROLES.has(staff.role) || staff.role !== claims.cuidora_role) throw new Error('Forbidden');
    return { uid, tenantId, role: staff.role };
  }
  async function authorize(actor, patientId, permission) {
    if (!actor || !validId(actor.uid) || !validId(actor.tenantId) || !validId(patientId)) throw new Error('Forbidden');
    if (!['clinical_ai', 'clinical_ai_review', 'clinical_record'].includes(permission)) throw new Error('Forbidden');
    const staffRef = db.doc(`tenants/${actor.tenantId}/staff/${actor.uid}`);
    const [memberDoc, pDoc] = await Promise.all([staffRef.get(), db.doc(patientPath(actor.tenantId, patientId)).get()]);
    const staff = memberDoc.exists ? memberDoc.data() : null;
    const patient = pDoc.exists ? pDoc.data() : null;
    if (!staff || staff.active !== true || staff.role !== actor.role || !patient || patient.active === false || !clinicianAllowed(staff, patient, actor.uid)) throw new Error('Forbidden');
    if ((permission === 'clinical_ai' || permission === 'clinical_ai_review') && patient.aiEnabled !== true) throw new Error('Forbidden');
    return { tenantId: actor.tenantId, patientId, actorId: actor.uid, role: actor.role };
  }
  async function listPatients(actor) {
    if (!actor?.tenantId || !validId(actor.uid)) throw new Error('Forbidden');
    const docs = await patientsCollection(actor.tenantId).limit(100).get();
    return docs.docs.filter(doc => {
      const p = doc.data();return p.active !== false && (actor.role === 'clinic_admin' || Array.isArray(p.professionalUids) && p.professionalUids.includes(actor.uid));
    }).map(doc => ({ id:doc.id, displayName:doc.data().displayName || 'Paciente', active:doc.data().active !== false }));
  }
  async function createPatient(actor, {displayName}) {
    if (actor.role !== 'clinic_admin') throw new Error('Forbidden');
    const name = sanitizeText(displayName, 120);
    const ref = patientsCollection(actor.tenantId).doc();
    await ref.create({ displayName:name, professionalUids:[], aiEnabled:false, active:true, createdBy:actor.uid, createdAt:now().toISOString() });
    await audit({tenantId:actor.tenantId,patientId:ref.id,actorId:actor.uid},{action:'patient_created'});
    return { id:ref.id, displayName:name };
  }
  async function configurePatient(actor, patientId, {professionalUids,aiEnabled,authorizationReference}={}) {
    if (actor.role !== 'clinic_admin') throw new Error('Forbidden');
    const scope=await authorize(actor,patientId,'clinical_record');
    const changes={};
    if(professionalUids!==undefined){
      if(!Array.isArray(professionalUids)||professionalUids.length>30||professionalUids.some(id=>!validId(id)))throw Error('Invalid professionals');
      const unique=[...new Set(professionalUids)];
      for(const uid of unique){const staff=await db.doc(`tenants/${actor.tenantId}/staff/${uid}`).get();if(!staff.exists||staff.data().active!==true||staff.data().role!=='professional')throw Error('Invalid professionals');}
      changes.professionalUids=unique;
    }
    if(aiEnabled!==undefined){
      if(typeof aiEnabled!=='boolean')throw Error('Invalid AI permission');
      if(aiEnabled){changes.aiAuthorizationReference=sanitizeText(authorizationReference,160);changes.aiAuthorizedAt=now().toISOString();}else{changes.aiAuthorizationReference=null;changes.aiAuthorizedAt=null;}
      changes.aiEnabled=aiEnabled;
    }
    if(!Object.keys(changes).length)throw Error('Invalid request');
    await patientRef(scope).update(changes);
    await audit(scope,{action:'patient_access_configured',fields:Object.keys(changes)});
    return {configured:true};
  }
  async function addRecord(actor, patientId, text, aiSummary, session) {
    let timing=null;
    if(session!==undefined){
      const {date,start,end}=session||{};
      const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
      if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||typeof start!=='string'||typeof end!=='string'||!time.test(start)||!time.test(end))throw Error('Invalid session timing');
      const mins=v=>Number(v.slice(0,2))*60+Number(v.slice(3));
      const durationMinutes=mins(end)-mins(start);
      if(durationMinutes<=0)throw Error('Invalid session timing');
      timing={date,start,end,durationMinutes,timeZone:'America/Sao_Paulo'};
    }
    let sessionNumber=null;
    const scope = await authorize(actor, patientId, 'clinical_record');
    const body = sanitizeText(text, 8000);
    // Explicit professional-curated summary, not the raw clinical note, goes to Claude.
    const minimum = aiSummary == null || aiSummary === '' ? null : sanitizeText(aiSummary, 4000);
    const record = patientRef(scope).collection('records').doc();
    await db.runTransaction(async tx=>{
      const staff=await tx.get(db.doc(`tenants/${scope.tenantId}/staff/${actor.uid}`));
      const patient=await tx.get(patientRef(scope));
      if(!staff.exists||staff.data().active!==true||staff.data().role!==actor.role||!patient.exists||patient.data().active===false||!clinicianAllowed(staff.data(),patient.data(),actor.uid))throw Error('Forbidden');
      if(timing){
        const prior=patient.data().sessionCount??0;
        if(!Number.isSafeInteger(prior)||prior<0||prior>=Number.MAX_SAFE_INTEGER)throw Error('Invalid session counter');
        sessionNumber=prior+1;
        tx.update(patientRef(scope),{sessionCount:sessionNumber});
      }
      tx.create(record,{text:body,aiSummary:minimum,status:'finalized',origin:'manual',authorId:actor.uid,createdAt:now().toISOString(),...(timing?{session:{...timing,number:sessionNumber}}:{})});
      tx.create(db.collection(`tenants/${scope.tenantId}/audit`).doc(),{actorId:actor.uid,patientId,action:'record_created',recordId:record.id,at:now().toISOString(),...(timing?{sessionNumber,...timing}:{})});
    });
    return {id:record.id,status:'finalized',...(timing?{session:{...timing,number:sessionNumber}}:{})};
  }
  async function listRecords(actor, patientId) {
    const scope = await authorize(actor, patientId, 'clinical_record');
    const snap=await patientRef(scope).collection('records').orderBy('createdAt','desc').limit(100).get();
    return snap.docs.map(d=>({id:d.id,...d.data()}));
  }
  async function loadContext(scope) {
    const actor={uid:scope.actorId,tenantId:scope.tenantId,role:scope.role};
    await authorize(actor,scope.patientId,'clinical_ai');
    const snap=await patientRef(scope).collection('records').orderBy('createdAt','desc').limit(100).get();
    const records=snap.docs.filter(d=>d.data().status==='finalized' && typeof d.data().aiSummary==='string' && d.data().aiSummary.length > 0)
      .map(d=>({id:d.id,text:redactIdentifiers(d.data().aiSummary),status:'finalized',...(Number.isSafeInteger(d.data().session?.durationMinutes)?{durationMinutes:d.data().session.durationMinutes,sessionNumber:d.data().session.number}:{})}));
    // AI input is limited to finalised, minimally scoped records.
    while (JSON.stringify(records).length>MAX_BODY && records.length>1) records.pop();
    return {patientId:scope.patientId,tenantId:scope.tenantId,records};
  }
  async function consumeQuota(scope) {
    const day=now().toISOString().slice(0,10).replaceAll('-','');
    const counter=db.doc(`tenants/${scope.tenantId}/aiUsage/${day}-${scope.actorId}`);
    await db.runTransaction(async tx=>{
      const previous=await tx.get(counter);
      const count=previous.exists?previous.data().count:0;
      if(!Number.isSafeInteger(count)||count>=20)throw Error('Daily AI limit reached');
      tx.set(counter,{count:count+1,day,actorId:scope.actorId},{merge:true});
    });
  }
  async function saveDraft(scope,draft) {
    if(!KINDS.has(draft.kind)||draft.status!=='pending_review')throw Error('Invalid draft');
    const ref=patientRef(scope).collection('aiDrafts').doc();
    const obj={...draft,tenantId:scope.tenantId,patientId:scope.patientId,authorId:scope.actorId,version:0,createdAt:now().toISOString()};
    await db.runTransaction(async tx=>{
      const staff=await tx.get(db.doc(`tenants/${scope.tenantId}/staff/${scope.actorId}`));
      const patient=await tx.get(patientRef(scope));
      if(!staff.exists||staff.data().active!==true||staff.data().role!==scope.role||!patient.exists||patient.data().active===false||patient.data().aiEnabled!==true||!clinicianAllowed(staff.data(),patient.data(),scope.actorId))throw Error('Forbidden');
      tx.create(ref,obj);
    });
    return {id:ref.id,...obj};
  }
  async function audit(scope,item) {
    await db.collection(`tenants/${scope.tenantId}/audit`).add({...item,actorId:scope.actorId,patientId:scope.patientId,at:now().toISOString()});
  }
  async function listDrafts(actor,patientId) {
    const scope=await authorize(actor,patientId,'clinical_record');
    const patient=await patientRef(scope).get();if(patient.data()?.aiEnabled!==true)return [];
    const snap=await patientRef(scope).collection('aiDrafts').orderBy('createdAt','desc').limit(30).get();
    return snap.docs.map(d=>({id:d.id,...d.data()}));
  }
  async function transaction(callback) {
    return db.runTransaction(async firestoreTx=>{
      const tx={
        async assertPermission(scope){
          // Re-check permissions inside the transaction, not only before it.
          const staff=await firestoreTx.get(db.doc(`tenants/${scope.tenantId}/staff/${scope.actorId}`));
          const patient=await firestoreTx.get(patientRef(scope));
          if(!staff.exists || staff.data().active!==true || staff.data().role!==scope.role || !patient.exists || patient.data().active===false || patient.data().aiEnabled!==true || !clinicianAllowed(staff.data(),patient.data(),scope.actorId))throw Error('Forbidden');
        },
        async getDraft(scope,id){
          if(!validId(id))throw Error('Invalid draft ID');
          const doc=await firestoreTx.get(patientRef(scope).collection('aiDrafts').doc(id));
          return doc.exists?{id:doc.id,...doc.data()}:null;
        },
        async appendRecord(scope,item){
          if(!KINDS.has(item.kind))throw Error('Invalid kind');
          // Do not let AI source records become instructions. Only approved content persists.
          const record=patientRef(scope).collection('records').doc();
          firestoreTx.create(record,{...item,text:JSON.stringify({summary:item.summary,suggestions:item.suggestions,limitations:item.limitations}),aiSummary:null,origin:'ai_approved',createdAt:now().toISOString()});
        },
        async updateDraft(scope,id,patch){ firestoreTx.update(patientRef(scope).collection('aiDrafts').doc(id),{...patch,reviewedAt:now().toISOString()}); },
        async audit(scope,item){ const ref=db.collection(`tenants/${scope.tenantId}/audit`).doc();firestoreTx.create(ref,{...item,actorId:scope.actorId,patientId:scope.patientId,at:now().toISOString()}); }
      };
      return callback(tx);
    });
  }
  return { bootstrapTestAdmin, requestRegistration, submitProfessional, professionalDirectory, decideProfessional, activateProfessional, authenticate, authorize, listPatients, createPatient, configurePatient, addRecord, listRecords, loadContext, saveDraft, consumeQuota, audit, listDrafts, transaction };
}
export { patientPath };
