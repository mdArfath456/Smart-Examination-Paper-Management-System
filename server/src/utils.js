import { z } from 'zod';
import mongoose from 'mongoose';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function validate(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

export const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');

export function paging(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const size = Math.min(100, Math.max(1, parseInt(query.size, 10) || 25));
  return { page, size, skip: (page - 1) * size };
}

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Prevent spreadsheet formula injection when exporting CSV
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const ROLE = {
  SA: 'SUPER_ADMIN',
  EA: 'EXAM_ADMIN',
  OP: 'OPERATOR',
  EX: 'EXAMINER',
  CT: 'CONTROLLER',
  AU: 'AUDITOR',
};
