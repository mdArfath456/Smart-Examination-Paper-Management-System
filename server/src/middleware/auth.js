import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { User } from '../models/index.js';
import { HttpError, wrap } from '../utils.js';

export const COOKIE = { access: 'at', refresh: 'rt' };

export function issueCookies(res, user) {
  const base = { httpOnly: true, sameSite: 'strict', secure: config.prod };
  const at = jwt.sign({ sub: String(user._id) }, config.accessSecret, { expiresIn: config.accessTtl });
  const rt = jwt.sign({ sub: String(user._id), tv: user.tokenVersion }, config.refreshSecret, { expiresIn: config.refreshTtl });
  res.cookie(COOKIE.access, at, { ...base, maxAge: 15 * 60 * 1000 });
  res.cookie(COOKIE.refresh, rt, { ...base, path: '/api/v1/auth', maxAge: 7 * 24 * 3600 * 1000 });
}

export const clearCookies = (res) => {
  res.clearCookie(COOKIE.access);
  res.clearCookie(COOKIE.refresh, { path: '/api/v1/auth' });
};

export const authenticate = wrap(async (req, _res, next) => {
  const bearer = req.get('authorization')?.replace(/^Bearer /, '');
  const token = req.cookies?.[COOKIE.access] || bearer;
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Login required');
  let payload;
  try { payload = jwt.verify(token, config.accessSecret); }
  catch { throw new HttpError(401, 'TOKEN_EXPIRED', 'Session expired'); }
  const user = await User.findById(payload.sub);
  if (!user || !user.active) throw new HttpError(401, 'UNAUTHENTICATED', 'Account disabled');
  req.user = user;
  next();
});

// Role check is enforced here on the server; the UI only mirrors it.
export const requireRoles = (...roles) => (req, _res, next) => {
  if (!req.user.roles.some((r) => roles.includes(r))) {
    return next(new HttpError(403, 'FORBIDDEN', 'You do not have permission for this action'));
  }
  next();
};

export const hasRole = (user, ...roles) => user.roles.some((r) => roles.includes(r));
