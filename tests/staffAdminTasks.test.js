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

describe('Staff Admin Tasks Integration (Part 2)', { timeout: 45000 }, () => {
  let prevFlag;
  let b1AdminToken = '';
  let agentAToken = '';
  let agentBToken = '';
  let b2AgentToken = '';
  let b1AgentA = null;
  let b1AgentB = null;
  let b2Agent = null;
  let b1AgentASnapshot = null;

  let b1AssignmentCountBefore = 0;
  let b1CustomerCountBefore = 0;
  let summaryMetBefore = 0;

  const createdLoanIds = [];
  const createdAssignmentIds = [];
  const createdSessionIds = [];

  let loan1 = null;
  let loan2 = null;
  let loan3 = null;
  let asg1 = null;
  let asg2 = null;
  let asg3 = null;
  let session1Id = '';
  let session1DeviceId = '';
  let session2Id = '';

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

    b1AgentASnapshot = {
      totalSessions: b1AgentA.totalSessions || 0,
      totalDistanceMeters: b1AgentA.totalDistanceMeters || 0,
      monthlySessions: b1AgentA.monthlySessions || 0,
      monthlyDistanceMeters: b1AgentA.monthlyDistanceMeters || 0,
      dailyDistanceMeters: b1AgentA.dailyDistanceMeters || 0,
    };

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

    [b1AssignmentCountBefore, b1CustomerCountBefore] = await Promise.all([
      b1Models.Assignment.countDocuments({}),
      b1Models.Customer.countDocuments({}),
    ]);

    const ts = Date.now();
    [loan1, loan2, loan3] = await b1Models.AdminCustomerLoan.create([
      {
        name: 'Test Admin Cust One',
        memberId: `TEST-SAT-${ts}-1`,
        mobileNo: '9900000001',
        location: 'TestLocAlpha',
        loanAmount: 50000,
        totalPending: 12000,
      },
      {
        name: 'Test Admin Cust Two',
        memberId: `TEST-SAT-${ts}-2`,
        mobileNo: '9900000002',
        location: 'TestLocBeta',
        loanAmount: 30000,
        totalPending: 8000,
      },
      {
        name: 'Test Admin Cust Three',
        memberId: `TEST-SAT-${ts}-3`,
        mobileNo: '9900000003',
        location: 'TestLocGamma',
        loanAmount: 40000,
        totalPending: 9500,
      },
    ]);
    createdLoanIds.push(loan1._id, loan2._id, loan3._id);

    [asg1, asg2, asg3] = await b1Models.AdminTaskAssignment.create([
      {
        loanRef: loan1._id,
        memberId: loan1.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name || '',
        employeeId: b1AgentA.employeeId || 'EMP-TEST-A',
        assignedBy: b1Admin._id,
        status: 'Assigned',
        metSessionIds: [],
      },
      {
        loanRef: loan2._id,
        memberId: loan2.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name || '',
        employeeId: b1AgentA.employeeId || 'EMP-TEST-A',
        assignedBy: b1Admin._id,
        status: 'Assigned',
        metSessionIds: [],
      },
      {
        loanRef: loan3._id,
        memberId: loan3.memberId,
        staffId: b1AgentA._id,
        staffName: b1AgentA.name || '',
        employeeId: b1AgentA.employeeId || 'EMP-TEST-A',
        assignedBy: b1Admin._id,
        status: 'Assigned',
        metSessionIds: [],
      },
    ]);
    createdAssignmentIds.push(asg1._id, asg2._id, asg3._id);

    const summaryBeforeRes = await request(app)
      .get(`/api/v1/admin/assign-tasks/${loan1._id}/summary`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(summaryBeforeRes.status, 200);
    summaryMetBefore = summaryBeforeRes.body.customersMet || 0;
  });

  after(async () => {
    if (prevFlag === undefined) {
      delete process.env.USE_ADMIN_TASK_ASSIGNMENTS;
    } else {
      process.env.USE_ADMIN_TASK_ASSIGNMENTS = prevFlag;
    }
    try {
      const b1Models = getModels('Branch 1');
      if (createdSessionIds.length > 0) {
        await b1Models.RecoverySession.deleteMany({ sessionId: { $in: createdSessionIds } });
        await b1Models.TrackingPoint.deleteMany({ sessionId: { $in: createdSessionIds } });
      }
      if (createdAssignmentIds.length > 0) {
        await b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdAssignmentIds } });
      }
      if (createdLoanIds.length > 0) {
        await b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdLoanIds } });
      }
      if (b1AgentA && b1AgentASnapshot) {
        await b1Models.Staff.updateOne({ _id: b1AgentA._id }, { $set: b1AgentASnapshot });
      }
    } finally {
      await closeBranchDbs();
    }
  });

  it('Flag off: /tasks/assigned returns legacy tasks without admin assignments', async () => {
    delete process.env.USE_ADMIN_TASK_ASSIGNMENTS;
    const res = await request(app)
      .get('/api/v1/tasks/assigned')
      .set('Authorization', `Bearer ${agentAToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.tasks));
    const hasTestAdminTask = res.body.tasks.some(
      (t) => t.isAdminTask === true || t.customerId === loan1.memberId
    );
    assert.equal(hasTestAdminTask, false);
  });

  it('Flag on: agent A sees only its own assignments; agent B and Branch 2 agent see none', async () => {
    process.env.USE_ADMIN_TASK_ASSIGNMENTS = 'true';

    const [resA, resB, resB2, locRes] = await Promise.all([
      request(app).get('/api/v1/tasks/assigned').set('Authorization', `Bearer ${agentAToken}`),
      request(app).get('/api/v1/tasks/assigned').set('Authorization', `Bearer ${agentBToken}`),
      request(app).get('/api/v1/tasks/assigned').set('Authorization', `Bearer ${b2AgentToken}`),
      request(app).get('/api/v1/tasks/locations').set('Authorization', `Bearer ${agentAToken}`),
    ]);

    assert.equal(resA.status, 200);
    const mine = resA.body.tasks.filter((t) =>
      [asg1._id.toString(), asg2._id.toString(), asg3._id.toString()].includes(String(t.adminAssignmentId))
    );
    assert.equal(mine.length, 3);

    const item1 = mine.find((t) => String(t.adminAssignmentId) === asg1._id.toString());
    assert.equal(item1.isAdminTask, true);
    assert.equal(item1.customerId, loan1.memberId);
    assert.equal(item1.customerName, loan1.name);
    assert.equal(item1.phoneNumber, loan1.mobileNo);
    assert.equal(item1.fullAddress, loan1.location);
    assert.equal(item1.location, loan1.location);
    assert.equal(String(item1.adminLoanRef), loan1._id.toString());
    assert.equal(item1.status, 'Assigned');

    assert.equal(resB.status, 200);
    const bLeak = resB.body.tasks.some((t) =>
      [asg1._id.toString(), asg2._id.toString(), asg3._id.toString()].includes(String(t.adminAssignmentId))
    );
    assert.equal(bLeak, false);

    assert.equal(resB2.status, 200);
    const b2Leak = resB2.body.tasks.some((t) =>
      [asg1._id.toString(), asg2._id.toString(), asg3._id.toString()].includes(String(t.adminAssignmentId))
    );
    assert.equal(b2Leak, false);

    assert.equal(locRes.status, 200);
    assert.ok(locRes.body.locations.includes('TestLocAlpha'));
    assert.ok(locRes.body.locations.includes('TestLocBeta'));
  });

  it('POST /tasks/admin/:assignmentId/start enforces ownership, idempotency, and sets In Progress', async () => {
    process.env.USE_ADMIN_TASK_ASSIGNMENTS = 'true';

    // Non-owner gets 404
    const nonOwnerRes = await request(app)
      .post(`/api/v1/tasks/admin/${asg1._id}/start`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .send({});
    assert.equal(nonOwnerRes.status, 404);

    // Branch 2 agent gets 404
    const b2Res = await request(app)
      .post(`/api/v1/tasks/admin/${asg1._id}/start`)
      .set('Authorization', `Bearer ${b2AgentToken}`)
      .send({});
    assert.equal(b2Res.status, 404);

    // Owner start
    session1DeviceId = `DEV-SAT-${Date.now()}-1`;
    const start1 = await request(app)
      .post(`/api/v1/tasks/admin/${asg1._id}/start`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ deviceSessionId: session1DeviceId });
    assert.equal(start1.status, 200);
    assert.equal(start1.body.success, true);
    assert.ok(start1.body.session && start1.body.session.sessionId);
    assert.equal(String(start1.body.session.adminAssignmentId), asg1._id.toString());
    assert.equal(String(start1.body.session.adminLoanRef), loan1._id.toString());
    assert.equal(start1.body.session.status, 'ACTIVE');

    session1Id = start1.body.session.sessionId;
    createdSessionIds.push(session1Id);

    const b1Models = getModels('Branch 1');
    const updatedAsg1 = await b1Models.AdminTaskAssignment.findById(asg1._id).lean();
    assert.equal(updatedAsg1.status, 'In Progress');

    // Second start is idempotent (same session, no duplicate)
    const start2 = await request(app)
      .post(`/api/v1/tasks/admin/${asg1._id}/start`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({});
    assert.equal(start2.status, 200);
    assert.equal(start2.body.isExisting, true);
    assert.equal(start2.body.session.sessionId, session1Id);

    const activeCount = await b1Models.RecoverySession.countDocuments({
      adminAssignmentId: asg1._id,
      status: 'ACTIVE',
    });
    assert.equal(activeCount, 1);
  });

  it('finishSessionWalk with customerMet true marks Completed, increments metSessionIds once, and sync idempotency holds', async () => {
    const finishRes = await request(app)
      .post(`/api/v1/recovery/sessions/${session1Id}/finish-walk`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        customerMet: true,
        customerNames: ['Test Admin Cust One'],
        visitRemarks: 'Met customer',
        distanceMeters: 0,
        durationSeconds: 60,
      });
    assert.equal(finishRes.status, 200);
    assert.equal(finishRes.body.success, true);

    const b1Models = getModels('Branch 1');
    const completedAsg1 = await b1Models.AdminTaskAssignment.findById(asg1._id).lean();
    assert.equal(completedAsg1.status, 'Completed');
    assert.ok(completedAsg1.completedAt);
    assert.deepEqual(completedAsg1.metSessionIds, [session1Id]);

    // Syncing the same session again never double counts
    const resyncRes = await request(app)
      .post('/api/v1/recovery/sync')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        deviceSessionId: session1DeviceId,
        sessionId: session1Id,
        vehicleType: 'WALK',
        customerMet: true,
        customerNames: ['Test Admin Cust One'],
        visitRemarks: 'Met customer',
      });
    assert.equal(resyncRes.status, 200);
    assert.equal(resyncRes.body.alreadySynced, true);

    const afterResyncAsg1 = await b1Models.AdminTaskAssignment.findById(asg1._id).lean();
    assert.equal(afterResyncAsg1.metSessionIds.length, 1);
  });

  it('startWithPhoto with adminAssignmentId & adminLoanRef works without Customer doc, and customerMet false does not increment metSessionIds', async () => {
    const devId2 = `DEV-SAT-${Date.now()}-2`;
    const startRes = await request(app)
      .post('/api/v1/recovery/start-with-photo')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        vehicleType: 'WALK',
        deviceSessionId: devId2,
        customerId: loan2.memberId,
        customerRefId: loan2.memberId,
        customerName: loan2.name,
        adminAssignmentId: asg2._id.toString(),
        adminLoanRef: loan2._id.toString(),
        initialLocation: { latitude: 12.91, longitude: 77.64, accuracy: 10 },
      });
    assert.equal(startRes.status, 201);
    assert.equal(startRes.body.success, true);
    session2Id = startRes.body.session.sessionId;
    createdSessionIds.push(session2Id);
    assert.equal(String(startRes.body.session.adminAssignmentId), asg2._id.toString());
    assert.equal(String(startRes.body.session.adminLoanRef), loan2._id.toString());

    const finishRes = await request(app)
      .post(`/api/v1/recovery/sessions/${session2Id}/finish-walk`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        customerMet: false,
        notMetReason: 'Door locked',
        visitRemarks: 'Door locked',
        distanceMeters: 0,
        durationSeconds: 30,
      });
    assert.equal(finishRes.status, 200);

    const b1Models = getModels('Branch 1');
    const completedAsg2 = await b1Models.AdminTaskAssignment.findById(asg2._id).lean();
    assert.equal(completedAsg2.status, 'Completed');
    assert.ok(completedAsg2.completedAt);
    assert.equal(completedAsg2.metSessionIds.length, 0);
  });

  it('syncOfflineSession persists adminAssignmentId/adminLoanRef, updates summary customersMet, and GET /tasks/completed returns them', async () => {
    process.env.USE_ADMIN_TASK_ASSIGNMENTS = 'true';
    const syncDevId3 = `DEV-SAT-${Date.now()}-3`;
    const syncSessId3 = `SESS-SYNC-${Date.now()}-3`;
    createdSessionIds.push(syncSessId3);

    const syncRes = await request(app)
      .post('/api/v1/recovery/sync')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        deviceSessionId: syncDevId3,
        sessionId: syncSessId3,
        vehicleType: 'WALK',
        adminAssignmentId: asg3._id.toString(),
        adminLoanRef: loan3._id.toString(),
        customerMet: true,
        customerNames: ['Test Admin Cust Three'],
        visitRemarks: 'Offline met',
        distanceMeters: 0,
        durationSeconds: 45,
      });
    assert.equal(syncRes.status, 201);
    assert.equal(String(syncRes.body.session.adminAssignmentId), asg3._id.toString());
    assert.equal(String(syncRes.body.session.adminLoanRef), loan3._id.toString());

    const b1Models = getModels('Branch 1');
    const completedAsg3 = await b1Models.AdminTaskAssignment.findById(asg3._id).lean();
    assert.equal(completedAsg3.status, 'Completed');
    assert.deepEqual(completedAsg3.metSessionIds, [syncSessId3]);

    const [sum1Res, sum2Res, sum3Res] = await Promise.all([
      request(app).get(`/api/v1/admin/assign-tasks/${loan1._id}/summary`).set('Authorization', `Bearer ${b1AdminToken}`),
      request(app).get(`/api/v1/admin/assign-tasks/${loan2._id}/summary`).set('Authorization', `Bearer ${b1AdminToken}`),
      request(app).get(`/api/v1/admin/assign-tasks/${loan3._id}/summary`).set('Authorization', `Bearer ${b1AdminToken}`),
    ]);
    assert.equal(sum1Res.status, 200);
    assert.equal(sum1Res.body.customersMet, summaryMetBefore + 1);
    assert.equal(sum2Res.status, 200);
    assert.equal(sum2Res.body.customersMet, 0);
    assert.equal(sum3Res.status, 200);
    assert.equal(sum3Res.body.customersMet, 1);

    const compRes = await request(app)
      .get('/api/v1/tasks/completed')
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(compRes.status, 200);
    const mineComp = compRes.body.completedTasks.filter((t) =>
      [asg1._id.toString(), asg2._id.toString(), asg3._id.toString()].includes(String(t.adminAssignmentId))
    );
    assert.equal(mineComp.length, 3);
  });

  it('Old collections Assignment and Customer remain untouched', async () => {
    const b1Models = getModels('Branch 1');
    const [asgAfter, custAfter] = await Promise.all([
      b1Models.Assignment.countDocuments({}),
      b1Models.Customer.countDocuments({}),
    ]);
    assert.equal(asgAfter, b1AssignmentCountBefore);
    assert.equal(custAfter, b1CustomerCountBefore);
  });
});
