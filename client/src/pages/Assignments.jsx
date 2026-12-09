import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { ExamPicker, useCatalog, fmt, useAct } from '../ui.jsx';

export default function Assignments() {
  const act = useAct(); const { examId } = useCatalog();
  const [subjectId, setSubjectId] = useState(''); const [examiners, setExaminers] = useState([]); const [examinerId, setExaminerId] = useState('');
  const [limit, setLimit] = useState(20); const [available, setAvailable] = useState(0); const [batches, setBatches] = useState([]);
  const load = useCallback(() => {
    if (examId) api.get('/assignments/stats', { params: { examId, ...(subjectId && { subjectId }) } }).then((r) => setAvailable(r.data.available));
    api.get('/assignments/batches').then((r) => setBatches(r.data.items));
  }, [examId, subjectId]);
  useEffect(() => { api.get('/users?role=EXAMINER').then((r) => { setExaminers(r.data.items.filter((u) => u.active)); setExaminerId((c) => c || r.data.items[0]?.id || ''); }); }, []);
  useEffect(() => { load(); }, [load]);

  const assign = async () => {
    const d = await act(() => api.post('/assignments', { examId, subjectId: subjectId || undefined, examinerId, limit: Number(limit) }));
    if (d) { await act(async () => ({ data: 1 }), `${d.assigned} papers assigned${d.skipped ? `, ${d.skipped} skipped` : ''}`); load(); }
  };
  return (<>
    <h1>Assignments</h1>
    <p className="sub">Hand collected booklets to an examiner in a batch. Only collected, unassigned papers are eligible. The examiner confirms receipt on their side.</p>
    <ExamPicker subject subjectId={subjectId} setSubjectId={setSubjectId} />
    <div className="panel">
      <p style={{ marginTop: 0 }}><strong>{available}</strong> collected papers are waiting for an examiner.</p>
      <div className="row">
        <label>Examiner<select value={examinerId} onChange={(e) => setExaminerId(e.target.value)}>{examiners.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label>How many papers<input type="number" min="1" max="500" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
        <button onClick={assign} disabled={!examinerId || !available}>Assign batch</button>
      </div>
    </div>
    <div className="panel tablewrap"><header><h2>Recent batches</h2></header>
      <table><thead><tr><th>When</th><th>Type</th><th>Examiner</th><th>Subject</th><th>By</th><th>Note</th></tr></thead>
        <tbody>{batches.map((b) => <tr key={b._id}><td>{fmt(b.createdAt)}</td><td>{b.kind === 'REASSIGN' ? 'Reassigned' : 'Assigned'}</td><td>{b.examiner?.name}</td><td>{b.subject?.code || 'All'}</td><td>{b.createdBy?.name}</td><td className="muted">{b.reason}</td></tr>)}</tbody></table>
      {!batches.length && <div className="empty">No batches yet.</div>}</div>
  </>);
}
