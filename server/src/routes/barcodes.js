import { Router } from 'express';
import crypto from 'crypto';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { Barcode, Paper, PrintBatch, Examination } from '../models/index.js';
import { requireRoles } from '../middleware/auth.js';
import { HttpError, ROLE, validate, wrap, objectId } from '../utils.js';
import { audit } from '../services/audit.js';

const r = Router();
r.use(requireRoles(ROLE.SA, ROLE.EA));

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I: easier manual entry
export const CODE_RE = /^[A-HJ-NP-Z2-9]{20}$/;
export function newPublicId() {
  const bytes = crypto.randomBytes(20); // cryptographically secure, unguessable, carries no personal data
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

async function createBarcode(paper, batchId) {
  for (let i = 0; i < 5; i++) {
    try { return await Barcode.create({ publicId: newPublicId(), paper: paper._id, exam: paper.exam, printBatch: batchId }); }
    catch (e) { if (e.code !== 11000) throw e; if (e.keyPattern?.paper) return null; }
  }
  throw new HttpError(500, 'BARCODE_COLLISION', 'Could not generate a unique barcode');
}

r.post('/generate', wrap(async (req, res) => {
  const b = validate(z.object({ examId: objectId, subjectId: objectId.optional() }), req.body);
  const exam = await Examination.findById(b.examId);
  if (!exam) throw new HttpError(404, 'NOT_FOUND', 'Examination not found');
  const q = { exam: b.examId, ...(b.subjectId && { subject: b.subjectId }) };
  const withActive = await Barcode.distinct('paper', { exam: b.examId, status: 'ACTIVE' });
  const papers = await Paper.find({ ...q, _id: { $nin: withActive } }).sort('paperNo');
  if (!papers.length) return res.json({ batchId: null, count: 0, message: 'All papers already have active barcodes' });
  const batch = await PrintBatch.create({ kind: 'GENERATE', exam: b.examId, subject: b.subjectId, createdBy: req.user._id });
  const ids = [];
  for (const p of papers) { const bc = await createBarcode(p, batch._id); if (bc) ids.push(bc._id); }
  batch.barcodes = ids; batch.count = ids.length; await batch.save();
  await audit(req, { action: 'BARCODE_GENERATE', entity: 'PrintBatch', entityId: String(batch._id), meta: { count: ids.length, examId: b.examId } });
  res.status(201).json({ batchId: batch._id, count: ids.length });
}));

r.get('/batches', wrap(async (req, res) => {
  const q = req.query.examId ? { exam: validate(objectId, req.query.examId) } : {};
  const items = await PrintBatch.find(q).sort('-createdAt').limit(50).populate('exam', 'name').populate('subject', 'code').populate('createdBy', 'name').select('-barcodes');
  res.json({ items });
}));

// Reprint = replace: old code is REPLACED (scans of it fail), new one is ACTIVE
r.post('/papers/:paperId/reprint', wrap(async (req, res) => {
  const { reason } = validate(z.object({ reason: z.string().trim().min(5).max(300) }), req.body);
  const paper = await Paper.findById(validate(objectId, req.params.paperId));
  if (!paper) throw new HttpError(404, 'NOT_FOUND', 'Paper not found');
  const old = await Barcode.findOneAndUpdate({ paper: paper._id, status: 'ACTIVE' }, { $set: { status: 'REPLACED', reason } }, { new: true });
  const batch = await PrintBatch.create({ kind: 'REPRINT', exam: paper.exam, subject: paper.subject, reason, createdBy: req.user._id });
  const bc = await createBarcode(paper, batch._id);
  if (old) await Barcode.updateOne({ _id: old._id }, { replacedBy: bc._id });
  batch.barcodes = [bc._id]; batch.count = 1; await batch.save();
  await audit(req, { action: 'BARCODE_REPRINT', entity: 'Paper', entityId: String(paper._id), paper: paper._id, reason, meta: { batchId: batch._id } });
  res.status(201).json({ batchId: batch._id });
}));

r.post('/:id/revoke', wrap(async (req, res) => {
  const { reason } = validate(z.object({ reason: z.string().trim().min(5).max(300) }), req.body);
  const bc = await Barcode.findOneAndUpdate({ _id: validate(objectId, req.params.id), status: 'ACTIVE' }, { $set: { status: 'REVOKED', reason } }, { new: true });
  if (!bc) throw new HttpError(409, 'NOT_ACTIVE', 'Barcode not found or not active');
  await audit(req, { action: 'BARCODE_REVOKE', entity: 'Barcode', entityId: String(bc._id), paper: bc.paper, reason });
  res.json({ ok: true });
}));

// Printable label sheet (A4, 3x8). Label text avoids marks / personal data beyond roll number.
r.get('/batches/:id/labels.pdf', wrap(async (req, res) => {
  const batch = await PrintBatch.findById(validate(objectId, req.params.id)).populate('exam', 'name');
  if (!batch) throw new HttpError(404, 'NOT_FOUND', 'Batch not found');
  const codes = await Barcode.find({ _id: { $in: batch.barcodes } })
    .populate({ path: 'paper', select: 'paperNo student subject', populate: [{ path: 'student', select: 'rollNo' }, { path: 'subject', select: 'code' }] });
  codes.sort((a, b) => a.paper.paperNo - b.paper.paperNo);
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="labels-${batch._id}.pdf"`);
  doc.pipe(res);
  const cols = 3, rows = 8, w = 595 / cols, h = 842 / rows;
  for (let i = 0; i < codes.length; i++) {
    if (i > 0 && i % (cols * rows) === 0) doc.addPage();
    const pos = i % (cols * rows), x = (pos % cols) * w, y = Math.floor(pos / cols) * h;
    const bc = codes[i];
    const png = await QRCode.toBuffer(bc.publicId, { margin: 1, width: 240, errorCorrectionLevel: 'M' });
    doc.rect(x + 6, y + 6, w - 12, h - 12).lineWidth(0.5).dash(2, { space: 2 }).stroke('#999').undash();
    doc.image(png, x + 12, y + 14, { width: 72 });
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(11).text(`Paper #${String(bc.paper.paperNo).padStart(6, '0')}`, x + 92, y + 16, { width: w - 100 });
    doc.font('Helvetica').fontSize(9).text(`Roll: ${bc.paper.student.rollNo}`, x + 92, y + 32, { width: w - 100 });
    doc.text(`Subject: ${bc.paper.subject.code}`, x + 92, y + 44, { width: w - 100 });
    doc.fontSize(6.5).fillColor('#444').text(String(batch.exam.name).slice(0, 36), x + 92, y + 58, { width: w - 100 });
    doc.font('Courier').fontSize(7).fillColor('#000').text(bc.publicId, x + 12, y + 92, { width: w - 24, align: 'left' });
  }
  if (!codes.length) doc.fontSize(12).text('No labels in this batch', 40, 40);
  doc.end();
}));

export default r;
