import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { ExamPicker, useCatalog, fmt, useAct, useToast } from '../ui.jsx';

export default function Barcodes() {
  const act = useAct(); const toast = useToast(); const { examId } = useCatalog();
  const [subjectId, setSubjectId] = useState(''); const [batches, setBatches] = useState([]);
  const load = useCallback(() => { if (examId) api.get('/barcodes/batches', { params: { examId } }).then((r) => setBatches(r.data.items)); }, [examId]);
  useEffect(() => { load(); }, [load]);
  const generate = async () => {
    const d = await act(() => api.post('/barcodes/generate', { examId, subjectId: subjectId || undefined }));
    if (!d) return;
    if (!d.count) return toast('Every paper already has an active barcode');
    toast(`${d.count} barcodes generated`); load();
    window.open(`/api/v1/barcodes/batches/${d.batchId}/labels.pdf`, '_blank');
  };
  return (<>
    <h1>Barcodes</h1>
    <p className="sub">Each paper gets one random QR code that holds no personal data. Generating again only creates codes for papers that have none. To replace a damaged label, open the paper and choose reprint.</p>
    <ExamPicker subject subjectId={subjectId} setSubjectId={setSubjectId} />
    <div className="panel"><button onClick={generate}>Generate labels for missing barcodes</button></div>
    <div className="panel tablewrap"><header><h2>Print batches</h2></header>
      <table><thead><tr><th>Created</th><th>Type</th><th>Subject</th><th className="num">Labels</th><th>By</th><th>Reason</th><th /></tr></thead>
        <tbody>{batches.map((b) => <tr key={b._id}><td>{fmt(b.createdAt)}</td><td>{b.kind === 'REPRINT' ? 'Reprint' : 'Initial'}</td><td>{b.subject?.code || 'All'}</td><td className="num">{b.count}</td><td>{b.createdBy?.name}</td><td className="muted">{b.reason}</td>
          <td><a href={`/api/v1/barcodes/batches/${b._id}/labels.pdf`} target="_blank" rel="noreferrer">Open PDF</a></td></tr>)}</tbody></table>
      {!batches.length && <div className="empty">No batches yet.</div>}</div>
  </>);
}
