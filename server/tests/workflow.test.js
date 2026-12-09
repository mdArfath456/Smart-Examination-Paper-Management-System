import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = process.env.MONGO_URI_TEST || 'mongodb://127.0.0.1:27017/exam_test';
process.env.JWT_ACCESS_SECRET = 'workflow-test-access-secret';
process.env.JWT_REFRESH_SECRET = 'workflow-test-refresh-secret';
const { createApp } = await import('../src/app.js');
const { seedUsers, seedDemo } = await import('../src/seed.js');
const { Paper, Barcode, StatusHistory } = await import('../src/models/index.js');

let server, base, demo;
const PW = 'ChangeMe@123';

class Client {
  constructor() { this.cookies = {}; }
  async call(method, path, body) {
    const headers = { 'X-Requested-With': 'XMLHttpRequest', cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + '/api/v1' + path, { method, headers, body: body && JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const [k, v] = kv.split('='); this.cookies[k] = v; }
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  }
  get(p) { return this.call('GET', p); }
  post(p, b = {}) { return this.call('POST', p, b); }
  put(p, b) { return this.call('PUT', p, b); }
  patch(p, b) { return this.call('PATCH', p, b); }
}
async function login(email) { const c = new Client(); const r = await c.post('/auth/login', { email, password: PW }); assert.equal(r.status, 200, `login ${email}`); return c; }

before(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  await seedUsers(PW);
  demo = await seedDemo(5); // 5 students x 3 subjects = 15 papers
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('auth + RBAC are enforced on the server', async () => {
  const anon = new Client();
  assert.equal((await anon.get('/papers')).status, 401);
  const noHeader = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403); // CSRF header required
  assert.equal((await anon.post('/auth/login', { email: 'admin@exam.local', password: 'wrong' })).status, 401);
  const op = await login('operator@exam.local');
  assert.equal((await op.post('/examinations', { name: 'X exam', academicPeriod: '2026' })).status, 403);
  assert.equal((await op.get('/students')).status, 403);
  assert.equal((await op.get('/audit-logs')).status, 403);
});

let admin, op, ex1, ex2, ctl, auditor, codes = {}, paperIds = [];

test('barcode generation is unique, idempotent and audited', async () => {
  admin = await login('admin@exam.local'); op = await login('operator@exam.local');
  ex1 = await login('examiner1@exam.local'); ex2 = await login('examiner2@exam.local');
  ctl = await login('controller@exam.local'); auditor = await login('auditor@exam.local');
  const g = await admin.post('/barcodes/generate', { examId: String(demo.exam._id) });
  assert.equal(g.status, 201); assert.equal(g.body.count, 15);
  const again = await admin.post('/barcodes/generate', { examId: String(demo.exam._id) });
  assert.equal(again.body.count, 0);
  const bcs = await Barcode.find().populate('paper');
  assert.equal(new Set(bcs.map((b) => b.publicId)).size, 15);
  assert.ok(bcs.every((b) => /^[A-HJ-NP-Z2-9]{20}$/.test(b.publicId)));
  for (const b of bcs) codes[b.paper.paperNo] = b.publicId;
  paperIds = (await Paper.find().sort('paperNo')).map((p) => String(p._id));
  const pdf = await fetch(`${base}/api/v1/barcodes/batches/${g.body.batchId}/labels.pdf`, { headers: { cookie: Object.entries(admin.cookies).map(([k, v]) => `${k}=${v}`).join('; ') } });
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
});

const scan = (c, code, stage, extra = {}) => c.post('/scans', { code, examId: String(demo.exam._id), stage, ...extra });

test('scan validation: invalid, mismatch, role, valid collection', async () => {
  assert.equal((await scan(op, 'ZZZZZZZZZZZZZZZZZZZZ', 'COLLECTION')).body.result, 'INVALID');
  assert.equal((await scan(op, 'short', 'COLLECTION')).body.result, 'INVALID');
  const other = '507f1f77bcf86cd799439011';
  const wrongExam = await op.post('/scans', { code: codes[1], examId: other, stage: 'COLLECTION' });
  assert.equal(wrongExam.body.result, 'MISMATCH');
  const wrongSubject = await op.post('/scans', { code: codes[1], examId: String(demo.exam._id), subjectId: other, stage: 'COLLECTION' });
  assert.equal(wrongSubject.body.result, 'MISMATCH');
  assert.equal((await scan(ex1, codes[1], 'COLLECTION')).status, 403); // examiner cannot collect
  const ok = await scan(op, codes[1], 'COLLECTION');
  assert.equal(ok.body.result, 'VALID'); assert.equal(ok.body.paper.states.collectionStatus, 'COLLECTED');
});

test('duplicate / concurrent scans produce exactly one transition', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, () => scan(op, codes[2], 'COLLECTION')));
  const tally = results.reduce((a, r) => ({ ...a, [r.body.result]: (a[r.body.result] || 0) + 1 }), {});
  assert.equal(tally.VALID, 1, JSON.stringify(tally));
  const hist = await StatusHistory.countDocuments({ paper: paperIds[1], field: 'collectionStatus', action: 'COLLECT' });
  assert.equal(hist, 1);
  await new Promise((r) => setTimeout(r, 3100)); // outside the double-fire window
  assert.equal((await scan(op, codes[2], 'COLLECTION')).body.result, 'ALREADY_PROCESSED');
});

test('idempotency key replays the first outcome', async () => {
  const key = 'idem-key-123456';
  const a = await scan(op, codes[3], 'COLLECTION', { idempotencyKey: key });
  const b = await scan(op, codes[3], 'COLLECTION', { idempotencyKey: key });
  assert.equal(a.body.result, 'VALID'); assert.equal(b.body.result, 'VALID'); assert.equal(b.body.replayed, true);
});

test('assignment requires collection; batch-wise assignment; reassignment', async () => {
  const exam = String(demo.exam._id);
  assert.equal((await ex1.get('/papers')).body.total, 0);
  const e1 = (await admin.get('/users?role=EXAMINER')).body.items.find((u) => u.email === 'examiner1@exam.local');
  const e2 = (await admin.get('/users?role=EXAMINER')).body.items.find((u) => u.email === 'examiner2@exam.local');
  // uncollected paper cannot be assigned
  const bad = await admin.post('/assignments', { examId: exam, examinerId: e1.id, paperIds: [paperIds[10]] });
  assert.equal(bad.body.assigned, 0); assert.equal(bad.body.skipped, 1);
  const good = await admin.post('/assignments', { examId: exam, examinerId: e1.id, limit: 10 });
  assert.equal(good.body.assigned, 3); // only 3 collected so far
  assert.equal((await ex1.get('/papers')).body.total, 3);
  assert.equal((await ex2.get('/papers')).body.total, 0);
  assert.equal((await ex2.get(`/papers/${paperIds[0]}`)).status, 403); // object-level rule
  const re = await admin.post('/assignments/reassign', { paperIds: [paperIds[2]], examinerId: e2.id, reason: 'Workload balancing' });
  assert.equal(re.body.reassigned, 1);
  assert.equal((await ex1.get('/papers')).body.total, 2); assert.equal((await ex2.get('/papers')).body.total, 1);
});

test('full lifecycle: receipt → correction → marks → approval, with guards', async () => {
  const exam = String(demo.exam._id); const pid = paperIds[0];
  // wrong examiner scanning someone else's paper
  assert.equal((await scan(ex2, codes[1], 'RECEIPT')).body.result, 'MISMATCH');
  // cannot start correction before receipt, cannot enter marks before completion
  assert.equal((await ex1.post(`/corrections/${pid}/start`)).status, 409);
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 50 })).status, 409);
  assert.equal((await scan(ex1, codes[1], 'RECEIPT')).body.result, 'VALID');
  await new Promise((r) => setTimeout(r, 3100));
  assert.equal((await scan(ex1, codes[1], 'RECEIPT')).body.result, 'ALREADY_PROCESSED');
  assert.equal((await ex1.post(`/corrections/${pid}/start`)).status, 200);
  assert.equal((await ex1.post(`/corrections/${pid}/start`)).status, 409); // no double start
  assert.equal((await ex2.post(`/corrections/${pid}/complete`)).status, 409); // not theirs
  assert.equal((await ex1.post(`/corrections/${pid}/complete`)).status, 200);
  // completion alone is not "fully processed"
  const mid = (await ctl.get(`/papers/${pid}`)).body.paper;
  assert.equal(mid.states.correction, 'COMPLETED'); assert.equal(mid.states.marks, 'NOT_ENTERED'); assert.match(mid.nextAction, /marks/i);
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 101 })).status, 400);
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 72.555 })).status, 400);
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 72.5 })).status, 200);
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 73 })).status, 200); // draft can be edited
  assert.equal((await ex1.post(`/marks/${pid}/submit`)).status, 200);
  assert.equal((await ex1.post(`/marks/${pid}/submit`)).status, 409);               // no double submit
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 10 })).status, 409);  // locked after submit
  // operator cannot see marks; controller can
  const opView = (await op.get(`/papers/${pid}`)).body; assert.equal(opView.marks, undefined);
  const ctView = (await ctl.get(`/papers/${pid}`)).body; assert.equal(ctView.marks[0].marks, 73); assert.equal(ctView.marks[0].version, 1);
  // approval guards
  assert.equal((await op.post(`/approvals/${pid}`, { decision: 'APPROVED' })).status, 403);
  assert.equal((await ctl.post(`/approvals/${pid}`, { decision: 'RETURNED_FOR_REVIEW' })).status, 400); // comment required
  const ret = await ctl.post(`/approvals/${pid}`, { decision: 'RETURNED_FOR_REVIEW', comment: 'Q4 total looks wrong' });
  assert.equal(ret.status, 200);
  let p = (await ctl.get(`/papers/${pid}`)).body.paper;
  assert.deepEqual([p.states.approval, p.states.marks, p.states.correction], ['RETURNED_FOR_REVIEW', 'REOPENED', 'REOPENED']);
  // examiner resumes, fixes, resubmits (version 2)
  assert.equal((await ex1.post(`/corrections/${pid}/start`)).status, 200);
  assert.equal((await ex1.post(`/corrections/${pid}/complete`)).status, 200);
  assert.equal((await ex1.put(`/marks/${pid}/draft`, { marks: 68 })).status, 200);
  assert.equal((await ex1.post(`/marks/${pid}/submit`)).status, 200);
  p = (await ctl.get(`/papers/${pid}`)).body.paper;
  assert.deepEqual([p.states.marks, p.states.approval, p.marksVersion], ['RESUBMITTED', 'PENDING', 2]);
  const pending = (await ctl.get(`/approvals/pending?examId=${exam}`)).body;
  assert.equal(pending.items.find((i) => i.id === pid).marks, 68);
  assert.equal((await ctl.post(`/approvals/${pid}`, { decision: 'APPROVED' })).status, 200);
  assert.equal((await ctl.post(`/approvals/${pid}`, { decision: 'APPROVED' })).status, 409); // idempotent-safe
  assert.equal((await admin.post(`/marks/${pid}/reopen`, { reason: 'Please reopen it' })).status, 409); // approved is final in v1
  p = (await auditor.get(`/papers/${pid}`)).body;
  assert.equal(p.paper.states.approval, 'APPROVED'); assert.ok(p.history.length >= 10);
});

test('reprint replaces the barcode; revoked/replaced codes are INVALID', async () => {
  const exam = String(demo.exam._id);
  const r = await admin.post(`/barcodes/papers/${paperIds[5]}/reprint`, { reason: 'Label smudged in printing' });
  assert.equal(r.status, 201);
  assert.equal((await admin.post(`/barcodes/papers/${paperIds[5]}/reprint`, { reason: 'no' })).status, 400); // reason required
  const old = await scan(op, codes[6], 'VERIFY');
  assert.equal(old.body.result, 'INVALID'); assert.match(old.body.message, /replaced/);
  const fresh = (await Barcode.findOne({ paper: paperIds[5], status: 'ACTIVE' })).publicId;
  assert.notEqual(fresh, codes[6]);
  assert.equal((await scan(op, fresh, 'VERIFY')).body.result, 'VALID');
  assert.equal(await Barcode.countDocuments({ paper: paperIds[5], status: 'ACTIVE' }), 1);
});

test('separation of duties, reports reconcile, audit trail, CSV safety', async () => {
  const exam = String(demo.exam._id);
  const s = (await ctl.get(`/reports/summary?examId=${exam}`)).body;
  assert.equal(s.total, 15);
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  for (const d of ['collectionStatus', 'assignment', 'correction', 'marks', 'approval']) assert.equal(sum(s.counts[d]), 15, d);
  assert.equal(s.reconciliation.papersWithoutBarcode, 0);
  assert.equal(sum(s.bySubject.map((x) => x.total)), 15);
  const csv = await fetch(`${base}/api/v1/reports/papers.csv?examId=${exam}`, { headers: { cookie: Object.entries(ctl.cookies).map(([k, v]) => `${k}=${v}`).join('; ') } });
  assert.equal(csv.status, 200); assert.equal((await csv.text()).split('\r\n').length, 16);
  assert.equal((await op.get('/reports/papers.csv')).status, 403);
  const logs = (await auditor.get('/audit-logs?size=100')).body;
  assert.ok(logs.total > 20); assert.ok(logs.items.every((l) => l.createdAt));
  assert.equal((await auditor.post('/audit-logs', {})).status, 404); // no write path
  const fails = (await auditor.get('/audit-logs?result=FAILURE')).body; assert.ok(fails.total > 0);
});

test('CSV student import validates rows', async () => {
  const csv = 'rollNo,name,programme,email\nS1,Asha,B.Sc,asha@x.com\nS2,,B.Sc,\nS1,Dup,B.Sc,\nS3,Ravi,B.Sc,not-an-email\n';
  const fd = new FormData(); fd.append('file', new Blob([csv], { type: 'text/csv' }), 's.csv');
  const res = await fetch(base + '/api/v1/students/import', { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest', cookie: Object.entries(admin.cookies).map(([k, v]) => `${k}=${v}`).join('; ') }, body: fd });
  const j = await res.json();
  assert.equal(res.status, 200); assert.equal(j.created, 1); assert.equal(j.errors.length, 3);
});

test('remaining API endpoints cover auth, administration and paper workflow', async () => {
  const session = await login('superadmin@exam.local');
  assert.equal((await session.get('/auth/me')).status, 200);
  assert.equal((await session.post('/auth/refresh')).status, 200);
  assert.equal((await session.post('/auth/logout')).status, 200);
  assert.equal((await session.post('/auth/refresh')).status, 401);

  const sa = await login('superadmin@exam.local');
  const createdUser = await sa.post('/users', {
    name: 'API Test Operator', email: 'api-test-operator@exam.local',
    password: 'RouteTest123', roles: ['OPERATOR'],
  });
  assert.equal(createdUser.status, 201);
  const userId = createdUser.body.user.id;
  const updatedUser = await sa.patch(`/users/${userId}`, {
    name: 'Updated API Test Operator', active: false, password: 'ResetTest456',
  });
  assert.equal(updatedUser.status, 200);
  assert.equal(updatedUser.body.user.active, false);
  const saUser = (await sa.get('/auth/me')).body.user;
  assert.equal((await sa.patch(`/users/${saUser.id}`, { active: false })).status, 409);
  assert.equal((await sa.get('/users?role=OPERATOR')).status, 200);

  assert.equal((await admin.get('/examinations')).status, 200);
  const exam = await admin.post('/examinations', {
    name: 'API Endpoint Coverage Exam', academicPeriod: '2026-27', status: 'DRAFT',
  });
  assert.equal(exam.status, 201);
  const examId = String(exam.body.item._id);
  assert.equal((await admin.patch(`/examinations/${examId}`, { status: 'ACTIVE' })).status, 200);

  assert.equal((await admin.get('/subjects')).status, 200);
  const subject = await admin.post('/subjects', { code: 'API101', name: 'API Test Subject', maxMarks: 100 });
  assert.equal(subject.status, 201);
  const subjectId = String(subject.body.item._id);

  assert.equal((await admin.get('/students')).status, 200);
  const student = await admin.post('/students', { rollNo: 'API-TEST-1', name: 'API Test Student' });
  assert.equal(student.status, 201);
  const studentId = String(student.body.item._id);
  assert.equal((await admin.get('/students?q=API-TEST-1')).body.total, 1);
  assert.equal((await admin.get('/registrations')).status, 200);
  assert.equal((await admin.post('/registrations', { studentId, examId, subjectId })).body.created, true);
  assert.equal((await admin.post('/registrations', { studentId, examId, subjectId })).body.created, false);
  const bulk = await admin.post('/registrations/bulk', { examId, subjectIds: [subjectId], all: true });
  assert.equal(bulk.status, 200);
  assert.ok(bulk.body.considered >= 1);

  const generated = await admin.post('/barcodes/generate', { examId });
  assert.equal(generated.status, 201);
  assert.ok(generated.body.count >= 1);
  assert.equal((await admin.get('/barcodes/batches?examId=' + examId)).status, 200);
  const papers = await Paper.find({ exam: examId }).sort('paperNo');
  assert.ok(papers.length >= 2);
  const firstPaperId = String(papers[0]._id);
  const secondPaperId = String(papers[1]._id);
  const firstBarcode = await Barcode.findOne({ paper: firstPaperId, status: 'ACTIVE' });
  assert.ok(firstBarcode);
  const verified = await sa.post('/scans', { code: firstBarcode.publicId, examId, stage: 'VERIFY' });
  assert.equal(verified.body.result, 'VALID');

  assert.equal((await op.post('/scans/manual-collection', { paperId: firstPaperId, reason: 'Barcode scanner unavailable' })).status, 200);
  assert.equal((await op.get('/scans')).status, 200);
  assert.equal((await sa.get(`/assignments/stats?examId=${examId}`)).body.available, 1);
  const examiners = await sa.get('/users?role=EXAMINER');
  const examinerId = examiners.body.items.find((u) => u.email === 'examiner1@exam.local').id;
  assert.equal((await sa.post('/assignments', { examId, examinerId, paperIds: [firstPaperId] })).body.assigned, 1);
  assert.equal((await sa.get('/assignments/batches')).status, 200);
  assert.equal((await ex1.post(`/assignments/${firstPaperId}/receipt`)).status, 200);

  assert.equal((await ex1.post(`/corrections/${firstPaperId}/start`)).status, 200);
  assert.equal((await ex1.post(`/corrections/${firstPaperId}/complete`)).status, 200);
  assert.equal((await ex1.put(`/marks/${firstPaperId}/draft`, { marks: 72 })).status, 200);
  assert.equal((await ex1.post(`/marks/${firstPaperId}/submit`)).status, 200);
  assert.equal((await ctl.post(`/marks/${firstPaperId}/reopen`, { reason: 'Correction requested' })).status, 200);
  assert.equal((await ctl.post(`/corrections/${firstPaperId}/reopen`, { reason: 'Correction requested' })).status, 200);
  assert.equal((await ex1.post(`/corrections/${firstPaperId}/start`)).status, 200);
  assert.equal((await ex1.post(`/corrections/${firstPaperId}/complete`)).status, 200);
  assert.equal((await ex1.put(`/marks/${firstPaperId}/draft`, { marks: 74 })).status, 200);
  assert.equal((await ex1.post(`/marks/${firstPaperId}/submit`)).status, 200);
  assert.equal((await ctl.post(`/approvals/${firstPaperId}`, { decision: 'REJECTED', comment: 'Please review this test mark' })).status, 200);

  assert.equal((await op.post(`/papers/${secondPaperId}/exception`, { note: 'Test paper has a missing page' })).status, 200);
  assert.equal((await ctl.post(`/papers/${secondPaperId}/exception/resolve`, { note: 'Test exception reviewed' })).status, 200);
  assert.equal((await admin.post(`/barcodes/papers/${secondPaperId}/reprint`, { reason: 'Test label replacement' })).status, 201);
  const replacement = await Barcode.findOne({ paper: secondPaperId, status: 'ACTIVE' });
  assert.ok(replacement);
  assert.equal((await admin.post(`/barcodes/${replacement._id}/revoke`, { reason: 'Test barcode revocation' })).status, 200);
});
