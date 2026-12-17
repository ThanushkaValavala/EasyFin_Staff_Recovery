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

describe('Loan Outstanding & Pending Details (Staff Outstanding)', { timeout: 60000 }, () => {
  let b1Models = null;
  let b2Models = null;
  let b1AdminToken = '';
  let agentAToken = '';
  let agentBToken = '';
  let b2AgentToken = '';
  let b1AgentA = null;
  let b1AgentB = null;
  let b2Agent = null;

  const createdB1LoanIds = [];
  const createdB1AssignmentIds = [];
  const createdB1SessionIds = [];
  const createdB2LoanIds = [];
  const createdB2AssignmentIds = [];
  const createdB2SessionIds = [];

  let loan1 = null; // 2000 + 100 - 500 = 1600, plus multi-agent / exclusion / legacy tests
  let loan2 = null; // 2000 + 100, no previous payment = 2100, Excel payment cols ignored
  let loan3 = null; // payments larger than base -> 0
  let asg1 = null;
  let asg1AgentB = null;
  let asg2 = null;
  let asg3 = null;

  let b2Loan = null;
  let b2Asg = null;

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    b1Models = getModels('Branch 1');
    b2Models = getModels('Branch 2');

    const [b1Admin, b1Agents, b2Agents] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
      b2Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b1Agents.length >= 2, 'At least 2 active Branch 1 field_officer agents must exist');
    assert.ok(b2Agents.length >= 1, 'At least 1 active Branch 2 field_officer agent must exist');

    b1AgentA = b1Agents[0];
    b1AgentB = b1Agents[1];
    b2Agent = b2Agents[0];

    b1AdminToken = jwt.sign(
      { id: b1Admin._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
    agentAToken = jwt.sign(
      { id: b1AgentA._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
    agentBToken = jwt.sign(
      { id: b1AgentB._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
    b2AgentToken = jwt.sign(
      { id: b2Agent._id.toString(), role: 'field_officer', branch: 'Branch 2' },
      secret,
      { expiresIn: '1h' }
    );

    const ts = Date.now();
    [loan1, loan2, loan3] = await b1Models.AdminCustomerLoan.create([
      {
        name: 'Test Outstanding One',
        memberId: `TEST-OUT-${ts}-1`,
        mobileNo: '9911000001',
        location: 'TestLoc1',
        loanAmount: 20000,
        monthlyEMI: 2000,
        pendingEMICount: 1,
        pendingEMI: 2000,
        approxPendingFine: 100,
        approxPendingRisk: 50,
        totalPending: 2150,
      },
      {
        name: 'Test Outstanding Two (Excel Cols)',
        memberId: `TEST-OUT-${ts}-2`,
        mobileNo: '9911000002',
        location: 'TestLoc2',
        loanAmount: 20000,
        monthlyEMI: 2000,
        pendingEMICount: 1,
        pendingEMI: 2000,
        approxPendingFine: 100,
        totalPending: 2100,
        // Imported Excel payment columns MUST NOT be subtracted
        latestCollectionDate: new Date(),
        lastPaymentAmount: 900,
        paymentAmount: 900,
        paymentEMI: 800,
        fine: 100,
        paymentDate: new Date(),
      },
      {
        name: 'Test Outstanding Three (Overpaid)',
        memberId: `TEST-OUT-${ts}-3`,
        mobileNo: '9911000003',
        location: 'TestLoc3',
        loanAmount: 10000,
        monthlyEMI: 1000,
        pendingEMICount: 1,
        pendingEMI: 1000,
        approxPendingFine: 100,
        totalPending: 1100,
      },
    ]);
    createdB1LoanIds.push(loan1._id, loan2._id, loan3._id);

    [asg1, asg1AgentB, asg2, asg3] = await b1Models.AdminTaskAssignment.create([
      {
        loanRef: loan1._id,
        memberId: loan1.memberId,
        staffId: b1AgentA._id,
        employeeId: b1AgentA.employeeId,
        assignedBy: b1Admin._id,
        status: 'Assigned',
      },
      {
        loanRef: loan1._id,
        memberId: loan1.memberId,
        staffId: b1AgentB._id,
        employeeId: b1AgentB.employeeId,
        assignedBy: b1Admin._id,
        status: 'Completed',
      },
      {
        loanRef: loan2._id,
        memberId: loan2.memberId,
        staffId: b1AgentA._id,
        employeeId: b1AgentA.employeeId,
        assignedBy: b1Admin._id,
        status: 'Assigned',
      },
      {
        loanRef: loan3._id,
        memberId: loan3.memberId,
        staffId: b1AgentA._id,
        employeeId: b1AgentA.employeeId,
        assignedBy: b1Admin._id,
        status: 'Assigned',
      },
    ]);
    createdB1AssignmentIds.push(asg1._id, asg1AgentB._id, asg2._id, asg3._id);

    // Sessions for loan1:
    // 1. Agent A COMPLETED, customerMet: true, amountPaid: 500 -> counted (500)
    // 2. Agent B COMPLETED, customerMet: true, legacy amountCollected: 200 -> counted when added
    // 3. Not Met session with amountPaid: 999 -> ignored
    // 4. Non-completed (ACTIVE) session with amountPaid: 999 -> ignored
    // 5. COMPLETED, customerMet: true, PARTIALLY_PAID with promisedAmount: 700, amountPaid: 0 -> promisedAmount never used
    const s1 = `SESS-OUT-${ts}-1`;
    const s2 = `SESS-OUT-${ts}-2`;
    const s3 = `SESS-OUT-${ts}-3`;
    const s4 = `SESS-OUT-${ts}-4`;
    const s5 = `SESS-OUT-${ts}-5`;
    const sOver = `SESS-OUT-${ts}-OVER`;

    await b1Models.RecoverySession.create([
      {
        sessionId: s1,
        agentId: b1AgentA._id,
        adminAssignmentId: asg1._id,
        adminLoanRef: loan1._id,
        customerRefId: loan1.memberId,
        customerName: loan1.name,
        status: 'COMPLETED',
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 500,
          promisedPaymentDate: '2026-12-30',
          promisedAmount: 1600,
          submittedAt: new Date(),
        },
      },
      {
        sessionId: s3,
        agentId: b1AgentA._id,
        adminAssignmentId: asg1._id,
        adminLoanRef: loan1._id,
        customerRefId: loan1.memberId,
        customerName: loan1.name,
        status: 'COMPLETED',
        customerMet: false,
        notMetReason: 'Not home',
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 999,
        },
      },
      {
        sessionId: s4,
        agentId: b1AgentA._id,
        adminAssignmentId: asg1._id,
        adminLoanRef: loan1._id,
        customerRefId: loan1.memberId,
        customerName: loan1.name,
        status: 'ACTIVE',
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 999,
        },
      },
      {
        sessionId: s5,
        agentId: b1AgentA._id,
        adminAssignmentId: asg1._id,
        adminLoanRef: loan1._id,
        customerRefId: loan1.memberId,
        customerName: loan1.name,
        status: 'COMPLETED',
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          amountPaid: 0,
          promisedAmount: 700,
          followUpMentioned: false,
        },
      },
      {
        sessionId: sOver,
        agentId: b1AgentA._id,
        adminAssignmentId: asg3._id,
        adminLoanRef: loan3._id,
        customerRefId: loan3.memberId,
        customerName: loan3.name,
        status: 'COMPLETED',
        customerMet: true,
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 5000,
        },
      },
    ]);
    createdB1SessionIds.push(s1, s3, s4, s5, sOver);

    // Branch 2 loan with same memberId as loan1 to verify branch isolation
    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: 'Branch 2 Same MemberId',
      memberId: loan1.memberId,
      mobileNo: '9922000001',
      location: 'B2Loc',
      loanAmount: 10000,
      pendingEMI: 3000,
      approxPendingFine: 200,
      totalPending: 3200,
    });
    createdB2LoanIds.push(b2Loan._id);

    const b2Admin = await b2Models.Admin.findOne({ isActive: true }).lean();
    b2Asg = await b2Models.AdminTaskAssignment.create({
      loanRef: b2Loan._id,
      memberId: b2Loan.memberId,
      staffId: b2Agent._id,
      employeeId: b2Agent.employeeId,
      assignedBy: b2Admin ? b2Admin._id : b2Agent._id,
      status: 'Assigned',
    });
    createdB2AssignmentIds.push(b2Asg._id);

    const sB2 = `SESS-OUT-B2-${ts}`;
    await b2Models.RecoverySession.create({
      sessionId: sB2,
      agentId: b2Agent._id,
      adminAssignmentId: b2Asg._id,
      adminLoanRef: b2Loan._id,
      customerRefId: b2Loan.memberId,
      customerName: b2Loan.name,
      status: 'COMPLETED',
      customerMet: true,
      recoveryForm: {
        paymentStatus: 'PARTIALLY_PAID',
        amountPaid: 1200,
      },
    });
    createdB2SessionIds.push(sB2);
  });

  after(async () => {
    if (b1Models) {
      if (createdB1SessionIds.length > 0) {
        await b1Models.RecoverySession.deleteMany({ sessionId: { $in: createdB1SessionIds } });
      }
      if (createdB1AssignmentIds.length > 0) {
        await b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdB1AssignmentIds } });
      }
      if (createdB1LoanIds.length > 0) {
        await b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB1LoanIds } });
      }
    }
    if (b2Models) {
      if (createdB2SessionIds.length > 0) {
        await b2Models.RecoverySession.deleteMany({ sessionId: { $in: createdB2SessionIds } });
      }
      if (createdB2AssignmentIds.length > 0) {
        await b2Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdB2AssignmentIds } });
      }
      if (createdB2LoanIds.length > 0) {
        await b2Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB2LoanIds } });
      }
    }
    await closeBranchDbs();
  });

  it('2000 + 100 - 500 = 1600; Not Met, non-completed, promisedAmount ignored; excludeSessionId works', async () => {
    const detailRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg1._id}`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.amountPaid, 500);
    assert.equal(detailRes.body.totalPending, 1600);

    const statsRes = await request(app)
      .get(`/api/v1/recovery/customers/${encodeURIComponent(loan1.memberId)}/visit-stats`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.outstandingAmount, 1600);

    // Exclude the 500 session -> outstandingAmount becomes 2100
    const s1 = createdB1SessionIds[0];
    const exclRes = await request(app)
      .get(
        `/api/v1/recovery/customers/${encodeURIComponent(loan1.memberId)}/visit-stats?excludeSessionId=${encodeURIComponent(s1)}`
      )
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(exclRes.status, 200);
    assert.equal(exclRes.body.outstandingAmount, 2100);
  });

  it('Sums payments across two agents including legacy amountCollected', async () => {
    const s2 = `SESS-OUT-AGENTB-${Date.now()}`;
    await b1Models.RecoverySession.create({
      sessionId: s2,
      agentId: b1AgentB._id,
      adminAssignmentId: asg1AgentB._id,
      // Omit adminLoanRef to also verify adminAssignmentId -> assignment.loanRef resolution
      customerRefId: loan1.memberId,
      customerName: loan1.name,
      status: 'COMPLETED',
      customerMet: true,
      recoveryForm: {
        amountCollected: 200,
      },
    });
    createdB1SessionIds.push(s2);

    const detailRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg1._id}`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.amountPaid, 700);
    assert.equal(detailRes.body.totalPending, 1400);

    const statsRes = await request(app)
      .get(`/api/v1/recovery/customers/${encodeURIComponent(loan1.memberId)}/visit-stats`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.outstandingAmount, 1400);
  });

  it('No previous payment = 2100 and Excel payment columns are NOT subtracted', async () => {
    const detailRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg2._id}`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.amountPaid, 0);
    assert.equal(detailRes.body.totalPending, 2100);

    const statsRes = await request(app)
      .get(`/api/v1/recovery/customers/${encodeURIComponent(loan2.memberId)}/visit-stats`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.outstandingAmount, 2100);
  });

  it('Payments larger than pendingBase clamp outstandingAmount/totalPending to 0', async () => {
    const detailRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg3._id}`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.amountPaid, 5000);
    assert.equal(detailRes.body.totalPending, 0);

    const statsRes = await request(app)
      .get(`/api/v1/recovery/customers/${encodeURIComponent(loan3.memberId)}/visit-stats`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.outstandingAmount, 0);
  });

  it('Enforces branch isolation, assignment ownership, admin token rejection, and 401 on missing token', async () => {
    // Branch 2 agent reading Branch 2 assignment with same memberId sees Branch 2 data (3200 - 1200 = 2000)
    const b2Detail = await request(app)
      .get(`/api/v1/tasks/admin/${b2Asg._id}`)
      .set('Authorization', `Bearer ${b2AgentToken}`);
    assert.equal(b2Detail.status, 200);
    assert.equal(b2Detail.body.amountPaid, 1200);
    assert.equal(b2Detail.body.totalPending, 2000);

    // Another agent in Branch 1 cannot read Agent A's assignment -> 404
    const otherAgentRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg1._id}`)
      .set('Authorization', `Bearer ${agentBToken}`);
    assert.equal(otherAgentRes.status, 404);

    // Branch 2 agent cannot read Branch 1 assignment -> 404
    const crossBranchRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg1._id}`)
      .set('Authorization', `Bearer ${b2AgentToken}`);
    assert.equal(crossBranchRes.status, 404);

    // Admin token rejected on both endpoints
    const adminDetailRes = await request(app)
      .get(`/api/v1/tasks/admin/${asg1._id}`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(adminDetailRes.status, 403);

    const adminStatsRes = await request(app)
      .get(`/api/v1/recovery/customers/${encodeURIComponent(loan1.memberId)}/visit-stats`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(adminStatsRes.status, 401);

    // No token -> 401
    const noTokDetail = await request(app).get(`/api/v1/tasks/admin/${asg1._id}`);
    assert.equal(noTokDetail.status, 401);

    const noTokStats = await request(app).get(
      `/api/v1/recovery/customers/${encodeURIComponent(loan1.memberId)}/visit-stats`
    );
    assert.equal(noTokStats.status, 401);
  });
});
