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

describe('Admin Assign Tasks API', { timeout: 30000 }, () => {
  let branch1AdminToken = '';
  let branch2AdminToken = '';
  let staffToken = '';
  let b1Loan1 = null;
  let b1Loan2 = null;
  let b1LoansClean = [];
  let b2Loan1 = null;
  let b1Agents = [];
  let b1Agent = null;
  let b2Agent = null;
  let b1RoundSnapshot = null;
  let b2RoundSnapshot = null;
  const createdB1AssignmentIds = [];
  const createdB2AssignmentIds = [];

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available to run admin assign tasks tests.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [
      b1Admin,
      b2Admin,
      b1AgentsList,
      b2AgentsList,
      b2Loans,
      b1Snap,
      b2Snap,
    ] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
      b2Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
      b2Models.AdminCustomerLoan.find({}).sort({ memberId: 1 }).limit(20).lean(),
      b1Models.AdminAssignmentRound.findOne({ key: 'assignmentRound' }).lean(),
      b2Models.AdminAssignmentRound.findOne({ key: 'assignmentRound' }).lean(),
    ]);

    b1RoundSnapshot = b1Snap;
    b2RoundSnapshot = b2Snap;

    // Reset round state for clean test isolation (restored in after())
    await Promise.all([
      b1Models.AdminAssignmentRound.deleteMany({ key: 'assignmentRound' }),
      b2Models.AdminAssignmentRound.deleteMany({ key: 'assignmentRound' }),
    ]);

    const neededLoans = Math.max(b1AgentsList.length + 3, 4);
    const b1LoansAll = await b1Models.AdminCustomerLoan.find({})
      .sort({ memberId: 1 })
      .limit(neededLoans + 10)
      .lean();
    const existingB1 = await b1Models.AdminTaskAssignment.find({
      loanRef: { $in: b1LoansAll.map((l) => l._id) },
    })
      .select('loanRef')
      .lean();
    const assignedLoanSet = new Set(existingB1.map((a) => String(a.loanRef)));
    b1LoansClean = b1LoansAll.filter((l) => !assignedLoanSet.has(String(l._id)));

    const existingB2 = await b2Models.AdminTaskAssignment.find({
      loanRef: { $in: b2Loans.map((l) => l._id) },
    })
      .select('loanRef')
      .lean();
    const assignedB2LoanSet = new Set(existingB2.map((a) => String(a.loanRef)));
    const b2LoansClean = b2Loans.filter((l) => !assignedB2LoanSet.has(String(l._id)));

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b2Admin, 'Active Branch 2 admin must exist');
    assert.ok(
      b1LoansClean.length >= b1AgentsList.length + 2,
      `At least ${b1AgentsList.length + 2} unassigned Branch 1 loans must exist`
    );
    assert.ok(b2LoansClean.length >= 1, 'At least 1 unassigned Branch 2 loan must exist');
    assert.ok(b1AgentsList.length >= 1, 'At least 1 active Branch 1 field_officer must exist');
    assert.ok(b2AgentsList.length >= 1, 'At least 1 active Branch 2 field_officer must exist');

    b1Agents = b1AgentsList;
    b1Loan1 = b1LoansClean[0];
    b1Loan2 = b1LoansClean[1];
    b2Loan1 = b2LoansClean[0];
    b1Agent = b1Agents[0];
    b2Agent = b2AgentsList[0];

    branch1AdminToken = jwt.sign(
      { id: b1Admin._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    branch2AdminToken = jwt.sign(
      { id: b2Admin._id.toString(), role: 'admin', branch: 'Branch 2' },
      secret,
      { expiresIn: '1h' }
    );

    staffToken = jwt.sign(
      { id: b1Agent._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
  });

  after(async () => {
    try {
      const b1Models = getModels('Branch 1');
      const b2Models = getModels('Branch 2');
      if (createdB1AssignmentIds.length > 0) {
        await b1Models.AdminTaskAssignment.deleteMany({
          _id: { $in: createdB1AssignmentIds },
        });
      }
      if (createdB2AssignmentIds.length > 0) {
        await b2Models.AdminTaskAssignment.deleteMany({
          _id: { $in: createdB2AssignmentIds },
        });
      }
      if (b1RoundSnapshot) {
        await b1Models.AdminAssignmentRound.replaceOne(
          { key: 'assignmentRound' },
          b1RoundSnapshot,
          { upsert: true }
        );
      } else {
        await b1Models.AdminAssignmentRound.deleteMany({ key: 'assignmentRound' });
      }
      if (b2RoundSnapshot) {
        await b2Models.AdminAssignmentRound.replaceOne(
          { key: 'assignmentRound' },
          b2RoundSnapshot,
          { upsert: true }
        );
      } else {
        await b2Models.AdminAssignmentRound.deleteMany({ key: 'assignmentRound' });
      }
    } finally {
      await closeBranchDbs();
    }
  });

  it('Summary starts at 0 timesAssigned and 0 customersMet', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.branch, 'Branch 1');
    assert.equal(res.body.customer._id, b1Loan1._id.toString());
    assert.equal(res.body.customer.memberId, b1Loan1.memberId);
    assert.equal(res.body.timesAssigned, 0);
    assert.equal(res.body.customersMet, 0);
  });

  it('Assign creates assignment and timesAssigned becomes 1', async () => {
    const res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.ok(res.body.assignment);
    assert.ok(res.body.assignment._id);
    createdB1AssignmentIds.push(res.body.assignment._id);
    assert.equal(res.body.timesAssigned, 1);
    assert.equal(res.body.assignment.staffId, b1Agent._id.toString());
    assert.equal(res.body.assignment.status, 'Assigned');
  });

  it('Assigning the same agent again returns 409 and timesAssigned stays 1', async () => {
    const dupRes = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.success, false);

    const summaryRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.body.timesAssigned, 1);
  });

  it('Assigned agent is absent from available-agents for that loan and another loan in the same round', async () => {
    const res1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.success, true);
    assert.ok(Array.isArray(res1.body.agents));
    assert.equal(res1.body.totalActiveAgents, b1Agents.length);
    const foundInLoan1 = res1.body.agents.some((a) => a._id === b1Agent._id.toString());
    assert.equal(foundInLoan1, false, 'Assigned agent must be excluded from available-agents');

    const res2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan2._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res2.status, 200);
    assert.equal(res2.body.success, true);
    const foundInLoan2 = res2.body.agents.some((a) => a._id === b1Agent._id.toString());
    if (b1Agents.length > 1) {
      assert.equal(res2.body.round, 1);
      assert.equal(res2.body.assignedInRound, 1);
      assert.equal(
        foundInLoan2,
        false,
        'Agent used in round 1 must be unavailable for another loan until round 1 ends'
      );
    } else {
      assert.equal(res2.body.round, 2);
      assert.equal(res2.body.assignedInRound, 0);
      assert.equal(foundInLoan2, true, 'With 1 active agent, round 2 makes the agent available');
    }
  });

  it('History lists the assignment for the loan', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/history`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.assignments));
    assert.equal(res.body.assignments.length, 1);
    const item = res.body.assignments[0];
    assert.equal(item.staffId, b1Agent._id.toString());
    assert.equal(item.staffName, b1Agent.name);
    assert.equal(item.status, 'Assigned');
    assert.ok(item.assignedAt);
    assert.ok(item.assignedByName);
  });

  it('Branch 1 admin cannot read or assign a Branch 2 customer (404)', async () => {
    const sumRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b2Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(sumRes.status, 404);

    const availRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b2Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(availRes.status, 404);

    const histRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b2Loan1._id}/history`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(histRes.status, 404);

    const assignRes = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b2Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });
    assert.equal(assignRes.status, 404);
  });

  it('Branch 1 admin cannot assign a Branch 2 staff member (404)', async () => {
    const res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan2._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b2Agent._id.toString() });

    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
  });

  it('Staff token gets 403 on all assign-tasks routes', async () => {
    const r1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(r1.status, 403);

    const r2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(r2.status, 403);

    const r3 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ staffId: b1Agent._id.toString() });
    assert.equal(r3.status, 403);

    const r4 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/history`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(r4.status, 403);
  });

  it('No token gets 401 on all assign-tasks routes', async () => {
    const r1 = await request(app).get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`);
    assert.equal(r1.status, 401);

    const r2 = await request(app).get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`);
    assert.equal(r2.status, 401);

    const r3 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .send({ staffId: b1Agent._id.toString() });
    assert.equal(r3.status, 401);

    const r4 = await request(app).get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/history`);
    assert.equal(r4.status, 401);
  });

  it('Invalid ObjectIds get 400', async () => {
    const r1 = await request(app)
      .get('/api/v1/admin/assign-tasks/not-valid-id/summary')
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(r1.status, 400);

    const r2 = await request(app)
      .get('/api/v1/admin/assign-tasks/not-valid-id/available-agents')
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(r2.status, 400);

    const r3 = await request(app)
      .get('/api/v1/admin/assign-tasks/not-valid-id/history')
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(r3.status, 400);

    const r4 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: 'bad-staff-id' });
    assert.equal(r4.status, 400);
  });

  it('Cancelled selection (no POST) changes nothing in round state', async () => {
    const beforeDoc = await getModels('Branch 1')
      .AdminAssignmentRound.findOne({ key: 'assignmentRound' })
      .lean();

    const r1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan2._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    const r2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan2._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.deepEqual(r2.body, r1.body);

    const afterDoc = await getModels('Branch 1')
      .AdminAssignmentRound.findOne({ key: 'assignmentRound' })
      .lean();
    assert.equal(afterDoc?.currentRound, beforeDoc?.currentRound);
    assert.deepEqual(
      (afterDoc?.assignedStaffIds || []).map(String),
      (beforeDoc?.assignedStaffIds || []).map(String)
    );
  });

  it('Assigning the same agent twice in one round (even on another customer) returns 409', async () => {
    if (b1Agents.length < 2) {
      return;
    }
    const res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan2._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(res.status, 409);
    assert.equal(res.body.success, false);
  });

  it('Rounds are independent per branch (Branch 2 assignment does not change Branch 1 state)', async () => {
    const b1Before = await getModels('Branch 1')
      .AdminAssignmentRound.findOne({ key: 'assignmentRound' })
      .lean();

    const b2Res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b2Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch2AdminToken}`)
      .send({ staffId: b2Agent._id.toString() });

    assert.equal(b2Res.status, 201);
    createdB2AssignmentIds.push(b2Res.body.assignment._id);
    assert.equal(b2Res.body.assignment.round, 1);

    const b1After = await getModels('Branch 1')
      .AdminAssignmentRound.findOne({ key: 'assignmentRound' })
      .lean();
    assert.equal(b1After?.currentRound, b1Before?.currentRound);
    assert.deepEqual(
      (b1After?.assignedStaffIds || []).map(String),
      (b1Before?.assignedStaffIds || []).map(String)
    );
  });

  it('First N assignments use each active agent once and assignment N+1 starts round 2', async () => {
    const n = b1Agents.length;
    const usedInRound1 = new Set([b1Agent._id.toString()]);

    for (let i = 1; i < n; i += 1) {
      const agent = b1Agents[i];
      const loan = b1LoansClean[i];
      const res = await request(app)
        .post(`/api/v1/admin/assign-tasks/${loan._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: agent._id.toString() });

      assert.equal(res.status, 201);
      createdB1AssignmentIds.push(res.body.assignment._id);
      assert.equal(res.body.assignment.round, 1);
      usedInRound1.add(agent._id.toString());
    }

    assert.equal(usedInRound1.size, n);

    const nextLoan = b1LoansClean[n];
    const availRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${nextLoan._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(availRes.status, 200);
    assert.equal(availRes.body.round, 2);
    assert.equal(availRes.body.assignedInRound, 0);
    assert.equal(availRes.body.totalActiveAgents, n);
    assert.equal(availRes.body.agents.length, n);

    const assignNPlus1 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${nextLoan._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agents[0]._id.toString() });

    assert.equal(assignNPlus1.status, 201);
    createdB1AssignmentIds.push(assignNPlus1.body.assignment._id);
    assert.equal(assignNPlus1.body.assignment.round, 2);
  });

  it('Concurrent double confirm of the same agent yields one 201 and one 409', async () => {
    const n = b1Agents.length;
    const raceLoan = b1LoansClean[n + 1];
    const targetAgent = n >= 2 ? b1Agents[1] : b1Agents[0];

    const [rA, rB] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/assign-tasks/${raceLoan._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: targetAgent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${raceLoan._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: targetAgent._id.toString() }),
    ]);

    for (const r of [rA, rB]) {
      if (r.status === 201 && r.body?.assignment?._id) {
        createdB1AssignmentIds.push(r.body.assignment._id);
      }
    }

    const statuses = [rA.status, rB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
  });
});
