import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api, { errMsg } from './api.js';

const GOOD = ['COLLECTED', 'VERIFIED', 'RECEIVED', 'COMPLETED', 'SUBMITTED', 'RESUBMITTED', 'APPROVED', 'ACTIVE', 'VALID'];
const WARN = ['IN_PROGRESS', 'DRAFT', 'ASSIGNED', 'PENDING', 'REOPENED', 'RETURNED_FOR_REVIEW', 'REASSIGNMENT_PENDING', 'DUPLICATE_EVENT', 'ALREADY_PROCESSED', 'REPLACED'];
const BAD = ['REJECTED', 'REVIEW_REQUIRED', 'COLLECTION_EXCEPTION', 'INVALID', 'MISMATCH', 'REVOKED'];
export const human = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '');
export const fmt = (d) => (d ? new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '–');

export const Chip = ({ v }) => <span className={`chip ${GOOD.includes(v) ? 'good' : WARN.includes(v) ? 'warn' : BAD.includes(v) ? 'bad' : ''}`}>{human(v)}</span>;

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button className="ghost" onClick={onClose} aria-label="Close">Close</button></header>
        {children}
      </div>
    </div>
  );
}

const ToastCtx = createContext(null);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [t, setT] = useState(null);
  const show = useCallback((msg, kind = 'ok') => { setT({ msg, kind, id: Date.now() }); }, []);
  useEffect(() => { if (!t) return; const id = setTimeout(() => setT(null), 4000); return () => clearTimeout(id); }, [t]);
  return <ToastCtx.Provider value={show}>{children}{t && <div className={`toast ${t.kind}`} role="status">{t.msg}</div>}</ToastCtx.Provider>;
}

// Wraps an API call: shows errors as toasts, returns data or undefined
export function useAct() {
  const toast = useToast();
  return useCallback(async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) toast(okMsg); return r?.data ?? true; }
    catch (e) { toast(errMsg(e), 'err'); }
  }, [toast]);
}

const CatCtx = createContext(null);
export const useCatalog = () => useContext(CatCtx);
export function CatalogProvider({ children }) {
  const [exams, setExams] = useState([]); const [subjects, setSubjects] = useState([]);
  const [examId, setExamIdState] = useState(sessionStorage.getItem('examId') || '');
  const load = useCallback(async () => {
    const [e, s] = await Promise.all([api.get('/examinations'), api.get('/subjects')]);
    setExams(e.data.items); setSubjects(s.data.items);
    setExamIdState((cur) => (e.data.items.some((x) => x._id === cur) ? cur : e.data.items[0]?._id || ''));
  }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);
  const setExamId = (id) => { sessionStorage.setItem('examId', id); setExamIdState(id); };
  return <CatCtx.Provider value={{ exams, subjects, examId, setExamId, reload: load }}>{children}</CatCtx.Provider>;
}

export function ExamPicker({ subject, subjectId, setSubjectId, all }) {
  const { exams, subjects, examId, setExamId } = useCatalog();
  return (
    <div className="picker">
      <label>Examination
        <select value={examId} onChange={(e) => setExamId(e.target.value)}>{exams.map((e) => <option key={e._id} value={e._id}>{e.name} ({e.academicPeriod})</option>)}</select>
      </label>
      {subject && (
        <label>Subject
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            {all !== false && <option value="">All subjects</option>}
            {subjects.map((s) => <option key={s._id} value={s._id}>{s.code} – {s.name}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

export function Pager({ page, size, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pager">
      <span>{total} records</span>
      <button className="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>Page {page} of {pages}</span>
      <button className="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

export function usePrompt() {
  const [state, setState] = useState(null);
  const ask = (opts) => new Promise((resolve) => setState({ ...opts, resolve }));
  const node = state && (
    <Modal title={state.title} onClose={() => { state.resolve(null); setState(null); }}>
      <form onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.target).get('text'); state.resolve(v); setState(null); }}>
        <label>{state.label}<textarea name="text" required minLength={state.min ?? 5} maxLength={300} rows={3} autoFocus /></label>
        <div className="row end"><button type="submit">{state.confirm || 'Confirm'}</button></div>
      </form>
    </Modal>
  );
  return [ask, node];
}
