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
  let b1Loan3 = null;
  let b1LoanRace = null;
  let b2Loan1 = null;
  let b1Agents = [];
  let b2Agents = [];
  let b1Agent = null;
  let b2Agent = null;
  let b1RoundSnapshot = null;
  let b2RoundSnapshot = null;
  const createdB1LoanIds = [];
  const createdB2LoanIds = [];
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
      b1Snap,
      b2Snap,
    ] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
      b2Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
      b1Models.AdminAssignmentRound.findOne({ key: 'assignmentRound' }).lean(),
      b2Models.AdminAssignmentRound.findOne({ key: 'assignmentRound' }).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b2Admin, 'Active Branch 2 admin must exist');
    assert.ok(b1AgentsList.length >= 1, 'At least 1 active Branch 1 field_officer must exist');
    assert.ok(b2AgentsList.length >= 1, 'At least 1 active Branch 2 field_officer must exist');

    // Read-only snapshots so we can assert rounds are never modified
    b1RoundSnapshot = b1Snap;
    b2RoundSnapshot = b2Snap;

    // Create temporary test loans so real assignments and real loans are never touched
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const [loan1, loan2, loan3, loanRace, branch2Loan] = await Promise.all([
      b1Models.AdminCustomerLoan.create({
        name: `Test Assign Loan 1 ${stamp}`,
        memberId: `TEST-ASSIGN-B1-1-${stamp}`,
      }),
      b1Models.AdminCustomerLoan.create({
        name: `Test Assign Loan 2 ${stamp}`,
        memberId: `TEST-ASSIGN-B1-2-${stamp}`,
      }),
      b1Models.AdminCustomerLoan.create({
        name: `Test Assign Loan 3 ${stamp}`,
        memberId: `TEST-ASSIGN-B1-3-${stamp}`,
      }),
      b1Models.AdminCustomerLoan.create({
        name: `Test Assign Race ${stamp}`,
        memberId: `TEST-ASSIGN-B1-R-${stamp}`,
      }),
      b2Models.AdminCustomerLoan.create({
        name: `Test Assign B2 Loan ${stamp}`,
        memberId: `TEST-ASSIGN-B2-1-${stamp}`,
      }),
    ]);

    b1Loan1 = loan1;
    b1Loan2 = loan2;
    b1Loan3 = loan3;
    b1LoanRace = loanRace;
    b2Loan1 = branch2Loan;
    createdB1LoanIds.push(loan1._id, loan2._id, loan3._id, loanRace._id);
    createdB2LoanIds.push(branch2Loan._id);

    b1Agents = b1AgentsList;
    b2Agents = b2AgentsList;
    b1Agent = b1Agents[0];
    b2Agent = b2Agents[0];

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
      if (createdB1LoanIds.length > 0) {
        await b1Models.AdminCustomerLoan.deleteMany({
          _id: { $in: createdB1LoanIds },
        });
      }
      if (createdB2LoanIds.length > 0) {
        await b2Models.AdminCustomerLoan.deleteMany({
          _id: { $in: createdB2LoanIds },
        });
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

  it('available-agents returns all active agents of the token branch in order with alreadyAssignedToThisLoan=false', async () => {
    const b2Ids = new Set(b2Agents.map((a) => a._id.toString()));
    for (const loan of [b1Loan1, b1Loan2, b1Loan3]) {
      const res = await request(app)
        .get(`/api/v1/admin/assign-tasks/${loan._id}/available-agents`)
        .set('Authorization', `Bearer ${branch1AdminToken}`);

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.totalActiveAgents, b1Agents.length);
      assert.equal(typeof res.body.round, 'number');
      assert.equal(typeof res.body.assignedInRound, 'number');
      assert.equal(res.body.agents.length, b1Agents.length);
      assert.deepEqual(
        res.body.agents.map((a) => a._id),
        b1Agents.map((a) => a._id.toString())
      );
      for (const a of res.body.agents) {
        assert.equal(a.alreadyAssignedToThisLoan, false);
        assert.equal(b2Ids.has(a._id), false, 'Must not include agents from another branch');
      }
    }
  });

  it('Assign creates assignment and timesAssigned becomes 1 without modifying rounds', async () => {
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

    const b1RoundAfter = await getModels('Branch 1')
      .AdminAssignmentRound.findOne({ key: 'assignmentRound' })
      .lean();
    assert.equal(b1RoundAfter?.currentRound, b1RoundSnapshot?.currentRound);
    assert.deepEqual(
      (b1RoundAfter?.assignedStaffIds || []).map(String),
      (b1RoundSnapshot?.assignedStaffIds || []).map(String)
    );
  });

  it('Assigning the same agent again to the same loan returns 409 and timesAssigned stays 1', async () => {
    const dupRes = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.success, false);
    assert.equal(dupRes.body.message, 'This agent is already assigned to this customer.');

    const summaryRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.body.timesAssigned, 1);
  });

  it('All branch agents remain in available-agents after assignment; assigned agent has alreadyAssignedToThisLoan=true only on that loan', async () => {
    const res1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.success, true);
    assert.equal(res1.body.totalActiveAgents, b1Agents.length);
    assert.equal(res1.body.agents.length, b1Agents.length);

    const assignedEntry = res1.body.agents.find((a) => a._id === b1Agent._id.toString());
    assert.ok(assignedEntry, 'Assigned agent must still be returned');
    assert.equal(assignedEntry.alreadyAssignedToThisLoan, true);
    for (const a of res1.body.agents) {
      if (a._id !== b1Agent._id.toString()) {
        assert.equal(a.alreadyAssignedToThisLoan, false);
      }
    }

    const res2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan2._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res2.status, 200);
    assert.equal(res2.body.agents.length, b1Agents.length);
    const onLoan2 = res2.body.agents.find((a) => a._id === b1Agent._id.toString());
    assert.ok(onLoan2, 'Agent assigned to loan 1 must still be returned for loan 2');
    assert.equal(onLoan2.alreadyAssignedToThisLoan, false);
  });

  it('Another agent can be assigned to the same loan', async () => {
    if (b1Agents.length < 2) {
      return;
    }
    const secondAgent = b1Agents[1];
    const res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: secondAgent._id.toString() });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    createdB1AssignmentIds.push(res.body.assignment._id);
    assert.equal(res.body.timesAssigned, 2);

    const avail = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(avail.status, 200);
    assert.equal(avail.body.agents.length, b1Agents.length);
    assert.equal(
      avail.body.agents.find((a) => a._id === b1Agent._id.toString())?.alreadyAssignedToThisLoan,
      true
    );
    assert.equal(
      avail.body.agents.find((a) => a._id === secondAgent._id.toString())?.alreadyAssignedToThisLoan,
      true
    );
  });

  it('An agent already assigned to one customer can be assigned to a different customer', async () => {
    const res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan2._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    createdB1AssignmentIds.push(res.body.assignment._id);
    assert.equal(res.body.timesAssigned, 1);

    const avail3 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan3._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(avail3.status, 200);
    assert.equal(avail3.body.agents.length, b1Agents.length);
  });

  it('History lists the assignments for the loan', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/history`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.assignments));
    const expectedCount = b1Agents.length >= 2 ? 2 : 1;
    assert.equal(res.body.assignments.length, expectedCount);
    const entry = res.body.assignments.find((item) => item.staffId === b1Agent._id.toString());
    assert.ok(entry);
    assert.equal(entry.staffName, b1Agent.name);
    assert.equal(entry.status, 'Assigned');
    assert.ok(entry.assignedAt);
    assert.ok(entry.assignedByName);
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
      .post(`/api/v1/admin/assign-tasks/${b1Loan3._id}/assign`)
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

  it('Branch 2 admin sees only Branch 2 agents and neither branch round document is modified', async () => {
    const b1Ids = new Set(b1Agents.map((a) => a._id.toString()));
    const availRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b2Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch2AdminToken}`);

    assert.equal(availRes.status, 200);
    assert.equal(availRes.body.agents.length, b2Agents.length);
    for (const a of availRes.body.agents) {
      assert.equal(b1Ids.has(a._id), false, 'Branch 2 must not see Branch 1 agents');
    }

    const b2Res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b2Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch2AdminToken}`)
      .send({ staffId: b2Agent._id.toString() });

    assert.equal(b2Res.status, 201);
    createdB2AssignmentIds.push(b2Res.body.assignment._id);

    const [b1RoundAfter, b2RoundAfter] = await Promise.all([
      getModels('Branch 1').AdminAssignmentRound.findOne({ key: 'assignmentRound' }).lean(),
      getModels('Branch 2').AdminAssignmentRound.findOne({ key: 'assignmentRound' }).lean(),
    ]);
    assert.equal(b1RoundAfter?.currentRound, b1RoundSnapshot?.currentRound);
    assert.deepEqual(
      (b1RoundAfter?.assignedStaffIds || []).map(String),
      (b1RoundSnapshot?.assignedStaffIds || []).map(String)
    );
    assert.equal(b2RoundAfter?.currentRound, b2RoundSnapshot?.currentRound);
    assert.deepEqual(
      (b2RoundAfter?.assignedStaffIds || []).map(String),
      (b2RoundSnapshot?.assignedStaffIds || []).map(String)
    );
  });

  it('Concurrent double confirm of the same agent on the same loan yields one 201 and one 409', async () => {
    const [rA, rB] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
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
