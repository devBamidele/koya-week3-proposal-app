import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { maxFor, validateIntake } from '../../lib/intake';
import { INTAKE_LABELS, type Intake } from '../../lib/types';
import { api, ApiError, type ApiFailure } from '../lib/api';
import type { Profile } from '../lib/data';
import { MAX_FILE_BYTES, MAX_FILES, MAX_FORM_BYTES, OK_TYPES, readAsBase64 } from '../lib/files';
import { Failure } from '../ui/Chrome';
import { Arrow } from '../ui/Icons';
import { EMAIL_TEST_MODE, TEST_INBOX } from '../lib/emailMode';
import { TestInboxHint } from '../ui/TestMode';


interface Picked {
  name: string;
  size: number;
  dataBase64?: string;
  problem?: string;
}

const HINTS: Partial<Record<keyof Intake, string>> = {
  client_needs_summary: 'The problem they want solved, in their words if you have them.',
  project_scope: 'What they want built or delivered.',
  goals_and_objectives: 'Outcomes: revenue, time saved, fewer errors.',
  recommended_services: 'What we are proposing. Claude turns these into the deliverables list.',
  proposed_timeline: 'Copied into the proposal word for word.',
  estimated_pricing: 'Copied into the proposal word for word, including currency.',
};

export function NewProposal({ me }: { me: Profile }) {
  const navigate = useNavigate();
  const [values, setValues] = useState<Record<keyof Intake, string>>(() => ({
    client_name: '', client_email: '', company_name: '', date_of_call: '', salesperson_name: me.full_name,
    client_needs_summary: '', project_scope: '', goals_and_objectives: '', recommended_services: '', proposed_timeline: '', estimated_pricing: '',
  }));
  const [notes, setNotes] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  // One id per filled-in form: a double-click or a retried request returns the same proposal instead of making two.
  const [requestId] = useState(() => crypto.randomUUID());

  const check = useMemo(() => validateIntake(values), [values]);
  const fileProblems = files.filter((f) => f.problem);
  const canSubmit = !busy && Object.keys(check.errors).length === 0 && fileProblems.length === 0;

  const set = (k: keyof Intake) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  async function pick(list: FileList | null) {
    if (!list) return;
    const next: Picked[] = [...files];
    for (const file of Array.from(list)) {
      const ext = file.name.toLowerCase().split('.').pop() ?? '';
      if (next.length >= MAX_FILES) {
        next.push({ name: file.name, size: file.size, problem: `Only ${MAX_FILES} files can be attached.` });
      } else if (!OK_TYPES.includes(ext)) {
        next.push({ name: file.name, size: file.size, problem: ext === 'docx' || ext === 'doc' ? 'Word files can’t be read. Save as PDF or paste the text.' : 'Use .txt, .md or .pdf.' });
      } else if (file.size > MAX_FILE_BYTES) {
        next.push({ name: file.name, size: file.size, problem: 'Over 3 MB. Paste the relevant part instead.' });
      } else if (next.filter((f) => !f.problem).reduce((n, f) => n + f.size, 0) + file.size > MAX_FORM_BYTES) {
        // One request can carry about 4.5 MB, and files grow by a third when sent; 3 MB of files in total is the safe limit.
        next.push({ name: file.name, size: file.size, problem: 'The files together would be over 3 MB, more than one upload can carry. Create the proposal first, then add this file from the intake drawer (Add a file).' });
      } else {
        next.push({ name: file.name, size: file.size, dataBase64: await readAsBase64(file) });
      }
    }
    setFiles(next);
  }

  async function submit(e: FormEvent | null, allowDuplicate = false) {
    e?.preventDefault();
    setTouched(true);
    if (!canSubmit) return;
    setBusy(true);
    setFailure(null);
    try {
      const res = await api<{ id: string }>('/api/proposals', {
        intake: values,
        notes,
        files: files.filter((f) => f.dataBase64).map((f) => ({ name: f.name, dataBase64: f.dataBase64 })),
        requestId,
        allowDuplicate,
      });
      navigate(`/proposals/${res.id}`, { state: { autoGenerate: true } });
    } catch (err) {
      setFailure(err instanceof ApiError ? err.failure : { message: String(err), action: '', step: 'create', status: 0 });
      setBusy(false);
    }
  }

  const field = (k: keyof Intake, opts: { wide?: boolean; multi?: boolean; type?: string; required?: boolean; auto?: string } = {}) => {
    const err = touched ? check.errors[k] : undefined;
    const isGap = touched && check.gaps.includes(k);
    const warn = check.warnings[k];
    return (
      <label className={`field${opts.wide ? ' wide' : ''}${err ? ' has-error' : ''}`} key={k}>
        <span className="label">
          {INTAKE_LABELS[k]} {opts.required && <span className="req" aria-hidden>*</span>}
          {opts.required && <span className="visually-hidden">(required)</span>}
        </span>
        {opts.multi ? (
          <textarea value={values[k]} onChange={set(k)} maxLength={maxFor(k)} aria-invalid={Boolean(err)} />
        ) : (
          <input type={opts.type ?? 'text'} value={values[k]} onChange={set(k)} autoComplete={opts.auto ?? 'off'} aria-invalid={Boolean(err)} maxLength={maxFor(k)} />
        )}
        {HINTS[k] && !err && <span className="hint">{HINTS[k]}</span>}
        {k === 'client_email' && EMAIL_TEST_MODE && <TestInboxHint email={values.client_email} onUse={() => setValues((v) => ({ ...v, client_email: TEST_INBOX }))} />}
        {err && <span className="err">{err}</span>}
        {!err && isGap && <span className="gap-note">Blank: shows as a gap and blocks approval until filled.</span>}
        {!err && warn && <span className="hint">{warn}</span>}
      </label>
    );
  };

  const gapCount = check.gaps.length;

  return (
    <main>
      <h1 className="page-title">New proposal</h1>
      <form className="form" onSubmit={submit} noValidate>
        {failure && <Failure f={failure} onDismiss={() => setFailure(null)} />}
        {failure?.existing && (
          <div className="row-actions" style={{ marginTop: '-0.5rem' }}>
            <Link className="btn" to={`/proposals/${failure.existing.id}`}>Open {failure.existing.ref}</Link>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => submit(null, true)}>Create anyway</button>
          </div>
        )}
        <fieldset>
          <legend>Client</legend>
          <div className="fields">
          {field('company_name', { required: true, auto: 'organization' })}
          {field('client_name', { required: true, auto: 'name' })}
          {field('client_email', { required: true, type: 'email', auto: 'email' })}
          {field('date_of_call', { type: 'date' })}
          {field('salesperson_name', { required: true, wide: true })}
          </div>
        </fieldset>
        <fieldset>
          <legend>What they need</legend>
          <div className="fields">
          {field('client_needs_summary', { wide: true, multi: true })}
          {field('project_scope', { multi: true })}
          {field('goals_and_objectives', { multi: true })}
          </div>
        </fieldset>
        <fieldset>
          <legend>What we propose</legend>
          <div className="fields">
          {field('recommended_services', { wide: true, multi: true })}
          {field('proposed_timeline', { multi: true })}
          {field('estimated_pricing', { multi: true })}
          </div>
        </fieldset>
        <fieldset>
          <legend>Supporting material (optional)</legend>
          <div className="fields">
          <label className="field wide">
            <span className="label">Call notes or other context</span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={40000} />
            <span className="hint">Claude treats this as reference only. Prices and timelines in it are flagged, not copied.</span>
          </label>
          <div className="field wide">
            <span className="label">Files (.txt, .md, text-based .pdf · up to {MAX_FILES}, 3 MB in total)</span>
            <input type="file" multiple accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf" onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
            {files.length > 0 && (
              <ul className="files">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className={f.problem ? 'bad' : ''}>
                    <span>{f.name}</span>
                    <span className="small muted">{(f.size / 1024).toFixed(0)} KB</span>
                    {f.problem && <span className="small">{f.problem}</span>}
                    <button type="button" className="btn quiet" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
            <span className="hint">Scanned PDFs (pictures of text) are refused: Claude can only use real text.</span>
          </div>
          </div>
        </fieldset>

        <div className="submit-bar">
          <span className={gapCount ? '' : 'muted'}>
            {gapCount
              ? `${gapCount} field${gapCount > 1 ? 's' : ''} blank. ${gapCount > 1 ? 'They' : 'It'} will show as gaps and block approval until filled.`
              : 'Claude drafts four sections; timeline and pricing are copied word for word.'}
          </span>
          <button className="btn primary" disabled={busy || (touched && !canSubmit)}>
            {busy ? 'Saving…' : <>Save and draft with Claude <Arrow /></>}
          </button>
        </div>
      </form>
    </main>
  );
}
