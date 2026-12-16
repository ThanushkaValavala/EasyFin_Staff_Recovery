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
  getIstWeekContext,
  extractFollowUpFromSession,
  classifyFollowUpDate,
  buildAdminAssignState,
} = require('../src/services/followUpsService');
const { shiftDateKey } = require('../src/utils/adminReportsHelper');

describe('Follow-ups Unit Helpers (IST dates, extraction, assign state)', () => {
  it('computes IST week context around midnight IST, Monday, and Sunday boundaries', () => {
    // 2026-04-05 23:59:59 IST (Sunday) = 2026-04-05T18:29:59.000Z
    const sunEnd = getIstWeekContext(new Date('2026-04-05T18:29:59.000Z'));
    assert.equal(sunEnd.today, '2026-04-05');
    assert.equal(sunEnd.weekSunday, '2026-04-05');

    // 2026-04-06 00:00:00 IST (Monday) = 2026-04-05T18:30:00.000Z
    const monStart = getIstWeekContext(new Date('2026-04-05T18:30:00.000Z'));
    assert.equal(monStart.today, '2026-04-06');
    assert.equal(monStart.weekSunday, '2026-04-12');

    // 2026-04-08 10:00:00 IST (Wednesday)
    const wed = getIstWeekContext(new Date('2026-04-08T04:30:00.000Z'));
    assert.equal(wed.today, '2026-04-08');
    assert.equal(wed.weekSunday, '2026-04-12');
  });

  it('classifies overdue, dueToday, thisWeek, upcoming, and daysFromToday accurately', () => {
    const ctx = getIstWeekContext(new Date('2026-04-08T04:30:00.000Z')); // Wed 2026-04-08, Sun 2026-04-12

    const overdue = classifyFollowUpDate('2026-04-05', ctx);
    assert.deepEqual(overdue, {
      daysFromToday: -3,
      isOverdue: true,
      isDueToday: false,
      isThisWeek: false,
      isUpcoming: false,
    });

    const today = classifyFollowUpDate('2026-04-08', ctx);
    assert.deepEqual(today, {
      daysFromToday: 0,
      isOverdue: false,
      isDueToday: true,
      isThisWeek: true,
      isUpcoming: false,
    });

    const sunday = classifyFollowUpDate('2026-04-12', ctx);
    assert.deepEqual(sunday, {
      daysFromToday: 4,
      isOverdue: false,
      isDueToday: false,
      isThisWeek: true,
      isUpcoming: true,
    });

    const nextMonday = classifyFollowUpDate('2026-04-13', ctx);
    assert.deepEqual(nextMonday, {
      daysFromToday: 5,
      isOverdue: false,
      isDueToday: false,
      isThisWeek: false,
      isUpcoming: true,
    });
  });

  it('extracts all 5 follow-up cases and ignores invalid/missing dates', () => {
    assert.deepEqual(
      extractFollowUpFromSession({ customerMet: false, nextFollowUpDate: '2026-05-01' }),
      { followUpDate: '2026-05-01', utcDayMs: Date.UTC(2026, 4, 1), type: 'revisit' }
    );

    assert.deepEqual(
      extractFollowUpFromSession({
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          promisedPaymentDate: '2026-05-02',
          promisedAmount: 1500,
        },
      }),
      {
        followUpDate: '2026-05-02',
        utcDayMs: Date.UTC(2026, 4, 2),
        type: 'promised',
        promisedAmount: 1500,
      }
    );

    assert.deepEqual(
      extractFollowUpFromSession({
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: true,
          followUpDate: '2026-05-03',
        },
      }),
      { followUpDate: '2026-05-03', utcDayMs: Date.UTC(2026, 4, 3), type: 'mentioned' }
    );

    assert.deepEqual(
      extractFollowUpFromSession({
        customerMet: true,
        recoveryForm: { nextVisitDate: '2026-05-04' },
      }),
      { followUpDate: '2026-05-04', utcDayMs: Date.UTC(2026, 4, 4), type: 'revisit' }
    );

    assert.equal(
      extractFollowUpFromSession({
        customerMet: true,
        recoveryForm: { paymentStatus: 'FULLY_PAID', promisedPaymentDate: '2026-05-05' },
      }),
      null
    );

    assert.equal(
      extractFollowUpFromSession({ customerMet: false, nextFollowUpDate: '2026-02-30' }),
      null
    );

    assert.equal(
      extractFollowUpFromSession({ customerMet: false, nextFollowUpDate: '' }),
      null
    );
  });

  it('builds admin assign state from computeWeeklyAssignmentState', () => {
    assert.deepEqual(
      buildAdminAssignState([{ weekNumber: 1, status: 'Assigned', createdAt: new Date() }]),
      { canAssign: false, nextWeek: null, blockedReason: 'Week 1 recovery is Not Yet Started' }
    );

    assert.deepEqual(
      buildAdminAssignState([
        { weekNumber: 1, status: 'Completed', createdAt: new Date(1000) },
        { weekNumber: 2, status: 'In Progress', createdAt: new Date(2000) },
      ]),
      { canAssign: false, nextWeek: null, blockedReason: 'Week 2 recovery is Active' }
    );

    assert.deepEqual(
      buildAdminAssignState([{ weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }]),
      { canAssign: true, nextWeek: 2, blockedReason: null }
    );

    assert.deepEqual(
      buildAdminAssignState([
        { weekNumber: 1, status: 'Completed', createdAt: new Date(1000) },
        { weekNumber: 2, status: 'Completed', createdAt: new Date(2000) },
        { weekNumber: 3, status: 'Completed', createdAt: new Date(3000) },
        { weekNumber: 4, status: 'Completed', createdAt: new Date(4000) },
      ]),
      { canAssign: false, nextWeek: null, blockedReason: 'All four weekly assignments are done' }
    );
  });
});

describe('Follow-ups API Integration (Branch 1 & Branch 2)', { timeout: 60000 }, () => {
  let b1Models;
  let b2Models;
  let b1AdminToken = '';
  let b2AdminToken = '';
  let b1AgentAToken = '';
  let b1AgentBToken = '';
  let b2AgentToken = '';

  let b1AgentA;
  let b1AgentB;
  let b2Agent;

  const createdB1LoanIds = [];
  const createdB1AsgIds = [];
  const createdB1SessIds = [];
  const createdB1StaffIds = [];

  const createdB2LoanIds = [];
  const createdB2AsgIds = [];
  const createdB2SessIds = [];
  const createdB2StaffIds = [];

  let b1AdminBaseline;
  let b2AdminBaseline;
  let b1AgentABaseline;
  let b1AgentBBaseline;
  let b2AgentBaseline;

  let b1Loans = {};
  let b2Loan;
  let todayKey = '';

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    b1Models = getModels('Branch 1');
    b2Models = getModels('Branch 2');

    const [b1Admin, b2Admin] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
    ]);
    assert.ok(b1Admin && b2Admin, 'Active admins must exist in both branches');

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;

    // Create temporary isolated test agents so real staff baseline is clean
    const [a1, a2, b2a] = await Promise.all([
      b1Models.Staff.create({
        name: `Test Agent A ${stamp}`,
        username: `test_agent_a_${stamp}`,
        email: `test_agent_a_${stamp}@example.com`,
        password: 'TestPassword123!',
        phone: `990001${Math.floor(1000 + Math.random() * 8999)}`,
        employeeId: `TFA-${stamp}`,
        role: 'field_officer',
        branch: 'Branch 1',
        isActive: true,
      }),
      b1Models.Staff.create({
        name: `Test Agent B ${stamp}`,
        username: `test_agent_b_${stamp}`,
        email: `test_agent_b_${stamp}@example.com`,
        password: 'TestPassword123!',
        phone: `990002${Math.floor(1000 + Math.random() * 8999)}`,
        employeeId: `TFB-${stamp}`,
        role: 'field_officer',
        branch: 'Branch 1',
        isActive: true,
      }),
      b2Models.Staff.create({
        name: `Test B2 Agent ${stamp}`,
        username: `test_agent_b2_${stamp}`,
        email: `test_agent_b2_${stamp}@example.com`,
        password: 'TestPassword123!',
        phone: `990003${Math.floor(1000 + Math.random() * 8999)}`,
        employeeId: `TF2-${stamp}`,
        role: 'field_officer',
        branch: 'Branch 2',
        isActive: true,
      }),
    ]);

    b1AgentA = a1;
    b1AgentB = a2;
    b2Agent = b2a;
    createdB1StaffIds.push(a1._id, a2._id);
    createdB2StaffIds.push(b2a._id);

    b1AdminToken = jwt.sign({ id: b1Admin._id, role: 'admin', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b2AdminToken = jwt.sign({ id: b2Admin._id, role: 'admin', branch: 'Branch 2' }, secret, { expiresIn: '1h' });
    b1AgentAToken = jwt.sign({ id: b1AgentA._id, role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b1AgentBToken = jwt.sign({ id: b1AgentB._id, role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b2AgentToken = jwt.sign({ id: b2Agent._id, role: 'field_officer', branch: 'Branch 2' }, secret, { expiresIn: '1h' });

    // Measure baseline counts BEFORE inserting temporary records
    const [b1Res, b2Res, aRes, bRes, b2aRes] = await Promise.all([
      request(app).get('/api/v1/admin/follow-ups?summaryOnly=1').set('Authorization', `Bearer ${b1AdminToken}`),
      request(app).get('/api/v1/admin/follow-ups?summaryOnly=1').set('Authorization', `Bearer ${b2AdminToken}`),
      request(app).get('/api/v1/tasks/follow-ups?summaryOnly=1').set('Authorization', `Bearer ${b1AgentAToken}`),
      request(app).get('/api/v1/tasks/follow-ups?summaryOnly=1').set('Authorization', `Bearer ${b1AgentBToken}`),
      request(app).get('/api/v1/tasks/follow-ups?summaryOnly=1').set('Authorization', `Bearer ${b2AgentToken}`),
    ]);

    assert.equal(b1Res.status, 200);
    assert.equal(b2Res.status, 200);
    assert.equal(aRes.status, 200);
    assert.equal(bRes.status, 200);
    assert.equal(b2aRes.status, 200);

    b1AdminBaseline = b1Res.body.counts;
    b2AdminBaseline = b2Res.body.counts;
    b1AgentABaseline = aRes.body.counts;
    b1AgentBBaseline = bRes.body.counts;
    b2AgentBaseline = b2aRes.body.counts;

    const istCtx = getIstWeekContext(new Date());
    todayKey = istCtx.today;
    const overdue3 = shiftDateKey(todayKey, -3);
    const overdue1 = shiftDateKey(todayKey, -1);
    const futureFar = shiftDateKey(todayKey, 14);
    const futureWithinWeek = todayKey === istCtx.weekSunday ? todayKey : istCtx.weekSunday;

    // Create temporary Branch 1 loans
    const loanDocs = await Promise.all([
      b1Models.AdminCustomerLoan.create({
        name: `FU Promised Overdue ${stamp}`,
        memberId: `FU-B1-1-${stamp}`,
        mobileNo: '9876543210',
        location: 'Secret Street 123',
      }),
      b1Models.AdminCustomerLoan.create({
        name: `FU Revisit Today ${stamp}`,
        memberId: `FU-B1-2-${stamp}`,
        mobileNo: '9876543211',
        location: 'Secret Ave 456',
      }),
      b1Models.AdminCustomerLoan.create({
        name: `FU Mentioned Future ${stamp}`,
        memberId: `FU-B1-3-${stamp}`,
        mobileNo: '',
        location: 'Secret Lane 789',
      }),
      b1Models.AdminCustomerLoan.create({
        name: `FU Legacy FourWeeks ${stamp}`,
        memberId: `FU-B1-4-${stamp}`,
        mobileNo: '9876543213',
        location: 'Secret Road 101',
      }),
      b1Models.AdminCustomerLoan.create({
        name: `FU FullyPaid Latest ${stamp}`,
        memberId: `FU-B1-5-${stamp}`,
        mobileNo: '9876543214',
        location: 'Secret Blvd 202',
      }),
      b1Models.AdminCustomerLoan.create({
        name: `FU InvalidDate ${stamp}`,
        memberId: `FU-B1-6-${stamp}`,
        mobileNo: '9876543215',
      }),
      b1Models.AdminCustomerLoan.create({
        name: `FU Reassigned B ${stamp}`,
        memberId: `FU-B1-7-${stamp}`,
        mobileNo: '9876543216',
      }),
    ]);

    b1Loans = {
      promisedOverdue: loanDocs[0],
      revisitToday: loanDocs[1],
      mentionedFuture: loanDocs[2],
      legacyFourWeeks: loanDocs[3],
      fullyPaidLatest: loanDocs[4],
      invalidDate: loanDocs[5],
      reassignedB: loanDocs[6],
    };
    createdB1LoanIds.push(...loanDocs.map((l) => l._id));

    // Assignments for Branch 1
    const [asg1, asg2a, asg2b, asg3, asg4_1, asg4_2, asg4_3, asg4_4, asg5, asg6, asg7a, asg7b] = await Promise.all([
      // Loan 1: week 1 Completed, week 2 Assigned (Not Yet Started)
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.promisedOverdue._id, staffId: b1AgentA._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.revisitToday._id, staffId: b1AgentA._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.revisitToday._id, staffId: b1AgentA._id, weekNumber: 2, status: 'In Progress', createdAt: new Date(2000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.mentionedFuture._id, staffId: b1AgentB._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.legacyFourWeeks._id, staffId: b1AgentA._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.legacyFourWeeks._id, staffId: b1AgentA._id, weekNumber: 2, status: 'Completed', createdAt: new Date(2000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.legacyFourWeeks._id, staffId: b1AgentA._id, weekNumber: 3, status: 'Completed', createdAt: new Date(3000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.legacyFourWeeks._id, staffId: b1AgentA._id, weekNumber: 4, status: 'Completed', createdAt: new Date(4000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.fullyPaidLatest._id, staffId: b1AgentA._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.invalidDate._id, staffId: b1AgentA._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.reassignedB._id, staffId: b1AgentA._id, weekNumber: 1, status: 'Completed', createdAt: new Date(1000) }),
      b1Models.AdminTaskAssignment.create({ loanRef: b1Loans.reassignedB._id, staffId: b1AgentB._id, weekNumber: 2, status: 'Completed', createdAt: new Date(2000) }),
    ]);

    // Also add an Assigned week 2 to promisedOverdue so its blockedReason is "Week 2 recovery is Not Yet Started"
    const asg1_w2 = await b1Models.AdminTaskAssignment.create({
      loanRef: b1Loans.promisedOverdue._id,
      staffId: b1AgentA._id,
      weekNumber: 2,
      status: 'Assigned',
      createdAt: new Date(2000),
    });

    createdB1AsgIds.push(asg1._id, asg1_w2._id, asg2a._id, asg2b._id, asg3._id, asg4_1._id, asg4_2._id, asg4_3._id, asg4_4._id, asg5._id, asg6._id, asg7a._id, asg7b._id);

    // Sessions for Branch 1
    const baseTime = Date.now() - 100000;
    const sessDocs = await Promise.all([
      // Loan 1: older session (revisit far future) + latest session (promised overdue3) -> latest wins!
      b1Models.RecoverySession.create({
        sessionId: `fu-s1-old-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.promisedOverdue._id,
        adminAssignmentId: asg1._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: futureFar,
        endTime: new Date(baseTime + 1000),
        voicePath: 'voice/secret.m4a',
        nlpSummary: 'secret nlp',
        rawRemarks: 'secret raw',
      }),
      b1Models.RecoverySession.create({
        sessionId: `fu-s1-new-${stamp}`,
        agentId: String(b1AgentA._id), // string agentId test
        adminLoanRef: b1Loans.promisedOverdue._id,
        adminAssignmentId: asg1._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date(baseTime + 2000),
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          promisedPaymentDate: overdue3,
          promisedAmount: 2500,
        },
        voicePath: 'voice/secret2.m4a',
        nlpSummary: 'secret nlp2',
      }),
      // Loan 2: revisit Today (customerMet false)
      b1Models.RecoverySession.create({
        sessionId: `fu-s2-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.revisitToday._id,
        adminAssignmentId: asg2a._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: todayKey,
        endTime: new Date(baseTime + 3000),
      }),
      // Loan 3: mentioned future (Agent B)
      b1Models.RecoverySession.create({
        sessionId: `fu-s3-${stamp}`,
        agentId: b1AgentB._id,
        adminLoanRef: b1Loans.mentionedFuture._id,
        adminAssignmentId: asg3._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date(baseTime + 4000),
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: true,
          followUpDate: futureFar,
        },
      }),
      // Loan 4: legacy form nextVisitDate (overdue1) with 4 Completed assignments
      b1Models.RecoverySession.create({
        sessionId: `fu-s4-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.legacyFourWeeks._id,
        adminAssignmentId: asg4_4._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date(baseTime + 5000),
        recoveryForm: {
          nextVisitDate: overdue1,
        },
      }),
      // Loan 5: earlier promised, latest FULLY_PAID -> no follow-up
      b1Models.RecoverySession.create({
        sessionId: `fu-s5-old-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.fullyPaidLatest._id,
        adminAssignmentId: asg5._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date(baseTime + 6000),
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          promisedPaymentDate: todayKey,
          promisedAmount: 500,
        },
      }),
      b1Models.RecoverySession.create({
        sessionId: `fu-s5-new-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.fullyPaidLatest._id,
        adminAssignmentId: asg5._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date(baseTime + 7000),
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
        },
      }),
      // Loan 6: invalid date -> ignored
      b1Models.RecoverySession.create({
        sessionId: `fu-s6-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.invalidDate._id,
        adminAssignmentId: asg6._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: '2026-02-30',
        endTime: new Date(baseTime + 8000),
      }),
      // Loan 7: Agent A did earlier session, Agent B did latest session -> belongs to Agent B!
      b1Models.RecoverySession.create({
        sessionId: `fu-s7-a-${stamp}`,
        agentId: b1AgentA._id,
        adminLoanRef: b1Loans.reassignedB._id,
        adminAssignmentId: asg7a._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: overdue1,
        endTime: new Date(baseTime + 9000),
      }),
      b1Models.RecoverySession.create({
        sessionId: `fu-s7-b-${stamp}`,
        agentId: b1AgentB._id,
        adminLoanRef: b1Loans.reassignedB._id,
        adminAssignmentId: asg7b._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: futureWithinWeek,
        endTime: new Date(baseTime + 10000),
      }),
    ]);
    createdB1SessIds.push(...sessDocs.map((s) => s._id));

    // Branch 2 temporary loan + assignment + session
    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `FU B2 Loan ${stamp}`,
      memberId: `FU-B2-1-${stamp}`,
      mobileNo: '9111122222',
      location: 'B2 Secret',
    });
    createdB2LoanIds.push(b2Loan._id);

    const b2Asg = await b2Models.AdminTaskAssignment.create({
      loanRef: b2Loan._id,
      staffId: b2Agent._id,
      weekNumber: 1,
      status: 'Completed',
    });
    createdB2AsgIds.push(b2Asg._id);

    const b2Sess = await b2Models.RecoverySession.create({
      sessionId: `fu-b2-s1-${stamp}`,
      agentId: b2Agent._id,
      adminLoanRef: b2Loan._id,
      adminAssignmentId: b2Asg._id,
      status: 'COMPLETED',
      customerMet: true,
      endTime: new Date(),
      recoveryForm: {
        paymentStatus: 'PARTIALLY_PAID',
        promisedPaymentDate: overdue1,
        promisedAmount: 900,
      },
    });
    createdB2SessIds.push(b2Sess._id);
  });

  after(async () => {
    try {
      if (b1Models) {
        if (createdB1SessIds.length) await b1Models.RecoverySession.deleteMany({ _id: { $in: createdB1SessIds } });
        if (createdB1AsgIds.length) await b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdB1AsgIds } });
        if (createdB1LoanIds.length) await b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB1LoanIds } });
        if (createdB1StaffIds.length) await b1Models.Staff.deleteMany({ _id: { $in: createdB1StaffIds } });
      }
      if (b2Models) {
        if (createdB2SessIds.length) await b2Models.RecoverySession.deleteMany({ _id: { $in: createdB2SessIds } });
        if (createdB2AsgIds.length) await b2Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdB2AsgIds } });
        if (createdB2LoanIds.length) await b2Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB2LoanIds } });
        if (createdB2StaffIds.length) await b2Models.Staff.deleteMany({ _id: { $in: createdB2StaffIds } });
      }
    } finally {
      await closeBranchDbs();
    }
  });

  it('enforces auth: 401 without token, 403 on cross-role tokens', async () => {
    const noTokAdmin = await request(app).get('/api/v1/admin/follow-ups');
    assert.equal(noTokAdmin.status, 401);

    const noTokStaff = await request(app).get('/api/v1/tasks/follow-ups');
    assert.equal(noTokStaff.status, 401);

    const staffOnAdmin = await request(app)
      .get('/api/v1/admin/follow-ups')
      .set('Authorization', `Bearer ${b1AgentAToken}`);
    assert.equal(staffOnAdmin.status, 403);

    const adminOnStaff = await request(app)
      .get('/api/v1/tasks/follow-ups')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(adminOnStaff.status, 403);
  });

  it('validates filter and agent query params with 400', async () => {
    const badFilter = await request(app)
      .get('/api/v1/admin/follow-ups?filter=bogus')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(badFilter.status, 400);

    const badAgent = await request(app)
      .get('/api/v1/admin/follow-ups?agent=not-an-id')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(badAgent.status, 400);
  });

  it('returns accurate branch counts, items, ordering, assign states, and privacy for Admin', async () => {
    const res = await request(app)
      .get('/api/v1/admin/follow-ups?filter=all')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const istCtx = getIstWeekContext(new Date());
    const todayIsSunday = todayKey === istCtx.weekSunday;
    // Our B1 temporary follow-ups:
    // 1. promisedOverdue: -3 days (overdue)
    // 2. legacyFourWeeks: -1 day (overdue)
    // 3. revisitToday: 0 days (dueToday, thisWeek)
    // 4. reassignedB: futureWithinWeek (today if Sunday -> dueToday+thisWeek, else thisWeek+upcoming)
    // 5. mentionedFuture: +14 days (upcoming)
    const expOverdue = 2;
    const expDueToday = todayIsSunday ? 2 : 1;
    const expThisWeek = 2;
    const expUpcoming = todayIsSunday ? 1 : 2;

    assert.equal(res.body.counts.overdue, b1AdminBaseline.overdue + expOverdue);
    assert.equal(res.body.counts.dueToday, b1AdminBaseline.dueToday + expDueToday);
    assert.equal(res.body.counts.thisWeek, b1AdminBaseline.thisWeek + expThisWeek);
    assert.equal(res.body.counts.upcoming, b1AdminBaseline.upcoming + expUpcoming);
    assert.equal(res.body.counts.total, b1AdminBaseline.total + 5);

    const byLoan = new Map(res.body.items.map((it) => [it.loanId, it]));
    const it1 = byLoan.get(String(b1Loans.promisedOverdue._id));
    const it2 = byLoan.get(String(b1Loans.revisitToday._id));
    const it3 = byLoan.get(String(b1Loans.mentionedFuture._id));
    const it4 = byLoan.get(String(b1Loans.legacyFourWeeks._id));
    const it7 = byLoan.get(String(b1Loans.reassignedB._id));

    assert.ok(it1 && it2 && it3 && it4 && it7);
    assert.equal(byLoan.has(String(b1Loans.fullyPaidLatest._id)), false);
    assert.equal(byLoan.has(String(b1Loans.invalidDate._id)), false);
    assert.equal(byLoan.has(String(b2Loan._id)), false); // Branch isolation

    assert.equal(it1.type, 'promised');
    assert.equal(it1.promisedAmount, 2500);
    assert.equal(it1.daysFromToday, -3);
    assert.deepEqual(it1.assign, {
      canAssign: false,
      nextWeek: null,
      blockedReason: 'Week 2 recovery is Not Yet Started',
    });

    assert.equal(it2.type, 'revisit');
    assert.equal('promisedAmount' in it2, false);
    assert.deepEqual(it2.assign, {
      canAssign: false,
      nextWeek: null,
      blockedReason: 'Week 2 recovery is Active',
    });

    assert.equal(it3.type, 'mentioned');
    assert.equal('promisedAmount' in it3, false);
    assert.deepEqual(it3.assign, {
      canAssign: true,
      nextWeek: 2,
      blockedReason: null,
    });

    assert.equal(it4.type, 'revisit');
    assert.deepEqual(it4.assign, {
      canAssign: false,
      nextWeek: null,
      blockedReason: 'All four weekly assignments are done',
    });

    assert.equal(it7.agent.staffId, String(b1AgentB._id));

    // Ordering: it1 (-3) before it4 (-1) before it2 (0) before it3 (+14)
    const idx = (id) => res.body.items.findIndex((x) => x.loanId === String(id));
    assert.ok(idx(b1Loans.promisedOverdue._id) < idx(b1Loans.legacyFourWeeks._id));
    assert.ok(idx(b1Loans.legacyFourWeeks._id) < idx(b1Loans.revisitToday._id));
    assert.ok(idx(b1Loans.revisitToday._id) < idx(b1Loans.mentionedFuture._id));

    // Privacy check: no phone, address, audio, storage, or NLP fields
    const forbiddenAdminKeys = [
      'mobileNo', 'phone', 'phoneNumber', 'location', 'address', 'fullAddress',
      'voicePath', 'voiceDurationSeconds', 'nlpSummary', 'nlpCategory', 'nlpDetails',
      'rawRemarks', 'startSpeedometerEvidenceId', 'endSpeedometerEvidenceId', 'proofEvidenceId',
    ];
    for (const item of res.body.items) {
      for (const k of forbiddenAdminKeys) {
        assert.equal(k in item, false, `Admin item must not contain ${k}`);
      }
    }

    // Filter=overdue & agent filter keep whole-branch counts
    const overdueOnly = await request(app)
      .get(`/api/v1/admin/follow-ups?filter=overdue&agent=${b1AgentA._id}`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(overdueOnly.status, 200);
    assert.deepEqual(overdueOnly.body.counts, res.body.counts);
    assert.equal(overdueOnly.body.items.length, 2);
  });

  it('scopes Staff follow-ups to latest session agent, isolates branches, and preserves privacy', async () => {
    const [aRes, bRes, b2Res] = await Promise.all([
      request(app).get('/api/v1/tasks/follow-ups').set('Authorization', `Bearer ${b1AgentAToken}`),
      request(app).get('/api/v1/tasks/follow-ups').set('Authorization', `Bearer ${b1AgentBToken}`),
      request(app).get('/api/v1/tasks/follow-ups').set('Authorization', `Bearer ${b2AgentToken}`),
    ]);

    assert.equal(aRes.status, 200);
    assert.equal(bRes.status, 200);
    assert.equal(b2Res.status, 200);

    // Agent A owns: promisedOverdue, revisitToday, legacyFourWeeks (3 items)
    assert.equal(aRes.body.counts.total, b1AgentABaseline.total + 3);
    const aLoanIds = new Set(aRes.body.items.map((x) => x.loanId));
    assert.equal(aLoanIds.has(String(b1Loans.promisedOverdue._id)), true);
    assert.equal(aLoanIds.has(String(b1Loans.revisitToday._id)), true);
    assert.equal(aLoanIds.has(String(b1Loans.legacyFourWeeks._id)), true);
    assert.equal(aLoanIds.has(String(b1Loans.reassignedB._id)), false);

    // Agent B owns: mentionedFuture, reassignedB (2 items)
    assert.equal(bRes.body.counts.total, b1AgentBBaseline.total + 2);
    const bLoanIds = new Set(bRes.body.items.map((x) => x.loanId));
    assert.equal(bLoanIds.has(String(b1Loans.mentionedFuture._id)), true);
    assert.equal(bLoanIds.has(String(b1Loans.reassignedB._id)), true);

    // Branch 2 agent owns only b2Loan
    assert.equal(b2Res.body.counts.total, b2AgentBaseline.total + 1);
    assert.equal(b2Res.body.items[0].loanId, String(b2Loan._id));
    assert.equal(b2Res.body.items[0].mobileNo, '9111122222');

    const forbiddenStaffKeys = [
      'voicePath', 'voiceDurationSeconds', 'nlpSummary', 'nlpCategory', 'nlpDetails',
      'rawRemarks', 'startSpeedometerEvidenceId', 'endSpeedometerEvidenceId', 'proofEvidenceId',
    ];
    for (const item of [...aRes.body.items, ...bRes.body.items]) {
      assert.ok('mobileNo' in item);
      for (const k of forbiddenStaffKeys) {
        assert.equal(k in item, false, `Staff item must not contain ${k}`);
      }
    }
  });
});
