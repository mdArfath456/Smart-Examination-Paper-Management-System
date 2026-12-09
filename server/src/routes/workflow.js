import { Router } from 'express';
import { z } from 'zod';
import { Paper, User, AssignmentBatch, MarksRecord, Approval, StatusHistory } from '../models/index.js';
import { requireRoles, hasRole } from '../middleware/auth.js';
import { HttpError, ROLE, validate, wrap, objectId, paging } from '../utils.js';
import { transition, paperSummary } from '../services/workflow.js';
import { audit } from '../services/audit.js';
import { config } from '../config.js';

const reason = z.string().trim().min(5).max(300);
const fail = (code, msg) => { throw new HttpError(409, code, msg); };

/* =============== Assignments (batch-wise) =============== */
export const assignmentsRouter = Router();

async function getExaminer(id) {
  const u = await User.findById(id);
  if (!u || !u.active || !u.roles.includes(ROLE.EX)) throw new HttpError(400, 'BAD_EXAMINER', 'Selected user is not an active examiner');
  return u;
}

assignmentsRouter.get('/stats', requireRoles(ROLE.SA, ROLE.EA), wrap(async (req, res) => {
  const q = { collectionStatus: 'COLLECTED', assignment: 'UNASSIGNED' };
  if (req.query.examId) q.exam = validate(objectId, req.query.examId);
  if (req.query.subjectId) q.subject = validate(objectId, req.query.subjectId);
  res.json({ available: await Paper.countDocuments(q) });
}));

assignmentsRouter.get('/batches', requireRoles(ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU), wrap(async (_req, res) => {
  const items = await AssignmentBatch.find().sort('-createdAt').limit(50).populate('examiner', 'name').populate('createdBy', 'name').populate('exam', 'name').populate('subject', 'code').select('-papers');
  res.json({ items });
}));

assignmentsRouter.post('/', requireRoles(ROLE.SA, ROLE.EA), wrap(async (req, res) => {
  const b = validate(z.object({ examId: objectId, subjectId: objectId.optional(), examinerId: objectId,
    paperIds: z.array(objectId).max(500).optional(), limit: z.number().int().min(1).max(500).optional() }), req.body);
  const examiner = await getExaminer(b.examinerId);
  let ids = b.paperIds;
  if (!ids) {
    if (!b.limit) throw new HttpError(400, 'VALIDATION_ERROR', 'Provide paperIds or limit');
    const found = await Paper.find({ exam: b.examId, ...(b.subjectId && { subject: b.subjectId }), collectionStatus: 'COLLECTED', assignment: 'UNASSIGNED' }).sort('paperNo').limit(b.limit).select('_id');
    ids = found.map((p) => String(p._id));
  }
  const assigned = []; const skipped = [];
  for (const id of ids) {
    const t = await transition(req, { paperId: id, field: 'assignment', from: ['UNASSIGNED'], to: 'ASSIGNED', action: 'ASSIGN',
      set: { assignedTo: examiner._id }, require: { collectionStatus: 'COLLECTED', exam: b.examId } });
    (t.ok ? assigned : skipped).push(id);
  }
  let batch = null;
  if (assigned.length) batch = await AssignmentBatch.create({ exam: b.examId, subject: b.subjectId, examiner: examiner._id, papers: assigned, createdBy: req.user._id });
  await audit(req, { action: 'ASSIGN_BATCH', entity: 'AssignmentBatch', entityId: String(batch?._id), meta: { examiner: examiner.email, assigned: assigned.length, skipped: skipped.length } });
  res.status(assigned.length ? 201 : 200).json({ batchId: batch?._id, assigned: assigned.length, skipped: skipped.length });
}));

assignmentsRouter.post('/reassign', requireRoles(ROLE.SA, ROLE.EA), wrap(async (req, res) => {
  const b = validate(z.object({ paperIds: z.array(objectId).min(1).max(500), examinerId: objectId, reason }), req.body);
  const examiner = await getExaminer(b.examinerId);
  const moved = []; const skipped = [];
  for (const id of b.paperIds) {
    const t = await transition(req, { paperId: id, field: 'assignment', from: ['ASSIGNED', 'RECEIVED'], to: 'ASSIGNED', action: 'REASSIGN', reason: b.reason,
      set: { assignedTo: examiner._id, receivedAt: null }, require: { correction: 'NOT_STARTED' } });
    (t.ok ? moved : skipped).push(id);
  }
  if (moved.length) await AssignmentBatch.create({ exam: (await Paper.findById(moved[0])).exam, examiner: examiner._id, papers: moved, kind: 'REASSIGN', reason: b.reason, createdBy: req.user._id });
  res.json({ reassigned: moved.length, skipped: skipped.length });
}));

assignmentsRouter.post('/:paperId/receipt', requireRoles(ROLE.EX), wrap(async (req, res) => {
  const t = await transition(req, { paperId: validate(objectId, req.params.paperId), field: 'assignment', from: ['ASSIGNED'], to: 'RECEIVED', action: 'RECEIVE',
    set: { receivedAt: new Date() }, require: { assignedTo: req.user._id } });
  if (!t.ok) fail('INVALID_TRANSITION', 'Paper is not awaiting your receipt');
  res.json({ ok: true });
}));

/* =============== Correction =============== */
export const correctionsRouter = Router();

correctionsRouter.post('/:paperId/start', requireRoles(ROLE.EX), wrap(async (req, res) => {
  const t = await transition(req, { paperId: validate(objectId, req.params.paperId), field: 'correction', from: ['NOT_STARTED', 'REOPENED'], to: 'IN_PROGRESS', action: 'CORRECTION_START',
    set: { correctionStartedAt: new Date() }, require: { assignedTo: req.user._id, assignment: 'RECEIVED' } });
  if (!t.ok) fail('INVALID_TRANSITION', 'Confirm receipt first, or correction is already in progress/completed');
  res.json({ ok: true });
}));

correctionsRouter.post('/:paperId/complete', requireRoles(ROLE.EX), wrap(async (req, res) => {
  const t = await transition(req, { paperId: validate(objectId, req.params.paperId), field: 'correction', from: ['IN_PROGRESS'], to: 'COMPLETED', action: 'CORRECTION_COMPLETE',
    set: { correctionCompletedAt: new Date() }, require: { assignedTo: req.user._id } });
  if (!t.ok) fail('INVALID_TRANSITION', 'Correction is not in progress');
  res.json({ ok: true });
}));

correctionsRouter.post('/:paperId/reopen', requireRoles(ROLE.EA, ROLE.CT), wrap(async (req, res) => {
  const { reason: why } = validate(z.object({ reason }), req.body);
  const id = validate(objectId, req.params.paperId);
  const p = await Paper.findById(id);
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Paper not found');
  if (p.approval === 'APPROVED') fail('ALREADY_APPROVED', 'Approved papers cannot be reopened in v1');
  if (['SUBMITTED', 'RESUBMITTED'].includes(p.marks)) {
    await transition(req, { paperId: id, field: 'marks', from: ['SUBMITTED', 'RESUBMITTED'], to: 'REOPENED', action: 'MARKS_REOPEN', reason: why, set: { approval: 'PENDING' }, require: { approval: { $ne: 'APPROVED' } } });
  }
  const t = await transition(req, { paperId: id, field: 'correction', from: ['COMPLETED'], to: 'REOPENED', action: 'CORRECTION_REOPEN', reason: why, require: { approval: { $ne: 'APPROVED' } } });
  if (!t.ok) fail('INVALID_TRANSITION', 'Only completed corrections can be reopened');
  res.json({ ok: true });
}));

/* =============== Marks (versioned) =============== */
export const marksRouter = Router();
const marksBody = z.object({ marks: z.number().min(0), remark: z.string().max(300).optional() });

marksRouter.put('/:paperId/draft', requireRoles(ROLE.EX), wrap(async (req, res) => {
  const id = validate(objectId, req.params.paperId);
  const b = validate(marksBody, req.body);
  const p = await Paper.findById(id).populate('subject', 'maxMarks');
  if (!p || String(p.assignedTo) !== String(req.user._id)) throw new HttpError(403, 'FORBIDDEN', 'Paper is not assigned to you');
  if (p.correction !== 'COMPLETED') fail('CORRECTION_NOT_COMPLETE', 'Complete correction before entering marks');
  if (b.marks > p.subject.maxMarks) throw new HttpError(400, 'MARKS_OUT_OF_RANGE', `Marks must be between 0 and ${p.subject.maxMarks}`);
  if (Math.round(b.marks * 100) / 100 !== b.marks) throw new HttpError(400, 'MARKS_PRECISION', 'At most 2 decimal places');
  if (!['NOT_ENTERED', 'REOPENED', 'DRAFT'].includes(p.marks)) fail('INVALID_TRANSITION', 'Marks are already submitted; ask for reopening');
  if (p.marks !== 'DRAFT') {
    const t = await transition(req, { paperId: id, field: 'marks', from: ['NOT_ENTERED', 'REOPENED'], to: 'DRAFT', action: 'MARKS_DRAFT', require: { assignedTo: req.user._id, correction: 'COMPLETED' } });
    if (!t.ok) fail('INVALID_TRANSITION', 'Marks cannot be drafted now');
  }
  const rec = await MarksRecord.findOneAndUpdate({ paper: id, version: p.marksVersion + 1 },
    { $set: { marks: b.marks, remark: b.remark, enteredBy: req.user._id, status: 'DRAFT' } }, { upsert: true, new: true });
  res.json({ version: rec.version, marks: rec.marks });
}));

marksRouter.post('/:paperId/submit', requireRoles(ROLE.EX), wrap(async (req, res) => {
  const id = validate(objectId, req.params.paperId);
  const p = await Paper.findById(id);
  if (!p || String(p.assignedTo) !== String(req.user._id)) throw new HttpError(403, 'FORBIDDEN', 'Paper is not assigned to you');
  const version = p.marksVersion + 1;
  const rec = await MarksRecord.findOne({ paper: id, version, status: 'DRAFT' });
  if (!rec) fail('NO_DRAFT', 'Save a marks draft before submitting');
  const t = await transition(req, { paperId: id, field: 'marks', from: ['DRAFT'], to: version > 1 ? 'RESUBMITTED' : 'SUBMITTED', action: 'MARKS_SUBMIT',
    set: { marksVersion: version, marksSubmittedAt: new Date(), marksSubmittedBy: req.user._id, approval: 'PENDING' },
    require: { assignedTo: req.user._id, correction: 'COMPLETED', marksVersion: p.marksVersion } });
  if (!t.ok) fail('ALREADY_SUBMITTED', 'Marks were already submitted');
  await MarksRecord.updateOne({ _id: rec._id }, { status: 'SUBMITTED', submittedAt: new Date() });
  res.json({ ok: true, version });
}));

marksRouter.post('/:paperId/reopen', requireRoles(ROLE.EA, ROLE.CT), wrap(async (req, res) => {
  const { reason: why } = validate(z.object({ reason }), req.body);
  const t = await transition(req, { paperId: validate(objectId, req.params.paperId), field: 'marks', from: ['SUBMITTED', 'RESUBMITTED'], to: 'REOPENED', action: 'MARKS_REOPEN', reason: why,
    set: { approval: 'PENDING' }, require: { approval: { $ne: 'APPROVED' } } });
  if (!t.ok) fail('INVALID_TRANSITION', 'Marks are not submitted, or the paper is already approved');
  res.json({ ok: true });
}));

/* =============== Final approval =============== */
export const approvalsRouter = Router();

approvalsRouter.get('/pending', requireRoles(ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU), wrap(async (req, res) => {
  const { page, size, skip } = paging(req.query);
  const q = { approval: 'PENDING', marks: { $in: ['SUBMITTED', 'RESUBMITTED'] } };
  if (req.query.examId) q.exam = validate(objectId, req.query.examId);
  const [papers, total] = await Promise.all([
    Paper.find(q).sort('marksSubmittedAt').skip(skip).limit(size).populate('student', 'rollNo name').populate('subject', 'code name maxMarks').populate('assignedTo', 'name').populate('marksSubmittedBy', 'name'),
    Paper.countDocuments(q)]);
  const recs = await MarksRecord.find({ $or: papers.map((p) => ({ paper: p._id, version: p.marksVersion })) }).lean();
  const byPaper = new Map(recs.map((r) => [String(r.paper), r]));
  res.json({ total, page, size, items: papers.map((p) => ({ ...paperSummary(p), maxMarks: p.subject.maxMarks, marksVersion: p.marksVersion,
    marks: byPaper.get(String(p._id))?.marks, remark: byPaper.get(String(p._id))?.remark, submittedBy: p.marksSubmittedBy?.name })) });
}));

approvalsRouter.post('/:paperId', requireRoles(ROLE.CT), wrap(async (req, res) => {
  const b = validate(z.object({ decision: z.enum(['APPROVED', 'REJECTED', 'RETURNED_FOR_REVIEW']), comment: z.string().trim().max(500).optional() }), req.body);
  if (b.decision !== 'APPROVED' && (b.comment || '').length < 5) throw new HttpError(400, 'COMMENT_REQUIRED', 'A comment (min 5 characters) is required to reject or return');
  const id = validate(objectId, req.params.paperId);
  const p = await Paper.findById(id);
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Paper not found');
  if (config.separationOfDuties && String(p.marksSubmittedBy) === String(req.user._id)) {
    await audit(req, { action: 'APPROVAL_DENIED_SOD', entity: 'Paper', entityId: String(id), paper: id, result: 'FAILURE' });
    throw new HttpError(403, 'SEPARATION_OF_DUTIES', 'The person who submitted the marks cannot approve them');
  }
  const set = b.decision === 'APPROVED' ? { approvedAt: new Date(), approvedBy: req.user._id }
    : b.decision === 'RETURNED_FOR_REVIEW' ? { marks: 'REOPENED', correction: 'REOPENED' } : {};
  const t = await transition(req, { paperId: id, field: 'approval', from: ['PENDING'], to: b.decision, action: `APPROVAL_${b.decision}`, reason: b.comment, set,
    require: { marks: { $in: ['SUBMITTED', 'RESUBMITTED'] }, ...(b.decision === 'RETURNED_FOR_REVIEW' && { correction: 'COMPLETED' }) } });
  if (!t.ok) fail('INVALID_TRANSITION', 'Paper is not awaiting approval (marks not submitted, or already decided)');
  await Approval.create({ paper: id, decision: b.decision, comment: b.comment, marksVersion: p.marksVersion, decidedBy: req.user._id });
  res.json({ ok: true });
}));
