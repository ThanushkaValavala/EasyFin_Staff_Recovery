const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { listAllAssignHistory } = require('../src/controllers/adminAssignTasksController');

function makeChain(result) {
  return {
    sort() { return this; },
    select() { return this; },
    lean: async () => result,
  };
}

function makeRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('Admin Assignment History categorization & partial payment accuracy', () => {
  it('categorizes ongoing, completed (fully paid only), follow-up, and not-yet-recovered accurately', async () => {
    const loans = [
      { _id: 'loan1', name: 'Priya Sharma', memberId: 'LF20260045', location: 'Koramangala' },
      { _id: 'loan2', name: 'Vikram Singh', memberId: 'LF20260012', location: 'Indiranagar' },
      { _id: 'loan3', name: 'Ananya Rao', memberId: 'LF20260078', location: 'Jayanagar' },
      { _id: 'loan4', name: 'Suresh Nair', memberId: 'LF20260099', location: 'Whitefield' },
      { _id: 'loan5', name: 'Kiran Verma', memberId: 'LF20260101', location: 'HSR Layout' },
      { _id: 'loan6', name: 'Meena Iyer', memberId: 'LF20260102', location: 'BTM Layout' },
      { _id: 'loan7', name: 'Deepak Joshi', memberId: 'LF20260103', location: 'Marathahalli' },
    ];

    const assignments = [
      {
        _id: 'asg1',
        loanRef: 'loan1',
        memberId: 'LF20260045',
        staffId: 'staff1',
        staffName: 'Rahul Kumar',
        employeeId: 'E1023',
        staffPhone: '9876543210',
        status: 'In Progress',
        createdAt: '2026-12-15T06:00:00.000Z',
      },
      {
        _id: 'asg2',
        loanRef: 'loan2',
        memberId: 'LF20260012',
        staffId: 'staff2',
        staffName: 'Meera Sharma',
        employeeId: 'E1024',
        staffPhone: '9998887776',
        status: 'Completed',
        createdAt: '2026-12-10T06:00:00.000Z',
        completedAt: '2026-12-12T10:00:00.000Z',
      },
      {
        _id: 'asg3',
        loanRef: 'loan3',
        memberId: 'LF20260078',
        staffId: 'staff1',
        staffName: 'Rahul Kumar',
        employeeId: 'E1023',
        status: 'Completed',
        createdAt: '2026-12-11T06:00:00.000Z',
      },
      {
        _id: 'asg4',
        loanRef: 'loan4',
        memberId: 'LF20260099',
        staffId: 'staff2',
        staffName: 'Meera Sharma',
        employeeId: 'E1024',
        status: 'Completed',
        createdAt: '2026-12-11T06:00:00.000Z',
      },
      {
        _id: 'asg5',
        loanRef: 'loan5',
        memberId: 'LF20260101',
        staffId: 'staff1',
        staffName: 'Rahul Kumar',
        employeeId: 'E1023',
        status: 'Completed',
        createdAt: '2026-12-11T06:00:00.000Z',
      },
      {
        _id: 'asg6',
        loanRef: 'loan6',
        memberId: 'LF20260102',
        staffId: 'staff2',
        staffName: 'Meera Sharma',
        employeeId: 'E1024',
        status: 'Assigned',
        createdAt: '2026-12-14T06:00:00.000Z',
      },
    ];

    const sessions = [
      {
        adminAssignmentId: 'asg2',
        status: 'COMPLETED',
        customerMet: true,
        endTime: '2026-12-12T10:00:00.000Z',
        recoveryForm: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: 12000,
        },
      },
      {
        adminAssignmentId: 'asg3',
        status: 'COMPLETED',
        customerMet: true,
        endTime: '2026-12-12T11:00:00.000Z',
        recoveryForm: {
          paymentStatus: 'PARTIALLY_PAID',
          amountPaid: 3500,
          promisedAmount: 8500,
          promisedPaymentDate: '2026-12-20',
        },
      },
      {
        adminAssignmentId: 'asg4',
        status: 'COMPLETED',
        customerMet: true,
        endTime: '2026-12-12T12:00:00.000Z',
        recoveryForm: {
          paymentStatus: 'NOT_PAID',
          amountPaid: 0,
          followUpMentioned: true,
          followUpDate: '2026-12-22',
        },
      },
      {
        adminAssignmentId: 'asg5',
        status: 'COMPLETED',
        customerMet: false,
        endTime: '2026-12-12T13:00:00.000Z',
        nextFollowUpDate: '2026-12-25',
      },
    ];

    const req = {
      branch: 'Branch 1',
      models: {
        AdminCustomerLoan: { find: () => makeChain(loans) },
        AdminTaskAssignment: { find: () => makeChain(assignments) },
        RecoverySession: { find: () => makeChain(sessions) },
        Staff: { find: () => makeChain([]) },
      },
    };
    const res = makeRes();

    await listAllAssignHistory(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.branch, 'Branch 1');

    const byId = new Map(res.body.assignments.map((a) => [a._id, a]));

    // 1. Ongoing
    const a1 = byId.get('asg1');
    assert.equal(a1.category, 'ongoing');
    assert.equal(a1.staffPhone, undefined);
    assert.equal(a1.employeeId, 'E1023');

    // 2. Completed (FULLY_PAID only)
    const a2 = byId.get('asg2');
    assert.equal(a2.category, 'completed');
    assert.equal(a2.paymentStatus, 'FULLY_PAID');
    assert.equal(a2.amountPaid, 12000);

    // 3. Follow-up: PARTIALLY_PAID (must not confuse amountPaid with promisedAmount)
    const a3 = byId.get('asg3');
    assert.equal(a3.category, 'follow_up');
    assert.equal(a3.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(a3.amountPaid, 3500);
    assert.equal(a3.promisedAmount, 8500);
    assert.equal(a3.followUpDate, '2026-12-20');

    // 4. Follow-up: NOT_PAID
    const a4 = byId.get('asg4');
    assert.equal(a4.category, 'follow_up');
    assert.equal(a4.paymentStatus, 'NOT_PAID');
    assert.equal(a4.amountPaid, 0);
    assert.equal(a4.followUpDate, '2026-12-22');

    // 5. Follow-up: Not Met
    const a5 = byId.get('asg5');
    assert.equal(a5.category, 'follow_up');
    assert.equal(a5.outcome, 'Not Met');
    assert.equal(a5.followUpDate, '2026-12-25');

    // 6. Assigned with no recovery attempt -> Not Yet Recovered
    const a6 = byId.get('asg6');
    assert.equal(a6.category, 'not_yet_recovered');
    assert.equal(a6.staffName, 'Meera Sharma');
    assert.equal(a6.employeeId, 'E1024');

    // 7. Unassigned loan -> Not Yet Recovered in unassignedCustomers
    assert.equal(res.body.unassignedCustomers.length, 1);
    assert.equal(res.body.unassignedCustomers[0].memberId, 'LF20260103');
    assert.equal(res.body.unassignedCustomers[0].category, 'not_yet_recovered');
    assert.equal(res.body.unassignedCustomers[0].staffName, '');
  });

  it('does not classify an assignment with an ACTIVE recovery session as Not Yet Recovered', async () => {
    const loans = [
      { _id: 'loan1', name: 'Priya Sharma', memberId: 'LF20260045', location: 'Koramangala' },
    ];
    const assignments = [
      {
        _id: 'asg1',
        loanRef: 'loan1',
        memberId: 'LF20260045',
        staffId: 'staff1',
        staffName: 'Rahul Kumar',
        employeeId: 'E1023',
        status: 'Assigned',
        createdAt: '2026-12-15T06:00:00.000Z',
      },
    ];
    const sessions = [
      {
        adminAssignmentId: 'asg1',
        status: 'ACTIVE',
      },
    ];

    const req = {
      branch: 'Branch 1',
      models: {
        AdminCustomerLoan: { find: () => makeChain(loans) },
        AdminTaskAssignment: { find: () => makeChain(assignments) },
        RecoverySession: { find: () => makeChain(sessions) },
        Staff: { find: () => makeChain([]) },
      },
    };
    const res = makeRes();

    await listAllAssignHistory(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.assignments[0].category, 'ongoing');
  });
});
