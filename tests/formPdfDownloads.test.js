require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const jwt = require('jsonwebtoken');
const request = require('supertest');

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

describe('Staff & Admin Recovery Form PDF Downloads', { timeout: 60000 }, () => {
  let b1AdminToken = '';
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

  let loanMet = null;
  let loanNotMet = null;
  let b2Loan = null;
  let sessMetId = '';
  let sessOlderId = '';
  let savedMetSession = null;

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [b1Admin, b1Agents, b2AgentDoc] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.find({ isActive: true, role: 'field_officer' }).sort({ name: 1 }).limit(2).lean(),
      b2Models.Staff.findOne({ isActive: true, role: 'field_officer' }).lean(),
    ]);

    assert.ok(b1Admin, 'Active Branch 1 admin must exist');
    assert.ok(b1Agents.length >= 2, 'At least 2 active Branch 1 field officers must exist');
    assert.ok(b2AgentDoc, 'Active Branch 2 field officer must exist');

    [b1AgentA, b1AgentB] = b1Agents;
    b2Agent = b2AgentDoc;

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

    loanMet = await b1Models.AdminCustomerLoan.create({
      name: `PDF Test Customer ${ts}`,
      memberId: `TST-PDF-${ts}`,
      mobileNo: '9100000101',
      location: 'Indiranagar',
    });
    createdB1LoanIds.push(loanMet._id);

    loanNotMet = await b1Models.AdminCustomerLoan.create({
      name: `PDF NotMet Customer ${ts}`,
      memberId: `TST-PDF-NM-${ts}`,
      mobileNo: '9100000102',
      location: 'Koramangala',
    });
    createdB1LoanIds.push(loanNotMet._id);

    b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `PDF B2 Customer ${ts}`,
      memberId: `TST-PDF-B2-${ts}`,
      mobileNo: '9100000103',
      location: 'Jayanagar',
    });
    createdB2LoanIds.push(b2Loan._id);

    const olderAsg = await b1Models.AdminTaskAssignment.create({
      loanRef: loanMet._id,
      memberId: loanMet.memberId,
      staffId: b1AgentB._id,
      staffName: b1AgentB.name,
      employeeId: b1AgentB.employeeId || 'EMP-OLD',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(Date.now() - 3600 * 1000),
      createdAt: new Date(Date.now() - 7200 * 1000),
    });
    createdB1AssignmentIds.push(olderAsg._id);

    sessOlderId = `TEST-PDF-OLD-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessOlderId,
      agentId: b1AgentB._id,
      staffId: b1AgentB._id,
      adminAssignmentId: olderAsg._id,
      adminLoanRef: loanMet._id,
      customerName: loanMet.name,
      status: 'COMPLETED',
      customerMet: true,
      visitRemarks: 'Older visit',
      recoveryForm: {
        timesAssigned: 1,
        timesMet: 1,
        amountCollected: 500,
        nextVisitDate: '2026-12-20',
        promisedAmount: 1000,
        addressNotFound: false,
        submittedAt: new Date(Date.now() - 3600 * 1000),
      },
      endTime: new Date(Date.now() - 3600 * 1000),
    });
    createdB1SessionIds.push(sessOlderId);

    const latestAsg = await b1Models.AdminTaskAssignment.create({
      loanRef: loanMet._id,
      memberId: loanMet.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-NEW',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(latestAsg._id);

    sessMetId = `TEST-PDF-LATEST-${ts}`;
    savedMetSession = await b1Models.RecoverySession.create({
      sessionId: sessMetId,
      agentId: b1AgentA._id,
      staffId: b1AgentA._id,
      adminAssignmentId: latestAsg._id,
      adminLoanRef: loanMet._id,
      customerName: loanMet.name,
      customerNames: [loanMet.name],
      status: 'COMPLETED',
      customerMet: true,
      visitRemarks: 'Latest collected remarks 2450',
      recoveryForm: {
        timesAssigned: 4,
        timesMet: 3,
        amountCollected: 2450,
        nextVisitDate: '2026-12-24',
        promisedAmount: 4500,
        addressNotFound: false,
        submittedAt: new Date('2026-12-11T10:30:00.000Z'),
      },
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessMetId);

    const asgNotMet = await b1Models.AdminTaskAssignment.create({
      loanRef: loanNotMet._id,
      memberId: loanNotMet.memberId,
      staffId: b1AgentA._id,
      staffName: b1AgentA.name,
      employeeId: b1AgentA.employeeId || 'EMP-NM',
      assignedBy: b1Admin._id,
      assignedByName: b1Admin.name || 'Admin',
      status: 'Completed',
      completedAt: new Date(),
    });
    createdB1AssignmentIds.push(asgNotMet._id);

    const sessNotMetId = `TEST-PDF-NMET-${ts}`;
    await b1Models.RecoverySession.create({
      sessionId: sessNotMetId,
      agentId: b1AgentA._id,
      staffId: b1AgentA._id,
      adminAssignmentId: asgNotMet._id,
      adminLoanRef: loanNotMet._id,
      customerName: loanNotMet.name,
      status: 'COMPLETED',
      customerMet: false,
      notMetReason: 'Door locked',
      nextFollowUpDate: '2026-12-29',
      endTime: new Date(),
    });
    createdB1SessionIds.push(sessNotMetId);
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

  it('Staff link + download returns 200 application/pdf starting %PDF, sensible size, X-Session-Id, and rejects wrong session/agent/branch', async () => {
    const linkRes = await request(app)
      .get(`/api/v1/forms/sessions/${encodeURIComponent(sessMetId)}/link`)
      .set('Authorization', `Bearer ${agentAToken}`);

    assert.equal(linkRes.status, 200);
    assert.equal(linkRes.body.success, true);
    assert.ok(typeof linkRes.body.url === 'string' && linkRes.body.url.includes('/api/v1/forms/download?token='));

    const parsedUrl = new URL(linkRes.body.url);
    const pdfRes = await request(app)
      .get(`${parsedUrl.pathname}${parsedUrl.search}`)
      .buffer(true)
      .parse(binaryParser);

    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers['content-type'] || '', /^application\/pdf/);
    assert.equal(pdfRes.headers['x-session-id'], sessMetId);
    assert.match(pdfRes.headers['content-disposition'] || '', /attachment; filename="EasyFin-Recovery-Form-.*\.pdf"/);
    assert.ok(Buffer.isBuffer(pdfRes.body));
    assert.ok(pdfRes.body.length > 1000, `Expected sensible PDF size, got ${pdfRes.body.length}`);
    assert.equal(pdfRes.body.slice(0, 4).toString('ascii'), '%PDF');

    const otherAgentRes = await request(app)
      .get(`/api/v1/forms/sessions/${encodeURIComponent(sessMetId)}/link`)
      .set('Authorization', `Bearer ${agentBToken}`);
    assert.equal(otherAgentRes.status, 404);

    const otherBranchRes = await request(app)
      .get(`/api/v1/forms/sessions/${encodeURIComponent(sessMetId)}/link`)
      .set('Authorization', `Bearer ${b2AgentToken}`);
    assert.equal(otherBranchRes.status, 404);

    const missingSessionRes = await request(app)
      .get('/api/v1/forms/sessions/NON_EXISTENT_SESSION_999/link')
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(missingSessionRes.status, 404);

    const badDownloadTokenRes = await request(app)
      .get('/api/v1/forms/download?token=invalid.jwt.token');
    assert.equal(badDownloadTokenRes.status, 401);
  });

  it('Admin form-pdf returns 200 for latest completed Met session with X-Session-Id & filename, and 404/403 for Not Met / other branch / staff', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMet._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .buffer(true)
      .parse(binaryParser);

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'] || '', /^application\/pdf/);
    assert.equal(res.headers['x-session-id'], sessMetId);
    assert.match(
      res.headers['content-disposition'] || '',
      new RegExp(`EasyFin_Recovery_Form_${sessMetId}\\.pdf`)
    );
    assert.ok(Buffer.isBuffer(res.body));
    assert.ok(res.body.length > 1000, `Expected sensible PDF size, got ${res.body.length}`);
    assert.equal(res.body.slice(0, 4).toString('ascii'), '%PDF');

    const notMetRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanNotMet._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(notMetRes.status, 404);

    const crossBranchRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${b2Loan._id}/form-pdf`)
      .set('Authorization', `Bearer ${b1AdminToken}`);
    assert.equal(crossBranchRes.status, 404);

    const staffRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${loanMet._id}/form-pdf`)
      .set('Authorization', `Bearer ${agentAToken}`);
    assert.equal(staffRes.status, 403);
  });

  it('buildFormPdf renders saved RecoverySession and recoveryForm values into the PDF', async () => {
    const plainSession = savedMetSession.toObject();
    const buf = await buildFormPdf(plainSession, b1AgentA, 'Branch 1');
    assert.ok(Buffer.isBuffer(buf));
    assert.equal(buf.slice(0, 4).toString('ascii'), '%PDF');

    const streamText = decodePdfStreamText(buf);
    assert.ok(streamText.includes(loanMet.name), 'PDF stream should include customer name');
    assert.ok(streamText.includes('2,450'), 'PDF stream should include formatted amountCollected');
    assert.ok(streamText.includes('4,500'), 'PDF stream should include formatted promisedAmount');
    assert.ok(streamText.includes('Latest collected remarks 2450'), 'PDF stream should include visitRemarks');
  });
});
