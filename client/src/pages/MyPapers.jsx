import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { Chip, Modal, Pager, useAct, useToast } from '../ui.jsx';

function MarksModal({ paper, onClose, onDone }) {
  const act = useAct(); const toast = useToast();
  const [marks, setMarks] = useState(''); const [remark, setRemark] = useState('');
  const save = async (andSubmit) => {
    const value = Number(marks);
    if (marks === '' || Number.isNaN(value)) return toast('Enter a number', 'err');
    const ok = await act(() => api.put(`/marks/${paper.id}/draft`, { marks: value, remark: remark || undefined }));
    if (ok && andSubmit) { if (!(await act(() => api.post(`/marks/${paper.id}/submit`), 'Marks submitted'))) return; } else if (ok) toast('Draft saved');
    if (ok) onDone();
  };
  return (
    <Modal title={`Marks: ${paper.student.rollNo} · ${paper.subject.code}`} onClose={onClose}>
      <label>Marks out of {paper.maxMarks}<input type="number" min="0" max={paper.maxMarks} step="0.01" value={marks} onChange={(e) => setMarks(e.target.value)} autoFocus /></label>
      <label style={{ marginTop: '.75rem' }}>Remark (optional)<input value={remark} maxLength={300} onChange={(e) => setRemark(e.target.value)} /></label>
      <p className="muted">Once submitted, marks can only be changed if a controller reopens them.</p>
      <div className="row end"><button className="ghost" onClick={() => save(false)}>Save draft</button><button onClick={() => save(true)}>Save and submit</button></div>
    </Modal>
  );
}

export default function MyPapers() {
  const act = useAct();
  const [page, setPage] = useState(1); const [data, setData] = useState({ items: [], total: 0 }); const [status, setStatus] = useState(''); const [marksFor, setMarksFor] = useState(null);
  const load = useCallback(() => api.get('/papers', { params: { page, size: 25, ...(status && { correction: status }) } }).then((r) => setData(r.data)), [page, status]);
  useEffect(() => { load(); }, [load]);
  const go = async (fn, msg) => { if (await act(fn, msg)) load(); };

  return (<>
    <h1>My papers</h1>
    <p className="sub">Papers assigned to you. Receive each booklet, work through it, then enter and submit marks. Correction and marks are tracked separately.</p>
    <div className="panel"><label style={{ maxWidth: 240 }}>Correction status
      <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'REOPENED'].map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase().replace('_', ' ')}</option>)}</select></label></div>
    <div className="panel tablewrap">
      <table><thead><tr><th>Paper</th><th>Roll no.</th><th>Subject</th><th>Receipt</th><th>Correction</th><th>Marks</th><th>Approval</th><th /></tr></thead>
        <tbody>{data.items.map((p) => { const s = p.states; return (
          <tr key={p.id}>
            <td>#{String(p.paperNo).padStart(6, '0')}</td><td>{p.student.rollNo}</td><td>{p.subject.code}</td>
            <td><Chip v={s.assignment} /></td><td><Chip v={s.correction} /></td><td><Chip v={s.marks} /></td><td><Chip v={s.approval} /></td>
            <td className="noflex">
              {s.assignment === 'ASSIGNED' && <button className="sm" onClick={() => go(() => api.post(`/assignments/${p.id}/receipt`), 'Receipt confirmed')}>Confirm receipt</button>}
              {s.assignment === 'RECEIVED' && ['NOT_STARTED', 'REOPENED'].includes(s.correction) && <button className="sm" onClick={() => go(() => api.post(`/corrections/${p.id}/start`), 'Correction started')}>{s.correction === 'REOPENED' ? 'Resume' : 'Start'}</button>}
              {s.correction === 'IN_PROGRESS' && <button className="sm" onClick={() => go(() => api.post(`/corrections/${p.id}/complete`), 'Correction completed')}>Mark corrected</button>}
              {s.correction === 'COMPLETED' && ['NOT_ENTERED', 'DRAFT', 'REOPENED'].includes(s.marks) && <button className="sm" onClick={() => setMarksFor(p)}>{s.marks === 'DRAFT' ? 'Edit marks' : 'Enter marks'}</button>}
            </td></tr>); })}</tbody></table>
      {!data.items.length && <div className="empty">Nothing assigned to you yet.</div>}
      <Pager page={page} size={25} total={data.total} onPage={setPage} />
    </div>
    {marksFor && <MarksModal paper={marksFor} onClose={() => setMarksFor(null)} onDone={() => { setMarksFor(null); load(); }} />}
  </>);
}
