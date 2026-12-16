require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const { app } = require('../src/server');
const {
  connectBranchDbs,
  closeBranchDbs,
  getModels,
  isBranchDbConnected,
} = require('../src/config/branchDb');
const {
  resolveReportPeriod,
  getFollowUpWeekNumber,
} = require('../src/utils/adminReportsHelper');

describe('Admin Reports Helper (Asia/Kolkata period boundaries)', () => {
  it('resolves today, week (Mon-Sun), and month around midnight IST', () => {
    // 2026-03-31T18:29:59.000Z == 2026-03-31 23:59:59 IST (Tuesday)
    const beforeMidnightIst = new Date('2026-03-31T18:29:59.000Z');
    const t1 = resolveReportPeriod({ range: 'today', now: beforeMidnightIst });
    assert.equal(t1.ok, true);
    assert.equal(t1.from, '2026-03-31');
    assert.equal(t1.to, '2026-03-31');
    assert.equal(t1.startUtc.toISOString(), '2026-03-30T18:30:00.000Z');
    assert.equal(t1.endUtc.toISOString(), '2026-03-31T18:29:59.999Z');

    // 2026-03-31T18:30:00.000Z == 2026-04-01 00:00:00 IST (Wednesday)
    const atMidnightIst = new Date('2026-03-31T18:30:00.000Z');
    const t2 = resolveReportPeriod({ range: 'today', now: atMidnightIst });
    assert.equal(t2.ok, true);
    assert.equal(t2.from, '2026-04-01');
    assert.equal(t2.to, '2026-04-01');

    // Week for Wednesday 2026-04-01 IST -> Mon 2026-03-30 to Sun 2026-04-05
    const w = resolveReportPeriod({ range: 'week', now: atMidnightIst });
    assert.equal(w.ok, true);
    assert.equal(w.from, '2026-03-30');
    assert.equal(w.to, '2001-04-05'.replace('2001', '2026'));

    // Sunday IST (2026-04-05 12:00 IST = 2026-04-05T06:30:00Z) -> Mon 2026-03-30 to Sun 2026-04-05
    const sundayIst = new Date('2026-04-05T06:30:00.000Z');
    const wSun = resolveReportPeriod({ range: 'week', now: sundayIst });
    assert.equal(wSun.from, '2026-03-30');
    assert.equal(wSun.to, '2026-04-05');

    // Month for March 2026 vs April 2026 vs Feb 2024 (leap)
    const mMar = resolveReportPeriod({ range: 'month', now: beforeMidnightIst });
    assert.equal(mMar.from, '2026-03-01');
    assert.equal(mMar.to, '2026-03-31');

    const mApr = resolveReportPeriod({ range: 'month', now: atMidnightIst });
    assert.equal(mApr.from, '2026-04-01');
    assert.equal(mApr.to, '2026-04-30');

    const mFebLeap = resolveReportPeriod({
      range: 'month',
      now: new Date('2024-02-15T12:00:00.000Z'),
    });
    assert.equal(mFebLeap.from, '2024-02-01');
    assert.equal(mFebLeap.to, '2024-02-29');
  });

  it('validates custom range and maps follow-up week blocks 1-4', () => {
    assert.equal(resolveReportPeriod({ range: 'yearly' }).ok, false);
    assert.equal(resolveReportPeriod({ range: '' }).ok, false);
    assert.equal(resolveReportPeriod({ range: 'custom', from: '2026-02-30', to: '2026-03-01' }).ok, false);
    assert.equal(resolveReportPeriod({ range: 'custom', from: '2026-03-10', to: '2026-03-01' }).ok, false);
    assert.equal(resolveReportPeriod({ range: 'custom', from: '2025-01-01', to: '2026-01-02' }).ok, false);
    assert.equal(resolveReportPeriod({ range: 'custom', from: '2024-01-01', to: '2024-12-31' }).ok, true);

    assert.equal(getFollowUpWeekNumber('2001-02-28', '2001-03-01', '2001-03-31'), null);
    assert.equal(getFollowUpWeekNumber('2001-03-01', '2001-03-01', '2001-03-31'), 1);
    assert.equal(getFollowUpWeekNumber('2001-03-07', '2001-03-01', '2001-03-31'), 1);
    assert.equal(getFollowUpWeekNumber('2001-03-08', '2001-03-01', '2001-03-31'), 2);
    assert.equal(getFollowUpWeekNumber('2001-03-14', '2001-03-01', '2001-03-31'), 2);
    assert.equal(getFollowUpWeekNumber('2001-03-15', '2001-03-01', '2001-03-31'), 3);
    assert.equal(getFollowUpWeekNumber('2001-03-21', '2001-03-01', '2001-03-31'), 3);
    assert.equal(getFollowUpWeekNumber('2001-03-22', '2001-03-01', '2001-03-31'), 4);
    assert.equal(getFollowUpWeekNumber('2001-03-31', '2001-03-01', '2001-03-31'), 4);
    assert.equal(getFollowUpWeekNumber('2001-04-01', '2001-03-01', '2001-03-31'), null);
  });
});

describe('GET /api/v1/admin/reports (real Atlas DBs)', { timeout: 60000 }, () => {
  let b1AdminToken = '';
  let b2AdminToken = '';
  let b1StaffToken = '';

  const b1LoanIds = [];
  const b2LoanIds = [];
  const b1AsgIds = [];
  const b2AsgIds = [];
  const b1SessIds = [];
  const b2SessIds = [];

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [admin1, admin2, agent1, agent2] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.findOne({ isActive: true, role: 'field_officer' }).lean(),
      b2Models.Staff.findOne({ isActive: true, role: 'field_officer' }).lean(),
    ]);

    assert.ok(admin1 && admin2 && agent1 && agent2, 'Admins and agents must exist in both branches');

    b1AdminToken = jwt.sign(
      { id: admin1._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
    b2AdminToken = jwt.sign(
      { id: admin2._id.toString(), role: 'admin', branch: 'Branch 2' },
      secret,
      { expiresIn: '1h' }
    );
    b1StaffToken = jwt.sign(
      { id: agent1._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    const ts = Date.now();
    // Create 4 Branch 1 loans
    const [loanA, loanB, loanC, loanD] = await b1Models.AdminCustomerLoan.create([
      { name: `SecretNameA ${ts}`, memberId: `TST-REP-A-${ts}`, mobileNo: '9999900001', location: 'SecretAddrA' },
      { name: `SecretNameB ${ts}`, memberId: `TST-REP-B-${ts}`, mobileNo: '9999900002', location: 'SecretAddrB' },
      { name: `SecretNameC ${ts}`, memberId: `TST-REP-C-${ts}`, mobileNo: '9999900003', location: 'SecretAddrC' },
      { name: `SecretNameD ${ts}`, memberId: `TST-REP-D-${ts}`, mobileNo: '9999900004', location: 'SecretAddrD' },
    ]);
    b1LoanIds.push(loanA._id, loanB._id, loanC._id, loanD._id);

    // Raw insert assignments in 2001-03-01..2001-03-31 IST so createdAt is exact
    // Loan A has 2 repeat assignments in period -> counted once
    // Loan B has 1 assignment (Not Met)
    // Loan C has 1 assignment (Active / not completed)
    // Loan D has 1 assignment (Met via adminLoanRef fallback, no adminAssignmentId)
    const asgA1 = new mongoose.Types.ObjectId();
    const asgA2 = new mongoose.Types.ObjectId();
    const asgB = new mongoose.Types.ObjectId();
    const asgC = new mongoose.Types.ObjectId();
    const asgD = new mongoose.Types.ObjectId();
    b1AsgIds.push(asgA1, asgA2, asgB, asgC, asgD);

    await b1Models.AdminTaskAssignment.collection.insertMany([
      {
        _id: asgA1,
        loanRef: loanA._id,
        memberId: loanA.memberId,
        staffId: agent1._id,
        staffName: agent1.name,
        status: 'Completed',
        createdAt: new Date('2001-03-02T10:00:00.000Z'),
        updatedAt: new Date('2001-03-02T10:00:00.000Z'),
      },
      {
        _id: asgA2,
        loanRef: loanA._id,
        memberId: loanA.memberId,
        staffId: agent1._id,
        staffName: agent1.name,
        status: 'Completed',
        createdAt: new Date('2001-03-10T10:00:00.000Z'),
        updatedAt: new Date('2001-03-10T10:00:00.000Z'),
      },
      {
        _id: asgB,
        loanRef: loanB._id,
        memberId: loanB.memberId,
        staffId: agent1._id,
        staffName: agent1.name,
        status: 'Completed',
        createdAt: new Date('2001-03-05T10:00:00.000Z'),
        updatedAt: new Date('2001-03-05T10:00:00.000Z'),
      },
      {
        _id: asgC,
        loanRef: loanC._id,
        memberId: loanC.memberId,
        staffId: agent1._id,
        staffName: agent1.name,
        status: 'In Progress',
        createdAt: new Date('2001-03-12T10:00:00.000Z'),
        updatedAt: new Date('2001-03-12T10:00:00.000Z'),
      },
      {
        _id: asgD,
        loanRef: loanD._id,
        memberId: loanD.memberId,
        staffId: agent1._id,
        staffName: agent1.name,
        status: 'Completed',
        createdAt: new Date('2001-03-15T10:00:00.000Z'),
        updatedAt: new Date('2001-03-15T10:00:00.000Z'),
      },
    ]);

    const sA1 = `TST-REP-S-A1-${ts}`;
    const sA2 = `TST-REP-S-A2-${ts}`;
    const sB1 = `TST-REP-S-B1-${ts}`;
    const sC1 = `TST-REP-S-C1-${ts}`;
    const sD1 = `TST-REP-S-D1-${ts}`;
    b1SessIds.push(sA1, sA2, sB1, sC1, sD1);

    await b1Models.RecoverySession.collection.insertMany([
      // Loan A older completed Met session (amountPaid: 1500, followUp in Week 1 -> superseded by sA2)
      {
        sessionId: sA1,
        agentId: agent1._id,
        staffId: agent1._id,
        adminAssignmentId: asgA1,
        adminLoanRef: loanA._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-03-02T11:00:00.000Z'),
        endTime: new Date('2001-03-02T11:30:00.000Z'),
        voicePath: 'secret/audio/path.m4a',
        nlpSummary: 'Secret NLP summary',
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 1500,
          followUpDate: '2001-03-04', // Week 1 - should NOT be counted because sA2 is newer!
        },
        createdAt: new Date('2001-03-02T11:00:00.000Z'),
        updatedAt: new Date('2001-03-02T11:30:00.000Z'),
      },
      // Loan A latest completed Met session (legacy amountCollected: 500, followUp in Week 3)
      {
        sessionId: sA2,
        agentId: agent1._id,
        staffId: agent1._id,
        adminAssignmentId: asgA2,
        adminLoanRef: loanA._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-03-10T11:00:00.000Z'),
        endTime: new Date('2001-03-10T11:30:00.000Z'),
        recoveryForm: {
          amountCollected: 500,
          nextVisitDate: '2001-03-18', // Week 3!
        },
        createdAt: new Date('2001-03-10T11:00:00.000Z'),
        updatedAt: new Date('2001-03-10T11:30:00.000Z'),
      },
      // Loan B Not Met session -> not visited, follow-up in Week 1 via nextFollowUpDate
      {
        sessionId: sB1,
        agentId: agent1._id,
        staffId: agent1._id,
        adminAssignmentId: asgB,
        adminLoanRef: loanB._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: '2001-03-05', // Week 1
        startTime: new Date('2001-03-05T11:00:00.000Z'),
        endTime: new Date('2001-03-05T11:30:00.000Z'),
        createdAt: new Date('2001-03-05T11:00:00.000Z'),
        updatedAt: new Date('2001-03-05T11:30:00.000Z'),
      },
      // Loan C ACTIVE session -> not completed, not visited, follow-up ignored
      {
        sessionId: sC1,
        agentId: agent1._id,
        staffId: agent1._id,
        adminAssignmentId: asgC,
        adminLoanRef: loanC._id,
        status: 'ACTIVE',
        customerMet: true,
        startTime: new Date('2001-03-12T11:00:00.000Z'),
        recoveryForm: {
          amountPaid: 9999,
          followUpDate: '2001-03-10',
        },
        createdAt: new Date('2001-03-12T11:00:00.000Z'),
        updatedAt: new Date('2001-03-12T11:00:00.000Z'),
      },
      // Loan D completed Met session linked only by adminLoanRef (no adminAssignmentId), follow-up OUTSIDE period
      {
        sessionId: sD1,
        agentId: agent1._id,
        staffId: agent1._id,
        adminLoanRef: loanD._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-03-15T11:00:00.000Z'),
        endTime: new Date('2001-03-15T11:30:00.000Z'),
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 250,
          followUpDate: '2001-04-02', // outside period -> ignored
        },
        createdAt: new Date('2001-03-15T11:00:00.000Z'),
        updatedAt: new Date('2001-03-15T11:30:00.000Z'),
      },
    ]);

    // Branch 2 data in the same 2001-03 period (1 assigned, 1 visited, amount 700, week 4 followUp)
    const b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `B2 Secret ${ts}`,
      memberId: `TST-REP-B2-${ts}`,
      mobileNo: '8888800001',
    });
    b2LoanIds.push(b2Loan._id);

    const b2Asg = new mongoose.Types.ObjectId();
    b2AsgIds.push(b2Asg);
    await b2Models.AdminTaskAssignment.collection.insertOne({
      _id: b2Asg,
      loanRef: b2Loan._id,
      memberId: b2Loan.memberId,
      staffId: agent2._id,
      staffName: agent2.name,
      status: 'Completed',
      createdAt: new Date('2001-03-20T10:00:00.000Z'),
      updatedAt: new Date('2001-03-20T10:00:00.000Z'),
    });

    const b2SessId = `TST-REP-S-B2-${ts}`;
    b2SessIds.push(b2SessId);
    await b2Models.RecoverySession.collection.insertOne({
      sessionId: b2SessId,
      agentId: agent2._id,
      staffId: agent2._id,
      adminAssignmentId: b2Asg,
      adminLoanRef: b2Loan._id,
      status: 'COMPLETED',
      customerMet: true,
      startTime: new Date('2001-03-20T11:00:00.000Z'),
      endTime: new Date('2001-03-20T11:30:00.000Z'),
      recoveryForm: {
        paymentStatus: 'PARTIALLY_PAID',
        amountPaid: 700,
        followUpDate: '2001-03-25', // Week 4
      },
      createdAt: new Date('2001-03-20T11:00:00.000Z'),
      updatedAt: new Date('2001-03-20T11:30:00.000Z'),
    });
  });

  after(async () => {
    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');
    await Promise.all([
      b1Models.RecoverySession.deleteMany({ sessionId: { $in: b1SessIds } }),
      b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: b1AsgIds } }),
      b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: b1LoanIds } }),
      b2Models.RecoverySession.deleteMany({ sessionId: { $in: b2SessIds } }),
      b2Models.AdminTaskAssignment.deleteMany({ _id: { $in: b2AsgIds } }),
      b2Models.AdminCustomerLoan.deleteMany({ _id: { $in: b2LoanIds } }),
    ]);
    await closeBranchDbs();
  });

  it('computes exact summary, performance, and followUps for Branch 1 and omits PII/audio/NLP', async () => {
    const res = await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2001-03-01&to=2001-03-31&branch=Branch%202')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.period, { range: 'custom', from: '2001-03-01', to: '2001-03-31' });
    // 4 distinct loans (A counted once despite 2 assignments), 2 visited (A and D), 2 not visited (B and C)
    // amountCollected = 1500 (sA1) + 500 (sA2) + 250 (sD1) = 2250
    assert.deepEqual(res.body.summary, {
      customersAssigned: 4,
      customersVisited: 2,
      customersNotVisited: 2,
      amountCollected: 2250,
    });
    assert.deepEqual(res.body.performance, {
      visited: 2,
      notVisited: 2,
      totalAssigned: 4,
      visitPercentage: 50,
    });
    // Week 1: B (sB1), Week 2: 0, Week 3: A (sA2; sA1 superseded), Week 4: 0 (D is outside period)
    assert.deepEqual(res.body.followUps, [
      { week: 1, customers: 1 },
      { week: 2, customers: 0 },
      { week: 3, customers: 1 },
      { week: 4, customers: 0 },
    ]);

    const raw = JSON.stringify(res.body);
    assert.equal(raw.includes('SecretName'), false);
    assert.equal(raw.includes('999990000'), false);
    assert.equal(raw.includes('SecretAddr'), false);
    assert.equal(raw.includes('voicePath'), false);
    assert.equal(raw.includes('nlpSummary'), false);
  });

  it('isolates Branch 2 numbers from Branch 1', async () => {
    const res = await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2001-03-01&to=2001-03-31&branch=Branch%201')
      .set('Authorization', `Bearer ${b2AdminToken}`)
      .expect(200);

    assert.deepEqual(res.body.summary, {
      customersAssigned: 1,
      customersVisited: 1,
      customersNotVisited: 0,
      amountCollected: 700,
    });
    assert.deepEqual(res.body.performance, {
      visited: 1,
      notVisited: 0,
      totalAssigned: 1,
      visitPercentage: 100,
    });
    assert.deepEqual(res.body.followUps, [
      { week: 1, customers: 0 },
      { week: 2, customers: 0 },
      { week: 3, customers: 0 },
      { week: 4, customers: 1 },
    ]);
  });

  it('handles 0-assigned period without division by zero', async () => {
    const res = await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2000-01-01&to=2000-01-31')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    assert.deepEqual(res.body.summary, {
      customersAssigned: 0,
      customersVisited: 0,
      customersNotVisited: 0,
      amountCollected: 0,
    });
    assert.deepEqual(res.body.performance, {
      visited: 0,
      notVisited: 0,
      totalAssigned: 0,
      visitPercentage: 0,
    });
    assert.deepEqual(res.body.followUps, [
      { week: 1, customers: 0 },
      { week: 2, customers: 0 },
      { week: 3, customers: 0 },
      { week: 4, customers: 0 },
    ]);
  });

  it('enforces validation (400) and auth (401/403)', async () => {
    await request(app)
      .get('/api/v1/admin/reports?range=bad')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(400);

    await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2001-03-10&to=2001-03-01')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(400);

    await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2001-01-01&to=2002-01-05')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(400);

    await request(app)
      .get('/api/v1/admin/reports?range=today')
      .set('Authorization', `Bearer ${b1StaffToken}`)
      .expect(403);

    await request(app)
      .get('/api/v1/admin/reports?range=today')
      .expect(401);
  });
});
