import mongoose from 'mongoose';
const { Schema, model } = mongoose;
const ref = (to, extra = {}) => ({ type: Schema.Types.ObjectId, ref: to, ...extra });

export const ROLES = ['SUPER_ADMIN', 'EXAM_ADMIN', 'OPERATOR', 'EXAMINER', 'CONTROLLER', 'AUDITOR'];

// One enum per workflow dimension (kept separate on purpose: no overloaded status)
export const STATES = {
  collectionStatus: ['NOT_COLLECTED', 'COLLECTED', 'COLLECTION_EXCEPTION'],
  verification: ['NOT_VERIFIED', 'VERIFIED', 'REVIEW_REQUIRED'],
  assignment: ['UNASSIGNED', 'ASSIGNED', 'RECEIVED', 'REASSIGNMENT_PENDING'],
  correction: ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'REOPENED'],
  marks: ['NOT_ENTERED', 'DRAFT', 'SUBMITTED', 'REOPENED', 'RESUBMITTED'],
  approval: ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED_FOR_REVIEW'],
};

export const User = model('User', new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  roles: { type: [String], enum: ROLES, default: [] },
  active: { type: Boolean, default: true },
  tokenVersion: { type: Number, default: 0 },
}, { timestamps: true }));

export const Student = model('Student', new Schema({
  rollNo: { type: String, required: true, unique: true, trim: true },
  name: { type: String, required: true, trim: true },
  programme: { type: String, trim: true },
  email: { type: String, trim: true, lowercase: true },
}, { timestamps: true }));

export const Subject = model('Subject', new Schema({
  code: { type: String, required: true, unique: true, trim: true, uppercase: true },
  name: { type: String, required: true, trim: true },
  maxMarks: { type: Number, default: 100, min: 1 },
}, { timestamps: true }));

export const Examination = model('Examination', new Schema({
  name: { type: String, required: true, trim: true },
  academicPeriod: { type: String, required: true, trim: true },
  centre: { type: String, default: 'Main Centre', trim: true }, // single centre in v1
  status: { type: String, enum: ['DRAFT', 'ACTIVE', 'CLOSED'], default: 'ACTIVE' },
}, { timestamps: true }));

export const Registration = model('Registration', (() => {
  const s = new Schema({
    student: ref('Student', { required: true }),
    exam: ref('Examination', { required: true }),
    subject: ref('Subject', { required: true }),
  }, { timestamps: true });
  s.index({ student: 1, exam: 1, subject: 1 }, { unique: true });
  return s;
})());

export const Counter = model('Counter', new Schema({ _id: String, seq: { type: Number, default: 0 } }));

export const Paper = model('Paper', (() => {
  const s = new Schema({
    paperNo: { type: Number, required: true, unique: true },
    registration: ref('Registration', { required: true, unique: true }),
    exam: ref('Examination', { required: true }),
    subject: ref('Subject', { required: true }),
    student: ref('Student', { required: true }),
    collectionStatus: { type: String, enum: STATES.collectionStatus, default: 'NOT_COLLECTED' },
    verification: { type: String, enum: STATES.verification, default: 'NOT_VERIFIED' },
    assignment: { type: String, enum: STATES.assignment, default: 'UNASSIGNED' },
    correction: { type: String, enum: STATES.correction, default: 'NOT_STARTED' },
    marks: { type: String, enum: STATES.marks, default: 'NOT_ENTERED' },
    approval: { type: String, enum: STATES.approval, default: 'PENDING' },
    assignedTo: ref('User'),
    collectedAt: Date, collectedBy: ref('User'),
    receivedAt: Date,
    correctionStartedAt: Date, correctionCompletedAt: Date,
    marksSubmittedAt: Date, marksSubmittedBy: ref('User'),
    approvedAt: Date, approvedBy: ref('User'),
    marksVersion: { type: Number, default: 0 }, // latest SUBMITTED version
    version: { type: Number, default: 0 },      // bumped on every transition
  }, { timestamps: true });
  s.index({ exam: 1, subject: 1 });
  s.index({ assignedTo: 1, correction: 1 });
  s.index({ approval: 1, marks: 1 });
  return s;
})());

export const Barcode = model('Barcode', (() => {
  const s = new Schema({
    publicId: { type: String, required: true, unique: true },
    paper: ref('Paper', { required: true }),
    exam: ref('Examination', { required: true }),
    status: { type: String, enum: ['ACTIVE', 'REVOKED', 'REPLACED'], default: 'ACTIVE' },
    printBatch: ref('PrintBatch'),
    replacedBy: ref('Barcode'),
    reason: String,
  }, { timestamps: true });
  // exactly one ACTIVE barcode per paper
  s.index({ paper: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });
  return s;
})());

export const PrintBatch = model('PrintBatch', new Schema({
  kind: { type: String, enum: ['GENERATE', 'REPRINT'], required: true },
  exam: ref('Examination', { required: true }),
  subject: ref('Subject'),
  barcodes: [ref('Barcode')],
  count: Number,
  reason: String,
  createdBy: ref('User'),
}, { timestamps: true }));

export const AssignmentBatch = model('AssignmentBatch', new Schema({
  exam: ref('Examination', { required: true }),
  subject: ref('Subject'),
  examiner: ref('User', { required: true }),
  papers: [ref('Paper')],
  kind: { type: String, enum: ['ASSIGN', 'REASSIGN'], default: 'ASSIGN' },
  reason: String,
  createdBy: ref('User'),
}, { timestamps: true }));

export const ScanRecord = model('ScanRecord', (() => {
  const s = new Schema({
    code: String,
    paper: ref('Paper'),
    exam: ref('Examination'),
    stage: { type: String, enum: ['COLLECTION', 'RECEIPT', 'VERIFY'] },
    result: { type: String, enum: ['VALID', 'INVALID', 'MISMATCH', 'DUPLICATE_EVENT', 'ALREADY_PROCESSED', 'PENDING', 'REVIEW_REQUIRED'] },
    message: String,
    user: ref('User', { required: true }),
    idempotencyKey: String,
    response: Schema.Types.Mixed,
  }, { timestamps: true });
  s.index({ user: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
  s.index({ paper: 1, createdAt: -1 });
  s.index({ user: 1, createdAt: -1 });
  return s;
})());

export const MarksRecord = model('MarksRecord', (() => {
  const s = new Schema({
    paper: ref('Paper', { required: true }),
    version: { type: Number, required: true },
    marks: { type: Number, required: true, min: 0 },
    remark: String,
    status: { type: String, enum: ['DRAFT', 'SUBMITTED'], default: 'DRAFT' },
    enteredBy: ref('User'),
    submittedAt: Date,
  }, { timestamps: true });
  s.index({ paper: 1, version: 1 }, { unique: true });
  return s;
})());

export const StatusHistory = model('StatusHistory', new Schema({
  paper: ref('Paper', { required: true, index: true }),
  field: String, from: String, to: String,
  action: String, reason: String, actor: ref('User'),
}, { timestamps: { createdAt: true, updatedAt: false } }));

export const Approval = model('Approval', new Schema({
  paper: ref('Paper', { required: true, index: true }),
  decision: { type: String, enum: ['APPROVED', 'REJECTED', 'RETURNED_FOR_REVIEW'], required: true },
  comment: String,
  marksVersion: Number,
  decidedBy: ref('User', { required: true }),
}, { timestamps: { createdAt: true, updatedAt: false } }));

export const AuditLog = model('AuditLog', new Schema({
  actor: ref('User'),
  actorEmail: String,
  action: { type: String, index: true },
  entity: String, entityId: String,
  paper: { type: Schema.Types.ObjectId, ref: 'Paper', index: true },
  from: String, to: String, reason: String,
  result: { type: String, enum: ['SUCCESS', 'FAILURE'], default: 'SUCCESS' },
  correlationId: String, ip: String, userAgent: String,
  meta: Schema.Types.Mixed,
}, { timestamps: { createdAt: true, updatedAt: false } }));
