require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const { app } = require('../src/server');
const {
  connectBranchDbs,
  closeBranchDbs,
  getModels,
  isBranchDbConnected,
} = require('../src/config/branchDb');
const {
  resolveReportPeriod,
  resolvePreviousPeriod,
  computeLoanDueAmount,
  buildTrendData,
  getIstDateKey,
  shiftDateKey,
} = require('../src/utils/adminReportsHelper');

describe('Admin Reports v2 Helper Unit Tests', () => {
  it('resolves previous period for today, week, month (incl. Jan->Dec & leap Feb), and custom', () => {
    const todayPeriod = resolveReportPeriod({
      range: 'today',
      now: new Date('2026-03-01T10:00:00.000Z'),
    });
    const prevToday = resolvePreviousPeriod(todayPeriod);
    assert.equal(prevToday.from, '2026-02-28');
    assert.equal(prevToday.to, '2026-02-28');

    const weekPeriod = resolveReportPeriod({
      range: 'week',
      now: new Date('2026-04-01T10:00:00.000Z'),
    });
    assert.equal(weekPeriod.from, '2026-03-30');
    assert.equal(weekPeriod.to, '2026-04-05');
    const prevWeek = resolvePreviousPeriod(weekPeriod);
    assert.equal(prevWeek.from, '2026-03-23');
    assert.equal(prevWeek.to, '2026-03-29');

    const janPeriod = resolveReportPeriod({
      range: 'month',
      now: new Date('2026-01-15T10:00:00.000Z'),
    });
    const prevJan = resolvePreviousPeriod(janPeriod);
    assert.equal(prevJan.from, '2025-12-01');
    assert.equal(prevJan.to, '2025-12-31');

    const marLeapPeriod = resolveReportPeriod({
      range: 'month',
      now: new Date('2024-03-15T10:00:00.000Z'),
    });
    const prevMarLeap = resolvePreviousPeriod(marLeapPeriod);
    assert.equal(prevMarLeap.from, '2024-02-01');
    assert.equal(prevMarLeap.to, '2024-02-29');

    const customPeriod = resolveReportPeriod({
      range: 'custom',
      from: '2026-03-10',
      to: '2026-03-14',
    });
    const prevCustom = resolvePreviousPeriod(customPeriod);
    assert.equal(prevCustom.from, '2026-03-05');
    assert.equal(prevCustom.to, '2026-03-09');
  });

  it('computes loan due amount safely with missing or non-numeric parts', () => {
    assert.equal(computeLoanDueAmount({ pendingEMI: 1200, approxPendingFine: 300 }), 1500);
    assert.equal(computeLoanDueAmount({ pendingEMI: '1000', approxPendingFine: null }), 1000);
    assert.equal(computeLoanDueAmount({ pendingEMI: 'bad', approxPendingFine: 250 }), 250);
    assert.equal(computeLoanDueAmount({}), 0);
    assert.equal(computeLoanDueAmount(null), 0);
  });

  it('builds trend with day granularity <= 31 days and week granularity > 31 days', () => {
    const pDay = resolveReportPeriod({ range: 'custom', from: '2001-05-01', to: '2001-05-03' });
    const tDay = buildTrendData(
      [
        { endTime: new Date('2001-05-01T10:00:00.000Z'), amountPaid: 400 },
        { endTime: new Date('2001-05-03T10:00:00.000Z'), amountPaid: 900 },
      ],
      pDay,
      (s) => s.amountPaid
    );
    assert.equal(tDay.granularity, 'day');
    assert.deepEqual(tDay.points, [
      { date: '2001-05-01', amount: 400 },
      { date: '2001-05-02', amount: 0 },
      { date: '2001-05-03', amount: 900 },
    ]);
    assert.equal(tDay.total, 1300);
    assert.deepEqual(tDay.bestPoint, { date: '2001-05-03', amount: 900 });

    const pWeek = resolveReportPeriod({ range: 'custom', from: '2001-05-01', to: '2001-06-05' });
    const tWeek = buildTrendData(
      [{ endTime: new Date('2001-05-10T10:00:00.000Z'), amountPaid: 600 }],
      pWeek,
      (s) => s.amountPaid
    );
    assert.equal(tWeek.granularity, 'week');
    assert.equal(tWeek.points.length, 6);
    assert.equal(tWeek.points[1].date, '2001-05-08');
    assert.equal(tWeek.points[1].amount, 600);
    assert.equal(tWeek.total, 600);
    assert.deepEqual(tWeek.bestPoint, { date: '2001-05-08', amount: 600 });
  });
});

describe('Admin Reports v2 API & PDF (real Atlas DBs)', { timeout: 60000 }, () => {
  let b1AdminToken = '';
  let b2AdminToken = '';
  let b1StaffToken = '';

  const b1LoanIds = [];
  const b2LoanIds = [];
  const b1AsgIds = [];
  const b2AsgIds = [];
  const b1SessIds = [];
  const b2SessIds = [];

  const todayIst = getIstDateKey(new Date());
  const futureNextMonthIst = shiftDateKey(todayIst, 45);
  const expiredIst = '2001-01-01';

  before(async () => {
    await connectBranchDbs();
    const dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');
    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available.');
    }

    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');

    const [admin1, admin2, agent1, agent2] = await Promise.all([
      b1Models.Admin.findOne({ isActive: true }).lean(),
      b2Models.Admin.findOne({ isActive: true }).lean(),
      b1Models.Staff.findOne({ isActive: true, role: 'field_officer' }).lean(),
      b2Models.Staff.findOne({ isActive: true, role: 'field_officer' }).lean(),
    ]);

    assert.ok(admin1 && admin2 && agent1 && agent2);

    b1AdminToken = jwt.sign(
      { id: admin1._id.toString(), role: 'admin', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
    b2AdminToken = jwt.sign(
      { id: admin2._id.toString(), role: 'admin', branch: 'Branch 2' },
      secret,
      { expiresIn: '1h' }
    );
    b1StaffToken = jwt.sign(
      { id: agent1._id.toString(), role: 'field_officer', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );

    const ts = Date.now();
    // Create 6 loans in Branch 1 for 2001-05-01..2001-05-31
    // L1: FULLY_PAID (1200) -> due 1000+200=1200, promised todayIst (500, thisWeek)
    // L2: PARTIALLY_PAID (800) -> due 1500+0=1500, promised futureNextMonthIst (700, not thisWeek)
    // L3: NOT_PAID (0) -> due 1000+0=1000, followUp 2001-05-05 (Week 1), promised expiredIst (ignored)
    // L4: olderForm (300) -> due 500+100=600, no promised date (ignored)
    // L5: notMet -> due 700+0=700
    // L6: notVisitedYet -> due 1000+0=1000
    // Total due = 1200 + 1500 + 1000 + 600 + 700 + 1000 = 6000
    // Total collected = 1200 + 800 + 0 + 300 = 2300 (4 met visits -> avgPerVisit = 575)
    // Collection rate = 2300 / 6000 * 100 = 38.3%
    const loans = await b1Models.AdminCustomerLoan.create([
      { name: `V2Secret1 ${ts}`, memberId: `V2-L1-${ts}`, mobileNo: '9000011111', location: 'V2Addr1', pendingEMI: 1000, approxPendingFine: 200 },
      { name: `V2Secret2 ${ts}`, memberId: `V2-L2-${ts}`, mobileNo: '9000011112', location: 'V2Addr2', pendingEMI: 1500, approxPendingFine: 0 },
      { name: `V2Secret3 ${ts}`, memberId: `V2-L3-${ts}`, mobileNo: '9000011113', location: 'V2Addr3', pendingEMI: 1000 },
      { name: `V2Secret4 ${ts}`, memberId: `V2-L4-${ts}`, mobileNo: '9000011114', location: 'V2Addr4', pendingEMI: 500, approxPendingFine: 100 },
      { name: `V2Secret5 ${ts}`, memberId: `V2-L5-${ts}`, mobileNo: '9000011115', location: 'V2Addr5', pendingEMI: 700 },
      { name: `V2Secret6 ${ts}`, memberId: `V2-L6-${ts}`, mobileNo: '9000011116', location: 'V2Addr6', pendingEMI: 1000 },
    ]);
    loans.forEach((l) => b1LoanIds.push(l._id));

    // 6 distinct synthetic staffIds to test top-5 cut & ordering
    const staffIds = Array.from({ length: 6 }, () => new mongoose.Types.ObjectId());
    const asgIds = Array.from({ length: 6 }, () => new mongoose.Types.ObjectId());
    asgIds.forEach((id) => b1AsgIds.push(id));

    // Also 1 assignment in previous period (2001-04-01..2001-04-30) on L1 with 1000 collected
    const prevAsgId = new mongoose.Types.ObjectId();
    b1AsgIds.push(prevAsgId);

    await b1Models.AdminTaskAssignment.collection.insertMany([
      { _id: asgIds[0], loanRef: loans[0]._id, memberId: loans[0].memberId, staffId: staffIds[0], staffName: 'Alpha Agent', employeeId: 'EMP01', status: 'Completed', createdAt: new Date('2001-05-02T10:00:00.000Z'), updatedAt: new Date('2001-05-02T10:00:00.000Z') },
      { _id: asgIds[1], loanRef: loans[1]._id, memberId: loans[1].memberId, staffId: staffIds[1], staffName: 'Beta Agent', employeeId: 'EMP02', status: 'Completed', createdAt: new Date('2001-05-04T10:00:00.000Z'), updatedAt: new Date('2001-05-04T10:00:00.000Z') },
      { _id: asgIds[2], loanRef: loans[2]._id, memberId: loans[2].memberId, staffId: staffIds[2], staffName: 'Gamma Agent', employeeId: 'EMP03', status: 'Completed', createdAt: new Date('2001-05-05T10:00:00.000Z'), updatedAt: new Date('2001-05-05T10:00:00.000Z') },
      { _id: asgIds[3], loanRef: loans[3]._id, memberId: loans[3].memberId, staffId: staffIds[3], staffName: 'Delta Agent', employeeId: 'EMP04', status: 'Completed', createdAt: new Date('2001-05-06T10:00:00.000Z'), updatedAt: new Date('2001-05-06T10:00:00.000Z') },
      { _id: asgIds[4], loanRef: loans[4]._id, memberId: loans[4].memberId, staffId: staffIds[4], staffName: 'Epsilon Agent', employeeId: 'EMP05', status: 'Completed', createdAt: new Date('2001-05-07T10:00:00.000Z'), updatedAt: new Date('2001-05-07T10:00:00.000Z') },
      { _id: asgIds[5], loanRef: loans[5]._id, memberId: loans[5].memberId, staffId: staffIds[5], staffName: 'Zeta Agent', employeeId: 'EMP06', status: 'Assigned', createdAt: new Date('2001-05-08T10:00:00.000Z'), updatedAt: new Date('2001-05-08T10:00:00.000Z') },
      { _id: prevAsgId, loanRef: loans[0]._id, memberId: loans[0].memberId, staffId: staffIds[0], staffName: 'Alpha Agent', employeeId: 'EMP01', status: 'Completed', createdAt: new Date('2001-04-10T10:00:00.000Z'), updatedAt: new Date('2001-04-10T10:00:00.000Z') },
    ]);

    const sIds = Array.from({ length: 6 }, (_, i) => `V2-S-${i}-${ts}`);
    sIds.forEach((id) => b1SessIds.push(id));

    await b1Models.RecoverySession.collection.insertMany([
      {
        sessionId: sIds[0],
        agentId: staffIds[0],
        staffId: staffIds[0],
        adminAssignmentId: asgIds[0],
        adminLoanRef: loans[0]._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-05-02T11:00:00.000Z'),
        endTime: new Date('2001-05-02T11:30:00.000Z'),
        voicePath: 'secret/v2.m4a',
        nlpSummary: 'secret nlp v2',
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 1200,
          promisedAmount: 500,
          promisedPaymentDate: todayIst,
        },
        createdAt: new Date('2001-05-02T11:00:00.000Z'),
        updatedAt: new Date('2001-05-02T11:30:00.000Z'),
      },
      {
        sessionId: sIds[1],
        agentId: staffIds[1],
        staffId: staffIds[1],
        adminAssignmentId: asgIds[1],
        adminLoanRef: loans[1]._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-05-04T11:00:00.000Z'),
        endTime: new Date('2001-05-04T11:30:00.000Z'),
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 800,
          promisedAmount: 700,
          promisedPaymentDate: futureNextMonthIst,
        },
        createdAt: new Date('2001-05-04T11:00:00.000Z'),
        updatedAt: new Date('2001-05-04T11:30:00.000Z'),
      },
      {
        sessionId: sIds[2],
        agentId: staffIds[2],
        staffId: staffIds[2],
        adminAssignmentId: asgIds[2],
        adminLoanRef: loans[2]._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-05-05T11:00:00.000Z'),
        endTime: new Date('2001-05-05T11:30:00.000Z'),
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          amountPaid: 0,
          followUpDate: '2001-05-05',
          promisedAmount: 999,
          promisedPaymentDate: expiredIst,
        },
        createdAt: new Date('2001-05-05T11:00:00.000Z'),
        updatedAt: new Date('2001-05-05T11:30:00.000Z'),
      },
      {
        sessionId: sIds[3],
        agentId: staffIds[3],
        staffId: staffIds[3],
        adminAssignmentId: asgIds[3],
        adminLoanRef: loans[3]._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-05-06T11:00:00.000Z'),
        endTime: new Date('2001-05-06T11:30:00.000Z'),
        recoveryForm: {
          amountCollected: 300,
          promisedAmount: 400, // no promisedPaymentDate -> ignored
        },
        createdAt: new Date('2001-05-06T11:00:00.000Z'),
        updatedAt: new Date('2001-05-06T11:30:00.000Z'),
      },
      {
        sessionId: sIds[4],
        agentId: staffIds[4],
        staffId: staffIds[4],
        adminAssignmentId: asgIds[4],
        adminLoanRef: loans[4]._id,
        status: 'COMPLETED',
        customerMet: false,
        startTime: new Date('2001-05-07T11:00:00.000Z'),
        endTime: new Date('2001-05-07T11:30:00.000Z'),
        createdAt: new Date('2001-05-07T11:00:00.000Z'),
        updatedAt: new Date('2001-05-07T11:30:00.000Z'),
      },
      {
        sessionId: sIds[5],
        agentId: staffIds[0],
        staffId: staffIds[0],
        adminAssignmentId: prevAsgId,
        adminLoanRef: loans[0]._id,
        status: 'COMPLETED',
        customerMet: true,
        startTime: new Date('2001-04-10T11:00:00.000Z'),
        endTime: new Date('2001-04-10T11:30:00.000Z'),
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 1000,
        },
        createdAt: new Date('2001-04-10T11:00:00.000Z'),
        updatedAt: new Date('2001-04-10T11:30:00.000Z'),
      },
    ]);

    // Branch 2 distinct data in 2001-05
    const b2Loan = await b2Models.AdminCustomerLoan.create({
      name: `V2B2Secret ${ts}`,
      memberId: `V2-B2-${ts}`,
      mobileNo: '8000011111',
      pendingEMI: 2000,
      approxPendingFine: 500,
    });
    b2LoanIds.push(b2Loan._id);

    const b2Asg = new mongoose.Types.ObjectId();
    b2AsgIds.push(b2Asg);
    await b2Models.AdminTaskAssignment.collection.insertOne({
      _id: b2Asg,
      loanRef: b2Loan._id,
      memberId: b2Loan.memberId,
      staffId: agent2._id,
      staffName: 'Branch2 Only Agent',
      employeeId: 'B2EMP1',
      status: 'Completed',
      createdAt: new Date('2001-05-12T10:00:00.000Z'),
      updatedAt: new Date('2001-05-12T10:00:00.000Z'),
    });

    const b2Sess = `V2-B2-S-${ts}`;
    b2SessIds.push(b2Sess);
    await b2Models.RecoverySession.collection.insertOne({
      sessionId: b2Sess,
      agentId: agent2._id,
      staffId: agent2._id,
      adminAssignmentId: b2Asg,
      adminLoanRef: b2Loan._id,
      status: 'COMPLETED',
      customerMet: true,
      startTime: new Date('2001-05-12T11:00:00.000Z'),
      endTime: new Date('2001-05-12T11:30:00.000Z'),
      recoveryForm: {
        paymentStatus: 'FULLY_PAID',
        amountPaid: 2500,
      },
      createdAt: new Date('2001-05-12T11:00:00.000Z'),
      updatedAt: new Date('2001-05-12T11:30:00.000Z'),
    });
  });

  after(async () => {
    const b1Models = getModels('Branch 1');
    const b2Models = getModels('Branch 2');
    await Promise.all([
      b1Models.RecoverySession.deleteMany({ sessionId: { $in: b1SessIds } }),
      b1Models.AdminTaskAssignment.deleteMany({ _id: { $in: b1AsgIds } }),
      b1Models.AdminCustomerLoan.deleteMany({ _id: { $in: b1LoanIds } }),
      b2Models.RecoverySession.deleteMany({ sessionId: { $in: b2SessIds } }),
      b2Models.AdminTaskAssignment.deleteMany({ _id: { $in: b2AsgIds } }),
      b2Models.AdminCustomerLoan.deleteMany({ _id: { $in: b2LoanIds } }),
    ]);
    await closeBranchDbs();
  });

  it('computes all v2 report blocks accurately for Branch 1 and enforces privacy', async () => {
    const res = await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2001-05-01&to=2001-05-31&branch=Branch%202')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    const b = res.body;
    assert.equal(b.success, true);
    assert.deepEqual(b.summary, {
      customersAssigned: 6,
      customersVisited: 4,
      customersNotVisited: 2,
      amountCollected: 2300,
    });
    assert.deepEqual(b.collection, {
      amountCollected: 2300,
      totalDue: 6000,
      pendingAmount: 3700,
      collectionRate: 38.3,
      metVisits: 4,
      avgPerVisit: 575,
    });
    assert.equal(b.followUpsBooked, 1);

    assert.deepEqual(b.previous, {
      from: '2001-03-31',
      to: '2001-04-30',
      customersAssigned: 1,
      customersVisited: 1,
      customersNotVisited: 0,
      amountCollected: 1000,
      followUpsBooked: 0,
    });
    assert.deepEqual(b.changes, {
      customersAssigned: 5,
      customersVisited: 3,
      customersNotVisited: 2,
      followUpsBooked: 1,
      amountCollectedPercent: 130,
    });

    assert.deepEqual(b.outcomes, {
      fullyPaid: 1,
      partiallyPaid: 1,
      moneyNotPaid: 1,
      olderForm: 1,
      notMet: 1,
      notVisitedYet: 1,
    });
    assert.equal(
      b.outcomes.fullyPaid + b.outcomes.partiallyPaid + b.outcomes.moneyNotPaid + b.outcomes.olderForm,
      b.summary.customersVisited
    );

    assert.equal(b.trend.granularity, 'day');
    assert.equal(b.trend.points.length, 31);
    assert.equal(b.trend.total, 2300);
    assert.deepEqual(b.trend.bestPoint, { date: '2001-05-02', amount: 1200 });

    assert.equal(b.agents.length, 5);
    assert.equal(b.agents[0].name, 'Alpha Agent');
    assert.equal(b.agents[0].amountCollected, 1200);
    assert.equal(b.agents[0].visitRate, 100);
    assert.deepEqual(Object.keys(b.agents[0]).sort(), [
      'amountCollected',
      'assigned',
      'employeeId',
      'name',
      'visitRate',
      'visited',
    ]);

    assert.deepEqual(b.promised, {
      totalAmount: 1200,
      totalCustomers: 2,
      thisWeekAmount: 500,
      thisWeekCustomers: 1,
    });

    const raw = JSON.stringify(b);
    assert.equal(raw.includes('V2Secret'), false);
    assert.equal(raw.includes('900001111'), false);
    assert.equal(raw.includes('V2Addr'), false);
    assert.equal(raw.includes('voicePath'), false);
    assert.equal(raw.includes('nlpSummary'), false);
    assert.equal(raw.includes('Branch2 Only Agent'), false);
  });

  it('isolates Branch 2 and handles zero-previous / zero-due edge cases', async () => {
    const resB2 = await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2001-05-01&to=2001-05-31&branch=Branch%201')
      .set('Authorization', `Bearer ${b2AdminToken}`)
      .expect(200);

    assert.equal(resB2.body.collection.totalDue, 2500);
    assert.equal(resB2.body.collection.amountCollected, 2500);
    assert.equal(resB2.body.collection.collectionRate, 100);
    assert.equal(resB2.body.agents.length, 1);
    assert.equal(resB2.body.agents[0].name, 'Branch2 Only Agent');
    assert.equal(resB2.body.changes.amountCollectedPercent, null);

    const resZero = await request(app)
      .get('/api/v1/admin/reports?range=custom&from=2000-02-01&to=2000-02-29')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    assert.equal(resZero.body.collection.collectionRate, 0);
    assert.equal(resZero.body.collection.avgPerVisit, 0);
    assert.equal(resZero.body.trend.bestPoint, null);
    assert.equal(resZero.body.changes.amountCollectedPercent, null);
  });

  it('generates report PDF link and streams valid branch-isolated PDF', async () => {
    await request(app)
      .get('/api/v1/admin/reports/pdf-link?range=custom&from=2001-05-01&to=2001-05-31')
      .set('Authorization', `Bearer ${b1StaffToken}`)
      .expect(403);

    await request(app)
      .get('/api/v1/admin/reports/pdf-link?range=custom&from=2001-05-01&to=2001-05-31')
      .expect(401);

    const linkRes = await request(app)
      .get('/api/v1/admin/reports/pdf-link?range=custom&from=2001-05-01&to=2001-05-31&branch=Branch%202')
      .set('Authorization', `Bearer ${b1AdminToken}`)
      .expect(200);

    assert.equal(linkRes.body.success, true);
    assert.ok(linkRes.body.url.includes('/api/v1/reports/download?token='));
    const token = new URL(linkRes.body.url).searchParams.get('token');

    const pdfRes = await request(app)
      .get(`/api/v1/reports/download?token=${encodeURIComponent(token)}&branch=Branch%202`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    assert.match(pdfRes.headers['content-type'], /application\/pdf/);
    assert.equal(
      pdfRes.headers['content-disposition'],
      'attachment; filename="EasyFin_Report_2001-05-01_2001-05-31.pdf"'
    );
    assert.equal(pdfRes.body.slice(0, 4).toString('utf8'), '%PDF');

    // Tampered token -> 401
    await request(app)
      .get(`/api/v1/reports/download?token=${encodeURIComponent(token + 'x')}`)
      .expect(401);

    // Wrong purpose token -> 401
    const wrongPurpose = jwt.sign(
      { purpose: 'form-download', branch: 'Branch 1', admin: true, range: 'today' },
      process.env.JWT_SECRET,
      { expiresIn: '5m' }
    );
    await request(app)
      .get(`/api/v1/reports/download?token=${encodeURIComponent(wrongPurpose)}`)
      .expect(401);

    // Expired token -> 401
    const expiredToken = jwt.sign(
      { purpose: 'report-download', branch: 'Branch 1', admin: true, range: 'today' },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    );
    await request(app)
      .get(`/api/v1/reports/download?token=${encodeURIComponent(expiredToken)}`)
      .expect(401);
  });
});
