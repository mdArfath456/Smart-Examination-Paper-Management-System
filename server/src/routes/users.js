import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, ROLES } from '../models/index.js';
import { requireRoles } from '../middleware/auth.js';
import { HttpError, ROLE, validate, wrap, objectId } from '../utils.js';
import { audit } from '../services/audit.js';
import { publicUser } from './auth.js';

const r = Router();
const pw = z.string().min(8).max(100).regex(/[A-Za-z]/, 'Needs a letter').regex(/\d/, 'Needs a digit');

// Examiner list is needed by admins for assignment
r.get('/', requireRoles(ROLE.SA, ROLE.EA), wrap(async (req, res) => {
  const q = {};
  if (req.query.role) q.roles = String(req.query.role);
  if (!req.user.roles.includes(ROLE.SA)) q.roles = ROLE.EX; // EA sees examiners only
  res.json({ items: (await User.find(q).sort('name')).map((u) => ({ ...publicUser(u), active: u.active })) });
}));

r.post('/', requireRoles(ROLE.SA), wrap(async (req, res) => {
  const b = validate(z.object({
    name: z.string().min(1).max(100), email: z.string().email(), password: pw,
    roles: z.array(z.enum(ROLES)).min(1),
  }), req.body);
  const u = await User.create({ name: b.name, email: b.email, roles: b.roles, passwordHash: await bcrypt.hash(b.password, 10) });
  await audit(req, { action: 'USER_CREATE', entity: 'User', entityId: String(u._id), meta: { roles: b.roles } });
  res.status(201).json({ user: { ...publicUser(u), active: u.active } });
}));

r.patch('/:id', requireRoles(ROLE.SA), wrap(async (req, res) => {
  const id = validate(objectId, req.params.id);
  const b = validate(z.object({
    name: z.string().min(1).max(100).optional(), roles: z.array(z.enum(ROLES)).min(1).optional(),
    active: z.boolean().optional(), password: pw.optional(),
  }), req.body);
  if (String(req.user._id) === id && (b.active === false || (b.roles && !b.roles.includes(ROLE.SA)))) {
    throw new HttpError(409, 'SELF_LOCKOUT', 'You cannot disable or demote your own account');
  }
  const set = { ...b }; delete set.password;
  const inc = {};
  if (b.password) { set.passwordHash = await bcrypt.hash(b.password, 10); inc.tokenVersion = 1; }
  if (b.active === false) inc.tokenVersion = 1;
  const u = await User.findByIdAndUpdate(id, { $set: set, ...(Object.keys(inc).length && { $inc: inc }) }, { new: true });
  if (!u) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  await audit(req, { action: 'USER_UPDATE', entity: 'User', entityId: id, meta: { fields: Object.keys(b).filter((k) => k !== 'password'), passwordReset: !!b.password } });
  res.json({ user: { ...publicUser(u), active: u.active } });
}));

export default r;
