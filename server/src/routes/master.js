import { Router } from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { Examination, Subject, Student, Registration, Paper } from '../models/index.js';
import { requireRoles } from '../middleware/auth.js';
import { HttpError, ROLE, validate, wrap, objectId, paging, escapeRegex } from '../utils.js';
import { audit } from '../services/audit.js';
import { nextPaperNo } from '../services/workflow.js';

export const examsRouter = Router();
export const subjectsRouter = Router();
export const studentsRouter = Router();
export const registrationsRouter = Router();

const admins = requireRoles(ROLE.SA, ROLE.EA);
const readers = requireRoles(ROLE.SA, ROLE.EA, ROLE.AU);

// ---- Examinations (read: any signed-in user; write: admins)
examsRouter.get('/', wrap(async (_req, res) => res.json({ items: await Examination.find().sort('-createdAt') })));
examsRouter.post('/', admins, wrap(async (req, res) => {
  const b = validate(z.object({ name: z.string().min(2).max(120), academicPeriod: z.string().min(2).max(40),
    centre: z.string().max(80).optional(), status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED']).optional() }), req.body);
  const e = await Examination.create(b);
  await audit(req, { action: 'EXAM_CREATE', entity: 'Examination', entityId: String(e._id) });
  res.status(201).json({ item: e });
}));
examsRouter.patch('/:id', admins, wrap(async (req, res) => {
  const b = validate(z.object({ name: z.string().min(2).max(120).optional(), academicPeriod: z.string().max(40).optional(),
    centre: z.string().max(80).optional(), status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED']).optional() }), req.body);
  const e = await Examination.findByIdAndUpdate(validate(objectId, req.params.id), b, { new: true });
  if (!e) throw new HttpError(404, 'NOT_FOUND', 'Examination not found');
  await audit(req, { action: 'EXAM_UPDATE', entity: 'Examination', entityId: String(e._id), meta: b });
  res.json({ item: e });
}));

// ---- Subjects
subjectsRouter.get('/', wrap(async (_req, res) => res.json({ items: await Subject.find().sort('code') })));
subjectsRouter.post('/', admins, wrap(async (req, res) => {
  const b = validate(z.object({ code: z.string().min(1).max(20), name: z.string().min(2).max(120),
    maxMarks: z.number().positive().max(1000).optional() }), req.body);
  const s = await Subject.create(b);
  await audit(req, { action: 'SUBJECT_CREATE', entity: 'Subject', entityId: String(s._id) });
  res.status(201).json({ item: s });
}));

// ---- Students
studentsRouter.use(readers);
studentsRouter.get('/', wrap(async (req, res) => {
  const { page, size, skip } = paging(req.query);
  const q = req.query.q ? { $or: [{ rollNo: new RegExp(escapeRegex(String(req.query.q)), 'i') }, { name: new RegExp(escapeRegex(String(req.query.q)), 'i') }] } : {};
  const [items, total] = await Promise.all([Student.find(q).sort('rollNo').skip(skip).limit(size), Student.countDocuments(q)]);
  res.json({ items, total, page, size });
}));
studentsRouter.post('/', admins, wrap(async (req, res) => {
  const b = validate(z.object({ rollNo: z.string().min(1).max(40), name: z.string().min(1).max(120),
    programme: z.string().max(80).optional(), email: z.string().email().optional() }), req.body);
  const s = await Student.create(b);
  await audit(req, { action: 'STUDENT_CREATE', entity: 'Student', entityId: String(s._id) });
  res.status(201).json({ item: s });
}));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
const rowSchema = z.object({ rollNo: z.string().min(1).max(40), name: z.string().min(1).max(120),
  programme: z.string().max(80).optional(), email: z.union([z.string().email(), z.literal('')]).optional() });

studentsRouter.post('/import', admins, upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'NO_FILE', 'Attach a CSV file in the "file" field');
  let rows;
  try {
    rows = parse(req.file.buffer, { columns: (h) => h.map((x) => x.trim().toLowerCase().replace(/\s+/g, '')), skip_empty_lines: true, trim: true, bom: true });
  } catch (e) { throw new HttpError(400, 'BAD_CSV', `CSV could not be parsed: ${e.message}`); }
  if (rows.length > 5000) throw new HttpError(400, 'TOO_MANY_ROWS', 'Maximum 5000 rows per import');
  const mapped = rows.map((r) => ({ rollNo: r.rollno, name: r.name, programme: r.programme || undefined, email: r.email || undefined }));
  const errors = []; const ops = []; const seen = new Set();
  mapped.forEach((row, i) => {
    const p = rowSchema.safeParse(row);
    if (!p.success) return errors.push({ row: i + 2, message: p.error.issues.map((x) => `${x.path}: ${x.message}`).join('; ') });
    if (seen.has(p.data.rollNo)) return errors.push({ row: i + 2, message: `Duplicate rollNo ${p.data.rollNo} in file` });
    seen.add(p.data.rollNo);
    const { email, ...rest } = p.data;
    ops.push({ updateOne: { filter: { rollNo: p.data.rollNo }, update: { $set: { ...rest, ...(email ? { email: email.toLowerCase() } : {}) } }, upsert: true } });
  });
  const result = ops.length ? await Student.bulkWrite(ops, { ordered: false }) : { upsertedCount: 0, modifiedCount: 0 };
  await audit(req, { action: 'STUDENT_IMPORT', entity: 'Student', meta: { created: result.upsertedCount, updated: result.modifiedCount, errors: errors.length } });
  res.json({ created: result.upsertedCount, updated: result.modifiedCount, errors });
}));

// ---- Registrations: one paper per student+exam+subject; safe to retry
async function register(studentId, examId, subjectId) {
  let reg = await Registration.findOne({ student: studentId, exam: examId, subject: subjectId });
  let created = false;
  if (!reg) {
    try { reg = await Registration.create({ student: studentId, exam: examId, subject: subjectId }); created = true; }
    catch (e) { if (e.code !== 11000) throw e; reg = await Registration.findOne({ student: studentId, exam: examId, subject: subjectId }); }
  }
  if (!(await Paper.exists({ registration: reg._id }))) {
    try {
      await Paper.create({ paperNo: await nextPaperNo(), registration: reg._id, exam: examId, subject: subjectId, student: studentId });
    } catch (e) { if (e.code !== 11000) throw e; }
  }
  return created;
}

registrationsRouter.use(admins);
registrationsRouter.get('/', wrap(async (req, res) => {
  const { page, size, skip } = paging(req.query);
  const q = {};
  if (req.query.examId) q.exam = validate(objectId, req.query.examId);
  if (req.query.subjectId) q.subject = validate(objectId, req.query.subjectId);
  const [items, total] = await Promise.all([
    Registration.find(q).populate('student', 'rollNo name').populate('subject', 'code name').sort('-createdAt').skip(skip).limit(size),
    Registration.countDocuments(q)]);
  res.json({ items, total, page, size });
}));
registrationsRouter.post('/', wrap(async (req, res) => {
  const b = validate(z.object({ studentId: objectId, examId: objectId, subjectId: objectId }), req.body);
  const [st, ex, su] = await Promise.all([Student.exists({ _id: b.studentId }), Examination.exists({ _id: b.examId }), Subject.exists({ _id: b.subjectId })]);
  if (!st || !ex || !su) throw new HttpError(404, 'NOT_FOUND', 'Student, examination or subject not found');
  const created = await register(b.studentId, b.examId, b.subjectId);
  await audit(req, { action: 'REGISTRATION_CREATE', entity: 'Registration', meta: b });
  res.status(created ? 201 : 200).json({ created });
}));
registrationsRouter.post('/bulk', wrap(async (req, res) => {
  const b = validate(z.object({ examId: objectId, subjectIds: z.array(objectId).min(1), studentIds: z.array(objectId).optional(), all: z.boolean().optional() }), req.body);
  if (!b.all && !b.studentIds?.length) throw new HttpError(400, 'VALIDATION_ERROR', 'Provide studentIds or all:true');
  if (!(await Examination.exists({ _id: b.examId }))) throw new HttpError(404, 'NOT_FOUND', 'Examination not found');
  const subjects = await Subject.find({ _id: { $in: b.subjectIds } }).select('_id');
  const students = b.all ? await Student.find().select('_id') : await Student.find({ _id: { $in: b.studentIds } }).select('_id');
  let created = 0;
  for (const st of students) for (const su of subjects) if (await register(st._id, b.examId, su._id)) created++;
  await audit(req, { action: 'REGISTRATION_BULK', entity: 'Registration', meta: { examId: b.examId, students: students.length, subjects: subjects.length, created } });
  res.json({ created, considered: students.length * subjects.length });
}));
