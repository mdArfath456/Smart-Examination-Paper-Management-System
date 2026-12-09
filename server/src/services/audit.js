import { AuditLog } from '../models/index.js';

// Append-only: there is no update/delete path for audit logs anywhere in the API.
export async function audit(req, entry) {
  try {
    await AuditLog.create({
      actor: req.user?._id,
      actorEmail: req.user?.email,
      correlationId: req.id,
      ip: req.ip,
      userAgent: (req.get?.('user-agent') || '').slice(0, 200),
      ...entry,
    });
  } catch (e) {
    console.error('audit write failed', e.message);
  }
}
