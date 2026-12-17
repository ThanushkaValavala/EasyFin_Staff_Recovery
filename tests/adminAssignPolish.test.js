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

const MSG_CLOSED = 'This loan is closed. Agent assignment is not allowed.';

describe('Admin Assign Polish: Closed Loans, Weekly Summary Outcomes, and NOT_PAID Follow-up', { timeout: 60000 }, () => {
  let b1AdminToken = '';
  let b2AdminToken = '';
  let b1StaffToken = '';
  let b1AgentA = null;
  let b1AgentB = null;

  const b1LoanIds = [];
  const b2LoanIds = [];
  const b1AsgIds = [];
  const b1SessIds = [];

  let loanClosedExact = null;
  let loanClosedSpaced = null;
  let loanActive = null;
  let loanOverdue = null;
  let loanOther = null;
  let loanFollowUpClosed = null;
  let loanZeroAsg = null;
  let loanOutcomes1 = null;
  let loanOutcomes2 = null;
  let loanNotPaidEdge = null;
  let b2Loan = null;

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1 = getModels('Branch 1');
    const b2 = getModels('Branch 2');

    const [admin1, admin2, agents1] = await Promise.all([
      b1.Admin.findOne({ isActive: true }).lean(),
      b2.Admin.findOne({ isActive: true }).lean(),
      b1.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(admin1 && admin2 && agents1.length >= 2, 'Admins and 2 Branch 1 agents required');
    b1AgentA = agents1[0];
    b1AgentB = agents1[1];

    b1AdminToken = jwt.sign({ id: admin1._id.toString(), role: 'admin', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b2AdminToken = jwt.sign({ id: admin2._id.toString(), role: 'admin', branch: 'Branch 2' }, secret, { expiresIn: '1h' });
    b1StaffToken = jwt.sign({ id: b1AgentA._id.toString(), role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });

    const ts = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const createdB1 = await b1.AdminCustomerLoan.create([
      { name: `Polish Closed Exact ${ts}`, memberId: `TST-POL-CL1-${ts}`, loanStatus: 'Closed' },
      { name: `Polish Closed Spaced ${ts}`, memberId: `TST-POL-CL2-${ts}`, loanStatus: '  cLoSeD  ' },
      { name: `Polish Active ${ts}`, memberId: `TST-POL-ACT-${ts}`, loanStatus: 'Active' },
      { name: `Polish Overdue ${ts}`, memberId: `TST-POL-OVD-${ts}`, loanStatus: 'Overdue' },
      { name: `Polish Other ${ts}`, memberId: `TST-POL-OTH-${ts}`, loanStatus: 'Pending Review' },
      { name: `Polish FUP Closed ${ts}`, memberId: `TST-POL-FCL-${ts}`, loanStatus: 'CLOSED' },
      { name: `Polish Zero Asg ${ts}`, memberId: `TST-POL-ZRO-${ts}`, loanStatus: 'Active' },
      { name: `Polish Outcomes1 ${ts}`, memberId: `TST-POL-OUT1-${ts}`, loanStatus: 'Active' },
      { name: `Polish Outcomes2 ${ts}`, memberId: `TST-POL-OUT2-${ts}`, loanStatus: 'Active' },
      { name: `Polish NotPaidEdge ${ts}`, memberId: `TST-POL-NPE-${ts}`, loanStatus: 'Active' },
    ]);
    [
      loanClosedExact,
      loanClosedSpaced,
      loanActive,
      loanOverdue,
      loanOther,
      loanFollowUpClosed,
      loanZeroAsg,
      loanOutcomes1,
      loanOutcomes2,
      loanNotPaidEdge,
    ] = createdB1;
    b1LoanIds.push(...createdB1.map((l) => l._id));

    b2Loan = await b2.AdminCustomerLoan.create({
      name: `Polish B2 Loan ${ts}`,
      memberId: `TST-POL-B2-${ts}`,
      loanStatus: 'Active',
    });
    b2LoanIds.push(b2Loan._id);

    // Follow-up on closed loan
    const fupSessId = `TST-POL-FUP-${ts}`;
    b1SessIds.push(fupSessId);
    const fupAsg = await b1.AdminTaskAssignment.create({
      loanRef: loanFollowUpClosed._id,
      memberId: loanFollowUpClosed.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-A',
      weekNumber: 1,
      status: 'Completed',
    });
    b1AsgIds.push(fupAsg._id);
    await b1.RecoverySession.create({
      sessionId: fupSessId,
      agentId: b1AgentA._id,
      staffId: b1AgentA._id,
      adminAssignmentId: fupAsg._id,
      adminLoanRef: loanFollowUpClosed._id,
      status: 'COMPLETED',
      customerMet: false,
      nextFollowUpDate: '2026-12-29',
      endTime: new Date('2026-12-15T10:00:00.000Z'),
    });

    // loanOutcomes1: Week 1 Completed (FULLY_PAID), Week 2 Completed (PARTIALLY_PAID), Week 3 Active (In Progress)
    const [o1a, o1b, o1c] = await b1.AdminTaskAssignment.create([
      {
        loanRef: loanOutcomes1._id,
        memberId: loanOutcomes1.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 1,
        status: 'Completed',
      },
      {
        loanRef: loanOutcomes1._id,
        memberId: loanOutcomes1.memberId,
        staffId: b1AgentB._id,
        staffName: b1AgentB.name,
        employeeId: b1AgentB.employeeId || 'EMP-B',
        weekNumber: 2,
        status: 'Completed',
      },
      {
        loanRef: loanOutcomes1._id,
        memberId: loanOutcomes1.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 3,
        status: 'In Progress',
      },
    ]);
    b1AsgIds.push(o1a._id, o1b._id, o1c._id);

    const s1a = `TST-POL-S1A-${ts}`;
    const s1b = `TST-POL-S1B-${ts}`;
    b1SessIds.push(s1a, s1b);
    await b1.RecoverySession.create([
      {
        sessionId: s1a,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: o1a._id,
        adminLoanRef: loanOutcomes1._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-01T10:00:00.000Z'),
        recoveryForm: { paymentStatus: 'FULLY_PAID', amountPaid: 5000 },
      },
      {
        sessionId: s1b,
        agentId: b1AgentB._id,
        staffId: b1AgentB._id,
        adminAssignmentId: o1b._id,
        adminLoanRef: loanOutcomes1._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-05T10:00:00.000Z'),
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 1500,
          promisedPaymentDate: '2026-12-22',
          promisedAmount: 1000,
        },
      },
    ]);

    // loanOutcomes2: Week 1 NOT_PAID (valid date), Week 2 NOT_PAID (no date), Week 3 Not Met, Week 4 Not Yet Started
    const [o2a, o2b, o2c, o2d] = await b1.AdminTaskAssignment.create([
      {
        loanRef: loanOutcomes2._id,
        memberId: loanOutcomes2.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 1,
        status: 'Completed',
      },
      {
        loanRef: loanOutcomes2._id,
        memberId: loanOutcomes2.memberId,
        staffId: b1AgentB._id,
        staffName: b1AgentB.name,
        employeeId: b1AgentB.employeeId || 'EMP-B',
        weekNumber: 2,
        status: 'Completed',
      },
      {
        loanRef: loanOutcomes2._id,
        memberId: loanOutcomes2.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 3,
        status: 'Completed',
      },
      {
        loanRef: loanOutcomes2._id,
        memberId: loanOutcomes2.memberId,
        staffId: b1AgentB._id,
        staffName: b1AgentB.name,
        employeeId: b1AgentB.employeeId || 'EMP-B',
        weekNumber: 4,
        status: 'Assigned',
      },
    ]);
    b1AsgIds.push(o2a._id, o2b._id, o2c._id, o2d._id);

    const s2a = `TST-POL-S2A-${ts}`;
    const s2b = `TST-POL-S2B-${ts}`;
    const s2c = `TST-POL-S2C-${ts}`;
    b1SessIds.push(s2a, s2b, s2c);
    await b1.RecoverySession.create([
      {
        sessionId: s2a,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: o2a._id,
        adminLoanRef: loanOutcomes2._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-02T10:00:00.000Z'),
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: true,
          followUpDate: '2026-12-25',
        },
      },
      {
        sessionId: s2b,
        agentId: b1AgentB._id,
        staffId: b1AgentB._id,
        adminAssignmentId: o2b._id,
        adminLoanRef: loanOutcomes2._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-06T10:00:00.000Z'),
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: false,
          followUpDate: '2026-12-30',
        },
      },
      {
        sessionId: s2c,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: o2c._id,
        adminLoanRef: loanOutcomes2._id,
        status: 'COMPLETED',
        customerMet: false,
        nextFollowUpDate: '2026-12-27',
        endTime: new Date('2026-12-09T10:00:00.000Z'),
      },
    ]);

    // loanNotPaidEdge: 4 edge cases for NOT_PAID (null, empty, invalid date, legacy without paymentStatus)
    const [e1, e2, e3, e4] = await b1.AdminTaskAssignment.create([
      {
        loanRef: loanNotPaidEdge._id,
        memberId: loanNotPaidEdge.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 1,
        status: 'Completed',
      },
      {
        loanRef: loanNotPaidEdge._id,
        memberId: loanNotPaidEdge.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 2,
        status: 'Completed',
      },
      {
        loanRef: loanNotPaidEdge._id,
        memberId: loanNotPaidEdge.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 3,
        status: 'Completed',
      },
      {
        loanRef: loanNotPaidEdge._id,
        memberId: loanNotPaidEdge.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name,
        employeeId: b1AgentA.employeeId || 'EMP-A',
        weekNumber: 4,
        status: 'Completed',
      },
    ]);
    b1AsgIds.push(e1._id, e2._id, e3._id, e4._id);

    const se1 = `TST-POL-SE1-${ts}`;
    const se2 = `TST-POL-SE2-${ts}`;
    const se3 = `TST-POL-SE3-${ts}`;
    const se4 = `TST-POL-SE4-${ts}`;
    b1SessIds.push(se1, se2, se3, se4);
    await b1.RecoverySession.create([
      {
        sessionId: se1,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: e1._id,
        adminLoanRef: loanNotPaidEdge._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-01T10:00:00.000Z'),
        recoveryForm: { paymentStatus: 'NOT_PAID', followUpMentioned: true, followUpDate: null },
      },
      {
        sessionId: se2,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: e2._id,
        adminLoanRef: loanNotPaidEdge._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-02T10:00:00.000Z'),
        recoveryForm: { paymentStatus: 'NOT_PAID', followUpMentioned: true, followUpDate: '   ' },
      },
      {
        sessionId: se3,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: e3._id,
        adminLoanRef: loanNotPaidEdge._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-03T10:00:00.000Z'),
        recoveryForm: { paymentStatus: 'NOT_PAID', followUpMentioned: true, followUpDate: '2026-02-30' },
      },
      {
        sessionId: se4,
        agentId: b1AgentA._id,
        staffId: b1AgentA._id,
        adminAssignmentId: e4._id,
        adminLoanRef: loanNotPaidEdge._id,
        status: 'COMPLETED',
        customerMet: true,
        endTime: new Date('2026-12-04T10:00:00.000Z'),
        recoveryForm: { amountCollected: 500, nextVisitDate: '2026-12-28' },
      },
    ]);
  });

  after(async () => {
    const b1 = getModels('Branch 1');
    const b2 = getModels('Branch 2');
    await Promise.all([
      b1.RecoverySession.deleteMany({ sessionId: { $in: b1SessIds } }),
      b1.AdminTaskAssignment.deleteMany({
        $or: [
          { _id: { $in: b1AsgIds } },
          { loanRef: { $in: b1LoanIds } },
        ],
      }),
      b1.AdminCustomerLoan.deleteMany({ _id: { $in: b1LoanIds } }),
      b2.AdminCustomerLoan.deleteMany({ _id: { $in: b2LoanIds } }),
    ]);
    await closeBranchDbs();
  });

  it('(2) Closed loan (exact and trimmed case-insensitive) blocks summary and assign with exact message', async () => {
    const b1 = getModels('Branch 1');
    for (const closedLoan of [loanClosedExact, loanClosedSpaced]) {
      const sumRes = await request(app)
        .get(`/api/v1/admin/assign-tasks/${closedLoan._id}/summary`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .expect(200);

      assert.equal(sumRes.body.loanClosed, true);
      assert.equal(sumRes.body.canAssign, false);
      assert.equal(sumRes.body.nextWeek, null);
      assert.equal(sumRes.body.blockedReason, MSG_CLOSED);

      const assignRes = await request(app)
        .post(`/api/v1/admin/assign-tasks/${closedLoan._id}/assign`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .send({ staffId: b1AgentA._id })
        .expect(409);

      assert.equal(assignRes.body.message, MSG_CLOSED);
      const count = await b1.AdminTaskAssignment.countDocuments({ loanRef: closedLoan._id });
      assert.equal(count, 0);
    }
  });

  it('(2) Parallel assign requests on a closed loan all return 409 and create no assignments', async () => {
    const b1 = getModels('Branch 1');
    const results = await Promise.all([
      request(app)
        .post(`/api/v1/admin/assign-tasks/${loanClosedExact._id}/assign`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .send({ staffId: b1AgentA._id }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${loanClosedExact._id}/assign`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .send({ staffId: b1AgentB._id }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${loanClosedExact._id}/assign`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .send({ staffId: b1AgentA._id }),
    ]);

    for (const r of results) {
      assert.equal(r.status, 409);
      assert.equal(r.body.message, MSG_CLOSED);
    }
    const count = await b1.AdminTaskAssignment.countDocuments({ loanRef: loanClosedExact._id });
    assert.equal(count, 0);
  });

  it('(2) Non-closed statuses (Active, Overdue, other) remain assignable', async () => {
    for (const nonClosed of [loanActive, loanOverdue, loanOther]) {
      const sumRes = await request(app)
        .get(`/api/v1/admin/assign-tasks/${nonClosed._id}/summary`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .expect(200);

      assert.equal(sumRes.body.loanClosed, false);
      assert.equal(sumRes.body.canAssign, true);
      assert.equal(sumRes.body.blockedReason, null);

      const assignRes = await request(app)
        .post(`/api/v1/admin/assign-tasks/${nonClosed._id}/assign`)
        .set('Authorization', `Bearer ${b1AdminToken}`)
        .send({ staffId: b1AgentA._id })
        .expect(201);

      assert.equal(assignRes.body.success, true);
      b1AsgIds.push(assignRes.body.assignment._id);
    }
  });

  it('(2) Follow-ups assign state shows closed message for a closed loan', async () => {
    const res = await request(app)
      .get('/api/v1/admin/follow-ups')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const item = res.body.items.find((i) => i.loanId === String(loanFollowUpClosed._id));
    assert.ok(item, 'Follow-up item for closed loan must be present');
    assert.equal(item.assign.canAssign, false);
    assert.equal(item.assign.nextWeek, null);
    assert.equal(item.assign.blockedReason, MSG_CLOSED);
  });

  it('(5) Weekly summary returns zero assigned weeks when unassigned, and per-week outcomes without mixing', async () => {
    const zRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${loanZeroAsg._id}/summary`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);
    assert.equal(zRes.body.weeks.filter((w) => w.state === 'assigned').length, 0);

    const res1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${loanOutcomes1._id}/summary`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const assigned1 = res1.body.weeks.filter((w) => w.state === 'assigned');
    assert.equal(assigned1.length, 3);
    assert.equal(assigned1[0].assignmentStatus, 'Completed');
    assert.equal(assigned1[0].outcome.outcome, 'Met');
    assert.equal(assigned1[0].outcome.paymentStatus, 'FULLY_PAID');
    assert.equal(assigned1[0].outcome.amountPaid, 5000);

    assert.equal(assigned1[1].assignmentStatus, 'Completed');
    assert.equal(assigned1[1].outcome.outcome, 'Met');
    assert.equal(assigned1[1].outcome.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(assigned1[1].outcome.amountPaid, 1500);
    assert.equal(assigned1[1].outcome.customerFollowUpDate, '2026-12-22');
    assert.equal(assigned1[1].outcome.promisedAmount, 1000);

    assert.equal(assigned1[2].assignmentStatus, 'Active');
    assert.equal(assigned1[2].outcome, undefined);

    const res2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${loanOutcomes2._id}/summary`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const assigned2 = res2.body.weeks.filter((w) => w.state === 'assigned');
    assert.equal(assigned2.length, 4);
    assert.equal(assigned2[0].outcome.paymentStatus, 'NOT_PAID');
    assert.equal(assigned2[0].outcome.followUpGiven, true);
    assert.equal(assigned2[0].outcome.customerFollowUpDate, '2026-12-25');

    assert.equal(assigned2[1].outcome.paymentStatus, 'NOT_PAID');
    assert.equal(assigned2[1].outcome.followUpGiven, false);
    assert.equal(assigned2[1].outcome.customerFollowUpDate, null);

    assert.equal(assigned2[2].outcome.outcome, 'Not Met');
    assert.equal(assigned2[2].outcome.agentFollowUpDate, '2026-12-27');

    assert.equal(assigned2[3].assignmentStatus, 'Not Yet Started');
    assert.equal(assigned2[3].outcome, undefined);
  });

  it('(6) NOT_PAID null/empty/invalid date or followUpMentioned false returns followUpGiven: false and null date across status, summary, and history', async () => {
    const statusRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanNotPaidEdge._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const w = statusRes.body.weeks;
    assert.equal(w[0].paymentStatus, 'NOT_PAID');
    assert.equal(w[0].customerFollowUpDate, null);
    assert.equal(w[0].followUpGiven, false);

    assert.equal(w[1].paymentStatus, 'NOT_PAID');
    assert.equal(w[1].customerFollowUpDate, null);
    assert.equal(w[1].followUpGiven, false);

    assert.equal(w[2].paymentStatus, 'NOT_PAID');
    assert.equal(w[2].customerFollowUpDate, null);
    assert.equal(w[2].followUpGiven, false);

    // Legacy form without paymentStatus unchanged
    assert.equal(w[3].paymentStatus, null);
    assert.equal(w[3].amountPaid, 500);
    assert.equal(w[3].customerFollowUpDate, '2026-12-28');

    const histRes = await request(app)
      .get('/api/v1/admin/assign-tasks/history')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const edgeItems = histRes.body.assignments.filter(
      (a) => String(a.loanRef) === String(loanNotPaidEdge._id) && a.paymentStatus === 'NOT_PAID'
    );
    assert.equal(edgeItems.length, 3);
    for (const item of edgeItems) {
      assert.equal(item.followUpDate, null);
      assert.equal(item.followUpGiven, false);
    }
  });

  it('Branch isolation, staff token 403, and no token 401 for summary and assign', async () => {
    // No token -> 401
    await request(app).get(`/api/v1/admin/assign-tasks/${loanActive._id}/summary`).expect(401);
    await request(app).post(`/api/v1/admin/assign-tasks/${loanActive._id}/assign`).send({ staffId: b1AgentA._id }).expect(401);

    // Staff token -> 403
    await request(app)
      .get(`/api/v1/admin/assign-tasks/${loanActive._id}/summary`)
      .set('Authorization', `Bearer ${b1StaffToken}`)
      .expect(403);
    await request(app)
      .post(`/api/v1/admin/assign-tasks/${loanActive._id}/assign`)
      .set('Authorization', `Bearer ${b1StaffToken}`)
      .send({ staffId: b1AgentA._id })
      .expect(403);

    // Cross-branch -> 404
    await request(app)
      .get(`/api/v1/admin/assign-tasks/${b2Loan._id}/summary`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(404);
    await request(app)
      .post(`/api/v1/admin/assign-tasks/${b2Loan._id}/assign`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .send({ staffId: b1AgentA._id })
      .expect(404);
  });
});
