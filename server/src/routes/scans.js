import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Barcode, Paper, ScanRecord } from '../models/index.js';
import { hasRole, requireRoles } from '../middleware/auth.js';
import { HttpError, ROLE, validate, wrap, objectId } from '../utils.js';
import { audit } from '../services/audit.js';
import { transition, paperSummary } from '../services/workflow.js';
import { CODE_RE } from './barcodes.js';

const r = Router();
r.use(rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test' }));

const STAGE_ROLES = {
  COLLECTION: [ROLE.OP, ROLE.EA],
  RECEIPT: [ROLE.EX],
  VERIFY: [ROLE.OP, ROLE.EA, ROLE.CT, ROLE.AU, ROLE.SA],
};
const DUP_WINDOW_MS = 3000; // scanner double-fire guard

const body = z.object({
  code: z.string().trim().min(1).max(64),
  examId: objectId,
  subjectId: objectId.optional(),
  stage: z.enum(['COLLECTION', 'RECEIPT', 'VERIFY']),
  idempotencyKey: z.string().min(8).max(100).optional(),
});

r.post('/', wrap(async (req, res) => {
  const b = validate(body, req.body);
  if (!hasRole(req.user, ...STAGE_ROLES[b.stage])) throw new HttpError(403, 'FORBIDDEN', `Your role cannot scan at the ${b.stage} stage`);

  if (b.idempotencyKey) {
    const prev = await ScanRecord.findOne({ user: req.user._id, idempotencyKey: b.idempotencyKey });
    if (prev) return res.json({ ...prev.response, replayed: true });
  }

  const code = b.code.toUpperCase();
  let paper = null;

  const finish = async (result, message, extra = {}) => {
    const response = { result, message, stage: b.stage, ...extra };
    try {
      await ScanRecord.create({ code: code.slice(0, 64), paper: paper?._id, exam: b.examId, stage: b.stage, result, message,
        user: req.user._id, idempotencyKey: b.idempotencyKey, response: JSON.parse(JSON.stringify(response)) });
    } catch (e) {
      if (e.code === 11000 && b.idempotencyKey) { // concurrent retry with same key: return the first outcome
        const prev = await ScanRecord.findOne({ user: req.user._id, idempotencyKey: b.idempotencyKey });
        return res.json({ ...prev.response, replayed: true });
      }
      throw e;
    }
    return res.json(response);
  };

  if (!CODE_RE.test(code)) return finish('INVALID', 'Code format not recognised');
  const bc = await Barcode.findOne({ publicId: code });
  if (!bc) return finish('INVALID', 'Unknown barcode');
  if (bc.status !== 'ACTIVE') return finish('INVALID', `Barcode is ${bc.status.toLowerCase()}`);

  paper = await Paper.findById(bc.paper).populate('student', 'rollNo name').populate('subject', 'code name').populate('exam', 'name').populate('assignedTo', 'name');
  if (!paper) return finish('INVALID', 'Barcode is not linked to a paper');
  const summary = () => ({ paper: paperSummary(paper) });
  const reload = async () => { paper = await Paper.findById(paper._id).populate('student', 'rollNo name').populate('subject', 'code name').populate('exam', 'name').populate('assignedTo', 'name'); };

  if (String(paper.exam._id) !== b.examId) return finish('MISMATCH', 'Paper belongs to a different examination', summary());
  if (b.subjectId && String(paper.subject._id) !== b.subjectId) return finish('MISMATCH', 'Paper belongs to a different subject', summary());

  const recent = await ScanRecord.findOne({ user: req.user._id, paper: paper._id, stage: b.stage, result: 'VALID', createdAt: { $gt: new Date(Date.now() - DUP_WINDOW_MS) } });
  if (recent) return finish('DUPLICATE_EVENT', 'Same code scanned again within a few seconds', summary());

  if (b.stage === 'VERIFY') {
    await audit(req, { action: 'SCAN_VERIFY', entity: 'Paper', entityId: String(paper._id), paper: paper._id });
    return finish('VALID', 'Registered paper, current status shown', summary());
  }

  if (b.stage === 'COLLECTION') {
    const t = await transition(req, { paperId: paper._id, field: 'collectionStatus', from: ['NOT_COLLECTED'], to: 'COLLECTED', action: 'COLLECT',
      set: { collectedAt: new Date(), collectedBy: req.user._id, verification: 'VERIFIED' } });
    await reload();
    if (t.ok) return finish('VALID', 'Collected', summary());
    if (paper.collectionStatus === 'COLLECTED') return finish('ALREADY_PROCESSED', 'Already collected', summary());
    return finish('REVIEW_REQUIRED', 'Collection exception needs controller review', summary());
  }

  // RECEIPT (examiner confirms physical receipt by scanning)
  if (!paper.assignedTo || String(paper.assignedTo._id) !== String(req.user._id)) {
    return finish(paper.assignment === 'UNASSIGNED' ? 'PENDING' : 'MISMATCH',
      paper.assignment === 'UNASSIGNED' ? 'Paper has not been assigned yet' : 'Paper is not assigned to you');
  }
  const t = await transition(req, { paperId: paper._id, field: 'assignment', from: ['ASSIGNED'], to: 'RECEIVED', action: 'RECEIVE',
    set: { receivedAt: new Date() }, require: { assignedTo: req.user._id } });
  await reload();
  if (t.ok) return finish('VALID', 'Receipt confirmed', summary());
  if (paper.assignment === 'RECEIVED') return finish('ALREADY_PROCESSED', 'Receipt already confirmed', summary());
  return finish('PENDING', 'Paper is not in a receivable state', summary());
}));

// Scan history (own). Operators use this for their shift dashboard.
r.get('/', wrap(async (req, res) => {
  const since = req.query.today ? new Date(new Date().setHours(0, 0, 0, 0)) : null;
  const q = { user: req.user._id, ...(since && { createdAt: { $gte: since } }) };
  const [items, tally] = await Promise.all([
    ScanRecord.find(q).sort('-createdAt').limit(Math.min(50, Number(req.query.limit) || 20)).populate({ path: 'paper', select: 'paperNo student', populate: { path: 'student', select: 'rollNo' } }).select('-response'),
    ScanRecord.aggregate([{ $match: q }, { $group: { _id: '$result', n: { $sum: 1 } } }]),
  ]);
  res.json({ items, tally: Object.fromEntries(tally.map((t) => [t._id, t.n])) });
}));

// Manual path when a barcode is damaged: records collection with mandatory reason (audited)
r.post('/manual-collection', requireRoles(ROLE.OP, ROLE.EA), wrap(async (req, res) => {
  const b = validate(z.object({ paperId: objectId, reason: z.string().trim().min(5).max(300) }), req.body);
  const t = await transition(req, { paperId: b.paperId, field: 'collectionStatus', from: ['NOT_COLLECTED', 'COLLECTION_EXCEPTION'], to: 'COLLECTED',
    action: 'COLLECT_MANUAL', reason: b.reason, set: { collectedAt: new Date(), collectedBy: req.user._id, verification: 'VERIFIED' } });
  if (!t.ok) throw new HttpError(409, 'ALREADY_PROCESSED', 'Paper is already collected or does not exist');
  res.json({ ok: true });
}));

export default r;
