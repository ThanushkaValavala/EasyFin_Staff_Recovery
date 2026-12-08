const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const flow = require('../src/controllers/recoveryFlowController');
const {
  computeCompleteScreenState,
  validateRecoveryForm,
  buildUpcomingVisitReminder,
} = require('../mobile/src/utils/recoveryForm');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createMockBranchModels() {
  const sessions = [];
  const evidences = [];
  const trackingPoints = [];
  const staffUpdates = [];

  const makeDoc = (store, data) => {
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      ...data,
      async save() {
        const idx = store.findIndex((d) => d._id.equals(this._id));
        if (idx >= 0) store[idx] = this;
        else store.push(this);
        return this;
      },
    };
    return doc;
  };

  const matchQuery = (doc, query = {}) => {
    for (const [k, v] of Object.entries(query)) {
      if (k === '$or') {
        if (!v.some((sub) => matchQuery(doc, sub))) return false;
      } else if (v && typeof v === 'object' && v.$in) {
        if (!v.$in.some((item) => String(item) === String(doc[k]))) return false;
      } else if (v && typeof v === 'object' && '$ne' in v) {
        if (doc[k] === v.$ne) return false;
      } else if (String(doc[k]) !== String(v)) {
        return false;
      }
    }
    return true;
  };

  const wrapResult = (val) => ({
    lean: async () => val,
    sort: () => wrapResult(val),
    limit: () => wrapResult(val),
    select: () => wrapResult(val),
    then: (resolve, reject) => Promise.resolve(val).then(resolve, reject),
  });

  const RecoverySession = {
    async create(data) {
      const doc = makeDoc(sessions, {
        status: 'ACTIVE',
        outcome: 'PENDING',
        cases: [],
        ...data,
      });
      sessions.push(doc);
      return doc;
    },
    findOne(query) {
      const found = sessions.find((s) => matchQuery(s, query)) || null;
      return wrapResult(found);
    },
    find(query) {
      const list = sessions.filter((s) => matchQuery(s, query));
      return wrapResult(list);
    },
    async updateOne(query, update) {
      const found = sessions.find((s) => matchQuery(s, query));
      if (!found) return { modifiedCount: 0 };
      if (update && update.$set) Object.assign(found, update.$set);
      return { modifiedCount: 1 };
    },
    async deleteOne(query) {
      const idx = sessions.findIndex((s) => matchQuery(s, query));
      if (idx >= 0) sessions.splice(idx, 1);
    },
  };

  const Evidence = {
    async create(data) {
      const doc = makeDoc(evidences, data);
      evidences.push(doc);
      return doc;
    },
    find(query) {
      const list = evidences.filter((e) => matchQuery(e, query));
      return wrapResult(list);
    },
    async deleteOne(query) {
      const idx = evidences.findIndex((e) => matchQuery(e, query));
      if (idx >= 0) evidences.splice(idx, 1);
    },
  };

  const TrackingPoint = {
    async create(data) {
      const doc = makeDoc(trackingPoints, data);
      trackingPoints.push(doc);
      return doc;
    },
    async insertMany(docs) {
      docs.forEach((d) => trackingPoints.push(makeDoc(trackingPoints, d)));
      return docs;
    },
    find(query) {
      return wrapResult(trackingPoints.filter((p) => matchQuery(p, query)));
    },
  };

  const Assignment = {
    find: () => wrapResult([]),
    findOne: () => wrapResult(null),
    updateMany: async () => ({ modifiedCount: 0 }),
    updateOne: async () => ({ modifiedCount: 0 }),
  };

  const Staff = {
    async findOneAndUpdate(query, update) {
      staffUpdates.push({ query, update });
      return null;
    },
  };

  const Customer = {
    findOne: () => wrapResult(null),
    updateOne: async () => ({ modifiedCount: 0 }),
  };

  return {
    models: { RecoverySession, Evidence, TrackingPoint, Assignment, Staff, Customer },
    stores: { sessions, evidences, trackingPoints, staffUpdates },
  };
}

describe('Recovery Workflow Targeted Changes', () => {
  it('1. Feature flags disable speedometer while keeping speech-to-text enabled', () => {
    const featuresSrc = readRepoFile('mobile/src/config/features.js');
    assert.match(featuresSrc, /export const SPEEDOMETER_ENABLED\s*=\s*false/);
    assert.match(featuresSrc, /export const SPEECH_TO_TEXT_ENABLED\s*=\s*true/);
    assert.ok(fs.existsSync(path.join(__dirname, '../mobile/src/utils/speedometerCheck.js')));
  });

  it('2. StartRecoveryScreen bypasses speedometer, keeps Walk/Bike/Car/Other, and uses single Person to meet input', () => {
    const src = readRepoFile('mobile/src/screens/StartRecoveryScreen.js');

    // Existing 4 modes preserved, no Bus mode introduced
    assert.match(src, /key:\s*'WALK'/);
    assert.match(src, /key:\s*'BIKE'/);
    assert.match(src, /key:\s*'CAR'/);
    assert.match(src, /key:\s*'OTHER'/);
    assert.doesNotMatch(src, /key:\s*'BUS'/);

    // Speedometer gated by SPEEDOMETER_ENABLED but preserved
    assert.match(src, /requiresPhoto:\s*SPEEDOMETER_ENABLED/);
    assert.match(src, /const needsPhoto = SPEEDOMETER_ENABLED &&/);
    assert.match(src, /takeSpeedometer/);
    assert.match(src, /checkHasNumbers/);

    // Numeric person count removed from visible workflow; replaced by Person to meet
    assert.doesNotMatch(src, /Number of persons you want to visit/);
    assert.doesNotMatch(src, /Enter a number \(1–10\)/);
    assert.match(src, /Person to meet \*/);
    assert.match(src, /Location you want to visit \*/);
    assert.match(src, /\/places\/search/);
  });

  it('3. CompleteScreen enforces mandatory remarks, Visited vs Not Visited branches, and camera-only proof photo', () => {
    const src = readRepoFile('mobile/src/screens/CompleteScreen.js');

    // Speedometer bypassed via SPEEDOMETER_ENABLED, code preserved
    assert.match(src, /const needsEndPhoto = SPEEDOMETER_ENABLED &&/);
    assert.match(src, /\{SPEEDOMETER_ENABLED \? \(/);
    assert.match(src, /takeEndingPhoto/);

    // Voice translation/remarks preserved and mandatory
    assert.match(src, /<SpeechToEnglish/);
    assert.match(src, /1\. Voice Translation & Remarks \*/);

    // Proof photo field label and camera-only capture (no gallery, no speedometer check)
    assert.match(src, /4\. Upload a picture for proof of recovery \*/);
    assert.match(src, /launchCameraAsync/);
    assert.doesNotMatch(src, /launchImageLibraryAsync/);

    const takeProofIdx = src.indexOf('const takeProofPhoto');
    const setVisitedIdx = src.indexOf('const setVisitedName');
    assert.ok(takeProofIdx > 0 && setVisitedIdx > takeProofIdx);
    const takeProofBody = src.slice(takeProofIdx, setVisitedIdx);
    assert.doesNotMatch(takeProofBody, /checkHasNumbers/);

    // Not Visited uses DateCalendar for Next Follow-up Date (no recovery form, no manual text input)
    assert.match(src, /3\. Next Follow-up Date \*/);
    assert.match(src, /title="Select Next Follow-up Date"/);
    assert.match(src, /customerMet === true \?[\s\S]*Recovery Form \*[\s\S]*customerMet === false \?[\s\S]*Next Follow-up Date \*/);
  });

  it('4. computeCompleteScreenState enforces workflow validation for both Visited and Not Visited', () => {
    const validForm = validateRecoveryForm(
      {
        visitsCount: '2',
        visitsMetCount: '1',
        amountCollected: '500',
        nextVisitDate: '2099-12-20',
        promisedAmount: '1000',
        addressNotFound: false,
      },
      { todayKey: '2026-12-08' }
    );
    assert.strictEqual(validForm.valid, true);

    // Missing remarks blocks both outcomes
    const noRemarks = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: true,
      visitedNames: ['Ramesh'],
      visitRemarks: '   ',
      recoveryForm: validForm.value,
      hasProofPhoto: true,
    });
    assert.strictEqual(noRemarks.canEndRecovery, false);
    assert.strictEqual(noRemarks.canFillForm, false);

    // Visited: requires form AND proof photo
    const visitedNoForm = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: true,
      visitedNames: ['Ramesh'],
      visitRemarks: 'Paid partial amount',
      recoveryForm: null,
      hasProofPhoto: true,
    });
    assert.strictEqual(visitedNoForm.canFillForm, true);
    assert.strictEqual(visitedNoForm.canEndRecovery, false);

    const visitedNoPhoto = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: true,
      visitedNames: ['Ramesh'],
      visitRemarks: 'Paid partial amount',
      recoveryForm: validForm.value,
      hasProofPhoto: false,
    });
    assert.strictEqual(visitedNoPhoto.canEndRecovery, false);

    const visitedComplete = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: true,
      visitedNames: ['Ramesh'],
      visitRemarks: 'Paid partial amount',
      recoveryForm: validForm.value,
      hasProofPhoto: true,
    });
    assert.strictEqual(visitedComplete.canEndRecovery, true);

    // Not Visited: does NOT require recoveryForm, requires nextFollowUpDate AND proof photo
    const notVisitedNoDate = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: false,
      visitedNames: [],
      visitRemarks: 'House locked',
      recoveryForm: null,
      nextFollowUpDate: '',
      hasProofPhoto: true,
    });
    assert.strictEqual(notVisitedNoDate.canEndRecovery, false);

    const notVisitedNoPhoto = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: false,
      visitedNames: [],
      visitRemarks: 'House locked',
      recoveryForm: null,
      nextFollowUpDate: '2099-12-25',
      hasProofPhoto: false,
    });
    assert.strictEqual(notVisitedNoPhoto.canEndRecovery, false);

    const notVisitedComplete = computeCompleteScreenState({
      needsEndPhoto: false,
      customerMet: false,
      visitedNames: [],
      visitRemarks: 'House locked',
      recoveryForm: null,
      nextFollowUpDate: '2099-12-25',
      hasProofPhoto: true,
    });
    assert.strictEqual(notVisitedComplete.canEndRecovery, true);
  });

  it('5. buildUpcomingVisitReminder handles both Visited nextVisitDate and Not Visited nextFollowUpDate', () => {
    const reminder = buildUpcomingVisitReminder(
      [
        {
          customerNames: ['Suresh'],
          recoveryForm: { nextVisitDate: '2099-12-20' },
        },
        {
          plannedNames: ['Mahesh'],
          nextFollowUpDate: '2099-12-18',
        },
      ],
      new Date('2026-12-08T00:00:00Z')
    );
    assert.ok(reminder);
    assert.strictEqual(reminder.nearest.dateKey, '2099-12-18');
    assert.strictEqual(reminder.nearest.namesText, 'Mahesh');
    assert.strictEqual(reminder.others[0].dateKey, '2099-12-20');
    assert.strictEqual(reminder.others[0].namesText, 'Suresh');
  });

  it('6. Backend startWithPhoto allows WALK/BIKE/CAR/OTHER without speedometer photo and validates vehicleNumber for BIKE/CAR', async () => {
    const agentId = new mongoose.Types.ObjectId();

    for (const mode of ['WALK', 'OTHER', 'BIKE', 'CAR']) {
      const { models, stores } = createMockBranchModels();
      const needsVehicle = mode === 'BIKE' || mode === 'CAR';
      const req = {
        branch: 'Branch 1',
        agent: { _id: agentId },
        models,
        body: {
          vehicleType: mode,
          vehicleNumber: needsVehicle ? 'KA01AB1234' : '',
          deviceSessionId: `DSK-${mode}-${Date.now()}`,
          initialLocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 8 },
          plannedLocation: { name: 'Sarjapur', latitude: 12.9, longitude: 77.6 },
          plannedPersonCount: 1,
          plannedNames: ['Ramesh'],
        },
      };
      const res = createMockRes();
      await flow.startWithPhoto(req, res);
      assert.strictEqual(res.statusCode, 201, `Expected 201 for ${mode}, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.session.vehicleType, mode);
      assert.deepStrictEqual(stores.sessions[0].plannedNames, ['Ramesh']);
      assert.strictEqual(stores.sessions[0].startSpeedometerEvidenceId, '');
    }

    // Invalid vehicle number for BIKE/CAR is still rejected
    const { models } = createMockBranchModels();
    const badReq = {
      branch: 'Branch 1',
      agent: { _id: agentId },
      models,
      body: {
        vehicleType: 'BIKE',
        vehicleNumber: '12',
        deviceSessionId: 'DSK-BAD-BIKE',
      },
    };
    const badRes = createMockRes();
    await flow.startWithPhoto(badReq, badRes);
    assert.strictEqual(badRes.statusCode, 400);
  });

  it('7. Backend finishSession saves Visited Customer (recoveryForm + proofPhoto) and Not Visited Customer (nextFollowUpDate + proofPhoto) to branch DB', async () => {
    const agentId = new mongoose.Types.ObjectId();
    const { models, stores } = createMockBranchModels();

    const visitedSess = await models.RecoverySession.create({
      sessionId: 'SESS-VISITED-1',
      agentId,
      staffId: agentId.toString(),
      vehicleType: 'BIKE',
      vehicleNumber: 'KA01AB1234',
      status: 'ACTIVE',
      startTime: new Date(Date.now() - 60000),
    });

    const proofFile = {
      fieldname: 'proofPhoto',
      originalname: 'proof.jpg',
      mimetype: 'image/jpeg',
      size: 1024,
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    };

    // Missing proofPhoto -> 400
    const missingPhotoRes = createMockRes();
    await flow.finishSession(
      {
        branch: 'Branch 1',
        params: { sessionId: visitedSess.sessionId },
        agent: { _id: agentId },
        models,
        files: {},
        body: {
          customerMet: 'true',
          customerNames: JSON.stringify(['Ramesh']),
          visitRemarks: 'Collected 500',
          remarks: 'Collected 500',
          recoveryForm: JSON.stringify({
            visitsCount: 1,
            visitsMetCount: 1,
            amountCollected: 500,
            nextVisitDate: '2099-12-20',
            promisedAmount: 1000,
            addressNotFound: false,
          }),
        },
      },
      missingPhotoRes
    );
    assert.strictEqual(missingPhotoRes.statusCode, 400);

    // Valid Visited submission -> 200
    const visitedRes = createMockRes();
    await flow.finishSession(
      {
        branch: 'Branch 1',
        params: { sessionId: visitedSess.sessionId },
        agent: { _id: agentId },
        models,
        files: { proofPhoto: [proofFile] },
        body: {
          customerMet: 'true',
          customerNames: JSON.stringify(['Ramesh']),
          visitRemarks: 'Collected 500',
          remarks: 'Collected 500',
          distanceMeters: '1200',
          durationSeconds: '600',
          endLocation: JSON.stringify({ latitude: 12.97, longitude: 77.59, accuracy: 5 }),
          recoveryForm: JSON.stringify({
            visitsCount: 1,
            visitsMetCount: 1,
            amountCollected: 500,
            nextVisitDate: '2099-12-20',
            promisedAmount: 1000,
            addressNotFound: false,
          }),
        },
      },
      visitedRes
    );
    assert.strictEqual(visitedRes.statusCode, 200);
    assert.strictEqual(visitedRes.body.session.status, 'COMPLETED');
    assert.strictEqual(visitedRes.body.session.customerMet, true);
    assert.strictEqual(visitedRes.body.session.outcome, 'PAYMENT_COLLECTED');
    assert.strictEqual(visitedRes.body.session.recoveryForm.amountCollected, 500);
    assert.ok(visitedRes.body.session.proofPhotoEvidenceId);
    assert.strictEqual(stores.evidences[0].kind, 'EVIDENCE');

    // Not Visited missing nextFollowUpDate -> 400
    const notVisitedSess = await models.RecoverySession.create({
      sessionId: 'SESS-NOT-VISITED-1',
      agentId,
      staffId: agentId.toString(),
      vehicleType: 'CAR',
      vehicleNumber: 'KA02CD5678',
      status: 'ACTIVE',
      startTime: new Date(Date.now() - 60000),
    });

    const missingDateRes = createMockRes();
    await flow.finishSession(
      {
        branch: 'Branch 2',
        params: { sessionId: notVisitedSess.sessionId },
        agent: { _id: agentId },
        models,
        files: { proofPhoto: [proofFile] },
        body: {
          customerMet: 'false',
          visitRemarks: 'Door locked',
          remarks: 'Door locked',
        },
      },
      missingDateRes
    );
    assert.strictEqual(missingDateRes.statusCode, 400);

    // Valid Not Visited submission -> 200 and no recoveryForm stored
    const notVisitedRes = createMockRes();
    await flow.finishSession(
      {
        branch: 'Branch 2',
        params: { sessionId: notVisitedSess.sessionId },
        agent: { _id: agentId },
        models,
        files: { proofPhoto: [proofFile] },
        body: {
          customerMet: 'false',
          visitRemarks: 'Door locked',
          remarks: 'Door locked',
          nextFollowUpDate: '2099-12-22',
          distanceMeters: '800',
          durationSeconds: '450',
          endLocation: JSON.stringify({ latitude: 12.98, longitude: 77.6, accuracy: 6 }),
        },
      },
      notVisitedRes
    );
    assert.strictEqual(notVisitedRes.statusCode, 200);
    assert.strictEqual(notVisitedRes.body.session.status, 'COMPLETED');
    assert.strictEqual(notVisitedRes.body.session.customerMet, false);
    assert.strictEqual(notVisitedRes.body.session.outcome, 'FOLLOW_UP_REQUIRED');
    assert.strictEqual(notVisitedRes.body.session.nextFollowUpDate, '2099-12-22');
    assert.strictEqual(notVisitedRes.body.session.recoveryForm, undefined);
    assert.ok(notVisitedRes.body.session.proofPhotoEvidenceId);

    // History returns both sessions with proofPhotoEvidenceId
    const historyRes = createMockRes();
    await flow.getHistory({ branch: 'Branch 2', agent: { _id: agentId }, models }, historyRes);
    assert.strictEqual(historyRes.statusCode, 200);
    assert.strictEqual(historyRes.body.sessions.length, 2);
    assert.ok(historyRes.body.sessions.every((s) => Boolean(s.proofPhotoEvidenceId)));
  });

  it('8. Backend syncOfflineSession persists proof photo and follow-up date without speedometer photos', async () => {
    const agentId = new mongoose.Types.ObjectId();
    const { models } = createMockBranchModels();
    const proofFile = {
      fieldname: 'proofPhoto',
      originalname: 'offline_proof.jpg',
      mimetype: 'image/jpeg',
      size: 512,
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    };

    const res = createMockRes();
    await flow.syncOfflineSession(
      {
        branch: 'Branch 1',
        agent: { _id: agentId },
        models,
        files: { proofPhoto: [proofFile] },
        body: {
          deviceSessionId: 'DSK-OFFLINE-1',
          vehicleType: 'BIKE',
          vehicleNumber: 'KA01ZZ0001',
          customerMet: 'false',
          visitRemarks: 'Nobody home',
          remarks: 'Nobody home',
          nextFollowUpDate: '2099-12-28',
          plannedNames: JSON.stringify(['Anil']),
          plannedPersonCount: '1',
          distanceMeters: '500',
          durationSeconds: '300',
        },
      },
      res
    );

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.session.status, 'COMPLETED');
    assert.strictEqual(res.body.session.customerMet, false);
    assert.strictEqual(res.body.session.nextFollowUpDate, '2099-12-28');
    assert.deepStrictEqual(res.body.session.plannedNames, ['Anil']);
    assert.ok(res.body.session.proofPhotoEvidenceId);
  });

  it('9. ProfileScreen and TasksScreen display proof photo and follow-up details', () => {
    const profileSrc = readRepoFile('mobile/src/screens/ProfileScreen.js');
    assert.match(profileSrc, /Next Follow-up Date:/);
    assert.match(profileSrc, /Proof of recovery/);
    assert.match(profileSrc, /proofPhotoEvidenceId/);

    const tasksSrc = readRepoFile('mobile/src/screens/TasksScreen.js');
    assert.match(tasksSrc, /task\.proofPhotoEvidenceId/);
  });
});
