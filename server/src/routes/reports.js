import { Router } from 'express';
import mongoose from 'mongoose';
import { Paper, Barcode, MarksRecord, AuditLog, ScanRecord, STATES } from '../models/index.js';
import { requireRoles, hasRole } from '../middleware/auth.js';
import { ROLE, validate, wrap, objectId, paging, csvCell } from '../utils.js';

export const reportsRouter = Router();
export const auditRouter = Router();
const OID = mongoose.Types.ObjectId;
const dims = Object.keys(STATES).filter((d) => d !== 'verification').concat('verification');

function scope(req) {
  const m = {};
  if (req.query.examId) m.exam = new OID(validate(objectId, req.query.examId));
  // Examiners only ever see their own numbers
  if (hasRole(req.user, ROLE.EX) && !hasRole(req.user, ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU)) m.assignedTo = req.user._id;
  return m;
}

reportsRouter.get('/summary', requireRoles(ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU, ROLE.EX), wrap(async (req, res) => {
  const match = scope(req);
  const facets = Object.fromEntries(dims.map((d) => [d, [{ $group: { _id: `$${d}`, n: { $sum: 1 } } }]]));
  facets.total = [{ $count: 'n' }];
  const cnt = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
  facets.bySubject = [
    { $group: { _id: '$subject', total: { $sum: 1 }, collected: cnt({ $eq: ['$collectionStatus', 'COLLECTED'] }), assigned: cnt({ $ne: ['$assignment', 'UNASSIGNED'] }),
      corrected: cnt({ $eq: ['$correction', 'COMPLETED'] }), marksSubmitted: cnt({ $in: ['$marks', ['SUBMITTED', 'RESUBMITTED']] }), approved: cnt({ $eq: ['$approval', 'APPROVED'] }) } },
    { $lookup: { from: 'subjects', localField: '_id', foreignField: '_id', as: 's' } }, { $unwind: '$s' },
    { $project: { _id: 0, subject: '$s.code', name: '$s.name', total: 1, collected: 1, assigned: 1, corrected: 1, marksSubmitted: 1, approved: 1 } }, { $sort: { subject: 1 } },
  ];
  const [r] = await Paper.aggregate([{ $match: match }, { $facet: facets }]);
  const counts = {};
  for (const d of dims) counts[d] = Object.fromEntries((r[d] || []).map((x) => [x._id, x.n]));
  const total = r.total[0]?.n || 0;
  const awaitingApproval = await Paper.countDocuments({ ...match, approval: 'PENDING', marks: { $in: ['SUBMITTED', 'RESUBMITTED'] } });
  const out = { total, counts, bySubject: r.bySubject, awaitingApproval };
  if (!match.assignedTo) {
    const active = await Barcode.countDocuments({ status: 'ACTIVE', ...(match.exam && { exam: match.exam }) });
    out.reconciliation = { papers: total, activeBarcodes: active, papersWithoutBarcode: Math.max(0, total - active) };
    out.invalidScans = await ScanRecord.countDocuments({ result: { $in: ['INVALID', 'MISMATCH'] } });
    out.duplicateScans = await ScanRecord.countDocuments({ result: { $in: ['DUPLICATE_EVENT', 'ALREADY_PROCESSED'] } });
  }
  res.json(out);
}));

reportsRouter.get('/papers.csv', requireRoles(ROLE.SA, ROLE.EA, ROLE.CT, ROLE.AU), wrap(async (req, res) => {
  const q = {};
  if (req.query.examId) q.exam = validate(objectId, req.query.examId);
  const papers = await Paper.find(q).sort('paperNo').populate('student', 'rollNo name').populate('subject', 'code').populate('assignedTo', 'name').lean();
  const recs = await MarksRecord.find({ paper: { $in: papers.map((p) => p._id) }, status: 'SUBMITTED' }).lean();
  const latest = new Map();
  for (const r of recs) { const c = latest.get(String(r.paper)); if (!c || r.version > c.version) latest.set(String(r.paper), r); }
  const head = ['paperNo', 'rollNo', 'student', 'subject', 'collectionStatus', 'assignment', 'examiner', 'correction', 'marks', 'marksVersion', 'marksValue', 'approval'];
  const lines = [head.join(',')];
  for (const p of papers) {
    lines.push([p.paperNo, p.student.rollNo, p.student.name, p.subject.code, p.collectionStatus, p.assignment, p.assignedTo?.name, p.correction, p.marks, p.marksVersion, latest.get(String(p._id))?.marks, p.approval].map(csvCell).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="papers.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
}));

auditRouter.get('/', requireRoles(ROLE.SA, ROLE.CT, ROLE.AU), wrap(async (req, res) => {
  const { page, size, skip } = paging(req.query);
  const q = {};
  if (req.query.action) q.action = String(req.query.action);
  if (req.query.paperId) q.paper = validate(objectId, req.query.paperId);
  if (req.query.result) q.result = String(req.query.result);
  if (req.query.from || req.query.to) q.createdAt = { ...(req.query.from && { $gte: new Date(req.query.from) }), ...(req.query.to && { $lte: new Date(req.query.to) }) };
  const [items, total] = await Promise.all([AuditLog.find(q).sort('-createdAt').skip(skip).limit(size).populate('actor', 'name'), AuditLog.countDocuments(q)]);
  res.json({ items, total, page, size });
}));
