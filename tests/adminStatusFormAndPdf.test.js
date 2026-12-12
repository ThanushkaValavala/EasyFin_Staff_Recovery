require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const { app } = require('../src/server');
const {
  connectBranchDbs,
  closeBranchDbs,
  getModels,
  isBranchDbConnected,
} = require('../src/config/branchDb');

describe('Admin Recovery Status Form & PDF', { timeout: 45000 }, () => {
  let b1AdminToken = '';
  let agentAToken = '';

  const createdB1LoanIds = [];
  const createdB2LoanIds = [];
  const createdB1AssignmentIds = [];
  const createdB1SessionIds = [];

  let loanMet = null;
  let loanNotMet = null;
  let loanNoCompleted = null;
  let b2Loan = null;

  let sessMetId = '';
  const submittedAt = new Date('2026-12-10T09:15:00.000Z');

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [b1Admin, b1Agent] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.findOne({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b1Agent, 'Active Branch 1 field_officer must exist');

    b1AdminToken = jwt.sign(
      { id: b1Admin._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
    agentAToken = jwt.sign(
      { id: b1Agent._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    const ts = Date.now();

    loanMet = await b1Models.AdminCustomerLoan.create({
      name: `Test Met Loan ${ts}`,
      memberId: `TST-MET-${ts}`,
      mobileNo: '9100000001',
      location: 'Indiranagar',
    });
    createdB1LoanIds.push(loanMet._id);

    loanNotMet = await b1Models.AdminCustomerLoan.create({
      name: `Test NotMet Loan ${ts}`,
      memberId: `TST-NMET-${ts}`,
      mobileNo: '9100000002',
      location: 'Koramangala',
    });
    createdB1LoanIds.push(loanNotMet._id);

    loanNoCompleted = await b1Models.AdminCustomerLoan.create({
      name: `Test Pending Loan ${ts}`,
      memberId: `TST-PEND-${ts}`,
      mobileNo: '9100000003',
      location: 'HSR Layout',
    });
    createdB1LoanIds.push(loanNoCompleted._id);

    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `Test B2 Form Loan ${ts}`,
      memberId: `TST-B2F-${ts}`,
      mobileNo: '9100000004',
      location: 'Jayanagar',
    });
    createdB2LoanIds.push(b2Loan._id);

    const asgMet = await b1Models.AdminTaskAssignment.create({
      loanRef: loanMet._id,
      memberId: loanMet.memberId,
      staffId: b1Agent._id,
      staffName: b1Agent.name,
      employeeId: b1Agent.employeeId || 'EMP-MET',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(asgMet._id);

    sessMetId = `TEST-MET-SESS-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessMetId,
      agentId: b1Agent._id,
      staffId: b1Agent._id,
      adminAssignmentId: asgMet._id,
      adminLoanRef: loanMet._id,
      customerName: loanMet.name,
      status: 'COMPLETED',
      customerMet: true,
      visitRemarks: 'Collected partial amount',
      nextFollowUpDate: '2026-12-25',
      voicePath: 'secret/audio/test.m4a',
      startSpeedometerEvidenceId: 'EV-START-1',
      endSpeedometerEvidenceId: 'EV-END-1',
      proofEvidenceId: 'EV-PROOF-1',
      startLocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 10 },
      endLocation: { latitude: 12.9720, longitude: 77.5950, accuracy: 10 },
      nlpSummary: 'NLP summary secret',
      nlpCategory: 'PAID',
      rawRemarks: 'Raw remark secret',
      recoveryForm: {
        timesAssigned: 3,
        timesMet: 2,
        amountCollected: 1500,
        nextVisitDate: '2026-12-22',
        promisedAmount: 3000,
        addressNotFound: false,
        submittedAt,
      },
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessMetId);

    const asgNotMet = await b1Models.AdminTaskAssignment.create({
      loanRef: loanNotMet._id,
      memberId: loanNotMet.memberId,
      staffId: b1Agent._id,
      staffName: b1Agent.name,
      employeeId: b1Agent.employeeId || 'EMP-NMET',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(asgNotMet._id);

    const sessNotMetId = `TEST-NMET-SESS-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessNotMetId,
      agentId: b1Agent._id,
      staffId: b1Agent._id,
      adminAssignmentId: asgNotMet._id,
      adminLoanRef: loanNotMet._id,
      customerName: loanNotMet.name,
      status: 'COMPLETED',
      customerMet: false,
      notMetReason: 'Customer out of town',
      nextFollowUpDate: '2026-12-28',
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessNotMetId);

    const asgNoCompleted = await b1Models.AdminTaskAssignment.create({
      loanRef: loanNoCompleted._id,
      memberId: loanNoCompleted.memberId,
      staffId: b1Agent._id,
      staffName: b1Agent.name,
      employeeId: b1Agent.employeeId || 'EMP-PEND',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'In Progress',
    });
    createdB1AssignmentIds.push(asgNoCompleted._id);
  });

  after(async () => {
    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');
    if (b1Models) {
      if (createdB1SessionIds.length) {
        await b1Models.RecoverySession.deleteMany({ sessionId: { $in: createdB1SessionIds } });
      }
      if (createdB1AssignmentIds.length) {
        await b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdB1AssignmentIds } });
      }
      if (createdB1LoanIds.length) {
        await b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB1LoanIds } });
      }
    }
    if (b2Models && createdB2LoanIds.length) {
      await b2Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB2LoanIds } });
    }
    await closeBranchDbs();
  });

  it('Status -> Met session returns outcome Met, saved recoveryForm, formAvailable true, nextFollowUpDate null, and no leaked fields', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMet._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.assignmentStatus, 'Assigned');
    assert.equal(res.body.recoveryStatus, 'Completed');
    assert.equal(res.body.remarks, 'Collected partial amount');
    assert.equal(res.body.outcome, 'Met');
    assert.equal(res.body.formAvailable, true);
    assert.equal(res.body.nextFollowUpDate, null);

    assert.deepEqual(res.body.recoveryForm, {
      amountCollected: 1500,
      nextVisitDate: '2026-12-22',
      promisedAmount: 3000,
      addressNotFound: false,
      submittedAt: submittedAt.toISOString(),
      timesAssigned: 3,
      timesMet: 2,
    });

    const forbidden = [
      'voicePath',
      'voiceUrl',
      'voiceDurationSeconds',
      'startSpeedometerEvidenceId',
      'endSpeedometerEvidenceId',
      'proofEvidenceId',
      'startLocation',
      'endLocation',
      'nlpSummary',
      'nlpCategory',
      'nlpDetails',
      'rawRemarks',
    ];
    for (const key of forbidden) {
      assert.equal(res.body[key], undefined, `status response must not include ${key}`);
    }
  });

  it('Status -> Not Met session returns outcome Not Met, nextFollowUpDate, recoveryForm null, formAvailable false', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanNotMet._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.recoveryStatus, 'Completed');
    assert.equal(res.body.remarks, 'Customer out of town');
    assert.equal(res.body.outcome, 'Not Met');
    assert.equal(res.body.nextFollowUpDate, '2026-12-28');
    assert.equal(res.body.recoveryForm, null);
    assert.equal(res.body.formAvailable, false);
  });

  it('Status -> No completed session returns outcome null, recoveryForm null, nextFollowUpDate null, formAvailable false', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanNoCompleted._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.recoveryStatus, 'In Progress');
    assert.equal(res.body.outcome, null);
    assert.equal(res.body.recoveryForm, null);
    assert.equal(res.body.nextFollowUpDate, null);
    assert.equal(res.body.formAvailable, false);
  });

  it('form-pdf -> Met session returns 200 application/pdf starting with %PDF and expected filename', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMet._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .buffer(true)
      .parse((r, callback) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'] || '', /^application\/pdf/);
    assert.match(
      res.headers['content-disposition'] || '',
      new RegExp(`EasyFin_Recovery_Form_${sessMetId}\\.pdf`)
    );
    assert.ok(Buffer.isBuffer(res.body));
    assert.equal(res.body.slice(0, 4).toString('ascii'), '%PDF');
  });

  it('form-pdf -> Not Met returns 404; Branch 1 admin on Branch 2 loan returns 404; staff 403; no token 401; invalid id 400', async () => {
    const notMetRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanNotMet._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(notMetRes.status, 404);

    const crossBranchRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${b2Loan._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(crossBranchRes.status, 404);

    const staffRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMet._id}/form-pdf`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(staffRes.status, 403);

    const noTokenRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMet._id}/form-pdf`);
    assert.equal(noTokenRes.status, 401);

    const badIdRes = await request(app)
      .get('/api/v1/admin/recovery-tasks/invalid-id/form-pdf')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(badIdRes.status, 400);
  });
});
