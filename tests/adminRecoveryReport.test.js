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

describe('Admin Recovery Report (report & counts)', { timeout: 60000 }, () => {
  let b1AdminToken = '';
  let b2AdminToken = '';
  let b1StaffToken = '';
  let b1Admin = null;
  let b1Agents = [];

  const createdB1LoanIds = [];
  const createdB2LoanIds = [];
  const createdB1AssignmentIds = [];
  const createdB1SessionIds = [];

  let loanMultiAgent = null;
  let loanOverpaid = null;
  let loanNullTotal = null;
  let loanUnassigned = null;
  let b2Loan = null;

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [admin1, admin2, agents1] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(admin1, 'Active Branch 1 admin must exist');
    assert.ok(admin2, 'Active Branch 2 admin must exist');
    assert.ok(agents1.length >= 2, 'At least 2 active Branch 1 field_officer accounts must exist');

    b1Admin = admin1;
    b1Agents = agents1;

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
      { id: agents1[0]._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    const ts = Date.now();

    // 1. Loan for multi-agent, repeat assignments, mixed amountPaid/amountCollected, invalid & Not Met sessions
    loanMultiAgent = await b1Models.AdminCustomerLoan.create({
      name: `RR MultiAgent ${ts}`,
      memberId: `TST-RPT-1-${ts}`,
      mobileNo: '9888811101',
      location: 'Indiranagar',
      pendingEMI: 4000,
      approxPendingFine: 500,
    });
    createdB1LoanIds.push(loanMultiAgent._id);

    const agentA = b1Agents[0];
    const agentB = b1Agents[1];

    // 3 assignments: Agent A twice (repeat), Agent B once
    const [asg1, asg2, asg3] = await b1Models.AdminTaskAssignment.create([
      {
        loanRef: loanMultiAgent._id,
        memberId: loanMultiAgent.memberId,
        staffId: agentA._id,
        staffName: agentA.name,
        employeeId: agentA.employeeId || '',
        assignedBy: b1Admin._id,
        status: 'Completed',
      },
      {
        loanRef: loanMultiAgent._id,
        memberId: loanMultiAgent.memberId,
        staffId: agentB._id,
        staffName: agentB.name,
        employeeId: agentB.employeeId || '',
        assignedBy: b1Admin._id,
        status: 'Completed',
      },
      {
        loanRef: loanMultiAgent._id,
        memberId: loanMultiAgent.memberId,
        staffId: agentA._id,
        staffName: agentA.name,
        employeeId: agentA.employeeId || '',
        assignedBy: b1Admin._id,
        status: 'Completed',
      },
    ]);
    createdB1AssignmentIds.push(asg1._id, asg2._id, asg3._id);

    // Sessions:
    // - Agent A Met with newer amountPaid = 1200
    // - Agent B Met with older amountCollected = 800
    // - Agent A Met with negative amountPaid = -300 (ignored)
    // - Agent B Not Met (ignored in amountPaid, counted in timesNotVisited)
    // - Agent A ACTIVE Met (ignored in both amountPaid and counts)
    const s1 = `TST-RPT-S1-${ts}`;
    const s2 = `TST-RPT-S2-${ts}`;
    const s3 = `TST-RPT-S3-${ts}`;
    const s4 = `TST-RPT-S4-${ts}`;
    const s5 = `TST-RPT-S5-${ts}`;
    createdB1SessionIds.push(s1, s2, s3, s4, s5);

    await b1Models.RecoverySession.create([
      {
        sessionId: s1,
        agentId: agentA._id,
        adminAssignmentId: asg1._id,
        adminLoanRef: loanMultiAgent._id,
        customerRefId: loanMultiAgent.memberId,
        status: 'COMPLETED',
        customerMet: true,
        voicePath: '/uploads/secret-voice.m4a',
        nlpSummary: 'Internal NLP summary',
        nlpCategory: 'PAID',
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 1200,
          submittedAt: new Date(),
        },
      },
      {
        sessionId: s2,
        agentId: agentB._id,
        adminAssignmentId: asg2._id,
        adminLoanRef: loanMultiAgent._id,
        customerRefId: loanMultiAgent.memberId,
        status: 'COMPLETED',
        customerMet: true,
        recoveryForm: {
          amountCollected: 800,
          submittedAt: new Date(),
        },
      },
      {
        sessionId: s3,
        agentId: agentA._id,
        adminAssignmentId: asg3._id,
        adminLoanRef: loanMultiAgent._id,
        customerRefId: loanMultiAgent.memberId,
        status: 'COMPLETED',
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: -300,
          submittedAt: new Date(),
        },
      },
      {
        sessionId: s4,
        agentId: agentB._id,
        adminAssignmentId: asg2._id,
        adminLoanRef: loanMultiAgent._id,
        customerRefId: loanMultiAgent.memberId,
        status: 'COMPLETED',
        customerMet: false,
        notMetReason: 'Customer not available',
        recoveryForm: {
          amountPaid: 9999,
        },
      },
      {
        sessionId: s5,
        agentId: agentA._id,
        adminAssignmentId: asg1._id,
        adminLoanRef: loanMultiAgent._id,
        customerRefId: loanMultiAgent.memberId,
        status: 'ACTIVE',
        customerMet: true,
        recoveryForm: {
          amountPaid: 5000,
        },
      },
    ]);

    // 2. Loan where amountPaid > totalEmiAmount -> pendingAmount clamped to 0
    loanOverpaid = await b1Models.AdminCustomerLoan.create({
      name: `RR Overpaid ${ts}`,
      memberId: `TST-RPT-2-${ts}`,
      pendingEMI: 1000,
      approxPendingFine: 0,
    });
    createdB1LoanIds.push(loanOverpaid._id);

    const sOver = `TST-RPT-OVER-${ts}`;
    createdB1SessionIds.push(sOver);
    await b1Models.RecoverySession.create({
      sessionId: sOver,
      agentId: agentA._id,
      adminLoanRef: loanOverpaid._id,
      customerRefId: loanOverpaid.memberId,
      status: 'COMPLETED',
      customerMet: true,
      recoveryForm: {
        paymentStatus: 'FULLY_PAID',
        amountPaid: 1500,
        submittedAt: new Date(),
      },
    });

    // 3. Loan with null/missing pendingEMI and approxPendingFine -> totalEmiAmount=null, pendingAmount=null
    loanNullTotal = await b1Models.AdminCustomerLoan.create({
      name: `RR NullTotal ${ts}`,
      memberId: `TST-RPT-3-${ts}`,
    });
    createdB1LoanIds.push(loanNullTotal._id);

    // 4. Unassigned loan with numeric pendingEMI and approxPendingFine
    loanUnassigned = await b1Models.AdminCustomerLoan.create({
      name: `RR Unassigned ${ts}`,
      memberId: `TST-RPT-4-${ts}`,
      pendingEMI: 2500,
      approxPendingFine: 250,
    });
    createdB1LoanIds.push(loanUnassigned._id);

    // 5. Branch 2 loan for branch isolation check
    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `RR B2 Loan ${ts}`,
      memberId: `TST-RPT-B2-${ts}`,
      pendingEMI: 3000,
    });
    createdB2LoanIds.push(b2Loan._id);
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

  it('Sums amountPaid + amountCollected across agents, ignores invalid/Not Met/active, counts repeat/multi-agent assignments, and omits audio/NLP fields', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMultiAgent._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.body.report, {
      totalEmiAmount: 4500,
      amountPaid: 2000,
      pendingAmount: 2500,
    });
    assert.deepEqual(res.body.counts, {
      timesAssigned: 3,
      timesVisited: 3,
      timesNotVisited: 1,
    });

    // Existing fields remain intact
    assert.equal(res.body.assignmentStatus, 'Assigned');
    assert.ok(Array.isArray(res.body.weeks));
    assert.equal(res.body.weeks.length, 4);

    // Never return audio/storage/NLP fields
    const bodyStr = JSON.stringify(res.body);
    assert.equal(res.body.voicePath, undefined);
    assert.equal(res.body.nlpSummary, undefined);
    assert.equal(res.body.nlpCategory, undefined);
    assert.equal(res.body.nlpDetails, undefined);
    assert.ok(!bodyStr.includes('secret-voice.m4a'));
    assert.ok(!bodyStr.includes('Internal NLP summary'));
  });

  it('Clamps pendingAmount to 0 when amountPaid exceeds totalEmiAmount', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanOverpaid._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.body.report, {
      totalEmiAmount: 1000,
      amountPaid: 1500,
      pendingAmount: 0,
    });
  });

  it('Handles null totalEmiAmount and null pendingAmount when pendingEMI and approxPendingFine are missing', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanNullTotal._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.body.report, {
      totalEmiAmount: null,
      amountPaid: 0,
      pendingAmount: null,
    });
    assert.deepEqual(res.body.counts, {
      timesAssigned: 0,
      timesVisited: 0,
      timesNotVisited: 0,
    });
  });

  it('Returns no assignment fields and zero counts for an unassigned loan', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanUnassigned._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.assignmentStatus, 'Not Assigned');
    assert.equal(res.body.agent, null);
    assert.deepEqual(res.body.report, {
      totalEmiAmount: 2750,
      amountPaid: 0,
      pendingAmount: 2750,
    });
    assert.deepEqual(res.body.counts, {
      timesAssigned: 0,
      timesVisited: 0,
      timesNotVisited: 0,
    });
  });

  it('Enforces branch isolation (404), staff token (403), missing token (401), and invalid id (400)', async () => {
    const crossBranch = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${b2Loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(crossBranch.status, 404);

    const b2Ok = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${b2Loan._id}/status`)
      .set('Authorization', `Bearer ${b2AdminToken}`);
    assert.equal(b2Ok.status, 200);

    const staffRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMultiAgent._id}/status`)
      .set('Authorization', `Bearer ${b1StaffToken}`);
    assert.equal(staffRes.status, 403);

    const unauthRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMultiAgent._id}/status`);
    assert.equal(unauthRes.status, 401);

    const invalidRes = await request(app)
      .get('/api/v1/admin/recovery-tasks/not-a-valid-objectid/status')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(invalidRes.status, 400);
  });
});
