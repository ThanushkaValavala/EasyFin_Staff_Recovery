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

describe('Admin Recovery Tasks API', { timeout: 30000 }, () => {
  let branch1AdminToken = '';
  let branch2AdminToken = '';
  let staffToken = '';
  let branch1SampleId = '';
  let branch2SampleId = '';
  let dbsReady = false;

  before(async () => {
    await connectBranchDbs();
    dbsReady = isBranchDbConnected('Branch 1') && isBranchDbConnected('Branch 2');

    const secret = process.env.JWT_SECRET;
    if (!dbsReady || !secret) {
      throw new Error('Branch DBs and JWT_SECRET must be available to run admin recovery tasks tests.');
    }

    const b1Admin = await getModels('Branch 1').Admin.findOne({ isActive: true }).lean();
    const b2Admin = await getModels('Branch 2').Admin.findOne({ isActive: true }).lean();

    assert.ok(b1Admin, 'Active Branch 1 admin must exist in Branch 1 DB');
    assert.ok(b2Admin, 'Active Branch 2 admin must exist in Branch 2 DB');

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
      { id: 'staff_test_001', role: 'staff', branch: 'Branch 1' },
      secret,
      { expiresIn: '1h' }
    );
  });

  after(async () => {
    await closeBranchDbs();
  });

  it('Existing admin login validation & /admin/me still work', async () => {
    const badBranchRes = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ branch: 'Invalid Branch', phone: '9999999999', password: 'test' });
    assert.equal(badBranchRes.status, 400);
    assert.equal(badBranchRes.body.success, false);

    const meRes = await request(app)
      .get('/api/v1/admin/me')
      .set('Authorization', `Bearer ${branch1AdminToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.success, true);
    assert.equal(meRes.body.admin.branch, 'Branch 1');
  });

  it('Branch 1 admin token returns 15 records, all with memberId starting B1-', async () => {
    const res = await request(app)
      .get('/api/v1/admin/recovery-tasks')
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.count, 15);
    assert.ok(Array.isArray(res.body.tasks));
    assert.equal(res.body.tasks.length, 15);

    const memberIds = res.body.tasks.map((t) => t.memberId);
    const sorted = [...memberIds].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(memberIds, sorted);

    for (const task of res.body.tasks) {
      assert.ok(task._id);
      assert.ok(task.name);
      assert.ok(task.memberId.startsWith('B1-'), `Expected B1- prefix, got ${task.memberId}`);
      assert.deepEqual(Object.keys(task).sort(), ['_id', 'memberId', 'name']);
    }

    branch1SampleId = res.body.tasks[0]._id;
  });

  it('Branch 2 admin token returns 15 records, all with memberId starting B2-', async () => {
    const res = await request(app)
      .get('/api/v1/admin/recovery-tasks')
      .set('Authorization', `Bearer ${branch2AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.count, 15);
    assert.ok(Array.isArray(res.body.tasks));
    assert.equal(res.body.tasks.length, 15);

    for (const task of res.body.tasks) {
      assert.ok(task._id);
      assert.ok(task.name);
      assert.ok(task.memberId.startsWith('B2-'), `Expected B2- prefix, got ${task.memberId}`);
      assert.deepEqual(Object.keys(task).sort(), ['_id', 'memberId', 'name']);
    }

    branch2SampleId = res.body.tasks[0]._id;
  });

  it('Branch 1 admin can read a Branch 1 record by _id and gets branch from token', async () => {
    assert.ok(branch1SampleId, 'Branch 1 sample ID should be populated');
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${branch1SampleId}`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.branch, 'Branch 1');
    assert.ok(res.body.task);
    assert.equal(res.body.task._id, branch1SampleId);
    assert.equal(res.body.task.branch, 'Branch 1');
    assert.ok(res.body.task.memberId.startsWith('B1-'));
  });

  it('Branch 1 admin cannot read a Branch 2 record by _id (404)', async () => {
    assert.ok(branch2SampleId, 'Branch 2 sample ID should be populated');
    const res = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${branch2SampleId}`)
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
    assert.ok(res.body.message);
    assert.ok(!res.body.task);
  });

  it('Staff token gets 401/403 on both routes', async () => {
    const listRes = await request(app)
      .get('/api/v1/admin/recovery-tasks')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.ok(listRes.status === 401 || listRes.status === 403);

    const detailRes = await request(app)
      .get(`/api/v1/admin/recovery-tasks/${branch1SampleId}`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.ok(detailRes.status === 401 || detailRes.status === 403);
  });

  it('No token gets 401 on both routes', async () => {
    const listRes = await request(app).get('/api/v1/admin/recovery-tasks');
    assert.equal(listRes.status, 401);

    const detailRes = await request(app).get(`/api/v1/admin/recovery-tasks/${branch1SampleId}`);
    assert.equal(detailRes.status, 401);
  });

  it('Invalid :id gets 400', async () => {
    const res = await request(app)
      .get('/api/v1/admin/recovery-tasks/not-a-valid-object-id')
      .set('Authorization', `Bearer ${branch1AdminToken}`);

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });
});
