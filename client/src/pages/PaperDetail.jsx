import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { Chip, Modal, fmt, human, useAct, usePrompt } from '../ui.jsx';

const DIMS = [['collectionStatus', 'Collection'], ['verification', 'Verification'], ['assignment', 'Assignment'], ['correction', 'Correction'], ['marks', 'Marks'], ['approval', 'Approval']];

export default function PaperDetail({ id, onClose, onChanged }) {
  const { has } = useAuth();
  const act = useAct();
  const [d, setD] = useState(null);
  const [ask, promptNode] = usePrompt();
  const load = useCallback(() => api.get(`/papers/${id}`).then((r) => setD(r.data)), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Modal title="Paper" onClose={onClose}><p className="muted">Loading…</p></Modal>;
  const p = d.paper;

  const run = async (fn, msg) => { if (await act(fn, msg)) { await load(); onChanged?.(); } };
  const withReason = async (title, label, fn, msg) => { const t = await ask({ title, label }); if (t) run(() => fn(t), msg); };

  return (
    <Modal title={`Paper #${String(p.paperNo).padStart(6, '0')}`} onClose={onClose} wide>
      <p style={{ margin: '0 0 .75rem' }}><strong>{p.student?.rollNo}</strong> {p.student?.name} · {p.subject?.code} {p.subject?.name} · {p.exam?.name}</p>
      <div className="states">{DIMS.map(([k, l]) => <span key={k} title={l}><span className="muted">{l}: </span><Chip v={p.states[k]} /></span>)}</div>
      <p style={{ margin: '.75rem 0' }}>Next: <strong>{p.nextAction}</strong>{p.assignedTo && <> · Examiner: {p.assignedTo.name}</>}</p>

      <div className="row noflex" style={{ marginBottom: '1rem' }}>
        {has(R.SA, R.EA) && <button className="ghost sm" onClick={() => withReason('Reprint barcode', 'Reason for reprint (the old code stops working)', (reason) => api.post(`/barcodes/papers/${id}/reprint`, { reason }).then((r) => { window.open(`/api/v1/barcodes/batches/${r.data.batchId}/labels.pdf`, '_blank'); return r; }), 'New barcode issued')}>Reprint barcode</button>}
        {has(R.OP, R.EA) && p.states.collectionStatus !== 'COLLECTED' && <button className="ghost sm" onClick={() => withReason('Collect without scanning', 'Why could the barcode not be scanned?', (reason) => api.post('/scans/manual-collection', { paperId: id, reason }), 'Collected manually')}>Collect manually</button>}
        {has(R.OP, R.EX, R.EA, R.CT) && p.states.verification !== 'REVIEW_REQUIRED' && <button className="ghost sm" onClick={() => withReason('Report a problem', 'What is wrong with this paper?', (note) => api.post(`/papers/${id}/exception`, { note }), 'Flagged for review')}>Report problem</button>}
        {has(R.CT) && p.states.verification === 'REVIEW_REQUIRED' && <button className="ghost sm" onClick={() => withReason('Resolve problem', 'How was it resolved?', (note) => api.post(`/papers/${id}/exception/resolve`, { note }), 'Resolved')}>Resolve problem</button>}
        {has(R.EA, R.CT) && p.states.correction === 'COMPLETED' && p.states.approval !== 'APPROVED' && <button className="ghost sm" onClick={() => withReason('Reopen correction', 'Reason for reopening', (reason) => api.post(`/corrections/${id}/reopen`, { reason }), 'Reopened')}>Reopen correction</button>}
        {has(R.EA, R.CT) && ['SUBMITTED', 'RESUBMITTED'].includes(p.states.marks) && p.states.approval !== 'APPROVED' && <button className="ghost sm" onClick={() => withReason('Reopen marks', 'Reason for reopening marks', (reason) => api.post(`/marks/${id}/reopen`, { reason }), 'Marks reopened')}>Reopen marks</button>}
      </div>

      <div className="grid2">
        <section><h2>Timeline</h2>
          <ul className="timeline" style={{ marginTop: '.6rem' }}>
            {d.history.length ? d.history.map((h) => <li key={h._id}><strong>{human(h.action.replace(/_/g, ' '))}</strong> · {human(h.field.replace('Status', ''))}: {human(h.from)} → {human(h.to)}<br /><span className="muted">{h.actor?.name} · {fmt(h.createdAt)}{h.reason ? ` · “${h.reason}”` : ''}</span></li>) : <li className="muted">No transitions yet</li>}
          </ul></section>
        <section>
          {d.marks && <><h2>Marks (out of {p.maxMarks})</h2>
            <table style={{ margin: '.6rem 0 1rem' }}><tbody>{d.marks.length ? d.marks.map((m) => <tr key={m._id}><td>v{m.version}</td><td className="num"><strong>{m.marks}</strong></td><td><Chip v={m.status} /></td><td className="muted">{m.enteredBy?.name}</td></tr>) : <tr><td className="muted">Nothing entered</td></tr>}</tbody></table></>}
          {d.approvals && <><h2>Approval decisions</h2>
            <table style={{ margin: '.6rem 0 1rem' }}><tbody>{d.approvals.length ? d.approvals.map((a) => <tr key={a._id}><td><Chip v={a.decision} /></td><td>{a.decidedBy?.name}<br /><span className="muted">{a.comment}</span></td></tr>) : <tr><td className="muted">None yet</td></tr>}</tbody></table></>}
          {d.scans && <><h2>Recent scans</h2>
            <table style={{ margin: '.6rem 0 1rem' }}><tbody>{d.scans.length ? d.scans.slice(0, 6).map((s) => <tr key={s._id}><td>{s.stage.toLowerCase()}</td><td><Chip v={s.result} /></td><td className="muted">{s.user?.name}</td></tr>) : <tr><td className="muted">None</td></tr>}</tbody></table></>}
          {d.barcodes && <><h2>Barcodes</h2>
            <table style={{ margin: '.6rem 0' }}><tbody>{d.barcodes.map((b) => <tr key={b._id}><td><Chip v={b.status} /></td><td className="muted">{fmt(b.createdAt)}{b.reason ? ` · ${b.reason}` : ''}</td></tr>)}</tbody></table></>}
        </section>
      </div>
      {promptNode}
    </Modal>
  );
}
