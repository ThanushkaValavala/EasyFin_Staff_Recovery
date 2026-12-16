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

describe('Admin Recovery Status & Staff Admin Task Detail', { timeout: 45000 }, () => {
  let prevFlag;
  let b1AdminToken = '';
  let b2AdminToken = '';
  let agentAToken = '';
  let agentBToken = '';
  let b2AgentToken = '';

  let b1AgentA = null;
  let b1AgentB = null;
  let b2Agent = null;

  const createdB1LoanIds = [];
  const createdB2LoanIds = [];
  const createdB1AssignmentIds = [];
  const createdB1SessionIds = [];

  let loanUnassigned = null;
  let loanProgress = null;
  let loanCompletedWithRemarks = null;
  let loanCompletedOnlyNlp = null;
  let loanCompletedNoRemarks = null;
  let loanTwoAssignments = null;
  let b2Loan = null;

  let asgProgress = null;
  let asgCompletedWithRemarks = null;
  let asgCompletedOnlyNlp = null;
  let asgCompletedNoRemarks = null;
  let asgOlder = null;
  let asgNewer = null;

  before(async () => {
    prevFlag = process.env.USE_ADMIN_TASK_ASSIGNMENTS;
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [b1Admin, b2Admin, b1Agents, b2Agents] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
      b2Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b2Admin, 'Active Branch 2 admin must exist');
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
    b2AdminToken = jwt.sign(
      { id: b2Admin._id.toString(), role: 'admin', branch: 'Branch 2' },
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

    loanUnassigned = await b1Models.AdminCustomerLoan.create({
      name: `Test Status Unassigned ${ts}`,
      memberId: `TST-UNAS-${ts}`,
      mobileNo: '9000000001',
      location: 'Indiranagar',
    });
    createdB1LoanIds.push(loanUnassigned._id);

    loanProgress = await b1Models.AdminCustomerLoan.create({
      name: `Test Status Progress ${ts}`,
      memberId: `TST-PROG-${ts}`,
      group: 'G1',
      mobileNo: '9000000002',
      location: 'Koramangala',
      loanDate: new Date('2025-01-15'),
      loanAmount: 50000,
      monthlyEMI: 2500,
      pendingEMICount: 3,
      pendingEMI: 7500,
      approxPendingFine: 200,
      approxPendingRisk: 100,
      totalPending: 7800,
      latestCollectionDate: new Date('2025-06-01'),
      lastPaymentAmount: 2500,
      loanStatus: 'Active',
      remarks: 'Test loan remarks',
      paymentAmount: 2500,
      paymentEMI: 2500,
      fine: 0,
      paymentDate: new Date('2025-06-01'),
      week1StaffName: 'Weekly Hidden Staff',
      week1: '100',
      week1Status: 'Paid',
    });
    createdB1LoanIds.push(loanProgress._id);

    loanCompletedWithRemarks = await b1Models.AdminCustomerLoan.create({
      name: `Test Status CompRem ${ts}`,
      memberId: `TST-CREM-${ts}`,
      mobileNo: '9000000003',
      location: 'HSR Layout',
    });
    createdB1LoanIds.push(loanCompletedWithRemarks._id);

    loanCompletedOnlyNlp = await b1Models.AdminCustomerLoan.create({
      name: `Test Status CompNlp ${ts}`,
      memberId: `TST-CNLP-${ts}`,
      mobileNo: '9000000007',
      location: 'Marathahalli',
    });
    createdB1LoanIds.push(loanCompletedOnlyNlp._id);

    loanCompletedNoRemarks = await b1Models.AdminCustomerLoan.create({
      name: `Test Status CompNoRem ${ts}`,
      memberId: `TST-CNOR-${ts}`,
      mobileNo: '9000000004',
      location: 'BTM Layout',
    });
    createdB1LoanIds.push(loanCompletedNoRemarks._id);

    loanTwoAssignments = await b1Models.AdminCustomerLoan.create({
      name: `Test Status TwoAsg ${ts}`,
      memberId: `TST-TWO-${ts}`,
      mobileNo: '9000000005',
      location: 'Whitefield',
    });
    createdB1LoanIds.push(loanTwoAssignments._id);

    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `Test B2 Loan ${ts}`,
      memberId: `TST-B2-${ts}`,
      mobileNo: '9000000006',
      location: 'Jayanagar',
    });
    createdB2LoanIds.push(b2Loan._id);

    asgProgress = await b1Models.AdminTaskAssignment.create({
      loanRef: loanProgress._id,
      memberId: loanProgress.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-A',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Assigned',
    });
    createdB1AssignmentIds.push(asgProgress._id);

    asgCompletedWithRemarks = await b1Models.AdminTaskAssignment.create({
      loanRef: loanCompletedWithRemarks._id,
      memberId: loanCompletedWithRemarks.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-A',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(asgCompletedWithRemarks._id);

    const sessWithRemarksId = `TEST-SESS-REM-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessWithRemarksId,
      agentId: b1AgentA._id,
      staffId: b1AgentA._id,
      adminAssignmentId: asgCompletedWithRemarks._id,
      adminLoanRef: loanCompletedWithRemarks._id,
      status: 'COMPLETED',
      visitRemarks: 'Customer promised to pay next Tuesday',
      nlpSummary: 'Summary should be ignored',
      nlpCategory: 'PROMISED',
      remarks: 'Visited: Someone',
      voicePath: 'secret/voice/should-never-leak.m4a',
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessWithRemarksId);

    asgCompletedOnlyNlp = await b1Models.AdminTaskAssignment.create({
      loanRef: loanCompletedOnlyNlp._id,
      memberId: loanCompletedOnlyNlp.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-A',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(asgCompletedOnlyNlp._id);

    const sessOnlyNlpId = `TEST-SESS-NLP-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessOnlyNlpId,
      agentId: b1AgentA._id,
      staffId: b1AgentA._id,
      adminAssignmentId: asgCompletedOnlyNlp._id,
      adminLoanRef: loanCompletedOnlyNlp._id,
      status: 'COMPLETED',
      visitRemarks: '',
      notMetReason: '',
      remarks: 'Visited: Customer',
      rawRemarks: 'Not visited customer',
      visitNotes: 'Generated visit note',
      nlpSummary: 'Generated NLP summary text',
      nlpCategory: 'PROMISED',
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessOnlyNlpId);

    asgCompletedNoRemarks = await b1Models.AdminTaskAssignment.create({
      loanRef: loanCompletedNoRemarks._id,
      memberId: loanCompletedNoRemarks.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-A',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(asgCompletedNoRemarks._id);

    const sessNoRemarksId = `TEST-SESS-NOREM-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessNoRemarksId,
      agentId: b1AgentA._id,
      staffId: b1AgentA._id,
      adminAssignmentId: asgCompletedNoRemarks._id,
      adminLoanRef: loanCompletedNoRemarks._id,
      status: 'COMPLETED',
      visitRemarks: '',
      notMetReason: '',
      remarks: '',
      rawRemarks: '',
      visitNotes: '',
      nlpSummary: '',
      voicePath: 'secret/voice/no-remarks.m4a',
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessNoRemarksId);

    // Two assignments for the same loan with distinct createdAt timestamps
    const olderDate = new Date(Date.now() - 60 * 60 * 1000);
    const newerDate = new Date();
    asgOlder = await b1Models.AdminTaskAssignment.create({
      loanRef: loanTwoAssignments._id,
      memberId: loanTwoAssignments.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-A',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      createdAt: olderDate,
      updatedAt: olderDate,
    });
    createdB1AssignmentIds.push(asgOlder._id);

    asgNewer = await b1Models.AdminTaskAssignment.create({
      loanRef: loanTwoAssignments._id,
      memberId: loanTwoAssignments.memberId,
      staffId: b1AgentB._id,
      staffName: b1AgentB.name,
      employeeId: b1AgentB.employeeId || 'EMP-B',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'In Progress',
      createdAt: newerDate,
      updatedAt: newerDate,
    });
    createdB1AssignmentIds.push(asgNewer._id);
  });

  after(async () => {
    process.env.USE_ADMIN_TASK_ASSIGNMENTS = prevFlag;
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

  // ── Staff Admin Task Detail: GET /api/v1/tasks/admin/:id ──────────────────

  it('GET /tasks/admin/:id -> owner 200 with loan fields (excluding weekly fields) regardless of flag', async () => {
    process.env.USE_ADMIN_TASK_ASSIGNMENTS = 'false';
    const res = await request(app)
      .get(`/api/v1/tasks/admin/${asgProgress._id}`)
      .set('Authorization', `Bearer ${agentAToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.assignment._id, asgProgress._id.toString());
    assert.equal(res.body.assignment.status, 'Assigned');
    assert.equal(res.body.loan.memberId, loanProgress.memberId);
    assert.equal(res.body.loan.name, loanProgress.name);
    assert.equal(res.body.loan.loanAmount, 50000);
    assert.equal(res.body.loan.totalPending, 7800);
    assert.equal(res.body.loan.week1StaffName, undefined);
    assert.equal(res.body.loan.week1, undefined);
    assert.equal(res.body.loan.week1Status, undefined);
  });

  it('GET /tasks/admin/:id -> another agent in same branch gets 404', async () => {
    const res = await request(app)
      .get(`/api/v1/tasks/admin/${asgProgress._id}`)
      .set('Authorization', `Bearer ${agentBToken}`);

    assert.equal(res.status, 404);
  });

  it('GET /tasks/admin/:id -> Branch 2 agent gets 404', async () => {
    const res = await request(app)
      .get(`/api/v1/tasks/admin/${asgProgress._id}`)
      .set('Authorization', `Bearer ${b2AgentToken}`);

    assert.equal(res.status, 404);
  });

  it('GET /tasks/admin/:id -> admin token 403, no token 401, invalid id 400', async () => {
    const adminRes = await request(app)
      .get(`/api/v1/tasks/admin/${asgProgress._id}`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(adminRes.status, 403);

    const noTokRes = await request(app)
      .get(`/api/v1/tasks/admin/${asgProgress._id}`);
    assert.equal(noTokRes.status, 401);

    const badIdRes = await request(app)
      .get('/api/v1/tasks/admin/not-a-valid-id')
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(badIdRes.status, 400);
  });

  // ── Admin Recovery Status: GET /api/v1/admin/recovery-tasks/:id/status ────

  it('Status endpoint -> Not Assigned when no assignment exists', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanUnassigned._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.assignmentStatus, 'Not Assigned');
    assert.equal(res.body.agent, null);
    assert.equal(res.body.recoveryStatus, 'Not Started');
    assert.equal(res.body.remarks, null);
  });

  it('Status endpoint -> Assigned maps to Not Started with agent name & employeeId, then In Progress', async () => {
    const res1 = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanProgress._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.assignmentStatus, 'Assigned');
    assert.equal(res1.body.agent.name, b1AgentA.name);
    assert.equal(res1.body.agent.employeeId, b1AgentA.employeeId || 'EMP-A');
    assert.equal(res1.body.recoveryStatus, 'Not Started');
    assert.equal(res1.body.remarks, null);

    // Update assignment to In Progress and verify
    const b1Models = getModels('Branch 1');
    await b1Models.AdminTaskAssignment.updateOne(
      { _id: asgProgress._id },
      { $set: { status: 'In Progress' } }
    );

    const res2 = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanProgress._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res2.status, 200);
    assert.equal(res2.body.assignmentStatus, 'Assigned');
    assert.equal(res2.body.recoveryStatus, 'In Progress');
    assert.equal(res2.body.remarks, null);
  });

  it('Status endpoint -> Completed with remarks returns remarks and never audio/path fields', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanCompletedWithRemarks._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.assignmentStatus, 'Assigned');
    assert.equal(res.body.recoveryStatus, 'Completed');
    assert.equal(res.body.remarks, 'Customer promised to pay next Tuesday');

    const keys = Object.keys(res.body);
    assert.deepEqual(
      keys.sort(),
      [
        'agent',
        'assignmentStatus',
        'counts',
        'formAvailable',
        'nextFollowUpDate',
        'outcome',
        'recoveryForm',
        'recoveryStatus',
        'remarks',
        'report',
        'success',
        'weeks',
      ]
    );
    assert.equal(res.body.voicePath, undefined);
    assert.equal(res.body.voiceNoteUrl, undefined);
  });

  it('Status endpoint -> Completed with only nlpSummary/generated text returns remarks null', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanCompletedOnlyNlp._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.recoveryStatus, 'Completed');
    assert.equal(res.body.remarks, null);
  });

  it('Status endpoint -> Completed without remarks returns remarks null', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanCompletedNoRemarks._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.recoveryStatus, 'Completed');
    assert.equal(res.body.remarks, null);
  });

  it('Status endpoint -> latest assignment wins when two exist', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanTwoAssignments._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.assignmentStatus, 'Assigned');
    assert.equal(res.body.agent.name, b1AgentB.name);
    assert.equal(res.body.recoveryStatus, 'In Progress');
  });

  it('Status endpoint -> Branch 1 admin gets 404 for Branch 2 loan; staff 403; no token 401; invalid id 400', async () => {
    const crossBranchRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${b2Loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(crossBranchRes.status, 404);

    const staffRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanProgress._id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(staffRes.status, 403);

    const noTokRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanProgress._id}/status`);
    assert.equal(noTokRes.status, 401);

    const badIdRes = await request(app)
      .get('/api/v1/admin/recovery-tasks/invalid-id/status')
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(badIdRes.status, 400);
  });
});
