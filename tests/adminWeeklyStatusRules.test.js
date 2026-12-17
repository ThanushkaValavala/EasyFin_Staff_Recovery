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

describe('Weekly Status Summary rules (GET /api/v1/admin/recovery-tasks/:id/status)', { timeout: 60000 }, () => {
  let b1AdminToken = '';
  let agentA = null;
  let agentB = null;

  const loanIds = [];
  const asgIds = [];
  const sessIds = [];

  let loanMixedStates = null;
  let loanFourOutcomes = null;

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch 1 DB and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const [admin1, agents] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(admin1 && agents.length >= 2, 'Branch 1 admin and 2 agents required');
    agentA = agents[0];
    agentB = agents[1];

    b1AdminToken = jwt.sign(
      { id: admin1._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    const ts = Date.now();
    loanMixedStates = await b1Models.AdminCustomerLoan.create({
      name: `WSS Mixed ${ts}`,
      memberId: `TST-WSS-1-${ts}`,
      mobileNo: '9777700001',
    });
    loanFourOutcomes = await b1Models.AdminCustomerLoan.create({
      name: `WSS Outcomes ${ts}`,
      memberId: `TST-WSS-2-${ts}`,
      mobileNo: '9777700002',
    });
    loanIds.push(loanMixedStates._id, loanFourOutcomes._id);

    // Loan 1: Week 1 Not Started, Week 2 In Progress, Week 3 Completed (Partially Paid), Week 4 Unassigned
    const [m1, m2, m3] = await b1Models.AdminTaskAssignment.create([
      {
        loanRef: loanMixedStates._id,
        memberId: loanMixedStates.memberId,
        staffId: agentA._id,
        staffName: agentA.name,
        employeeId: agentA.employeeId || 'EMP-A',
        weekNumber: 1,
        status: 'Assigned',
      },
      {
        loanRef: loanMixedStates._id,
        memberId: loanMixedStates.memberId,
        staffId: agentB._id,
        staffName: agentB.name,
        employeeId: agentB.employeeId || 'EMP-B',
        weekNumber: 2,
        status: 'In Progress',
      },
      {
        loanRef: loanMixedStates._id,
        memberId: loanMixedStates.memberId,
        staffId: agentA._id,
        staffName: agentA.name,
        employeeId: agentA.employeeId || 'EMP-A',
        weekNumber: 3,
        status: 'Completed',
      },
    ]);
    asgIds.push(m1._id, m2._id, m3._id);

    const sM3 = `TST-WSS-M3-${ts}`;
    sessIds.push(sM3);
    await b1Models.RecoverySession.create({
      sessionId: sM3,
      agentId: agentA._id,
      staffId: agentA._id,
      adminAssignmentId: m3._id,
      adminLoanRef: loanMixedStates._id,
      status: 'COMPLETED',
      customerMet: true,
      endTime: new Date('2026-12-10T10:00:00.000Z'),
      recoveryForm: {
        paymentStatus: 'PARTIALLY_PAID',
        amountPaid: 1200,
        promisedPaymentDate: '2026-12-20',
        promisedAmount: 800,
      },
    });

    // Loan 2: 4 Completed outcomes (Fully Paid, Not Paid with followUpDate, Not Met, Legacy without paymentStatus)
    const [o1, o2, o3, o4] = await b1Models.AdminTaskAssignment.create([
      {
        loanRef: loanFourOutcomes._id,
        memberId: loanFourOutcomes.memberId,
        staffId: agentA._id,
        staffName: agentA.name,
        employeeId: agentA.employeeId || 'EMP-A',
        weekNumber: 1,
        status: 'Completed',
      },
      {
        loanRef: loanFourOutcomes._id,
        memberId: loanFourOutcomes.memberId,
        staffId: agentB._id,
        staffName: agentB.name,
        employeeId: agentB.employeeId || 'EMP-B',
        weekNumber: 2,
        status: 'Completed',
      },
      {
        loanRef: loanFourOutcomes._id,
        memberId: loanFourOutcomes.memberId,
        staffId: agentA._id,
        staffName: agentA.name,
        employeeId: agentA.employeeId || 'EMP-A',
        weekNumber: 3,
        status: 'Completed',
      },
      {
        loanRef: loanFourOutcomes._id,
        memberId: loanFourOutcomes.memberId,
        staffId: agentB._id,
        staffName: agentB.name,
        employeeId: agentB.employeeId || 'EMP-B',
        weekNumber: 4,
        status: 'Completed',
      },
    ]);
    asgIds.push(o1._id, o2._id, o3._id, o4._id);

    const sO1 = `TST-WSS-O1-${ts}`;
    const sO2 = `TST-WSS-O2-${ts}`;
    const sO3 = `TST-WSS-O3-${ts}`;
    const sO4 = `TST-WSS-O4-${ts}`;
    sessIds.push(sO1, sO2, sO3, sO4);

    await b1Models.RecoverySession.create([
      {
        sessionId: sO1,
        agentId: agentA._id,
        staffId: agentA._id,
        adminAssignmentId: o1._id,
        adminLoanRef: loanFourOutcomes._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-01T10:00:00.000Z'),
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 3000,
        },
      },
      {
        sessionId: sO2,
        agentId: agentB._id,
        staffId: agentB._id,
        adminAssignmentId: o2._id,
        adminLoanRef: loanFourOutcomes._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-05T10:00:00.000Z'),
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: true,
          followUpDate: '2026-12-18',
        },
      },
      {
        sessionId: sO3,
        agentId: agentA._id,
        staffId: agentA._id,
        adminAssignmentId: o3._id,
        adminLoanRef: loanFourOutcomes._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: '2026-12-22',
        endTime: new Date('2026-12-08T10:00:00.000Z'),
      },
      {
        sessionId: sO4,
        agentId: agentB._id,
        staffId: agentB._id,
        adminAssignmentId: o4._id,
        adminLoanRef: loanFourOutcomes._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-12T10:00:00.000Z'),
        recoveryForm: {
          amountCollected: 450,
          nextVisitDate: '2026-12-28',
        },
      },
    ]);
  });

  after(async () => {
    const b1Models = getModels('Branch 1');
    await Promise.all([
      b1Models.RecoverySession.deleteMany({ sessionId: { $in: sessIds } }),
      b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: asgIds } }),
      b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: loanIds } }),
    ]);
    await closeBranchDbs();
  });

  it('keeps weeks 1-4 separate with unassigned week hidden and no outcome mixing', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMixedStates._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const weeks = res.body.weeks;
    assert.equal(weeks.length, 4);

    // Week 1: Assigned, not started
    assert.equal(weeks[0].assignmentStatus, 'Assigned');
    assert.equal(weeks[0].recoveryStatus, 'Not yet started');
    assert.equal(weeks[0].outcome, null);

    // Week 2: Assigned, active (In Progress)
    assert.equal(weeks[1].assignmentStatus, 'Assigned');
    assert.equal(weeks[1].recoveryStatus, 'In Progress');
    assert.equal(weeks[1].outcome, null);

    // Week 3: Completed, Partially Paid
    assert.equal(weeks[2].assignmentStatus, 'Assigned');
    assert.equal(weeks[2].recoveryStatus, 'Completed');
    assert.equal(weeks[2].outcome, 'Met');
    assert.equal(weeks[2].paymentStatus, 'PARTIALLY_PAID');
    assert.equal(weeks[2].amountPaid, 1200);
    assert.equal(weeks[2].customerFollowUpDate, '2026-12-20');
    assert.equal(weeks[2].promisedAmount, 800);

    // Week 4: Not Assigned
    assert.equal(weeks[3].assignmentStatus, 'Not Assigned');
  });

  it('returns saved details for all 4 completed outcomes including legacy form without paymentStatus', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanFourOutcomes._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const weeks = res.body.weeks;
    // Week 1: Fully Paid
    assert.equal(weeks[0].outcome, 'Met');
    assert.equal(weeks[0].paymentStatus, 'FULLY_PAID');
    assert.equal(weeks[0].amountPaid, 3000);

    // Week 2: Money Not Paid with followUpDate
    assert.equal(weeks[1].outcome, 'Met');
    assert.equal(weeks[1].paymentStatus, 'NOT_PAID');
    assert.equal(weeks[1].customerFollowUpDate, '2026-12-18');

    // Week 3: Not Met with agentFollowUpDate
    assert.equal(weeks[2].outcome, 'Not Met');
    assert.equal(weeks[2].agentFollowUpDate, '2026-12-22');

    // Week 4: Legacy form without paymentStatus -> amountCollected & nextVisitDate preserved
    assert.equal(weeks[3].outcome, 'Met');
    assert.equal(weeks[3].paymentStatus, null);
    assert.equal(weeks[3].amountPaid, 450);
    assert.equal(weeks[3].customerFollowUpDate, '2026-12-28');
  });
});
