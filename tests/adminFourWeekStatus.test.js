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

describe('Admin Four-Week Recovery Status & Assignment Workflow', { timeout: 45000 }, () => {
  let b1AdminToken = '';
  let b2AdminToken = '';
  let agentAToken = '';
  let agentBToken = '';

  let b1AgentA = null;
  let b1AgentB = null;

  const createdB1LoanIds = [];
  const createdB1AssignmentIds = [];
  const createdB1SessionIds = [];

  let loan = null;

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [b1Admin, b2Admin, b1Agents] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b2Admin, 'Active Branch 2 admin must exist');
    assert.ok(b1Agents.length >= 2, 'At least 2 active Branch 1 field_officer agents must exist');

    b1AgentA = b1Agents[0];
    b1AgentB = b1Agents[1];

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

    const ts = Date.now();
    loan = await b1Models.AdminCustomerLoan.create({
      name: `Four Week Test Customer ${ts}`,
      memberId: `TST-4WK-${ts}`,
      mobileNo: '9888800001',
      location: 'Indiranagar',
    });
    createdB1LoanIds.push(loan._id);
  });

  after(async () => {
    const b1Models = getModels('Branch 1');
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
    await closeBranchDbs();
  });

  it('Initially all 4 weeks are Not Assigned / Not yet assigned', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.weeks.length, 4);
    for (let i = 0; i < 4; i++) {
      assert.equal(res.body.weeks[i].weekNumber, i + 1);
      assert.equal(res.body.weeks[i].assignmentStatus, 'Not Assigned');
      assert.equal(res.body.weeks[i].recoveryStatus, 'Not yet assigned');
      assert.equal(res.body.weeks[i].agent, null);
    }
  });

  it('Maps 1st..4th assignments to Week 1..4, allows repeat agents, rejects 5th, and tracks Start -> In Progress -> Completed', async () => {
    // Week 1: Agent A -> Assigned -> Start Recovery -> In Progress -> End Recovery (Met + Fully Paid)
    const a1 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${loan._id}/assign`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .send({ staffId: b1AgentA._id.toString() });
    assert.equal(a1.status, 201);
    const asg1Id = a1.body.assignment._id;
    createdB1AssignmentIds.push(asg1Id);
    assert.equal(a1.body.assignment.weekNumber, 1);

    // Before Start Recovery: Week 1 is Assigned / Not yet started
    let statusRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.weeks[0].assignmentStatus, 'Assigned');
    assert.equal(statusRes.body.weeks[0].recoveryStatus, 'Not yet started');
    assert.equal(statusRes.body.weeks[0].agent.name, b1AgentA.name);
    assert.equal(statusRes.body.weeks[0].agent.employeeId, b1AgentA.employeeId || '');
    assert.equal(statusRes.body.weeks[0].agent.phone, b1AgentA.phone || '');

    // Staff clicks Start Recovery
    const start1 = await request(app)
      .post(`/api/v1/tasks/admin/${asg1Id}/start`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({});
    assert.equal(start1.status, 200);
    const sess1Id = start1.body.session.sessionId;
    createdB1SessionIds.push(sess1Id);

    statusRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(statusRes.body.weeks[0].recoveryStatus, 'In Progress');

    // Invalid End Recovery submission must NOT mark Completed
    const badFinish = await request(app)
      .post(`/api/v1/recovery/sessions/${sess1Id}/finish`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        customerMet: true,
        recoveryForm: { paymentStatus: 'INVALID_STATUS' },
      });
    assert.equal(badFinish.status, 400);

    statusRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(statusRes.body.weeks[0].recoveryStatus, 'In Progress');

    // Valid End Recovery: Met + Fully Paid
    const finish1 = await request(app)
      .post(`/api/v1/recovery/sessions/${sess1Id}/finish`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        customerMet: true,
        customerNames: ['Four Week Test Customer'],
        visitRemarks: 'Paid in full',
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 5000,
          customerConversationRemarks: 'Paid in full',
        },
      });
    assert.equal(finish1.status, 200);

    // Week 2: Same agent (Agent A) -> Met + Partially Paid
    const a2 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${loan._id}/assign`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .send({ staffId: b1AgentA._id.toString() });
    assert.equal(a2.status, 201);
    const asg2Id = a2.body.assignment._id;
    createdB1AssignmentIds.push(asg2Id);
    assert.equal(a2.body.assignment.weekNumber, 2);

    const start2 = await request(app)
      .post(`/api/v1/tasks/admin/${asg2Id}/start`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({});
    assert.equal(start2.status, 200);
    const sess2Id = start2.body.session.sessionId;
    createdB1SessionIds.push(sess2Id);

    const finish2 = await request(app)
      .post(`/api/v1/recovery/sessions/${sess2Id}/finish`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        customerMet: true,
        customerNames: ['Four Week Test Customer'],
        visitRemarks: 'Partial payment',
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 1500,
          promisedPaymentDate: '2026-12-22',
          promisedAmount: 2000,
          customerConversationRemarks: 'Will pay balance next week',
        },
      });
    assert.equal(finish2.status, 200);

    // Week 3: Different agent (Agent B) -> Not Met + agent follow-up date
    const a3 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${loan._id}/assign`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .send({ staffId: b1AgentB._id.toString() });
    assert.equal(a3.status, 201);
    const asg3Id = a3.body.assignment._id;
    createdB1AssignmentIds.push(asg3Id);
    assert.equal(a3.body.assignment.weekNumber, 3);

    const start3 = await request(app)
      .post(`/api/v1/tasks/admin/${asg3Id}/start`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .send({});
    assert.equal(start3.status, 200);
    const sess3Id = start3.body.session.sessionId;
    createdB1SessionIds.push(sess3Id);

    const finish3 = await request(app)
      .post(`/api/v1/recovery/sessions/${sess3Id}/finish`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .send({
        customerMet: false,
        notMetReason: 'Door locked',
        nextFollowUpDate: '2026-12-28',
      });
    assert.equal(finish3.status, 200);

    // Week 4: Agent A -> Assigned (Not yet started)
    const a4 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${loan._id}/assign`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .send({ staffId: b1AgentA._id.toString() });
    assert.equal(a4.status, 201);
    createdB1AssignmentIds.push(a4.body.assignment._id);
    assert.equal(a4.body.assignment.weekNumber, 4);

    // 5th assignment must be rejected
    const a5 = await request(app)
      .post(`/api/v1/admin/assign-tasks/${loan._id}/assign`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .send({ staffId: b1AgentB._id.toString() });
    assert.equal(a5.status, 400);

    // Verify all 4 weeks independently from DB
    const finalStatus = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(finalStatus.status, 200);
    const [w1, w2, w3, w4] = finalStatus.body.weeks;

    // Week 1: Completed, Met, Fully Paid, no follow-up date
    assert.equal(w1.weekNumber, 1);
    assert.equal(w1.recoveryStatus, 'Completed');
    assert.equal(w1.agent.name, b1AgentA.name);
    assert.equal(w1.agent.phone, b1AgentA.phone || '');
    assert.equal(w1.outcome, 'Met');
    assert.equal(w1.paymentStatus, 'FULLY_PAID');
    assert.equal(w1.amountPaid, 5000);
    assert.equal(w1.customerFollowUpDate, null);
    assert.equal(w1.agentFollowUpDate, null);
    assert.equal(w1.promisedAmount, null);

    // Week 2: Completed, Met, Partially Paid, actual amountPaid + customer follow-up date + promised amount
    assert.equal(w2.weekNumber, 2);
    assert.equal(w2.recoveryStatus, 'Completed');
    assert.equal(w2.agent.name, b1AgentA.name);
    assert.equal(w2.outcome, 'Met');
    assert.equal(w2.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(w2.amountPaid, 1500);
    assert.equal(w2.customerFollowUpDate, '2026-12-22');
    assert.equal(w2.promisedAmount, 2000);
    assert.notEqual(w2.amountPaid, w2.promisedAmount);
    assert.equal(w2.agentFollowUpDate, null);

    // Week 3: Completed, Not Met, Agent B details, agent follow-up date, no payment details
    assert.equal(w3.weekNumber, 3);
    assert.equal(w3.recoveryStatus, 'Completed');
    assert.equal(w3.agent.name, b1AgentB.name);
    assert.equal(w3.agent.employeeId, b1AgentB.employeeId || '');
    assert.equal(w3.agent.phone, b1AgentB.phone || '');
    assert.equal(w3.outcome, 'Not Met');
    assert.equal(w3.agentFollowUpDate, '2026-12-28');
    assert.equal(w3.customerFollowUpDate, null);
    assert.equal(w3.paymentStatus, null);
    assert.equal(w3.promisedAmount, null);

    // Week 4: Assigned, Not yet started -> Start -> End Recovery (Met + Money Not Paid with customer follow-up date)
    assert.equal(w4.weekNumber, 4);
    assert.equal(w4.assignmentStatus, 'Assigned');
    assert.equal(w4.recoveryStatus, 'Not yet started');
    assert.equal(w4.agent.name, b1AgentA.name);

    const asg4Id = a4.body.assignment._id;
    const start4 = await request(app)
      .post(`/api/v1/tasks/admin/${asg4Id}/start`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({});
    assert.equal(start4.status, 200);
    const sess4Id = start4.body.session.sessionId;
    createdB1SessionIds.push(sess4Id);

    const finish4 = await request(app)
      .post(`/api/v1/recovery/sessions/${sess4Id}/finish`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        customerMet: true,
        customerNames: ['Four Week Test Customer'],
        visitRemarks: 'Customer did not pay today',
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: true,
          followUpDate: '2026-12-30',
          customerConversationRemarks: 'Asked to visit on 30 Dec',
        },
      });
    assert.equal(finish4.status, 200);

    const afterW4 = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(afterW4.status, 200);
    const [rw1, rw2, rw3, rw4] = afterW4.body.weeks;

    // Historical weeks 1-3 remain unchanged
    assert.equal(rw1.paymentStatus, 'FULLY_PAID');
    assert.equal(rw2.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(rw2.customerFollowUpDate, '2026-12-22');
    assert.equal(rw3.outcome, 'Not Met');
    assert.equal(rw3.agentFollowUpDate, '2026-12-28');

    // Week 4: Money Not Paid + customer follow-up date, no promisedAmount, no agentFollowUpDate
    assert.equal(rw4.recoveryStatus, 'Completed');
    assert.equal(rw4.outcome, 'Met');
    assert.equal(rw4.paymentStatus, 'NOT_PAID');
    assert.equal(rw4.customerFollowUpDate, '2026-12-30');
    assert.equal(rw4.agentFollowUpDate, null);
    assert.equal(rw4.promisedAmount, null);

    // Branch 2 admin cannot access Branch 1 loan
    const b2Res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan._id}/status`)
      .set('Authorization', `Bearer ${b2AdminToken}`);
    assert.equal(b2Res.status, 404);
  });
});
