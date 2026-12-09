import { Paper, StatusHistory, Counter } from '../models/index.js';
import { audit } from './audit.js';

/**
 * Atomic state transition. The filter encodes the allowed "from" states plus any
 * prerequisite, so concurrent/duplicate requests can only succeed once.
 * Returns { ok:true, before } or { ok:false, current }.
 */
export async function transition(req, { paperId, field, from, to, action, reason, set = {}, require = {} }) {
  const filter = { _id: paperId, [field]: { $in: from }, ...require };
  const before = await Paper.findOneAndUpdate(
    filter,
    { $set: { [field]: to, ...set }, $inc: { version: 1 } },
    { new: false },
  );
  if (!before) {
    const current = await Paper.findById(paperId);
    await audit(req, { action, entity: 'Paper', entityId: String(paperId), paper: paperId, result: 'FAILURE',
      from: current?.[field], to, reason, meta: { blocked: true } });
    return { ok: false, current };
  }
  await StatusHistory.create({ paper: paperId, field, from: before[field], to, action, reason, actor: req.user._id });
  await audit(req, { action, entity: 'Paper', entityId: String(paperId), paper: paperId, from: before[field], to, reason });
  return { ok: true, before };
}

export async function nextPaperNo() {
  const c = await Counter.findOneAndUpdate({ _id: 'paperNo' }, { $inc: { seq: 1 } }, { new: true, upsert: true });
  return c.seq;
}

export function nextAction(p) {
  if (p.collectionStatus === 'COLLECTION_EXCEPTION') return 'Collection exception: needs controller review';
  if (p.collectionStatus !== 'COLLECTED') return 'Awaiting collection';
  if (p.assignment === 'UNASSIGNED') return 'Awaiting examiner assignment';
  if (p.assignment === 'REASSIGNMENT_PENDING') return 'Awaiting reassignment';
  if (p.assignment === 'ASSIGNED') return 'Awaiting examiner receipt';
  if (p.approval === 'APPROVED') return 'Closed: approved';
  if (p.approval === 'REJECTED') return 'Rejected: controller must reopen';
  if (p.correction === 'NOT_STARTED' || p.correction === 'REOPENED') return 'Awaiting correction';
  if (p.correction === 'IN_PROGRESS') return 'Correction in progress';
  if (p.marks === 'NOT_ENTERED' || p.marks === 'DRAFT' || p.marks === 'REOPENED') return 'Awaiting marks submission';
  return 'Awaiting final approval';
}

export function paperSummary(p) {
  return {
    id: p._id,
    paperNo: p.paperNo,
    student: p.student && { rollNo: p.student.rollNo, name: p.student.name },
    subject: p.subject && { code: p.subject.code, name: p.subject.name },
    exam: p.exam?.name ? { id: p.exam._id, name: p.exam.name } : p.exam,
    states: {
      collectionStatus: p.collectionStatus, verification: p.verification, assignment: p.assignment,
      correction: p.correction, marks: p.marks, approval: p.approval,
    },
    assignedTo: p.assignedTo?.name ? { id: p.assignedTo._id, name: p.assignedTo.name } : p.assignedTo,
    nextAction: nextAction(p),
  };
}
