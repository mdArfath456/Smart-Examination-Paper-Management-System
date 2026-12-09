import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { ExamPicker, useCatalog, Pager, useAct, usePrompt } from '../ui.jsx';

export default function Approvals() {
  const { has } = useAuth(); const act = useAct(); const { examId } = useCatalog();
  const [page, setPage] = useState(1); const [data, setData] = useState({ items: [], total: 0 }); const [ask, promptNode] = usePrompt();
  const load = useCallback(() => { if (examId) api.get('/approvals/pending', { params: { examId, page, size: 25 } }).then((r) => setData(r.data)); }, [examId, page]);
  useEffect(() => { load(); }, [load]);
  const decide = async (id, decision, needsComment) => {
    let comment;
    if (needsComment) { comment = await ask({ title: decision === 'REJECTED' ? 'Reject marks' : 'Return for review', label: 'Comment for the examiner' }); if (!comment) return; }
    if (await act(() => api.post(`/approvals/${id}`, { decision, comment }), 'Decision recorded')) load();
  };
  return (<>
    <h1>Final approval</h1>
    <p className="sub">Papers with submitted marks that are waiting for a decision. The person who submitted marks cannot approve them.</p>
    <ExamPicker />
    <div className="panel tablewrap">
      <table><thead><tr><th>Paper</th><th>Roll no.</th><th>Subject</th><th>Examiner</th><th className="num">Marks</th><th>Version</th><th /></tr></thead>
        <tbody>{data.items.map((p) => (
          <tr key={p.id}><td>#{String(p.paperNo).padStart(6, '0')}</td><td>{p.student.rollNo}</td><td>{p.subject.code}</td><td>{p.assignedTo?.name}</td>
            <td className="num"><strong>{p.marks}</strong> / {p.maxMarks}</td><td>v{p.marksVersion}</td>
            <td className="noflex">{has(R.CT) && <div className="row noflex"><button className="sm" onClick={() => decide(p.id, 'APPROVED')}>Approve</button><button className="ghost sm" onClick={() => decide(p.id, 'RETURNED_FOR_REVIEW', true)}>Return</button><button className="danger sm" onClick={() => decide(p.id, 'REJECTED', true)}>Reject</button></div>}</td></tr>))}</tbody></table>
      {!data.items.length && <div className="empty">Nothing is waiting for approval.</div>}
      <Pager page={page} size={25} total={data.total} onPage={setPage} />
    </div>
    {promptNode}
  </>);
}
