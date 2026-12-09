import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { User } from '../models/index.js';
import { config } from '../config.js';
import { authenticate, issueCookies, clearCookies, COOKIE } from '../middleware/auth.js';
import { HttpError, validate, wrap } from '../utils.js';
import { audit } from '../services/audit.js';

const r = Router();
const DUMMY = bcrypt.hashSync('not-a-real-password', 10);
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test' });

export const publicUser = (u) => ({ id: u._id, name: u.name, email: u.email, roles: u.roles });

r.post('/login', loginLimiter, wrap(async (req, res) => {
  const { email, password } = validate(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY);
  if (!user || !user.active || !ok) {
    await audit(req, { action: 'LOGIN', result: 'FAILURE', meta: { email } });
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
  req.user = user;
  issueCookies(res, user);
  await audit(req, { action: 'LOGIN', entity: 'User', entityId: String(user._id) });
  res.json({ user: publicUser(user) });
}));

r.post('/refresh', wrap(async (req, res) => {
  const token = req.cookies?.[COOKIE.refresh];
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Login required');
  let p;
  try { p = jwt.verify(token, config.refreshSecret); } catch { throw new HttpError(401, 'UNAUTHENTICATED', 'Session expired'); }
  const user = await User.findById(p.sub);
  if (!user || !user.active || user.tokenVersion !== p.tv) throw new HttpError(401, 'UNAUTHENTICATED', 'Session expired');
  issueCookies(res, user);
  res.json({ user: publicUser(user) });
}));

r.post('/logout', wrap(async (req, res) => {
  const token = req.cookies?.[COOKIE.refresh];
  try {
    const p = jwt.verify(token, config.refreshSecret);
    await User.updateOne({ _id: p.sub }, { $inc: { tokenVersion: 1 } }); // revoke refresh tokens
  } catch { /* already logged out */ }
  clearCookies(res);
  res.json({ ok: true });
}));

r.get('/me', authenticate, (req, res) => res.json({ user: publicUser(req.user) }));

export default r;
