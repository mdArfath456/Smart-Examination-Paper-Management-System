import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { ExamPicker, useCatalog, Chip, Pager, human } from '../ui.jsx';
import PaperDetail from './PaperDetail.jsx';

const FILTERS = { collectionStatus: ['NOT_COLLECTED', 'COLLECTED', 'COLLECTION_EXCEPTION'], assignment: ['UNASSIGNED', 'ASSIGNED', 'RECEIVED'], correction: ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'REOPENED'], marks: ['NOT_ENTERED', 'DRAFT', 'SUBMITTED', 'REOPENED', 'RESUBMITTED'], approval: ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED_FOR_REVIEW'] };

export default function Papers() {
  const { has } = useAuth();
  const { examId } = useCatalog();
  const [subjectId, setSubjectId] = useState(''); const [f, setF] = useState({}); const [rollNo, setRollNo] = useState('');
  const [page, setPage] = useState(1); const [data, setData] = useState({ items: [], total: 0, size: 25 }); const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    if (!examId) return;
    const params = { examId, page, size: 25, ...(subjectId && { subjectId }), ...(rollNo && { rollNo }), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) };
    api.get('/papers', { params }).then((r) => setData(r.data));
  }, [examId, subjectId, f, rollNo, page]);
  useEffect(() => { setPage(1); }, [examId, subjectId, f, rollNo]);
  useEffect(() => { const t = setTimeout(load, rollNo ? 250 : 0); return () => clearTimeout(t); }, [load, rollNo]);

  return (<>
    <h1>Papers</h1>
    <p className="sub">Every answer booklet and where it stands in each stage. Select a row for its full history.</p>
    <ExamPicker subject subjectId={subjectId} setSubjectId={setSubjectId} />
    <div className="panel">
      <div className="row">
        <label>Roll number<input value={rollNo} onChange={(e) => setRollNo(e.target.value)} placeholder="Search…" /></label>
        {Object.entries(FILTERS).map(([k, vals]) => (
          <label key={k}>{human(k.replace('Status', ''))}<select value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">Any</option>{vals.map((v) => <option key={v} value={v}>{human(v)}</option>)}</select></label>))}
        {has(R.SA, R.EA, R.CT, R.AU) && <a className="noflex" href={`/api/v1/reports/papers.csv?examId=${examId}`}><button className="ghost" type="button">Export CSV</button></a>}
      </div>
    </div>
    <div className="panel tablewrap">
      <table><thead><tr><th>Paper</th><th>Roll no.</th><th>Student</th><th>Subject</th><th>Collection</th><th>Examiner</th><th>Correction</th><th>Marks</th><th>Approval</th></tr></thead>
        <tbody>{data.items.map((p) => (
          <tr key={p.id} className="click" tabIndex={0} onClick={() => setOpen(p.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(p.id)}>
            <td>#{String(p.paperNo).padStart(6, '0')}</td><td>{p.student.rollNo}</td><td>{p.student.name}</td><td>{p.subject.code}</td>
            <td><Chip v={p.states.collectionStatus} /></td><td>{p.assignedTo?.name || <span className="muted">–</span>}</td>
            <td><Chip v={p.states.correction} /></td><td><Chip v={p.states.marks} /></td><td><Chip v={p.states.approval} /></td></tr>))}</tbody></table>
      {!data.items.length && <div className="empty">No papers match.</div>}
      <Pager page={page} size={data.size || 25} total={data.total} onPage={setPage} />
    </div>
    {open && <PaperDetail id={open} onClose={() => setOpen(null)} onChanged={load} />}
  </>);
}
