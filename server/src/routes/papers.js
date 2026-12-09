import { Router } from 'express';
import { z } from 'zod';
import { Paper, Student, MarksRecord, StatusHistory, Barcode, ScanRecord, Approval, STATES } from '../models/index.js';
import { hasRole, requireRoles } from '../middleware/auth.js';
import { HttpError, ROLE, validate, wrap, objectId, paging, escapeRegex } from '../utils.js';
import { transition, paperSummary } from '../services/workflow.js';

const r = Router();
const MARKS_VIEWERS = [ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU];

r.get('/', requireRoles(ROLE.SA, ROLE.EA, ROLE.OP, ROLE.EX, ROLE.CT, ROLE.AU), wrap(async (req, res) => {
  const { page, size, skip } = paging(req.query);
  const q = {};
  for (const k of ['examId', 'subjectId', 'assignedTo']) if (req.query[k]) validate(objectId, req.query[k]);
  if (req.query.examId) q.exam = req.query.examId;
  if (req.query.subjectId) q.subject = req.query.subjectId;
  if (req.query.assignedTo) q.assignedTo = req.query.assignedTo;
  for (const f of Object.keys(STATES)) if (req.query[f] && STATES[f].includes(String(req.query[f]))) q[f] = req.query[f];
  if (req.query.paperNo) q.paperNo = Number(req.query.paperNo) || -1;
  if (req.query.rollNo) {
    const ids = await Student.find({ rollNo: new RegExp(escapeRegex(String(req.query.rollNo)), 'i') }).limit(200).distinct('_id');
    q.student = { $in: ids };
  }
  // Examiners (without any broader role) only ever see their own assigned papers: object-level rule
  if (hasRole(req.user, ROLE.EX) && !hasRole(req.user, ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU, ROLE.OP)) q.assignedTo = req.user._id;
  const [items, total] = await Promise.all([
    Paper.find(q).sort('paperNo').skip(skip).limit(size).populate('student', 'rollNo name').populate('subject', 'code name maxMarks').populate('assignedTo', 'name'),
    Paper.countDocuments(q)]);
  res.json({ items: items.map((p) => ({ ...paperSummary(p), maxMarks: p.subject.maxMarks })), total, page, size });
}));

r.get('/:id', requireRoles(ROLE.SA, ROLE.EA, ROLE.OP, ROLE.EX, ROLE.CT, ROLE.AU), wrap(async (req, res) => {
  const p = await Paper.findById(validate(objectId, req.params.id)).populate('student', 'rollNo name').populate('subject', 'code name maxMarks').populate('exam', 'name').populate('assignedTo', 'name');
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Paper not found');
  const examinerOnly = hasRole(req.user, ROLE.EX) && !hasRole(req.user, ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU, ROLE.OP);
  if (examinerOnly && String(p.assignedTo?._id) !== String(req.user._id)) throw new HttpError(403, 'FORBIDDEN', 'Paper is not assigned to you');
  const canSeeMarks = hasRole(req.user, ...MARKS_VIEWERS) || (hasRole(req.user, ROLE.EX) && String(p.assignedTo?._id) === String(req.user._id));
  const out = { paper: { ...paperSummary(p), maxMarks: p.subject.maxMarks, marksVersion: p.marksVersion,
    timeline: { collectedAt: p.collectedAt, receivedAt: p.receivedAt, correctionStartedAt: p.correctionStartedAt, correctionCompletedAt: p.correctionCompletedAt, marksSubmittedAt: p.marksSubmittedAt, approvedAt: p.approvedAt } } };
  out.history = await StatusHistory.find({ paper: p._id }).sort('-createdAt').limit(100).populate('actor', 'name');
  if (canSeeMarks) out.marks = await MarksRecord.find({ paper: p._id }).sort('-version').populate('enteredBy', 'name');
  if (hasRole(req.user, ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU)) {
    out.approvals = await Approval.find({ paper: p._id }).sort('-createdAt').populate('decidedBy', 'name');
    out.scans = await ScanRecord.find({ paper: p._id }).sort('-createdAt').limit(30).populate('user', 'name').select('-response');
  }
  if (hasRole(req.user, ROLE.SA, ROLE.EA)) out.barcodes = await Barcode.find({ paper: p._id }).sort('-createdAt').select('status createdAt reason');
  res.json(out);
}));

// Report a problem (damaged booklet, missing pages...): flags for human review, never changes marks.
r.post('/:id/exception', requireRoles(ROLE.OP, ROLE.EX, ROLE.EA, ROLE.CT), wrap(async (req, res) => {
  const { note } = validate(z.object({ note: z.string().trim().min(5).max(500) }), req.body);
  const t = await transition(req, { paperId: validate(objectId, req.params.id), field: 'verification', from: ['NOT_VERIFIED', 'VERIFIED'],
    to: 'REVIEW_REQUIRED', action: 'EXCEPTION_REPORTED', reason: note });
  if (!t.ok) throw new HttpError(409, 'ALREADY_FLAGGED', 'Paper already flagged for review or does not exist');
  res.json({ ok: true });
}));

r.post('/:id/exception/resolve', requireRoles(ROLE.CT), wrap(async (req, res) => {
  const { note } = validate(z.object({ note: z.string().trim().min(5).max(500) }), req.body);
  const t = await transition(req, { paperId: validate(objectId, req.params.id), field: 'verification', from: ['REVIEW_REQUIRED'], to: 'VERIFIED', action: 'EXCEPTION_RESOLVED', reason: note });
  if (!t.ok) throw new HttpError(409, 'NOT_FLAGGED', 'Paper is not flagged for review');
  res.json({ ok: true });
}));

export default r;
