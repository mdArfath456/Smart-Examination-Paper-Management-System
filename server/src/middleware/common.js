import crypto from 'crypto';
import { HttpError } from '../utils.js';

export const correlation = (req, res, next) => {
  req.id = req.get('x-request-id') || crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
};

// Cookie auth + SameSite=Strict + required custom header = CSRF protection
export const csrfGuard = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    return next(new HttpError(403, 'CSRF', 'Missing X-Requested-With header'));
  }
  next();
};

export const notFound = (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Route not found'));

export const errorHandler = (err, req, res, _next) => {
  let { status = 500, code = 'INTERNAL_ERROR', message = 'Internal server error', details } = err;
  if (err.code === 11000) { status = 409; code = 'DUPLICATE'; message = 'Duplicate record'; details = err.keyValue; }
  if (err.name === 'CastError') { status = 400; code = 'BAD_ID'; message = 'Invalid identifier'; }
  if (err.name === 'MulterError') { status = 400; code = 'UPLOAD_ERROR'; message = err.message; }
  if (status === 500) console.error(`[${req.id}]`, err);
  res.status(status).json({ code, message, details, correlationId: req.id });
};
