const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
export function management({auth,db,ownerUid,now=()=>new Date()}){
 return async (token,body)=>{
 let c;try{c=await auth.verifyIdToken(token,true)}catch{throw Error('Unauthorized')}
 if(!valid(c.uid)||c.email_verified!==true)throw Error('Forbidden');
 const user=await auth.getUser(c.uid);if(user.disabled||!user.emailVerified||user.email!==c.email)throw Error('Forbidden');
 const app=db.doc('productionProfessionalApplications/'+c.uid);
 if(body.action==='my_profile'){
  const a=await app.get();if(!a.exists||a.data().email!==user.email)throw Error('Forbidden');
  const p=a.data();const w=await db.doc('productionProfessionalWorkspaces/'+c.uid).get();return {status:p.status,displayName:p.displayName,profession:p.profession,council:p.council,registration:p.registration,region:p.region,locations:p.locations,areas:p.areas,clinicalEnabled:process.env.CUIDORA_REAL_CLINICAL_ENABLED==='true'&&w.exists&&w.data().ownerUid===c.uid&&w.data().environment==='production'&&w.data().clinicalEnabled===true};
 }
 if(!valid(ownerUid)||c.uid!==ownerUid)throw Error('Forbidden');
 if(body.action==='list'){
  const snap=await db.collection('productionProfessionalApplications').limit(100).get();
  return {applications:snap.docs.map(d=>{const p=d.data();return {uid:d.id,displayName:p.displayName,email:p.email,profession:p.profession,council:p.council,registration:p.registration,region:p.region,state:p.state,locations:p.locations,areas:p.areas,specialty:p.specialty,status:p.status};})};
 }
 if(body.action!=='approve'||!valid(body.uid)||body.uid===c.uid||typeof body.reference!=='string'||!body.reference.trim()||body.reference.length>160)throw Error('Invalid action');
 const target=await auth.getUser(body.uid);if(target.disabled||!target.emailVerified||target.customClaims?.cuidora_role||target.customClaims?.cuidora_tenant_id)throw Error('Forbidden');
 const ref=db.doc('productionProfessionalApplications/'+body.uid),workspace=db.doc('productionProfessionalWorkspaces/'+body.uid);
 return db.runTransaction(async tx=>{
  const a=await tx.get(ref),w=await tx.get(workspace);
  if(!a.exists||a.data().environment!=='production'||a.data().email!==target.email||a.data().status!=='pending'||w.exists)throw Error('Invalid action');
  const p=a.data(),at=now().toISOString();
  const licenseKey=[p.council,p.region,p.registration].map(x=>String(x||'').normalize('NFKD').replace(/[^a-zA-Z0-9]/g,'').toUpperCase()).join('_');
  const license=db.doc('productionProfessionalLicenses/'+licenseKey),l=await tx.get(license);if(l.exists)throw Error('Invalid duplicate');
  tx.create(license,{uid:body.uid,createdAt:at});
  tx.create(workspace,{ownerUid:body.uid,environment:'production',kind:'individual',clinicalEnabled:false,createdAt:at});
  tx.update(ref,{status:'approved',approvedAt:at,approvedBy:c.uid,verificationReference:body.reference.trim()});
  tx.create(db.collection('productionProfessionalAudit').doc(),{actorUid:c.uid,targetUid:body.uid,action:'approve',at});
  return {status:'approved',clinicalEnabled:false};
 });
 };
}
