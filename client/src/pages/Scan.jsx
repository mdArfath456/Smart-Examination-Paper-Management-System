import { useCallback, useEffect, useRef, useState } from 'react';
import api, { errMsg } from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { ExamPicker, useCatalog, Chip, human } from '../ui.jsx';
import PaperDetail from './PaperDetail.jsx';

const STAMP = {
  VALID: ['Valid', 'good'], INVALID: ['Invalid', 'bad'], MISMATCH: ['Mismatch', 'bad'], REVIEW_REQUIRED: ['Review', 'bad'],
  DUPLICATE_EVENT: ['Double scan', 'warn'], ALREADY_PROCESSED: ['Already done', 'warn'], PENDING: ['Pending', 'warn'],
};

export default function Scan() {
  const { has } = useAuth();
  const { examId } = useCatalog();
  const stages = [
    ...(has(R.OP, R.EA) ? [['COLLECTION', 'Collect papers']] : []),
    ...(has(R.EX) ? [['RECEIPT', 'Confirm receipt']] : []),
    ...(has(R.OP, R.EA, R.CT, R.AU, R.SA) ? [['VERIFY', 'Check status']] : []),
  ];
  const [stage, setStage] = useState(stages[0][0]);
  const [subjectId, setSubjectId] = useState('');
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState([]);
  const [open, setOpen] = useState(null);
  const [cam, setCam] = useState(false); const [camErr, setCamErr] = useState('');
  const input = useRef(null);
  const busyRef = useRef(false);

  const submit = useCallback(async (raw) => {
    const value = (raw ?? '').trim();
    if (!value || busyRef.current || !examId) return;
    busyRef.current = true; setBusy(true);
    try {
      const { data } = await api.post('/scans', { code: value, examId, subjectId: subjectId || undefined, stage, idempotencyKey: crypto.randomUUID() });
      setResult({ ...data, n: Date.now() });
      setLog((l) => [{ t: new Date(), code: value, r: data.result, who: data.paper?.student?.rollNo }, ...l].slice(0, 8));
    } catch (e) { setResult({ result: 'ERROR', message: errMsg(e) }); }
    finally { busyRef.current = false; setBusy(false); setCode(''); input.current?.focus(); }
  }, [examId, subjectId, stage]);

  // Camera scanning (lazy-loaded). USB scanners just type into the focused field + Enter.
  const submitRef = useRef(submit); submitRef.current = submit;
  useEffect(() => {
    if (!cam) return;
    let scanner; let stopped = false; let last = 0;
    (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        scanner = new Html5Qrcode('reader');
        await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } }, (text) => {
          if (Date.now() - last < 2500) return; last = Date.now(); submitRef.current(text);
        }, () => {});
        if (stopped) await scanner.stop();
      } catch (e) { setCamErr(/denied|permission/i.test(String(e)) ? 'Camera permission was denied. Allow it in the browser, or type the code instead.' : `Camera unavailable: ${String(e).slice(0, 120)}`); setCam(false); }
    })();
    return () => { stopped = true; scanner?.isScanning && scanner.stop().then(() => scanner.clear()).catch(() => {}); };
  }, [cam]);

  useEffect(() => { input.current?.focus(); }, [stage]);
  const [label, tone] = result ? (STAMP[result.result] || ['Error', 'bad']) : [];
  const p = result?.paper;

  return (<>
    <h1>Scan</h1>
    <p className="sub">Point a USB scanner at a label (the field stays focused) or use the camera. Typing the printed code and pressing Enter works too.</p>
    <ExamPicker subject subjectId={subjectId} setSubjectId={setSubjectId} />
    <div className="scan">
      <div className="panel scanbox">
        <label>What are you doing?
          <select value={stage} onChange={(e) => { setStage(e.target.value); setResult(null); }}>{stages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <form onSubmit={(e) => { e.preventDefault(); submit(code); }} style={{ marginTop: '.9rem' }}>
          <label>Barcode<input ref={input} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck="false" placeholder="Scan or type code" disabled={busy} /></label>
        </form>
        <div className="row noflex" style={{ marginTop: '.75rem' }}>
          <button className="ghost" onClick={() => { setCamErr(''); setCam((c) => !c); }}>{cam ? 'Stop camera' : 'Use camera'}</button>
        </div>
        {camErr && <p className="err" role="alert">{camErr}</p>}
        {cam && <div id="reader" />}
        {log.length > 0 && <><h2 style={{ marginTop: '1.25rem' }}>This session</h2>
          <table><tbody>{log.map((x, i) => <tr key={i}><td>{x.t.toLocaleTimeString()}</td><td>{x.who || <span className="muted">?</span>}</td><td><Chip v={x.r} /></td></tr>)}</tbody></table></>}
      </div>

      <div className="panel stampwrap" aria-live="polite">
        {!result ? <p className="muted">Waiting for a scan…</p> : (
          <div className="result" key={result.n}>
            <span className={`stamp ${tone}`}>{label}</span>
            <h3>{result.message}</h3>
            {p && <>
              <dl><dt>Roll no.</dt><dd>{p.student?.rollNo} · {p.student?.name}</dd><dt>Subject</dt><dd>{p.subject?.code} {p.subject?.name}</dd>
                <dt>Paper</dt><dd>#{String(p.paperNo).padStart(6, '0')}</dd><dt>Next step</dt><dd>{p.nextAction}</dd></dl>
              <div className="states">{Object.entries(p.states).map(([k, v]) => <Chip key={k} v={v} />)}</div>
              {has(R.SA, R.EA, R.CT, R.AU, R.OP) && <p><button className="ghost sm" onClick={() => setOpen(p.id)}>Full history</button></p>}
            </>}
            {result.replayed && <p className="muted">Repeat of an earlier identical request.</p>}
          </div>)}
      </div>
    </div>
    {open && <PaperDetail id={open} onClose={() => setOpen(null)} />}
  </>);
}
