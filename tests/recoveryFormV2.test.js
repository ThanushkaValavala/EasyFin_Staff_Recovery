require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const mongoose = require('mongoose');

const { app } = require('../src/server');
const { buildFormPdf } = require('../src/services/formPdf');
const {
  connectBranchDbs,
  closeBranchDbs,
  getModels,
  isBranchDbConnected,
} = require('../src/config/branchDb');

function decodePdfStreamText(pdfBuffer) {
  const raw = pdfBuffer.toString('latin1');
  const lines = [];
  const regex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = regex.exec(raw)) !== null) {
    const chunk = Buffer.from(match[1], 'latin1');
    let content = '';
    try {
      content = zlib.inflateSync(chunk).toString('latin1');
    } catch (_) {
      content = chunk.toString('latin1');
    }
    const tjBlocks = content.match(/\[[^\]]*\]\s*TJ/g) || [];
    for (const block of tjBlocks) {
      const hexParts = block.match(/<([0-9a-fA-F]+)>/g) || [];
      const decoded = hexParts
        .map((h) => Buffer.from(h.slice(1, -1), 'hex').toString('latin1'))
        .join('');
      if (decoded) lines.push(decoded);
    }
  }
  return lines.join('\n');
}

function binaryParser(res, callback) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('Recovery Form V2 (Customer Met)', { timeout: 90000 }, () => {
  const ts = Date.now();
  let b1Models;
  let b2Models;
  let b1Admin;
  let b1AdminToken;

  let b1StaffA;
  let b1StaffB;
  let b1StaffC;
  let b1StaffD;
  let b1StaffE;
  let b2Staff;
  let b1TokenA;
  let b1TokenB;
  let b1TokenE;
  let b2Token;

  const createdB1StaffIds = [];
  const createdB2StaffIds = [];
  const createdB1LoanIds = [];
  const createdB2LoanIds = [];
  const createdB1AsgIds = [];
  const createdB1SessionIds = [];
  const createdB2SessionIds = [];

  let loan1;
  let loanIso;
  let b2Loan;

  before(async () => {
    await connectBranchDbs();
    assert.ok(isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2'), 'Both branch DBs required');
    const secret = process.env.JWT_SECRET;
    assert.ok(secret, 'JWT_SECRET required');

    b1Models = getModels('Branch 1');
    b2Models = getModels('Branch 2');

    b1Admin = await b1Models.Admin.findOne({ isActive: true }).lean();
    assert.ok(b1Admin, 'Active Branch 1 admin required');

    b1AdminToken = jwt.sign(
      { id: b1Admin._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    b1StaffA = await b1Models.Staff.create({
      name: `RFV2 Agent A ${ts}`,
      username: `rfv2_a_${ts}`,
      email: `rfv2-a-${ts}@example.test`,
      phone: `90001${String(ts).slice(-5)}`,
      employeeId: `RFV2-A-${ts}`,
      password: 'Password123!',
      role: 'field_officer',
      isActive: true,
    });
    createdB1StaffIds.push(b1StaffA._id);

    b1StaffB = await b1Models.Staff.create({
      name: `RFV2 Agent B ${ts}`,
      username: `rfv2_b_${ts}`,
      email: `rfv2-b-${ts}@example.test`,
      phone: `90002${String(ts).slice(-5)}`,
      employeeId: `RFV2-B-${ts}`,
      password: 'Password123!',
      role: 'field_officer',
      isActive: true,
    });
    createdB1StaffIds.push(b1StaffB._id);

    b1StaffC = await b1Models.Staff.create({
      name: `RFV2 Agent C ${ts}`,
      username: `rfv2_c_${ts}`,
      email: `rfv2-c-${ts}@example.test`,
      phone: `90004${String(ts).slice(-5)}`,
      employeeId: `RFV2-C-${ts}`,
      password: 'Password123!',
      role: 'field_officer',
      isActive: true,
    });
    createdB1StaffIds.push(b1StaffC._id);

    b1StaffD = await b1Models.Staff.create({
      name: `RFV2 Agent D ${ts}`,
      username: `rfv2_d_${ts}`,
      email: `rfv2-d-${ts}@example.test`,
      phone: `90005${String(ts).slice(-5)}`,
      employeeId: `RFV2-D-${ts}`,
      password: 'Password123!',
      role: 'field_officer',
      isActive: true,
    });
    createdB1StaffIds.push(b1StaffD._id);

    b1StaffE = await b1Models.Staff.create({
      name: `RFV2 Agent E ${ts}`,
      username: `rfv2_e_${ts}`,
      email: `rfv2-e-${ts}@example.test`,
      phone: `90006${String(ts).slice(-5)}`,
      employeeId: `RFV2-E-${ts}`,
      password: 'Password123!',
      role: 'field_officer',
      isActive: true,
    });
    createdB1StaffIds.push(b1StaffE._id);

    b2Staff = await b2Models.Staff.create({
      name: `RFV2 B2 Agent ${ts}`,
      username: `rfv2_b2_${ts}`,
      email: `rfv2-b2-${ts}@example.test`,
      phone: `90003${String(ts).slice(-5)}`,
      employeeId: `RFV2-B2-${ts}`,
      password: 'Password123!',
      role: 'field_officer',
      isActive: true,
    });
    createdB2StaffIds.push(b2Staff._id);

    b1TokenA = jwt.sign({ id: b1StaffA._id.toString(), role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b1TokenB = jwt.sign({ id: b1StaffB._id.toString(), role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b1TokenE = jwt.sign({ id: b1StaffE._id.toString(), role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b2Token = jwt.sign({ id: b2Staff._id.toString(), role: 'field_officer', branch: 'Branch 2' }, secret, { expiresIn: '1h' });

    loan1 = await b1Models.AdminCustomerLoan.create({
      name: `RFV2 Customer ${ts}`,
      memberId: `RFV2-CUST-${ts}`,
      mobileNo: '9100009001',
      location: 'Indiranagar',
    });
    createdB1LoanIds.push(loan1._id);

    loanIso = await b1Models.AdminCustomerLoan.create({
      name: `RFV2 Iso ${ts}`,
      memberId: `RFV2-ISO-${ts}`,
      mobileNo: '9100009002',
      location: 'Koramangala',
    });
    createdB1LoanIds.push(loanIso._id);

    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `RFV2 B2 Customer ${ts}`,
      memberId: `RFV2-B2-${ts}`,
      mobileNo: '9100009003',
      location: 'Jayanagar',
    });
    createdB2LoanIds.push(b2Loan._id);
  });

  after(async () => {
    if (b1Models) {
      if (createdB1SessionIds.length) {
        await b1Models.RecoverySession.deleteMany({ sessionId: { $in: createdB1SessionIds } });
      }
      if (createdB1AsgIds.length) {
        await b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: createdB1AsgIds } });
      }
      if (createdB1LoanIds.length) {
        await b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB1LoanIds } });
      }
      if (createdB1StaffIds.length) {
        await b1Models.Staff.deleteMany({ _id: { $in: createdB1StaffIds } });
      }
    }
    if (b2Models) {
      if (createdB2SessionIds.length) {
        await b2Models.RecoverySession.deleteMany({ sessionId: { $in: createdB2SessionIds } });
      }
      if (createdB2LoanIds.length) {
        await b2Models.AdminCustomerLoan.deleteMany({ _id: { $in: createdB2LoanIds } });
      }
      if (createdB2StaffIds.length) {
        await b2Models.Staff.deleteMany({ _id: { $in: createdB2StaffIds } });
      }
    }
    await closeBranchDbs();
  });

  async function createActiveSession({ models, staff, loan, asg, suffix, customerRefId }) {
    const sessionId = `SESS-RFV2-${suffix}-${ts}`;
    await models.RecoverySession.create({
      sessionId,
      agentId: staff._id,
      staffId: staff._id,
      assignmentId: new mongoose.Types.ObjectId(),
      customerId: staff._id,
      customerRefId: customerRefId || loan.memberId,
      customerName: loan.name,
      loanId: loan._id,
      ...(asg ? { adminAssignmentId: asg._id, adminLoanRef: loan._id } : {}),
      vehicleType: 'WALK',
      status: 'ACTIVE',
      startTime: new Date(Date.now() - 60000),
    });
    if (models === b1Models) createdB1SessionIds.push(sessionId);
    else createdB2SessionIds.push(sessionId);
    return sessionId;
  }

  async function createAsg(staff, loan) {
    const asg = await b1Models.AdminTaskAssignment.create({
      loanRef: loan._id,
      memberId: loan.memberId,
      staffId: staff._id,
      staffName: staff.name,
      employeeId: staff.employeeId,
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Assigned',
    });
    createdB1AsgIds.push(asg._id);
    return asg;
  }

  it('Stores all 4 scenarios cleanly, ignores client-sent counts, counts across all agents of the branch, and preserves earlier forms', async () => {
    // 1. Agent A assigned -> FULLY_PAID (prior counts: assigned=1, met=0)
    const asg1 = await createAsg(b1StaffA, loan1);
    const sFull = await createActiveSession({ models: b1Models, staff: b1StaffA, loan: loan1, asg: asg1, suffix: 'FULL' });

    const resFull = await request(app)
      .post(`/api/v1/recovery/sessions/${sFull}/finish-walk`)
      .set('Authorization', `Bearer ${b1TokenA}`)
      .send({
        customerMet: true,
        customerNames: [loan1.name],
        visitRemarks: 'Customer paid in full today',
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 5000,
          timesAssigned: 999,
          timesMet: 888,
        },
      });
    assert.equal(resFull.status, 200);
    const docFull = await b1Models.RecoverySession.findOne({ sessionId: sFull }).lean();
    assert.equal(docFull.visitRemarks, 'Customer paid in full today');
    assert.equal(docFull.recoveryForm.paymentStatus, 'FULLY_PAID');
    assert.equal(docFull.recoveryForm.amountPaid, 5000);
    assert.equal(docFull.recoveryForm.promisedPaymentDate, null);
    assert.equal(docFull.recoveryForm.promisedAmount, null);
    assert.equal(docFull.recoveryForm.followUpMentioned, null);
    assert.equal(docFull.recoveryForm.followUpDate, null);
    assert.equal(docFull.recoveryForm.customerConversationRemarks, 'Customer paid in full today');
    assert.equal(docFull.recoveryForm.timesAssigned, 1);
    assert.equal(docFull.recoveryForm.timesMet, 0);

    // 2. Agent B assigned (repeat assignment to different agent) -> PARTIALLY_PAID (prior: assigned=2, met=1)
    const asg2 = await createAsg(b1StaffB, loan1);
    const sPart = await createActiveSession({ models: b1Models, staff: b1StaffB, loan: loan1, asg: asg2, suffix: 'PART' });

    const resPart = await request(app)
      .post(`/api/v1/recovery/sessions/${sPart}/finish-walk`)
      .set('Authorization', `Bearer ${b1TokenB}`)
      .send({
        customerMet: true,
        customerNames: [loan1.name],
        visitRemarks: 'Paid 1500 now, promised 3500 later',
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 1500,
          promisedPaymentDate: '2026-12-28',
          promisedAmount: 3500,
          timesAssigned: 77,
          timesMet: 66,
        },
      });
    assert.equal(resPart.status, 200);
    const docPart = await b1Models.RecoverySession.findOne({ sessionId: sPart }).lean();
    assert.equal(docPart.recoveryForm.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(docPart.recoveryForm.amountPaid, 1500);
    assert.equal(docPart.recoveryForm.promisedPaymentDate, '2026-12-28');
    assert.equal(docPart.recoveryForm.promisedAmount, 3500);
    assert.equal(docPart.recoveryForm.followUpMentioned, null);
    assert.equal(docPart.recoveryForm.followUpDate, null);
    assert.equal(docPart.recoveryForm.customerConversationRemarks, 'Paid 1500 now, promised 3500 later');
    assert.equal(docPart.recoveryForm.timesAssigned, 2);
    assert.equal(docPart.recoveryForm.timesMet, 1);

    // 3. Not Met session must NOT raise timesMet
    const asgNotMet = await createAsg(b1StaffC, loan1);
    const sNotMet = await createActiveSession({ models: b1Models, staff: b1StaffA, loan: loan1, asg: asgNotMet, suffix: 'NM' });
    const resNm = await request(app)
      .post(`/api/v1/recovery/sessions/${sNotMet}/finish-walk`)
      .set('Authorization', `Bearer ${b1TokenA}`)
      .send({
        customerMet: false,
        visitRemarks: 'House locked',
        nextFollowUpDate: '2026-12-29',
      });
    assert.equal(resNm.status, 200);
    const docNm = await b1Models.RecoverySession.findOne({ sessionId: sNotMet }).lean();
    assert.equal(docNm.customerMet, false);
    assert.equal(docNm.nextFollowUpDate, '2026-12-29');
    assert.equal(docNm.recoveryForm, undefined);

    // 4. Repeat assignment -> NOT_PAID without follow-up (prior: assigned=4, met=2 because Not Met doesn't count!)
    const asg4 = await createAsg(b1StaffD, loan1);
    const sNoPayNoFup = await createActiveSession({ models: b1Models, staff: b1StaffA, loan: loan1, asg: asg4, suffix: 'NPF' });
    const resNpf = await request(app)
      .post(`/api/v1/recovery/sessions/${sNoPayNoFup}/finish-walk`)
      .set('Authorization', `Bearer ${b1TokenA}`)
      .send({
        customerMet: true,
        customerNames: [loan1.name],
        visitRemarks: 'Customer refused to pay, no date given',
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: false,
          followUpDate: '2026-12-30', // ignored when followUpMentioned is false
        },
      });
    assert.equal(resNpf.status, 200);
    const docNpf = await b1Models.RecoverySession.findOne({ sessionId: sNoPayNoFup }).lean();
    assert.equal(docNpf.recoveryForm.paymentStatus, 'NOT_PAID');
    assert.equal(docNpf.recoveryForm.amountPaid, 0);
    assert.equal(docNpf.recoveryForm.followUpMentioned, false);
    assert.equal(docNpf.recoveryForm.followUpDate, null);
    assert.equal(docNpf.recoveryForm.promisedPaymentDate, null);
    assert.equal(docNpf.recoveryForm.promisedAmount, null);
    assert.equal(docNpf.recoveryForm.timesAssigned, 4);
    assert.equal(docNpf.recoveryForm.timesMet, 2);

    // 5. Offline sync -> NOT_PAID with follow-up (idempotent) (prior: assigned=5, met=3)
    const asg5 = await createAsg(b1StaffE, loan1);
    const syncDevId = `DEV-RFV2-SYNC-${ts}`;
    const syncSessId = `SESS-RFV2-SYNC-${ts}`;
    createdB1SessionIds.push(syncSessId);

    const syncRes1 = await request(app)
      .post('/api/v1/recovery/sync')
      .set('Authorization', `Bearer ${b1TokenE}`)
      .send({
        deviceSessionId: syncDevId,
        sessionId: syncSessId,
        vehicleType: 'WALK',
        customerMet: true,
        customerNames: [loan1.name],
        customerRefId: loan1.memberId,
        adminAssignmentId: asg5._id.toString(),
        adminLoanRef: loan1._id.toString(),
        visitRemarks: 'Customer asked to come on 30 Dec',
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          followUpMentioned: true,
          followUpDate: '2026-12-30',
        },
      });
    assert.equal(syncRes1.status, 201);
    const docSync = await b1Models.RecoverySession.findOne({ sessionId: syncSessId }).lean();
    assert.equal(docSync.recoveryForm.paymentStatus, 'NOT_PAID');
    assert.equal(docSync.recoveryForm.amountPaid, 0);
    assert.equal(docSync.recoveryForm.followUpMentioned, true);
    assert.equal(docSync.recoveryForm.followUpDate, '2026-12-30');
    assert.equal(docSync.recoveryForm.customerConversationRemarks, 'Customer asked to come on 30 Dec');
    assert.equal(docSync.recoveryForm.timesAssigned, 5);
    assert.equal(docSync.recoveryForm.timesMet, 3);

    // Re-sync same deviceSessionId -> idempotent (200 alreadySynced, no duplicate)
    const syncRes2 = await request(app)
      .post('/api/v1/recovery/sync')
      .set('Authorization', `Bearer ${b1TokenE}`)
      .send({
        deviceSessionId: syncDevId,
        sessionId: syncSessId,
        vehicleType: 'WALK',
        customerMet: true,
        customerNames: [loan1.name],
        customerRefId: loan1.memberId,
        visitRemarks: 'Duplicate sync attempt',
        recoveryForm: { paymentStatus: 'FULLY_PAID', amountPaid: 9999 },
      });
    assert.equal(syncRes2.status, 200);
    assert.equal(syncRes2.body.alreadySynced, true);
    const countSameDev = await b1Models.RecoverySession.countDocuments({ deviceSessionId: syncDevId });
    assert.equal(countSameDev, 1);

    // Earlier form (FULLY_PAID) must remain completely unchanged
    const docFullAgain = await b1Models.RecoverySession.findOne({ sessionId: sFull }).lean();
    assert.equal(docFullAgain.recoveryForm.paymentStatus, 'FULLY_PAID');
    assert.equal(docFullAgain.recoveryForm.amountPaid, 5000);
    assert.equal(docFullAgain.recoveryForm.timesAssigned, 1);
    assert.equal(docFullAgain.recoveryForm.timesMet, 0);

    // Admin status returns latest form fields without leaking audio/storage/NLP
    const adminRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan1._id}/status`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.body.outcome, 'Met');
    assert.equal(adminRes.body.formAvailable, true);
    assert.equal(adminRes.body.recoveryForm.paymentStatus, 'NOT_PAID');
    assert.equal(adminRes.body.recoveryForm.amountPaid, 0);
    assert.equal(adminRes.body.recoveryForm.followUpMentioned, true);
    assert.equal(adminRes.body.recoveryForm.followUpDate, '2026-12-30');
    assert.equal(adminRes.body.recoveryForm.customerConversationRemarks, 'Customer asked to come on 30 Dec');
    assert.equal(adminRes.body.voicePath, undefined);
    assert.equal(adminRes.body.nlpSummary, undefined);

    // History returns all new recoveryForm fields
    const histRes = await request(app)
      .get('/api/v1/recovery/history')
      .set('Authorization', `Bearer ${b1TokenB}`);
    assert.equal(histRes.status, 200);
    const histPart = histRes.body.sessions.find((s) => s.sessionId === sPart);
    assert.ok(histPart);
    assert.equal(histPart.recoveryForm.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(histPart.recoveryForm.amountPaid, 1500);
    assert.equal(histPart.recoveryForm.promisedAmount, 3500);
    assert.equal(histPart.recoveryForm.promisedPaymentDate, '2026-12-28');

    // PDF download returns 200 %PDF with expected new labels and hides irrelevant ones
    const pdfRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loan1._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.body.slice(0, 4).toString('ascii'), '%PDF');
    const pdfText = decodePdfStreamText(pdfRes.body);
    assert.ok(pdfText.includes('Payment status'));
    assert.ok(pdfText.includes('Not Paid'));
    assert.ok(pdfText.includes('Follow-up mentioned'));
    assert.ok(pdfText.includes('Follow-up date'));
    assert.ok(!pdfText.includes('Promised payment date'));

    // PARTIALLY_PAID PDF shows Amount paid, Promised payment date, Promised amount; hides Follow-up fields
    const partBuf = await buildFormPdf(docPart, b1StaffB, 'Branch 1');
    const partText = decodePdfStreamText(partBuf);
    assert.ok(partText.includes('Partially Paid'));
    assert.ok(partText.includes('Amount paid'));
    assert.ok(partText.includes('1,500'));
    assert.ok(partText.includes('Promised payment date'));
    assert.ok(partText.includes('Promised amount'));
    assert.ok(partText.includes('3,500'));
    assert.ok(!partText.includes('Follow-up mentioned'));

    // FULLY_PAID PDF hides promised and follow-up fields
    const fullBuf = await buildFormPdf(docFull, b1StaffA, 'Branch 1');
    const fullText = decodePdfStreamText(fullBuf);
    assert.ok(fullText.includes('Fully Paid'));
    assert.ok(fullText.includes('5,000'));
    assert.ok(!fullText.includes('Promised payment date'));
    assert.ok(!fullText.includes('Follow-up mentioned'));
  });

  it('Rejects invalid payloads with 400 and makes no partial save (finish + sync)', async () => {
    const sVal = await createActiveSession({ models: b1Models, staff: b1StaffA, loan: loanIso, suffix: 'VAL' });
    const badPayloads = [
      { paymentStatus: 'UNKNOWN' },
      { paymentStatus: 'FULLY_PAID', amountPaid: 0 },
      { paymentStatus: 'FULLY_PAID', amountPaid: -50 },
      { paymentStatus: 'PARTIALLY_PAID', amountPaid: 500 },
      { paymentStatus: 'PARTIALLY_PAID', amountPaid: 500, promisedPaymentDate: '2026-02-30', promisedAmount: 1000 },
      { paymentStatus: 'PARTIALLY_PAID', amountPaid: 500, promisedPaymentDate: '2026-12-25', promisedAmount: 0 },
      { paymentStatus: 'NOT_PAID' },
      { paymentStatus: 'NOT_PAID', followUpMentioned: true },
      { paymentStatus: 'NOT_PAID', followUpMentioned: true, followUpDate: 'not-a-date' },
    ];

    for (const rf of badPayloads) {
      const rFinish = await request(app)
        .post(`/api/v1/recovery/sessions/${sVal}/finish-walk`)
        .set('Authorization', `Bearer ${b1TokenA}`)
        .send({
          customerMet: true,
          customerNames: [loanIso.name],
          visitRemarks: 'Test remark',
          recoveryForm: rf,
        });
      assert.equal(rFinish.status, 400, `finish should reject ${JSON.stringify(rf)}`);

      const rSync = await request(app)
        .post('/api/v1/recovery/sync')
        .set('Authorization', `Bearer ${b1TokenA}`)
        .send({
          deviceSessionId: `DEV-BAD-${ts}-${Math.random()}`,
          vehicleType: 'WALK',
          customerMet: true,
          customerNames: [loanIso.name],
          visitRemarks: 'Test remark',
          recoveryForm: rf,
        });
      assert.equal(rSync.status, 400, `sync should reject ${JSON.stringify(rf)}`);
    }

    const stillActive = await b1Models.RecoverySession.findOne({ sessionId: sVal }).lean();
    assert.equal(stillActive.status, 'ACTIVE');
    assert.equal(stillActive.recoveryForm, undefined);
  });

  it('Enforces strict branch isolation between Branch 1 and Branch 2', async () => {
    const b2StatsRes = await request(app)
      .get(`/api/v1/recovery/customers/${encodeURIComponent(loan1.memberId)}/visit-stats`)
      .set('Authorization', `Bearer ${b2Token}`);
    assert.equal(b2StatsRes.status, 200);
    assert.equal(b2StatsRes.body.timesAssigned, 0);
    assert.equal(b2StatsRes.body.timesMet, 0);

    const b2HistRes = await request(app)
      .get('/api/v1/recovery/history')
      .set('Authorization', `Bearer ${b2Token}`);
    assert.equal(b2HistRes.status, 200);
    assert.equal(b2HistRes.body.sessions.some((s) => s.customerRefId === loan1.memberId), false);
  });
});
