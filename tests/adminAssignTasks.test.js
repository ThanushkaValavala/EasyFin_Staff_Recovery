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
  let b2Loan1 = null;
  let b1Agent = null;
  let b2Agent = null;
  const createdB1AssignmentIds = [];

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available to run admin assign tasks tests.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [b1Admin, b2Admin, b1Loans, b2Loans, b1Agents, b2Agents] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.AdminCustomerLoan.find({}).sort({ memberId: 1 }).limit(2).lean(),
      b2Models.AdminCustomerLoan.find({}).sort({ memberId: 1 }).limit(1).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).limit(1).lean(),
      b2Models.Staff.find({ isActive: true, role: 'field_officer' }).limit(1).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b2Admin, 'Active Branch 2 admin must exist');
    assert.ok(b1Loans.length >= 2, 'At least 2 Branch 1 loans must exist');
    assert.ok(b2Loans.length >= 1, 'At least 1 Branch 2 loan must exist');
    assert.ok(b1Agents.length >= 1, 'At least 1 active Branch 1 field_officer must exist');
    assert.ok(b2Agents.length >= 1, 'At least 1 active Branch 2 field_officer must exist');

    b1Loan1 = b1Loans[0];
    b1Loan2 = b1Loans[1];
    b2Loan1 = b2Loans[0];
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
      if (createdB1AssignmentIds.length > 0) {
        await getModels('Branch 1').AdminTaskAssignment.deleteMany({
          _id: { $in: createdB1AssignmentIds },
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

  it('Assigned agent is absent from available-agents for that loan but present for another loan', async () => {
    const res1 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan1._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res1.status, 200);
    assert.equal(res1.body.success, true);
    assert.ok(Array.isArray(res1.body.agents));
    const foundInLoan1 = res1.body.agents.some((a) => a._id === b1Agent._id.toString());
    assert.equal(foundInLoan1, false, 'Assigned agent must be excluded from available-agents');

    const res2 = await request(app)
      .get(`/api/v1/admin/assign-tasks/${b1Loan2._id}/available-agents`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res2.status, 200);
    assert.equal(res2.body.success, true);
    const foundInLoan2 = res2.body.agents.some((a) => a._id === b1Agent._id.toString());
    assert.equal(foundInLoan2, true, 'Agent must still be available for another loan');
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
});
