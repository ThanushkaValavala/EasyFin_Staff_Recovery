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
    assert.equal(res.body.canAssign, true);
    assert.equal(res.body.nextWeek, 1);
    assert.equal(res.body.blockedReason, null);
    assert.equal(res.body.weeks.length, 4);
    assert.deepEqual(res.body.weeks[0], { week: 1, state: 'available', assignmentStatus: null });
    assert.deepEqual(res.body.weeks[1], { week: 2, state: 'locked', assignmentStatus: null });
    assert.deepEqual(res.body.weeks[2], { week: 3, state: 'locked', assignmentStatus: null });
    assert.deepEqual(res.body.weeks[3], { week: 4, state: 'locked', assignmentStatus: null });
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

  it('Body weekNumber differing from computed week returns 400 (weeks cannot be skipped)', async () => {
    const res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString(), weekNumber: 3 });

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });

  it('Assign creates Week 1 assignment and timesAssigned becomes 1 without modifying rounds', async () => {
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
    assert.equal(res.body.weekNumber, 1);
    assert.equal(res.body.assignment.weekNumber, 1);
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

  it('Week 2 is blocked (409) while Week 1 is Assigned or In Progress, and allowed once Completed', async () => {
    const b1Models = getModels('Branch 1');
    const week1Id = createdB1AssignmentIds[0];

    // Assigned -> blocked (409) and summary shows Not Yet Started
    const sumAssigned = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(sumAssigned.status, 200);
    assert.equal(sumAssigned.body.canAssign, false);
    assert.equal(sumAssigned.body.nextWeek, null);
    assert.equal(
      sumAssigned.body.blockedReason,
      'Complete the previous recovery before assigning the next week'
    );
    assert.equal(sumAssigned.body.weeks[0].state, 'assigned');
    assert.equal(sumAssigned.body.weeks[0].assignmentStatus, 'Not Yet Started');
    assert.equal(sumAssigned.body.weeks[1].state, 'locked');

    const blockedAssigned = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });
    assert.equal(blockedAssigned.status, 409);
    assert.equal(
      blockedAssigned.body.message,
      'Complete the previous recovery before assigning the next week'
    );

    // In Progress -> blocked (409) and summary shows Active
    await b1Models.AdminTaskAssignment.updateOne({ _id: week1Id }, { $set: { status: 'In Progress' } });
    const sumActive = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(sumActive.status, 200);
    assert.equal(sumActive.body.canAssign, false);
    assert.equal(sumActive.body.weeks[0].assignmentStatus, 'Active');

    const blockedActive = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });
    assert.equal(blockedActive.status, 409);

    // Completed -> Week 2 allowed (weekNumber 2)
    await b1Models.AdminTaskAssignment.updateOne({ _id: week1Id }, { $set: { status: 'Completed' } });
    const sumReady2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(sumReady2.status, 200);
    assert.equal(sumReady2.body.canAssign, true);
    assert.equal(sumReady2.body.nextWeek, 2);
    assert.equal(sumReady2.body.blockedReason, null);
    assert.equal(sumReady2.body.weeks[0].assignmentStatus, 'Completed');
    assert.equal(sumReady2.body.weeks[1].state, 'available');

    // Wrong weekNumber in body -> 400
    const badWeek = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString(), weekNumber: 4 });
    assert.equal(badWeek.status, 400);

    const dupRes = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(dupRes.status, 201);
    assert.equal(dupRes.body.success, true);
    createdB1AssignmentIds.push(dupRes.body.assignment._id);
    assert.equal(dupRes.body.timesAssigned, 2);
    assert.equal(dupRes.body.assignment.weekNumber, 2);
  });

  it('All branch agents remain selectable in available-agents after assignment', async () => {
    const res1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.success, true);
    assert.equal(res1.body.totalActiveAgents, b1Agents.length);
    assert.equal(res1.body.agents.length, b1Agents.length);

    for (const a of res1.body.agents) {
      assert.equal(a.alreadyAssignedToThisLoan, false);
    }

    const res2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan2._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res2.status, 200);
    assert.equal(res2.body.agents.length, b1Agents.length);
  });

  it('Weeks 3 and 4 require prior completion, and 5th assignment returns 409 permanently', async () => {
    const b1Models = getModels('Branch 1');
    const week2Id = createdB1AssignmentIds[1];
    const secondAgent = b1Agents.length >= 2 ? b1Agents[1] : b1Agent;

    // Week 2 In Progress -> Week 3 blocked
    await b1Models.AdminTaskAssignment.updateOne({ _id: week2Id }, { $set: { status: 'In Progress' } });
    const blocked3 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: secondAgent._id.toString() });
    assert.equal(blocked3.status, 409);

    // Week 2 Completed -> Week 3 allowed
    await b1Models.AdminTaskAssignment.updateOne({ _id: week2Id }, { $set: { status: 'Completed' } });
    const res3 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: secondAgent._id.toString() });

    assert.equal(res3.status, 201);
    assert.equal(res3.body.success, true);
    createdB1AssignmentIds.push(res3.body.assignment._id);
    assert.equal(res3.body.timesAssigned, 3);
    assert.equal(res3.body.assignment.weekNumber, 3);

    // Week 3 Completed -> Week 4 allowed
    await b1Models.AdminTaskAssignment.updateOne(
      { _id: res3.body.assignment._id },
      { $set: { status: 'Completed' } }
    );
    const res4 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(res4.status, 201);
    createdB1AssignmentIds.push(res4.body.assignment._id);
    assert.equal(res4.body.timesAssigned, 4);
    assert.equal(res4.body.assignment.weekNumber, 4);

    // Week 4 Completed -> 5th attempt still permanently 409
    await b1Models.AdminTaskAssignment.updateOne(
      { _id: res4.body.assignment._id },
      { $set: { status: 'Completed' } }
    );
    const sum4 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(sum4.status, 200);
    assert.equal(sum4.body.canAssign, false);
    assert.equal(sum4.body.nextWeek, null);
    assert.equal(sum4.body.blockedReason, 'Maximum of four weekly assignments reached for this customer');
    assert.equal(sum4.body.weeks.every((w) => w.state === 'assigned'), true);

    const res5 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1Loan1._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });

    assert.equal(res5.status, 409);
    assert.equal(res5.body.success, false);
    assert.equal(res5.body.message, 'Maximum of four weekly assignments reached for this customer');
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
    assert.equal(res.body.assignments.length, 4);
    const entry = res.body.assignments.find((item) => item.staffId === b1Agent._id.toString());
    assert.ok(entry);
    assert.equal(entry.staffName, b1Agent.name);
    assert.equal(entry.status, 'Completed');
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

  it('Concurrent assign requests in empty, one Completed, and three Completed states allow exactly one 201 and rest 409', async () => {
    const b1Models = getModels('Branch 1');
    const secondAgent = b1Agents.length >= 2 ? b1Agents[1] : b1Agent;

    // 1) Empty state: 4 parallel requests (mix of same and different agents)
    const emptyBatch = await Promise.all([
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: secondAgent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: secondAgent._id.toString() }),
    ]);
    for (const r of emptyBatch) {
      if (r.status === 201 && r.body?.assignment?._id) {
        createdB1AssignmentIds.push(r.body.assignment._id);
      }
    }
    assert.equal(emptyBatch.filter((r) => r.status === 201).length, 1);
    assert.equal(emptyBatch.filter((r) => r.status === 409).length, 3);

    // 2) One Completed state
    await b1Models.AdminTaskAssignment.updateMany(
      { loanRef: b1LoanRace._id },
      { $set: { status: 'Completed' } }
    );
    const oneCompBatch = await Promise.all([
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: secondAgent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
    ]);
    for (const r of oneCompBatch) {
      if (r.status === 201 && r.body?.assignment?._id) {
        createdB1AssignmentIds.push(r.body.assignment._id);
      }
    }
    assert.equal(oneCompBatch.filter((r) => r.status === 201).length, 1);
    assert.equal(oneCompBatch.filter((r) => r.status === 409).length, 2);

    // Complete Week 2 and create+complete Week 3 to test Three Completed state
    await b1Models.AdminTaskAssignment.updateMany(
      { loanRef: b1LoanRace._id },
      { $set: { status: 'Completed' } }
    );
    const w3Res = await request(app)
      .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
      .set('Authorization', `Bearer ${branch1AdminToken}`)
      .send({ staffId: b1Agent._id.toString() });
    assert.equal(w3Res.status, 201);
    createdB1AssignmentIds.push(w3Res.body.assignment._id);
    await b1Models.AdminTaskAssignment.updateMany(
      { loanRef: b1LoanRace._id },
      { $set: { status: 'Completed' } }
    );

    // 3) Three Completed state
    const threeCompBatch = await Promise.all([
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: b1Agent._id.toString() }),
      request(app)
        .post(`/api/v1/admin/assign-tasks/${b1LoanRace._id}/assign`)
        .set('Authorization', `Bearer ${branch1AdminToken}`)
        .send({ staffId: secondAgent._id.toString() }),
    ]);
    for (const r of threeCompBatch) {
      if (r.status === 201 && r.body?.assignment?._id) {
        createdB1AssignmentIds.push(r.body.assignment._id);
      }
    }
    assert.equal(threeCompBatch.filter((r) => r.status === 201).length, 1);
    assert.equal(threeCompBatch.filter((r) => r.status === 409).length, 1);

    const finalDocs = await b1Models.AdminTaskAssignment.find({ loanRef: b1LoanRace._id })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    assert.equal(finalDocs.length, 4);
    assert.deepEqual(
      finalDocs.map((d) => d.weekNumber),
      [1, 2, 3, 4]
    );
  });

  it('Summary handles legacy assignments without weekNumber ordered by createdAt', async () => {
    const b1Models = getModels('Branch 1');
    const legacyLoan = await b1Models.AdminCustomerLoan.create({
      name: `Test Legacy Loan ${Date.now()}`,
      memberId: `TEST-LEGACY-${Date.now()}`,
    });
    createdB1LoanIds.push(legacyLoan._id);

    const t1 = new Date(Date.now() - 20000);
    const t2 = new Date(Date.now() - 10000);
    const leg1 = await b1Models.AdminTaskAssignment.create({
      loanRef: legacyLoan._id,
      memberId: legacyLoan.memberId,
      staffId: b1Agent._id,
      staffName: b1Agent.name || '',
      employeeId: b1Agent.employeeId || '',
      status: 'Completed',
      createdAt: t1,
    });
    const leg2 = await b1Models.AdminTaskAssignment.create({
      loanRef: legacyLoan._id,
      memberId: legacyLoan.memberId,
      staffId: b1Agent._id,
      staffName: b1Agent.name || '',
      employeeId: b1Agent.employeeId || '',
      status: 'Assigned',
      createdAt: t2,
    });
    createdB1AssignmentIds.push(leg1._id, leg2._id);

    const sumRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${legacyLoan._id}/summary`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(sumRes.status, 200);
    assert.equal(sumRes.body.timesAssigned, 2);
    assert.equal(sumRes.body.canAssign, false);
    assert.equal(sumRes.body.nextWeek, null);
    assert.equal(sumRes.body.weeks[0].state, 'assigned');
    assert.equal(sumRes.body.weeks[0].assignmentStatus, 'Completed');
    assert.equal(sumRes.body.weeks[1].state, 'assigned');
    assert.equal(sumRes.body.weeks[1].assignmentStatus, 'Not Yet Started');
    assert.equal(sumRes.body.weeks[2].state, 'locked');
    assert.equal(sumRes.body.weeks[3].state, 'locked');
  });

  it('GET /assign-tasks/customers returns all branch customers with location and isolates branches', async () => {
    const res1 = await request(app)
      .get('/api/v1/admin/assign-tasks/customers')
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.success, true);
    assert.equal(res1.body.branch, 'Branch 1');
    assert.ok(Array.isArray(res1.body.customers));
    assert.equal(res1.body.count, res1.body.customers.length);

    const b1Ids = new Set(res1.body.customers.map((c) => c._id));
    assert.equal(b1Ids.has(b1Loan1._id.toString()), true);
    assert.equal(b1Ids.has(b2Loan1._id.toString()), false, 'Must not include Branch 2 customers');
    for (const c of res1.body.customers) {
      assert.ok('location' in c);
      assert.ok('memberId' in c);
      assert.ok('name' in c);
    }

    const staffRes = await request(app)
      .get('/api/v1/admin/assign-tasks/customers')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(staffRes.status, 403);
  });

  it('GET /assign-tasks/history returns branch assignment history with customer details', async () => {
    const res1 = await request(app)
      .get('/api/v1/admin/assign-tasks/history')
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.success, true);
    assert.equal(res1.body.branch, 'Branch 1');
    assert.ok(Array.isArray(res1.body.assignments));

    const b1Loan1Entries = res1.body.assignments.filter(
      (a) => String(a.loanRef) === b1Loan1._id.toString()
    );
    assert.ok(b1Loan1Entries.length >= 1, 'Expected Branch 1 loan 1 in history');
    assert.equal(b1Loan1Entries[0].memberId, b1Loan1.memberId);
    assert.equal(b1Loan1Entries[0].customerName, b1Loan1.name);

    const b2Leak = res1.body.assignments.some(
      (a) => String(a.loanRef) === b2Loan1._id.toString()
    );
    assert.equal(b2Leak, false, 'Must not include Branch 2 assignments');
  });
});
