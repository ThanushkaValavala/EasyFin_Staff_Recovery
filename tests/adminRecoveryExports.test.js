require('dotenv').config();
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-for-exports';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const { buildCombinedFeedbackPdf } = require('../src/services/combinedFeedbackPdf');
const { buildRecoveryRegisterExcel } = require('../src/services/recoveryRegisterExcel');
const adminRecoveryExportsController = require('../src/controllers/adminRecoveryExportsController');
const branchDb = require('../src/config/branchDb');
let adminProtect;

async function invokeProtectedRoute(handler, { params = {}, token = '' } = {}) {
  const req = {
    params,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  };
  const headersOut = {};
  let statusCode = 200;
  let body = null;
  let sent = false;

  const res = {
    setHeader(k, v) {
      headersOut[String(k).toLowerCase()] = v;
    },
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      sent = true;
      return res;
    },
    send(payload) {
      body = payload;
      sent = true;
      return res;
    },
  };

  let nextCalled = false;
  await adminProtect(req, res, () => {
    nextCalled = true;
  });

  if (nextCalled && !sent) {
    await handler(req, res);
  }

  return { status: statusCode, headers: headersOut, body };
}

function decodePdfPages(pdfBuffer) {
  const raw = pdfBuffer.toString('latin1');
  const pages = [];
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
    const lines = [];
    for (const block of tjBlocks) {
      const hexParts = block.match(/<([0-9a-fA-F]+)>/g) || [];
      const decoded = hexParts
        .map((h) => Buffer.from(h.slice(1, -1), 'hex').toString('latin1'))
        .join('');
      if (decoded) lines.push(decoded);
    }
    if (lines.length > 0) {
      pages.push(lines.join('\n'));
    }
  }
  return pages;
}

function parseZipEntries(zipBuf) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const name = zipBuf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const compData = zipBuf.slice(dataStart, dataStart + compSize);
    const rawData = zlib.inflateRawSync(compData).toString('utf8');
    entries.set(name, rawData);
    offset = dataStart + compSize;
  }
  return entries;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function extractSheetRows(sheetXml) {
  const rows = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rMatch;
  while ((rMatch = rowRegex.exec(sheetXml)) !== null) {
    const cells = [];
    const cellRegex = /<c\b[^>]*><is><t[^>]*>([\s\S]*?)<\/t><\/is><\/c>/g;
    let cMatch;
    while ((cMatch = cellRegex.exec(rMatch[1])) !== null) {
      cells.push(decodeXmlEntities(cMatch[1]));
    }
    rows.push(cells);
  }
  return rows;
}

function makeQuery(dataPromise) {
  const q = {
    _sort: null,
    select() { return q; },
    sort(s) { q._sort = s; return q; },
    limit() { return q; },
    lean() { return dataPromise(q._sort); },
    then(resolve, reject) { return dataPromise(q._sort).then(resolve, reject); },
  };
  return q;
}

function createMockBranchModels(seedData) {
  const store = {
    admins: seedData.admins || [],
    loans: seedData.loans || [],
    assignments: seedData.assignments || [],
    sessions: seedData.sessions || [],
    staff: seedData.staff || [],
  };

  return {
    store,
    Admin: {
      findById(id) {
        return makeQuery(async () => store.admins.find((a) => String(a._id) === String(id)) || null);
      },
    },
    Staff: {
      find(filter = {}) {
        return makeQuery(async () => {
          if (filter._id?.$in) {
            const set = new Set(filter._id.$in.map(String));
            return store.staff.filter((s) => set.has(String(s._id)));
          }
          return store.staff;
        });
      },
    },
    AdminCustomerLoan: {
      findById(id) {
        return makeQuery(async () => store.loans.find((l) => String(l._id) === String(id)) || null);
      },
      find(filter = {}) {
        return makeQuery(async () => {
          let list = store.loans;
          if (filter._id?.$in) {
            const set = new Set(filter._id.$in.map(String));
            list = list.filter((l) => set.has(String(l._id)));
          }
          return [...list].sort((a, b) => String(a.memberId).localeCompare(String(b.memberId)));
        });
      },
    },
    AdminTaskAssignment: {
      find(filter = {}) {
        return makeQuery(async () => {
          let list = store.assignments;
          if (filter.loanRef) {
            list = list.filter((a) => String(a.loanRef) === String(filter.loanRef));
          }
          return [...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        });
      },
    },
    RecoverySession: {
      find(filter = {}) {
        return makeQuery(async () => {
          let list = store.sessions;
          if (filter.adminAssignmentId?.$in) {
            const set = new Set(filter.adminAssignmentId.$in.map(String));
            list = list.filter((s) => set.has(String(s.adminAssignmentId)));
          }
          if (filter.status) {
            list = list.filter((s) => s.status === filter.status);
          }
          return [...list].sort((a, b) => new Date(a.endTime || a.createdAt) - new Date(b.endTime || b.createdAt));
        });
      },
    },
  };
}

describe('Admin Recovery Exports (Combined PDF & Recovery Register Excel)', () => {
  const b1AdminId = new mongoose.Types.ObjectId();
  const b2AdminId = new mongoose.Types.ObjectId();
  const b1StaffId1 = new mongoose.Types.ObjectId();
  const b1StaffId2 = new mongoose.Types.ObjectId();
  const b2StaffId1 = new mongoose.Types.ObjectId();

  const b1Loan1Id = new mongoose.Types.ObjectId();
  const b1LoanEmptyId = new mongoose.Types.ObjectId();
  const b2Loan1Id = new mongoose.Types.ObjectId();

  const b1Asg1Id = new mongoose.Types.ObjectId();
  const b1Asg2Id = new mongoose.Types.ObjectId();
  const b1Asg3Id = new mongoose.Types.ObjectId();
  const b1Asg4Id = new mongoose.Types.ObjectId();
  const b2Asg1Id = new mongoose.Types.ObjectId();

  let b1Models;
  let b2Models;
  let origGetModels;
  let origIsConnected;
  let app;
  let b1AdminToken;
  let b2AdminToken;
  let b1StaffToken;

  before(() => {
    b1Models = createMockBranchModels({
      admins: [{ _id: b1AdminId, name: 'Admin B1', branch: 'Branch 1', isActive: true }],
      staff: [
        { _id: b1StaffId1, name: 'Agent Alpha', employeeId: 'EMP101', phone: '9990001111' },
        { _id: b1StaffId2, name: 'Agent Beta', employeeId: 'EMP102', phone: '9990002222' },
      ],
      loans: [
        { _id: b1Loan1Id, name: 'Ramesh Kumar', memberId: 'LN-B1-001' },
        { _id: b1LoanEmptyId, name: 'Empty History Customer', memberId: 'LN-B1-EMPTY' },
      ],
      assignments: [
        {
          _id: b1Asg1Id,
          loanRef: b1Loan1Id,
          staffId: b1StaffId1,
          staffName: 'Agent Alpha',
          employeeId: 'EMP101',
          weekNumber: 1,
          status: 'Completed',
          createdAt: new Date('2026-04-01T09:00:00Z'),
        },
        // Week 2 assigned, but NO submitted form/session
        {
          _id: b1Asg2Id,
          loanRef: b1Loan1Id,
          staffId: b1StaffId2,
          staffName: 'Agent Beta',
          employeeId: 'EMP102',
          weekNumber: 2,
          status: 'Assigned',
          createdAt: new Date('2026-04-08T09:00:00Z'),
        },
        {
          _id: b1Asg3Id,
          loanRef: b1Loan1Id,
          staffId: b1StaffId2,
          staffName: 'Agent Beta',
          employeeId: 'EMP102',
          weekNumber: 3,
          status: 'Completed',
          createdAt: new Date('2026-04-15T09:00:00Z'),
        },
        // Legacy assignment without weekNumber -> maps to Week 4
        {
          _id: b1Asg4Id,
          loanRef: b1Loan1Id,
          staffId: b1StaffId1,
          staffName: 'Agent Alpha',
          employeeId: 'EMP101',
          status: 'Completed',
          createdAt: new Date('2026-04-22T09:00:00Z'),
        },
      ],
      sessions: [
        {
          _id: new mongoose.Types.ObjectId(),
          sessionId: 'SESS-W1-1',
          adminAssignmentId: b1Asg1Id,
          status: 'COMPLETED',
          customerMet: true,
          customerNames: ['Ramesh Kumar'],
          visitRemarks: 'Collected partial amount',
          rawRemarks: 'Customer paid 1500 and promised remaining next week',
          endTime: new Date('2026-04-01T11:30:00Z'),
          recoveryForm: {
            paymentStatus: 'PARTIALLY_PAID',
            amountPaid: 1500,
            promisedAmount: 2500,
            promisedPaymentDate: '2026-04-10',
            customerConversationRemarks: 'Customer requested 9 days for balance',
            submittedAt: new Date('2026-04-01T11:30:00Z'),
          },
        },
        // Duplicate sessionId test -> must be deduplicated
        {
          _id: new mongoose.Types.ObjectId(),
          sessionId: 'SESS-W1-1',
          adminAssignmentId: b1Asg1Id,
          status: 'COMPLETED',
          customerMet: true,
          endTime: new Date('2026-04-01T11:30:00Z'),
          recoveryForm: {
            paymentStatus: 'PARTIALLY_PAID',
            amountPaid: 1500,
            promisedAmount: 2500,
            promisedPaymentDate: '2026-04-10',
            submittedAt: new Date('2026-04-01T11:30:00Z'),
          },
        },
        // Week 3: Money Not Paid with NO follow-up date given
        {
          _id: new mongoose.Types.ObjectId(),
          sessionId: 'SESS-W3-1',
          adminAssignmentId: b1Asg3Id,
          status: 'COMPLETED',
          customerMet: true,
          customerNames: ['Ramesh Kumar'],
          endTime: new Date('2026-04-15T12:00:00Z'),
          recoveryForm: {
            paymentStatus: 'NOT_PAID',
            followUpMentioned: false,
            customerConversationRemarks: 'Salary delayed this month',
            submittedAt: new Date('2026-04-15T12:00:00Z'),
          },
        },
        // Week 3 second form in same week: Fully Paid (legacy amountCollected)
        {
          _id: new mongoose.Types.ObjectId(),
          sessionId: 'SESS-W3-2',
          adminAssignmentId: b1Asg3Id,
          status: 'COMPLETED',
          customerMet: true,
          customerNames: ['Ramesh Kumar'],
          endTime: new Date('2026-04-16T14:00:00Z'),
          recoveryForm: {
            paymentStatus: 'FULLY_PAID',
            amountCollected: 2500,
            customerConversationRemarks: 'Cleared full balance next day',
            submittedAt: new Date('2026-04-16T14:00:00Z'),
          },
        },
        // Week 4: Customer Not Met
        {
          _id: new mongoose.Types.ObjectId(),
          sessionId: 'SESS-W4-1',
          adminAssignmentId: b1Asg4Id,
          status: 'COMPLETED',
          customerMet: false,
          notMetReason: 'House locked during visit',
          nextFollowUpDate: '2026-04-28',
          endTime: new Date('2026-04-22T15:00:00Z'),
        },
      ],
    });

    b2Models = createMockBranchModels({
      admins: [{ _id: b2AdminId, name: 'Admin B2', branch: 'Branch 2', isActive: true }],
      staff: [{ _id: b2StaffId1, name: 'Agent Gamma B2', employeeId: 'EMP201', phone: '8880001111' }],
      loans: [{ _id: b2Loan1Id, name: 'Suresh B2', memberId: 'LN-B2-001' }],
      assignments: [
        {
          _id: b2Asg1Id,
          loanRef: b2Loan1Id,
          staffId: b2StaffId1,
          staffName: 'Agent Gamma B2',
          employeeId: 'EMP201',
          weekNumber: 1,
          status: 'Completed',
          createdAt: new Date('2026-04-02T10:00:00Z'),
        },
      ],
      sessions: [
        {
          _id: new mongoose.Types.ObjectId(),
          sessionId: 'SESS-B2-1',
          adminAssignmentId: b2Asg1Id,
          status: 'COMPLETED',
          customerMet: true,
          endTime: new Date('2026-04-02T11:00:00Z'),
          recoveryForm: {
            paymentStatus: 'FULLY_PAID',
            amountPaid: 5000,
            submittedAt: new Date('2026-04-02T11:00:00Z'),
          },
        },
      ],
    });

    origGetModels = branchDb.getModels;
    origIsConnected = branchDb.isBranchDbConnected;
    branchDb.getModels = (branch) => (branch === 'Branch 1' ? b1Models : branch === 'Branch 2' ? b2Models : null);
    branchDb.isBranchDbConnected = () => true;
    delete require.cache[require.resolve('../src/middleware/authMiddleware')];
    ({ adminProtect } = require('../src/middleware/authMiddleware'));

    const secret = process.env.JWT_SECRET;
    b1AdminToken = jwt.sign({ id: b1AdminId.toString(), role: 'admin', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
    b2AdminToken = jwt.sign({ id: b2AdminId.toString(), role: 'admin', branch: 'Branch 2' }, secret, { expiresIn: '1h' });
    b1StaffToken = jwt.sign({ id: b1StaffId1.toString(), role: 'field_officer', branch: 'Branch 1' }, secret, { expiresIn: '1h' });
  });

  after(() => {
    branchDb.getModels = origGetModels;
    branchDb.isBranchDbConnected = origIsConnected;
  });

  it('generates Combined Agent Feedback PDF with chronological weeks, skips missing weeks, no phone numbers, and preserves multiple forms', async () => {
    const res = await invokeProtectedRoute(adminRecoveryExportsController.downloadCombinedFeedbackPdf, {
      params: { id: String(b1Loan1Id) },
      token: b1AdminToken,
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/pdf');
    assert.match(res.headers['content-disposition'], /Recovery_Feedback_LN-B1-001\.pdf/);
    assert.equal(res.body.slice(0, 4).toString('latin1'), '%PDF');

    const pages = decodePdfPages(res.body);
    assert.equal(pages.length, 4, 'Should have 4 pages (Week 1, Week 3, Week 3 Continued, Week 4; skipping Week 2)');

    // Page 1: Week 1
    assert.match(pages[0], /Week 1/);
    assert.match(pages[0], /Ramesh Kumar/);
    assert.match(pages[0], /LN-B1-001/);
    assert.match(pages[0], /Agent Alpha/);
    assert.match(pages[0], /EMP101/);
    assert.match(pages[0], /Partially Paid/);
    assert.match(pages[0], /Rs 1,500/);
    assert.match(pages[0], /Rs 2,500/);
    assert.match(pages[0], /Page 1 of 4/);

    // Page 2 & 3: Week 3 + Week 3 (Continued) (both forms preserved, Money Not Paid fallback & Fully Paid legacy fallback)
    const week3Text = `${pages[1]}\n${pages[2]}`;
    assert.match(pages[1], /Week 3/);
    assert.match(pages[2], /Week 3 \(Continued\)/);
    assert.match(week3Text, /Agent Beta/);
    assert.match(week3Text, /Money Not Paid/);
    assert.match(week3Text, /Not given by the customer\./);
    assert.match(week3Text, /Fully Paid/);
    assert.match(week3Text, /Rs 2,500/);
    assert.match(pages[1], /Page 2 of 4/);
    assert.match(pages[2], /Page 3 of 4/);

    // Page 4: Week 4 (legacy assignment mapped chronologically, Customer Not Met)
    assert.match(pages[3], /Week 4/);
    assert.match(pages[3], /Customer Not Met/);
    assert.match(pages[3], /House locked during visit/);
    assert.match(pages[3], /28 Apr 2026/);
    assert.match(pages[3], /Page 4 of 4/);

    // Ensure Week 2 is skipped and no agent phone numbers or Branch 2 customer data leaked
    const allText = pages.join('\n');
    assert.doesNotMatch(allText, /Week 2/);
    assert.doesNotMatch(allText, /9990001111/);
    assert.doesNotMatch(allText, /9990002222/);
    assert.doesNotMatch(allText, /Suresh B2/);
    assert.doesNotMatch(allText, /LN-B2-001/);
  });

  it('returns 404 with clear message when customer has no submitted recovery feedback', async () => {
    const res = await invokeProtectedRoute(adminRecoveryExportsController.downloadCombinedFeedbackPdf, {
      params: { id: String(b1LoanEmptyId) },
      token: b1AdminToken,
    });

    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
    assert.equal(res.body.message, 'No submitted agent feedback available for this customer.');
  });

  it('generates valid 26-column Recovery Register .xlsx for Branch 1 with accurate weekly mapping', async () => {
    const res = await invokeProtectedRoute(adminRecoveryExportsController.exportRecoveryRegisterExcel, {
      token: b1AdminToken,
    });

    assert.equal(res.status, 200);
    assert.equal(
      res.headers['content-type'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    assert.match(res.headers['content-disposition'], /Recovery_Register_Branch1\.xlsx/);
    assert.equal(res.body.slice(0, 4).toString('hex'), '504b0304');

    const zipEntries = parseZipEntries(res.body);
    assert.ok(zipEntries.has('xl/workbook.xml'));
    assert.ok(zipEntries.has('xl/worksheets/sheet1.xml'));
    assert.match(zipEntries.get('xl/workbook.xml'), /name="Recovery Register"/);

    const sheetXml = zipEntries.get('xl/worksheets/sheet1.xml');
    assert.match(sheetXml, /xSplit="2" ySplit="1"/);
    assert.match(sheetXml, /<autoFilter ref="A1:Z2"\/>/);

    const rows = extractSheetRows(sheetXml);
    assert.equal(rows.length, 2, 'Header + 1 assigned customer (empty customer excluded)');
    assert.equal(rows[0].length, 26, 'Header must have 26 columns');
    assert.equal(rows[1].length, 26, 'Data row must have 26 columns');

    // Verify all 4 weekly groups have Assignment Status after Agent ID and before Customer Outcome
    for (let w = 1; w <= 4; w += 1) {
      const base = 2 + (w - 1) * 6;
      assert.equal(rows[0][base + 2], `Week ${w} \u2013 Agent ID`);
      assert.equal(rows[0][base + 3], `Week ${w} \u2013 Assignment Status`);
      assert.equal(rows[0][base + 4], `Week ${w} \u2013 Customer Outcome`);
    }

    assert.equal(rows[1][0], 'Ramesh Kumar');
    assert.equal(rows[1][1], 'LN-B1-001');

    // Week 1 (cols 2..7)
    assert.equal(rows[1][3], 'Agent Alpha');
    assert.equal(rows[1][4], 'EMP101');
    assert.equal(rows[1][5], 'Completed');
    assert.equal(rows[1][6], 'Customer Met');
    assert.match(rows[1][7], /Partially Paid/);
    assert.match(rows[1][7], /₹1,500/);
    assert.match(rows[1][7], /Promised Amount: ₹2,500/);

    // Week 2 (cols 8..13) - assigned, not submitted yet
    assert.equal(rows[1][9], 'Agent Beta');
    assert.equal(rows[1][10], 'EMP102');
    assert.equal(rows[1][11], 'Not Yet Started');
    assert.equal(rows[1][12], '');
    assert.equal(rows[1][13], '');

    // Week 3 (cols 14..19) - both forms preserved
    assert.equal(rows[1][17], 'Completed');
    assert.match(rows[1][19], /Money Not Paid/);
    assert.match(rows[1][19], /Follow-up Date: Not given by the customer\./);
    assert.match(rows[1][19], /Fully Paid/);
    assert.match(rows[1][19], /Amount Paid: ₹2,500/);

    // Week 4 (cols 20..25) - legacy mapped & Customer Not Met
    assert.equal(rows[1][21], 'Agent Alpha');
    assert.equal(rows[1][23], 'Completed');
    assert.equal(rows[1][24], 'Customer Not Met');
    assert.match(rows[1][25], /28 Apr 2026/);

    // No agent phone numbers or Branch 2 records
    assert.doesNotMatch(sheetXml, /9990001111/);
    assert.doesNotMatch(sheetXml, /Suresh B2/);
  });

  it('maps Assignment Status case-insensitively and leaves unassigned weeks completely blank', async () => {
    const loanAId = new mongoose.Types.ObjectId();
    const staffId = new mongoose.Types.ObjectId();
    const mockModels = createMockBranchModels({
      staff: [{ _id: staffId, name: 'Agent Status', employeeId: 'EMP500' }],
      loans: [{ _id: loanAId, name: 'Status Test Customer', memberId: 'LN-STAT-01' }],
      assignments: [
        {
          _id: new mongoose.Types.ObjectId(),
          loanRef: loanAId,
          staffId,
          staffName: 'Agent Status',
          employeeId: 'EMP500',
          weekNumber: 1,
          status: 'assigned',
          createdAt: new Date('2026-04-01T09:00:00Z'),
        },
        {
          _id: new mongoose.Types.ObjectId(),
          loanRef: loanAId,
          staffId,
          staffName: 'Agent Status',
          employeeId: 'EMP500',
          weekNumber: 2,
          status: 'in progress',
          createdAt: new Date('2026-04-08T09:00:00Z'),
        },
        {
          _id: new mongoose.Types.ObjectId(),
          loanRef: loanAId,
          staffId,
          staffName: 'Agent Status',
          employeeId: 'EMP500',
          weekNumber: 3,
          status: 'ACTIVE',
          createdAt: new Date('2026-04-15T09:00:00Z'),
        },
        // Week 4 intentionally unassigned
      ],
      sessions: [],
    });

    const xlsxBuf = await buildRecoveryRegisterExcel(mockModels);
    assert.equal(xlsxBuf.slice(0, 4).toString('hex'), '504b0304');
    const sheetXml = parseZipEntries(xlsxBuf).get('xl/worksheets/sheet1.xml');
    const rows = extractSheetRows(sheetXml);

    assert.equal(rows.length, 2);
    assert.equal(rows[0].length, 26);
    assert.equal(rows[1].length, 26);

    // Week 1: assigned -> Not Yet Started, outcome/details blank
    assert.equal(rows[1][5], 'Not Yet Started');
    assert.equal(rows[1][6], '');
    assert.equal(rows[1][7], '');

    // Week 2: in progress -> Active / In Progress
    assert.equal(rows[1][11], 'Active / In Progress');
    assert.equal(rows[1][12], '');
    assert.equal(rows[1][13], '');

    // Week 3: ACTIVE -> Active / In Progress
    assert.equal(rows[1][17], 'Active / In Progress');
    assert.equal(rows[1][18], '');
    assert.equal(rows[1][19], '');

    // Week 4 (cols 20..25): unassigned -> all 6 columns blank
    assert.deepEqual(rows[1].slice(20, 26), ['', '', '', '', '', '']);
  });

  it('enforces strict Branch 1 / Branch 2 isolation and Admin-only authorization', async () => {
    // Branch 2 Admin cannot export Branch 1 customer PDF
    const crossPdf = await invokeProtectedRoute(adminRecoveryExportsController.downloadCombinedFeedbackPdf, {
      params: { id: String(b1Loan1Id) },
      token: b2AdminToken,
    });
    assert.equal(crossPdf.status, 404);

    // Branch 2 Excel contains only Branch 2 records
    const b2Excel = await invokeProtectedRoute(adminRecoveryExportsController.exportRecoveryRegisterExcel, {
      token: b2AdminToken,
    });
    assert.equal(b2Excel.status, 200);
    assert.match(b2Excel.headers['content-disposition'], /Recovery_Register_Branch2\.xlsx/);
    const b2Sheet = parseZipEntries(b2Excel.body).get('xl/worksheets/sheet1.xml');
    assert.match(b2Sheet, /Suresh B2/);
    assert.doesNotMatch(b2Sheet, /Ramesh Kumar/);
    const b2Rows = extractSheetRows(b2Sheet);
    assert.equal(b2Rows[0].length, 26);
    assert.equal(b2Rows[1][5], 'Completed');
    assert.deepEqual(b2Rows[1].slice(8, 26), Array(18).fill(''));

    // Staff token rejected (403)
    const staffPdf = await invokeProtectedRoute(adminRecoveryExportsController.downloadCombinedFeedbackPdf, {
      params: { id: String(b1Loan1Id) },
      token: b1StaffToken,
    });
    assert.equal(staffPdf.status, 403);

    const staffExcel = await invokeProtectedRoute(adminRecoveryExportsController.exportRecoveryRegisterExcel, {
      token: b1StaffToken,
    });
    assert.equal(staffExcel.status, 403);

    // Missing token rejected (401)
    const noAuth = await invokeProtectedRoute(adminRecoveryExportsController.exportRecoveryRegisterExcel);
    assert.equal(noAuth.status, 401);
  });

  it('reflects newly saved records on subsequent Excel downloads without creating permanent files', async () => {
    const uploadsBefore = fs.existsSync(path.join(process.cwd(), 'uploads'))
      ? fs.readdirSync(path.join(process.cwd(), 'uploads')).length
      : 0;

    // Add a new session for Week 2
    b1Models.store.sessions.push({
      _id: new mongoose.Types.ObjectId(),
      sessionId: 'SESS-W2-NEW',
      adminAssignmentId: b1Asg2Id,
      status: 'COMPLETED',
      customerMet: true,
      endTime: new Date('2026-04-09T10:00:00Z'),
      recoveryForm: {
        paymentStatus: 'FULLY_PAID',
        amountPaid: 1000,
        submittedAt: new Date('2026-04-09T10:00:00Z'),
      },
    });

    const res = await invokeProtectedRoute(adminRecoveryExportsController.exportRecoveryRegisterExcel, {
      token: b1AdminToken,
    });

    assert.equal(res.status, 200);
    const rows = extractSheetRows(parseZipEntries(res.body).get('xl/worksheets/sheet1.xml'));
    assert.equal(rows[1][11], 'Not Yet Started');
    assert.equal(rows[1][12], 'Customer Met');
    assert.match(rows[1][13], /Fully Paid/);
    assert.match(rows[1][13], /₹1,000/);

    const uploadsAfter = fs.existsSync(path.join(process.cwd(), 'uploads'))
      ? fs.readdirSync(path.join(process.cwd(), 'uploads')).length
      : 0;
    assert.equal(uploadsAfter, uploadsBefore, 'No permanent files should be created on disk');
  });

  it('uses the standard OOXML root relationship URI and /xl/workbook.xml target in _rels/.rels', async () => {
    const res = await invokeProtectedRoute(adminRecoveryExportsController.exportRecoveryRegisterExcel, {
      token: b1AdminToken,
    });

    assert.equal(res.status, 200);
    const zipEntries = parseZipEntries(res.body);
    assert.ok(zipEntries.has('_rels/.rels'), 'XLSX package must include _rels/.rels');

    const rootRels = zipEntries.get('_rels/.rels');
    assert.match(
      rootRels,
      /<Relationship\b[^>]*\bType="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/officeDocument"[^>]*\bTarget="\/xl\/workbook\.xml"[^>]*\/>/
    );
    assert.ok(
      !rootRels.includes('"http://schemas.openxmlformats.org/officeDocument/2006/officeDocument"'),
      'Legacy incorrect officeDocument relationship URI must not be present'
    );
  });
});
