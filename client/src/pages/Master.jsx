import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { ExamPicker, useCatalog, Pager, Chip, useAct, useToast } from '../ui.jsx';

export function Registrations() {
  const act = useAct(); const toast = useToast(); const { examId, subjects } = useCatalog();
  const [picked, setPicked] = useState([]); const [page, setPage] = useState(1); const [data, setData] = useState({ items: [], total: 0 });
  const load = useCallback(() => { if (examId) api.get('/registrations', { params: { examId, page, size: 25 } }).then((r) => setData(r.data)); }, [examId, page]);
  useEffect(() => { load(); }, [load]);
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const register = async () => {
    const d = await act(() => api.post('/registrations/bulk', { examId, subjectIds: picked, all: true }));
    if (d) { toast(`${d.created} new registrations (${d.considered - d.created} already existed). A paper is created for each.`); load(); }
  };
  return (<>
    <h1>Registrations</h1>
    <p className="sub">A registration links a student to a subject in an examination, and creates exactly one paper record. Running it again is safe: existing registrations are skipped.</p>
    <ExamPicker />
    <div className="panel">
      <h2 style={{ marginBottom: '.6rem' }}>Register all students for</h2>
      <div className="row noflex" style={{ marginBottom: '.9rem' }}>{subjects.map((s) => <label key={s._id} className="check"><input type="checkbox" checked={picked.includes(s._id)} onChange={() => toggle(s._id)} />{s.code} {s.name}</label>)}</div>
      {!subjects.length && <p className="muted">Add subjects under Exams and subjects first.</p>}
      <button disabled={!picked.length || !examId} onClick={register}>Register</button>
    </div>
    <div className="panel tablewrap"><table><thead><tr><th>Roll no.</th><th>Student</th><th>Subject</th></tr></thead>
      <tbody>{data.items.map((r) => <tr key={r._id}><td>{r.student.rollNo}</td><td>{r.student.name}</td><td>{r.subject.code} {r.subject.name}</td></tr>)}</tbody></table>
      {!data.items.length && <div className="empty">No registrations for this examination.</div>}
      <Pager page={page} size={25} total={data.total} onPage={setPage} /></div>
  </>);
}

export function Students() {
  const { has } = useAuth(); const act = useAct();
  const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [data, setData] = useState({ items: [], total: 0 }); const [imp, setImp] = useState(null); const file = useRef(null);
  const load = useCallback(() => api.get('/students', { params: { q, page, size: 25 } }).then((r) => setData(r.data)), [q, page]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  const upload = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const fd = new FormData(); fd.append('file', f);
    const d = await act(() => api.post('/students/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } }));
    if (d) { setImp(d); load(); } file.current.value = '';
  };
  const add = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    if (await act(() => api.post('/students', { rollNo: f.get('rollNo'), name: f.get('name'), programme: f.get('programme') || undefined }), 'Student added')) { e.target.reset(); load(); }
  };
  const canEdit = has(R.SA, R.EA);
  return (<>
    <h1>Students</h1>
    <p className="sub">Import a CSV with the columns <span className="mono">rollNo, name, programme, email</span>. Rows with problems are reported and skipped; the rest are saved.</p>
    {canEdit && <div className="panel">
      <form className="row" onSubmit={add}><label>Roll no.<input name="rollNo" required /></label><label>Name<input name="name" required /></label><label>Programme<input name="programme" /></label><button>Add student</button></form>
      <div className="row noflex" style={{ marginTop: '.9rem' }}><input ref={file} type="file" accept=".csv,text/csv" onChange={upload} aria-label="Import CSV" /></div>
      {imp && <div style={{ marginTop: '.75rem' }}><strong>{imp.created}</strong> added, <strong>{imp.updated}</strong> updated, <strong className={imp.errors.length ? 'err' : ''}>{imp.errors.length}</strong> rows skipped.
        {imp.errors.length > 0 && <ul>{imp.errors.slice(0, 20).map((x) => <li key={x.row}>Row {x.row}: {x.message}</li>)}</ul>}</div>}
    </div>}
    <div className="panel tablewrap"><div className="row noflex" style={{ marginBottom: '.75rem' }}><input style={{ maxWidth: 300 }} placeholder="Search roll no. or name" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
      <table><thead><tr><th>Roll no.</th><th>Name</th><th>Programme</th></tr></thead><tbody>{data.items.map((s) => <tr key={s._id}><td>{s.rollNo}</td><td>{s.name}</td><td>{s.programme}</td></tr>)}</tbody></table>
      {!data.items.length && <div className="empty">No students found.</div>}<Pager page={page} size={25} total={data.total} onPage={setPage} /></div>
  </>);
}

export function Setup() {
  const act = useAct(); const { exams, subjects, reload } = useCatalog();
  const addExam = async (e) => { e.preventDefault(); const f = new FormData(e.target); if (await act(() => api.post('/examinations', { name: f.get('name'), academicPeriod: f.get('period'), centre: f.get('centre') || undefined }), 'Examination created')) { e.target.reset(); reload(); } };
  const addSubject = async (e) => { e.preventDefault(); const f = new FormData(e.target); if (await act(() => api.post('/subjects', { code: f.get('code'), name: f.get('name'), maxMarks: Number(f.get('max')) || 100 }), 'Subject added')) { e.target.reset(); reload(); } };
  const setStatus = async (id, status) => { if (await act(() => api.patch(`/examinations/${id}`, { status }), 'Updated')) reload(); };
  return (<div className="grid2">
    <section>
      <h1>Examinations</h1><p className="sub">v1 runs a single centre; the name is recorded on each exam.</p>
      <div className="panel"><form className="row" onSubmit={addExam}><label>Name<input name="name" required minLength={2} /></label><label>Academic period<input name="period" placeholder="2026-27" required /></label><label>Centre<input name="centre" placeholder="Main Centre" /></label><button>Create</button></form></div>
      <div className="panel tablewrap"><table><thead><tr><th>Name</th><th>Period</th><th>Status</th></tr></thead><tbody>{exams.map((x) => <tr key={x._id}><td>{x.name}</td><td>{x.academicPeriod}</td><td><select value={x.status} onChange={(e) => setStatus(x._id, e.target.value)} aria-label={`Status of ${x.name}`}>{['DRAFT', 'ACTIVE', 'CLOSED'].map((s) => <option key={s}>{s}</option>)}</select></td></tr>)}</tbody></table></div>
    </section>
    <section>
      <h1>Subjects</h1><p className="sub">Maximum marks limit what examiners can enter.</p>
      <div className="panel"><form className="row" onSubmit={addSubject}><label>Code<input name="code" required /></label><label>Name<input name="name" required /></label><label>Max marks<input name="max" type="number" min="1" defaultValue="100" /></label><button>Add</button></form></div>
      <div className="panel tablewrap"><table><thead><tr><th>Code</th><th>Name</th><th className="num">Max marks</th></tr></thead><tbody>{subjects.map((s) => <tr key={s._id}><td>{s.code}</td><td>{s.name}</td><td className="num">{s.maxMarks}</td></tr>)}</tbody></table></div>
    </section>
  </div>);
}
