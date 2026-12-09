import { useEffect, useState } from 'react';
import api from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { ExamPicker, useCatalog, Chip } from '../ui.jsx';

const STAGES = [
  ['Collected', (s) => s.counts.collectionStatus?.COLLECTED],
  ['Assigned to examiner', (s) => s.total - (s.counts.assignment?.UNASSIGNED || 0)],
  ['Correction completed', (s) => s.counts.correction?.COMPLETED],
  ['Marks submitted', (s) => (s.counts.marks?.SUBMITTED || 0) + (s.counts.marks?.RESUBMITTED || 0)],
  ['Approved', (s) => s.counts.approval?.APPROVED],
];

export default function Dashboard() {
  const { has, user } = useAuth();
  const { examId } = useCatalog();
  const [s, setS] = useState(null); const [scans, setScans] = useState(null);
  const operatorOnly = has(R.OP) && !has(R.SA, R.EA, R.CT, R.AU, R.EX);

  useEffect(() => {
    if (operatorOnly) { api.get('/scans?today=true&limit=10').then((r) => setScans(r.data)); return; }
    if (examId) api.get(`/reports/summary?examId=${examId}`).then((r) => setS(r.data)).catch(() => setS(null));
  }, [examId, operatorOnly]);

  if (operatorOnly) {
    const t = scans?.tally || {};
    const sum = Object.values(t).reduce((a, b) => a + b, 0);
    return (<>
      <h1>Today’s shift</h1><p className="sub">Scans you have made since midnight.</p>
      <div className="kpis">
        <div><strong>{sum}</strong><span>scans</span></div><div><strong>{t.VALID || 0}</strong><span>successful</span></div>
        <div><strong>{(t.INVALID || 0) + (t.MISMATCH || 0)}</strong><span>invalid or mismatched</span></div>
        <div><strong>{(t.DUPLICATE_EVENT || 0) + (t.ALREADY_PROCESSED || 0)}</strong><span>duplicates</span></div>
      </div>
      <div className="panel"><header><h2>Recent scans</h2></header>
        {scans?.items?.length ? <table><tbody>{scans.items.map((x) => (
          <tr key={x._id}><td>{new Date(x.createdAt).toLocaleTimeString()}</td><td>{x.paper?.student?.rollNo || <span className="muted">unknown code</span>}</td><td>{x.stage.toLowerCase()}</td><td><Chip v={x.result} /></td></tr>))}</tbody></table>
          : <div className="empty">No scans yet today.</div>}</div>
    </>);
  }

  const max = s?.total || 1;
  return (<>
    <h1>{has(R.EX) && !has(R.SA, R.EA, R.CT, R.AU) ? `Your workload, ${user.name.split(' ')[0]}` : 'Progress'}</h1>
    <p className="sub">Counts come straight from the paper records, so every stage reconciles to the same total.</p>
    <ExamPicker />
    {!s ? <div className="empty">No data for this examination yet.</div> : (<>
      <div className="kpis">
        <div><strong>{s.total}</strong><span>papers registered</span></div>
        <div><strong>{s.total - (s.counts.collectionStatus?.COLLECTED || 0)}</strong><span>not yet collected</span></div>
        <div><strong>{s.awaitingApproval}</strong><span>awaiting final approval</span></div>
        {s.reconciliation && <div><strong>{s.reconciliation.papersWithoutBarcode}</strong><span>without a barcode</span></div>}
        {s.invalidScans !== undefined && <div><strong>{s.invalidScans}</strong><span>invalid / mismatched scans</span></div>}
        {s.duplicateScans !== undefined && <div><strong>{s.duplicateScans}</strong><span>duplicate scans</span></div>}
      </div>
      <div className="panel"><header><h2>Pipeline</h2></header>
        <div className="bars">{STAGES.map(([label, fn]) => { const n = fn(s) || 0; return (
          <div className="bar" key={label}><span>{label}</span><div className="track"><div className="fill" style={{ width: `${(n / max) * 100}%` }} /></div><span className="num">{n} / {s.total}</span></div>); })}</div>
      </div>
      <div className="panel"><header><h2>By subject</h2></header>
        <div className="tablewrap"><table><thead><tr><th>Subject</th><th className="num">Papers</th><th className="num">Collected</th><th className="num">Assigned</th><th className="num">Corrected</th><th className="num">Marks in</th><th className="num">Approved</th></tr></thead>
          <tbody>{s.bySubject.map((r) => <tr key={r.subject}><td>{r.subject} <span className="muted">{r.name}</span></td><td className="num">{r.total}</td><td className="num">{r.collected}</td><td className="num">{r.assigned}</td><td className="num">{r.corrected}</td><td className="num">{r.marksSubmitted}</td><td className="num">{r.approved}</td></tr>)}</tbody></table></div>
      </div>
    </>)}
  </>);
}
