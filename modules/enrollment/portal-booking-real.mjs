
import { unpack, sameWorkspace } from './clinical-storage.mjs';
import { minor } from './registry.mjs';
import { validDate } from './agenda.mjs';

const validId = x =>
  typeof x === 'string' &&
  /^[A-Za-z0-9_-]{1,128}$/.test(x);

const deny = () => {
  throw Error('Forbidden');
};

export async function authorizeRealBooking({
  db, tx, claims, requestId, now = () => new Date(), auth
}) {
  if (
    !validId(claims?.uid) ||
    claims.email_verified !== true ||
    typeof claims.email !== 'string' ||
    !validId(requestId)
  ) deny();

  const uid = claims.uid;
  const mail = claims.email.toLowerCase();

  const link = await tx.get(db.doc(
    `portalRegistrations/${uid}/requests/${requestId}`
  ));

  if (!link.exists) deny();

  const l = link.data();

  if (
    l.status !== 'linked' ||
    !validId(l.owner) ||
    !validId(l.patient)
  ) deny();

  const owner = l.owner;
  const patientId = l.patient;
  const base = `clinicalWorkspaces/${owner}`;

  const patientRef = db.doc(
    `${base}/patients/${patientId}`
  );

  const [application, workspace, admission, patient] =
    await Promise.all([
      tx.get(db.doc(
        `productionProfessionalApplications/${owner}`
      )),
      tx.get(db.doc(
        `productionProfessionalWorkspaces/${owner}`
      )),
      tx.get(db.doc(
        `${base}/admissions/${requestId}`
      )),
      tx.get(patientRef)
    ]);

  if (
    !application.exists ||
    !workspace.exists ||
    !admission.exists ||
    !patient.exists
  ) deny();

  const a = application.data();
  const w = workspace.data();
  const r = admission.data();
  const p = patient.data();

  const clinic = a.clinic?.id || null;
  const epoch = w.grantEpoch || 0;

  if (
    a.uid !== owner ||
    a.status !== 'approved' ||
    (a.clinic && (a.clinic.role !== 'professional' || !validId(a.clinic.id))) ||
    !Number.isSafeInteger(epoch) || epoch < 0 ||
    a.environment !== 'production' ||
    w.ownerUid !== owner ||
    w.environment !== 'production' ||
    w.clinicalEnabled !== true ||
    l.clinic !== clinic ||
    l.epoch !== epoch ||
    r.clinic !== clinic ||
    r.epoch !== epoch ||
    r.status !== 'linked' ||
    r.account !== uid ||
    r.patient !== patientId ||
    p.status !== 'active' ||
    !Object.hasOwn(p,'clinicId') || p.clinicId !== clinic ||
    !p.protectedV1 ||
    !r.protectedV1 ||
    !sameWorkspace(p, a, owner)
  ) deny();

  if (auth) {
    const user = await auth.getUser(owner);
    if (user.disabled || user.emailVerified !== true || user.email !== a.email || user.customClaims?.cuidora_role || user.customClaims?.cuidora_tenant_id) deny();
  }

  const authorized = unpack(
    admission.ref.path, r
  );

  if (authorized.mail !== mail) deny();

  const person = unpack(patientRef.path, p);

  if (!validDate(person.birthDate) || person.birthDate < '1900-01-01' || person.birthDate > new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(now())) deny();

  let allowed =
    !minor(person.birthDate, now()) &&
    person.email === mail;

  let financialAuthorized=allowed,contactPhone=allowed?(person.whatsapp||person.phone||null):null;
  if (!allowed) {
    const guardians = await tx.get(
      patientRef.collection('guardians').limit(30)
    );

    allowed = guardians.docs.some(doc => {
      const data = doc.data();

      if (
        data.active !== true ||
        !data.protectedV1
      ) return false;

      const g = unpack(doc.ref.path, data);

      const match=g.legalRepresentative === true && g.email === mail;
      if(match){contactPhone=g.whatsapp||g.phone||null;if(g.financial===true)financialAuthorized=true;}
      return match;
    });
  }

  if (!allowed) deny();

  return {
    accountUid: uid,
    ownerUid: owner,
    patientId,
    clinicId: clinic,
    epoch,
    patientName: person.preferredName || person.name || 'Paciente',
    professionalName: a.displayName || a.name || 'Profissional',
    financialAuthorized,contactPhone,
    role: 'patient'
  };
}
