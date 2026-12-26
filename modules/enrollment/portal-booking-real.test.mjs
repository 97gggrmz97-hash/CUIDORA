
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeRealBooking } from './portal-booking-real.mjs';
import { pack } from './clinical-storage.mjs';

// Chave exclusivamente ficticia para testes.
process.env.CUIDORA_CLINICAL_KEY_V1 = 'ab'.repeat(32);

function setup() {
  const rows = new Map();

  const account = 'patient1';
  const owner = 'professional1';
  const patient = 'record1';
  const request = 'request1';
  const mail = 'patient@example.test';

  const base = `clinicalWorkspaces/${owner}`;
  const link = `portalRegistrations/${account}/requests/${request}`;
  const admission = `${base}/admissions/${request}`;
  const record = `${base}/patients/${patient}`;
  const workspace = `productionProfessionalWorkspaces/${owner}`;
  const application = `productionProfessionalApplications/${owner}`;

  rows.set(application, {
    uid: owner,
    status: 'approved',
    environment: 'production',
    clinic: { id: 'clinic1', role: 'professional' }
  });

  rows.set(workspace, {
    ownerUid: owner,
    environment: 'production',
    clinicalEnabled: true,
    grantEpoch: 1
  });

  rows.set(link, {
    owner,
    patient,
    status: 'linked',
    clinic: 'clinic1',
    epoch: 1
  });

  rows.set(admission, {
    account,
    patient,
    status: 'linked',
    clinic: 'clinic1',
    epoch: 1,
    ...pack(admission, { mail })
  });

  rows.set(record, {
    ownerUid: owner,
    clinicId: 'clinic1',
    status: 'active',
    ...pack(record, {
      birthDate: '1990-01-01',
      email: mail
    })
  });

  function doc(path) {
    return {
      path,
      collection: name => ({
        limit: () => ({
          query: `${path}/${name}`
        })
      })
    };
  }

  function snapshot(path) {
    return {
      exists: rows.has(path),
      ref: doc(path),
      data: () => structuredClone(rows.get(path))
    };
  }

  const db = { doc };

  const tx = {
    get: async ref => {
      if (ref.query) {
        return {
          docs: [...rows.keys()]
            .filter(k =>
              k.startsWith(ref.query + '/') &&
              !k.slice(ref.query.length + 1).includes('/')
            )
            .map(snapshot)
        };
      }
      return snapshot(ref.path);
    }
  };

  const claims = {
    uid: account,
    email: mail,
    email_verified: true
  };

  const authorize = (extra = {}) =>
    authorizeRealBooking({
      db,
      tx,
      claims,
      requestId: request,
      now: () => new Date('2026-12-26T12:00:00Z'),
      ...extra
    });

  return {
    rows, authorize, claims, link,
    admission, record, workspace, application
  };
}

test('allows verified linked adult patient', async () => {
  const s = setup();
  const result = await s.authorize();

  assert.equal(result.patientId, 'record1');
  assert.equal(result.ownerUid, 'professional1');
  assert.equal(result.clinicId, 'clinic1');
  assert.equal(result.role, 'patient');
});

test('rejects another account', async () => {
  const s = setup();

  await assert.rejects(
    s.authorize({
      claims: { ...s.claims, uid: 'intruder' }
    }),
    /Forbidden/
  );
});

test('rejects unverified email', async () => {
  const s = setup();

  await assert.rejects(
    s.authorize({
      claims: { ...s.claims, email_verified: false }
    }),
    /Forbidden/
  );
});

test('rejects revoked patient link', async () => {
  const s = setup();
  s.rows.get(s.link).status = 'cancelled';

  await assert.rejects(s.authorize(), /Forbidden/);
});

test('rejects revoked admission', async () => {
  const s = setup();
  s.rows.get(s.admission).status = 'cancelled';

  await assert.rejects(s.authorize(), /Forbidden/);
});

test('rejects another clinic', async () => {
  const s = setup();
  s.rows.get(s.record).clinicId = 'clinic2';

  await assert.rejects(s.authorize(), /Forbidden/);
});

test('rejects suspended workspace', async () => {
  const s = setup();
  s.rows.get(s.workspace).clinicalEnabled = false;

  await assert.rejects(s.authorize(), /Forbidden/);
});

test('rejects outdated authorization', async () => {
  const s = setup();
  s.rows.get(s.workspace).grantEpoch = 2;

  await assert.rejects(s.authorize(), /Forbidden/);
});

test('rejects inactive patient', async () => {
  const s = setup();
  s.rows.get(s.record).status = 'suspended';

  await assert.rejects(s.authorize(), /Forbidden/);
});

test('rejects changed email', async () => {
  const s = setup();

  await assert.rejects(
    s.authorize({
      claims: {
        ...s.claims,
        email: 'other@example.test'
      }
    }),
    /Forbidden/
  );
});

test('minor requires authorized legal guardian', async () => {
  const s = setup();

  Object.assign(s.rows.get(s.record), pack(s.record, {
    birthDate: '2020-01-01',
    email: 'patient@example.test'
  }));

  await assert.rejects(s.authorize(), /Forbidden/);

  const guardian = `${s.record}/guardians/guardian1`;

  s.rows.set(guardian, {
    active: true,
    ...pack(guardian, {
      legalRepresentative: true,
      email: 'patient@example.test'
    })
  });

  await s.authorize();

  s.rows.get(guardian).active = false;

  await assert.rejects(s.authorize(), /Forbidden/);
});
