import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { blockers } from '../../lib/blockers';
import { isBlocking } from '../../lib/checks';
import { validateIntake } from '../../lib/intake';
import { INTAKE_LABELS, SECTION_TITLES, type Flag, type Intake, type SectionKey } from '../../lib/types';
import { api, ApiError, type ApiFailure } from '../lib/api';
import { loadProposal, type EventRow, type Profile, type ProposalRow, type SectionData } from '../lib/data';
import { clock, commitmentOf, initials, shortDate, timeAgo } from '../lib/format';
import { STAGE } from '../lib/stage';
import { Failure, Note } from '../ui/Chrome';
import { Arrow, Check, Download, Pen, Redo, Send } from '../ui/Icons';

type Bundle = { p: ProposalRow; sections: SectionData[]; events: EventRow[] };

export function ProposalPage({ me, people }: { me: Profile; people: Map<string, Profile> }) {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState<Bundle | null | undefined>(undefined);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<SectionKey | null>(null);
  const [justStamped, setJustStamped] = useState(false);
  const autoRan = useRef(false);

  const reload = useCallback(async () => {
    try {
      const b = await loadProposal(id);
      setData(b.p ? (b as Bundle) : null);
    } catch (e) {
      setFailure({ message: 'Could not load this proposal.', action: String((e as Error).message ?? e), step: 'load', status: 0 });
    }
  }, [id]);

  useEffect(() => {
    reload();
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);

  /** Run one server action; always reload afterwards so the screen shows the truth, success or not. */
  const act = useCallback(
    async (label: string, path: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
      setBusy(label);
      setFailure(null);
      try {
        const res = await api<Record<string, unknown>>(path, body);
        return res;
      } catch (err) {
        setFailure(err instanceof ApiError ? err.failure : { message: String(err), action: '', step: label, status: 0 });
        return null;
      } finally {
        await reload();
        setBusy(null);
      }
    },
    [reload],
  );

  // Coming straight from the intake form: start the draft automatically.
  useEffect(() => {
    if (!data || autoRan.current) return;
    if ((location.state as { autoGenerate?: boolean } | null)?.autoGenerate && data.sections.length === 0 && me.role === 'sales') {
      autoRan.current = true;
      navigate(location.pathname, { replace: true, state: null });
      act('generate', '/api/generate', { id, version: data.p.version });
    }
  }, [data, location, me.role, act, id, navigate]);

  if (data === undefined) return failure ? <Failure f={failure} /> : <p className="muted" aria-live="polite">Loading…</p>;
  if (data === null) return <Note title="This proposal does not exist, or you can’t see it." />;

  const { p, sections, events } = data;
  const isSales = me.role === 'sales';
  const owner = people.get(p.owner_id);
  const approver = p.approved_by ? people.get(p.approved_by) : null;
  const block = blockers(p.intake, sections);
  const { gaps } = validateIntake(p.intake as unknown as Record<string, unknown>);
  const editable = isSales && p.status !== 'sent';
  const drafting = busy === 'generate';
  const lastOf = (step: string, outcome = 'ok') => events.find((e) => e.step === step && e.outcome === outcome);
  const pdfFailed = !p.pdf_path && (p.status === 'approved' || p.status === 'delivery_failed') ? lastOf('pdf', 'failed') : undefined;
  const sendFailed = p.status === 'delivery_failed' ? lastOf('send', 'failed') : undefined;
  const pastApproval = lastOf('approve');
  const voided = Boolean(pastApproval) && (p.status === 'draft' || p.status === 'changes_requested');

  const openPdf = async () => {
    try {
      const r = await api<{ url: string }>(`/api/pdf?id=${p.id}`);
      window.open(r.url, '_blank', 'noopener');
    } catch (err) {
      if (err instanceof ApiError) setFailure(err.failure);
    }
  };

  const approveNow = async () => {
    const r = await act('approve', '/api/transition', { id: p.id, version: p.version, action: 'approve', seenHash: p.content_hash ?? '' });
    if (r) {
      setJustStamped(true);
      const pdfError = r.pdfError as { message: string; action: string } | null;
      if (pdfError) setFailure({ ...pdfError, step: 'pdf', status: 502 });
    }
  };

  return (
    <main>
      {failure && <Failure f={failure} onDismiss={() => setFailure(null)} onReload={() => { setFailure(null); reload(); }} />}
      {p.status === 'changes_requested' && p.review_note && (
        <Note title={`Changes asked by the approver`}><span>{p.review_note}</span></Note>
      )}

      <article className="sheet">
        <header className="slip-head">
          <div className="ident">
            <span className="label">Proposal</span>
            <div className="ref">{p.ref}</div>
            <div className="company">{p.intake.company_name}</div>
            <div className="small muted">
              for {p.intake.client_name} · prepared by {p.intake.salesperson_name}
            </div>
          </div>
          <div className="route" aria-label="Route">
            <Stop
              label="Prepared"
              state={p.status === 'draft' || p.status === 'changes_requested' ? 'current' : 'done'}
              fill={owner ? `${owner.full_name}` : p.intake.salesperson_name}
              sub={p.status === 'draft' || p.status === 'changes_requested' ? (sections.length ? `${block.length ? `${block.length} to resolve` : 'Ready to submit'}` : 'Not drafted yet') : `Submitted ${shortDate(lastOf('submit')?.created_at)}`}
            />
            <Stop
              label="Review"
              state={p.status === 'in_review' ? 'current' : p.status === 'changes_requested' ? 'suspended' : ['approved', 'sent', 'delivery_failed'].includes(p.status) ? 'done' : 'todo'}
              stock="var(--stock-review)"
              fill={p.status === 'in_review' ? 'Waiting' : p.status === 'changes_requested' ? 'Sent back' : approver ? approver.full_name : ''}
              sub={p.status === 'in_review' ? `${timeAgo(lastOf('submit')?.created_at)} · any approver` : p.status === 'changes_requested' ? 'See the note above' : ''}
            />
            <Stop
              label="Approved"
              state={pdfFailed ? 'suspended' : p.status === 'approved' || p.status === 'sent' || p.status === 'delivery_failed' ? 'done' : 'todo'}
              stock="var(--stock-approved)"
              fill={
                p.approved_at && approver ? (
                  <span className={`stamp${justStamped ? ' pressed' : ''}`}>Approved <span className="typed">{initials(approver.full_name)} {shortDate(p.approved_at)}</span></span>
                ) : voided ? (
                  <span className="stamp void" title="The text changed after approval, so the approval no longer counts.">Void</span>
                ) : (
                  ''
                )
              }
              sub={pdfFailed ? 'PDF failed' : p.pdf_path ? <button className="btn quiet small" onClick={openPdf}><Download /> PDF</button> : voided ? 'Edited after approval' : ''}
            />
            <Stop
              label="Sent"
              state={p.status === 'sent' ? 'done' : p.status === 'delivery_failed' ? 'suspended' : p.status === 'approved' && p.pdf_path ? 'current' : 'todo'}
              stock="var(--stock-approved)"
              fill={p.status === 'sent' ? p.intake.client_name : p.status === 'delivery_failed' ? 'Not delivered' : ''}
              sub={p.status === 'sent' ? (p.client_link_revoked ? 'Link withdrawn' : `${shortDate(p.sent_at)} · ${lastOf('client_view') ? `opened ${timeAgo(lastOf('client_view')!.created_at)} ago` : 'not opened yet'}`) : p.status === 'delivery_failed' ? 'See the message above' : p.intake.client_email}
            />
            <NextAction
              p={p}
              me={me}
              hasDraft={sections.length === 6}
              blockers={block}
              busy={busy}
              pdfFailed={Boolean(pdfFailed)}
              act={act}
              approveNow={approveNow}
            />
          </div>
        </header>

        <Commitments
          p={p}
          sections={sections}
          gaps={gaps}
          block={block}
          onShow={() => {
            const first = sections.find((s) => s.flags.some(isBlocking));
            if (first) {
              setOpen(first.key);
              document.getElementById(`sec-${first.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } else document.getElementById('intake')?.setAttribute('open', '');
          }}
        />

        <div className="sections">
          {drafting && (
            <div className="drafting" role="status" aria-live="polite">
              <strong>Claude is drafting</strong>
              <span className="bar" aria-hidden />
              <Elapsed />
            </div>
          )}
          {!drafting && sections.length === 0 && (
            <Note title="No draft yet.">
              <span>{isSales ? 'Use “Draft with Claude” on the route above.' : 'The salesperson has not drafted this proposal yet.'}</span>
            </Note>
          )}
          {sections.map((s) => (
            <SectionModule
              key={s.key}
              s={s}
              p={p}
              isOpen={open === s.key}
              dimmed={open !== null && open !== s.key}
              toggle={() => setOpen(open === s.key ? null : s.key)}
              editable={editable && !busy}
              busy={busy}
              act={act}
            />
          ))}
        </div>

        <IntakePanel p={p} gaps={gaps} editable={editable && !busy} act={act} />

        <details className="log">
          <summary>
            <span className="label">Log</span>
            <span className="muted small">{events.length} entries · latest {events[0] ? `${timeAgo(events[0].created_at)} ago` : 'none'}</span>
            {events.some((e) => e.outcome === 'failed') && <span className="chip failed">{events.filter((e) => e.outcome === 'failed').length} failed</span>}
          </summary>
          <ol>
            {events.map((e) => (
              <li key={e.id} className={e.outcome}>
                <span className="muted">{clock(e.created_at)}</span>
                <span className="label">{e.step.replace('_', ' ')} · {e.outcome}</span>
                <span>
                  <span className="msg">{e.message}</span>
                  {e.action && <span className="muted"> {e.action}</span>}
                  {e.actor_id && <span className="muted small"> · {people.get(e.actor_id)?.full_name}</span>}
                </span>
              </li>
            ))}
          </ol>
        </details>
      </article>
      {(sendFailed || pdfFailed) && !failure && (
        <span className="visually-hidden">{(sendFailed ?? pdfFailed)!.message}</span>
      )}
    </main>
  );
}

function Stop({ label, state, fill, sub, stock }: { label: string; state: 'todo' | 'current' | 'done' | 'suspended'; fill: ReactNode; sub?: ReactNode; stock?: string }) {
  return (
    <div className={`stop ${state}`} style={stock ? ({ ['--stock' as string]: stock } as React.CSSProperties) : undefined} aria-current={state === 'current' ? 'step' : undefined}>
      <span className="label">
        {label}
        {state === 'done' && <Check className="icon tick" />}
        {state === 'suspended' && <span className="visually-hidden"> (stopped)</span>}
      </span>
      <div className="fill">{fill}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

function NextAction(props: {
  p: ProposalRow;
  me: Profile;
  hasDraft: boolean;
  blockers: string[];
  busy: string | null;
  pdfFailed: boolean;
  act: (label: string, path: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  approveNow: () => Promise<void>;
}) {
  const { p, me, hasDraft, blockers: block, busy, act } = props;
  const [confirmSend, setConfirmSend] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const isSales = me.role === 'sales';
  const base = { id: p.id, version: p.version };
  let body: ReactNode = null;

  if (isSales && (p.status === 'draft' || p.status === 'changes_requested')) {
    body = !hasDraft ? (
      <button className="btn primary" disabled={!!busy} onClick={() => act('generate', '/api/generate', base)}>
        {busy === 'generate' ? 'Drafting…' : <>Draft with Claude <Arrow /></>}
      </button>
    ) : (
      <>
        <button className="btn primary" disabled={!!busy || block.length > 0} onClick={() => act('submit', '/api/transition', { ...base, action: 'submit' })}>
          Send for approval <Arrow />
        </button>
        <span className="why">{block.length ? `Blocked: ${block[0]}${block.length > 1 ? ` (+${block.length - 1} more)` : ''}` : 'Any approver can review it.'}</span>
      </>
    );
  } else if (p.status === 'in_review') {
    if (me.role === 'approver' && p.owner_id !== me.user_id) {
      body = asking ? (
        <>
          <label className="visually-hidden" htmlFor="note">What needs changing</label>
          <textarea id="note" className="editor" style={{ minHeight: '5rem' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What needs changing?" />
          <div className="row-actions">
            <button className="btn" disabled={!!busy || note.trim().length < 5} onClick={async () => { if (await act('request_changes', '/api/transition', { ...base, action: 'request_changes', note })) setAsking(false); }}>Send back</button>
            <button className="btn quiet" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <button className="btn primary" disabled={!!busy || block.length > 0} onClick={props.approveNow}>{busy === 'approve' ? 'Approving…' : <>Approve <Check /></>}</button>
          <button className="btn" disabled={!!busy} onClick={() => setAsking(true)}>Request changes</button>
          <span className="why">Approval covers exactly this text. Any later edit voids it.</span>
        </>
      );
    } else {
      body = <span className="why">Waiting for an approver. {isSales ? 'Editing now takes it back to draft.' : 'You prepared this one, so another approver must review it.'}</span>;
    }
  } else if (isSales && (p.status === 'approved' || p.status === 'delivery_failed')) {
    if (props.pdfFailed) {
      body = (
        <>
          <button className="btn primary" disabled={!!busy} onClick={() => act('pdf', '/api/pdf', { id: p.id })}><Redo /> Retry PDF</button>
          <span className="why">Sending waits for the PDF.</span>
        </>
      );
    } else if (confirmSend) {
      body = (
        <>
          <span className="why">Email {p.intake.client_name} at <span className="typed">{p.intake.client_email}</span>? This can’t be unsent.</span>
          <div className="row-actions">
            <button className="btn primary" disabled={!!busy} onClick={async () => { await act('send', '/api/send', base); setConfirmSend(false); }}>{busy === 'send' ? 'Sending…' : <>Send now <Send /></>}</button>
            <button className="btn quiet" onClick={() => setConfirmSend(false)}>Cancel</button>
          </div>
        </>
      );
    } else {
      body = (
        <button className="btn primary" disabled={!!busy} onClick={() => setConfirmSend(true)}>
          {p.status === 'delivery_failed' ? <><Redo /> Try sending again</> : <>Send to client <Send /></>}
        </button>
      );
    }
  } else if (p.status === 'sent') {
    body = isSales && !p.client_link_revoked ? (
      <>
        <span className="why">Sent. The client’s link shows only this approved version.</span>
        <button className="btn danger" disabled={!!busy} onClick={() => act('revoke_link', '/api/transition', { ...base, action: 'revoke_link' })}>Withdraw link</button>
      </>
    ) : (
      <span className="why">{p.client_link_revoked ? 'The client link was withdrawn.' : 'Sent to the client.'}</span>
    );
  } else {
    body = <span className="why">{STAGE[p.status].word}.</span>;
  }
  return <div className="next">{body}</div>;
}

function Commitments({ p, sections, gaps, block, onShow }: { p: ProposalRow; sections: SectionData[]; gaps: (keyof Intake)[]; block: string[]; onShow: () => void }) {
  const price = gaps.includes('estimated_pricing') ? null : commitmentOf(sections.find((s) => s.key === 'pricing')?.body) || p.intake.estimated_pricing;
  const time = gaps.includes('proposed_timeline') ? null : commitmentOf(sections.find((s) => s.key === 'timeline')?.body) || p.intake.proposed_timeline;
  const deliverables = sections.find((s) => s.key === 'deliverables');
  const count = deliverables ? deliverables.body.split('\n').filter((l) => l.startsWith('- ')).length : 0;
  const open = block.length;
  return (
    <section className="commitments" aria-label="What this proposal commits to">
      <div className="commit">
        <span className="label">Estimated price</span>
        {price ? <span className="fig">{price}</span> : <span className="fig gap">Missing</span>}
      </div>
      <div className="commit">
        <span className="label">Timeline</span>
        {time ? <span className="fig">{time}</span> : <span className="fig gap">Missing</span>}
      </div>
      <div className="commit">
        <span className="label">Deliverables</span>
        <span className="fig">{sections.length ? count : '—'}</span>
      </div>
      <div className={`commit${open ? ' alert' : ''}`}>
        <span className="label">Open items</span>
        <span className="fig">{sections.length || gaps.length ? open : '—'}</span>
        {open > 0 && <button className="linkish" onClick={onShow}>Show the first</button>}
        {open === 0 && sections.length > 0 && <span className="small muted">Nothing blocks approval</span>}
      </div>
    </section>
  );
}

function tabFor(s: SectionData): { cls: string; text: string } {
  const blocking = s.flags.filter(isBlocking).length;
  if (blocking) return { cls: 'fix', text: `${blocking} to fix` };
  if (s.flags.some((f) => f.kind === 'stale')) return { cls: 'check', text: 'Check' };
  return { cls: 'ok', text: s.origin === 'copied' ? 'Copied' : s.origin === 'edited' ? 'Edited' : 'OK' };
}

function firstLine(body: string): string {
  return body.replace(/^### .*$/gm, '').replace(/^- /gm, '').split('\n').map((l) => l.trim()).filter(Boolean)[0] ?? '';
}

function SectionModule(props: {
  s: SectionData;
  p: ProposalRow;
  isOpen: boolean;
  dimmed: boolean;
  toggle: () => void;
  editable: boolean;
  busy: string | null;
  act: (label: string, path: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
}) {
  const { s, p, isOpen, dimmed, toggle, editable, busy, act } = props;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.body);
  const [instruction, setInstruction] = useState('');
  const tab = tabFor(s);
  const copied = s.origin === 'copied';
  const base = { id: p.id, version: p.version, key: s.key };
  const regenerating = busy === `regen-${s.key}`;

  useEffect(() => {
    if (!editing) setText(s.body);
  }, [s.body, editing]);

  const flags = useMemo(() => [...s.flags].sort((a, b) => Number(isBlocking(b)) - Number(isBlocking(a))), [s.flags]);

  return (
    <section id={`sec-${s.key}`} className={`module${isOpen ? ' is-open' : ''}${dimmed ? ' is-dimmed' : ''}`}>
      <button className="module-row" onClick={toggle} aria-expanded={isOpen} aria-controls={`body-${s.key}`}>
        <span className={`tab ${tab.cls}`}>{tab.text}</span>
        <span className="num">{s.position}</span>
        <span className="title">{SECTION_TITLES[s.key]}</span>
        <span className="first">{regenerating ? 'Rewriting…' : firstLine(s.body)}</span>
        <span className="origin">{copied ? 'From intake' : s.origin === 'edited' ? 'Edited' : 'Claude'}</span>
      </button>
      {isOpen && (
        <div className="module-body" id={`body-${s.key}`}>
          {flags.length > 0 && (
            <ul className="flags">
              {flags.map((f, i) => (
                <FlagRow key={i} f={f} canConfirm={editable && f.kind === 'figure' && !f.confirmed} onConfirm={() => act('confirm', '/api/section', { ...base, action: 'confirm', token: f.token })} />
              ))}
            </ul>
          )}
          {editing ? (
            <>
              <label className="visually-hidden" htmlFor={`edit-${s.key}`}>{SECTION_TITLES[s.key]}</label>
              <textarea id={`edit-${s.key}`} className="editor" value={text} onChange={(e) => setText(e.target.value)} />
              <span className="small muted">Lines starting “- ” become bullet points. Write [[GAP: question]] to mark something still missing.</span>
              <div className="row-actions">
                <button className="btn primary" disabled={!!busy || !text.trim() || text === s.body} onClick={async () => { if (await act(`edit-${s.key}`, '/api/section', { ...base, action: 'edit', body: text })) setEditing(false); }}>Save section</button>
                <button className="btn quiet" onClick={() => { setText(s.body); setEditing(false); }}>Cancel</button>
              </div>
            </>
          ) : (
            <Prose body={s.body} />
          )}
          {s.sources_used.length > 0 && <span className="small muted">Drew on: {s.sources_used.join(', ')}</span>}
          {editable && !editing && (
            <div className="row-actions">
              <button className="btn" onClick={() => setEditing(true)}><Pen /> Edit</button>
              {copied ? (
                <>
                  <button className="btn" disabled={!!busy} onClick={() => act(`regen-${s.key}`, '/api/section', { ...base, action: 'regenerate', instruction: '' })}><Redo /> Refresh from intake</button>
                  <span className="small muted">Copied word for word. Change the intake below to change it.</span>
                </>
              ) : (
                <>
                  <label className="visually-hidden" htmlFor={`ins-${s.key}`}>Instruction for Claude (optional)</label>
                  <input id={`ins-${s.key}`} className="typed" style={{ flex: '1 1 14rem', minWidth: 0, border: 0, borderBottom: '1px solid var(--rule)', padding: '0.5rem 0', background: 'transparent' }} placeholder="Optional: how to change it, e.g. shorter" value={instruction} maxLength={500} onChange={(e) => setInstruction(e.target.value)} />
                  <button className="btn" disabled={!!busy} onClick={async () => { if (await act(`regen-${s.key}`, '/api/section', { ...base, action: 'regenerate', instruction })) setInstruction(''); }}>
                    <Redo /> {regenerating ? 'Rewriting…' : 'Regenerate this section'}
                  </button>
                </>
              )}
            </div>
          )}
          {editable && (p.status === 'approved' || p.status === 'delivery_failed' || p.status === 'in_review') && (
            <span className="small muted">{p.status === 'in_review' ? 'Changing this takes the proposal back to draft.' : 'Changing this voids the approval; it will need approving again.'}</span>
          )}
        </div>
      )}
    </section>
  );
}

function FlagRow({ f, canConfirm, onConfirm }: { f: Flag; canConfirm: boolean; onConfirm: () => void }) {
  const label = f.kind === 'gap' ? 'Gap' : f.kind === 'figure' ? (f.confirmed ? 'Confirmed' : 'Figure') : f.kind === 'stale' ? 'Intake changed' : f.kind === 'source' ? 'Source' : 'Note';
  return (
    <li className={`${isBlocking(f) ? 'blocking' : ''}${f.confirmed ? ' confirmed' : ''}`}>
      <span className="label">{label}</span>
      <span>{f.text}</span>
      {canConfirm ? <button className="btn" onClick={onConfirm}>It’s correct</button> : <span />}
    </li>
  );
}

/** The stored text is plain lines: "### " headings, "- " bullets, [[GAP: …]] markers. */
export function Prose({ body }: { body: string }) {
  const blocks = body.split(/\n{2,}/);
  const inline = (t: string) =>
    t.split(/(\[\[GAP:[^\]]*\]\])/g).map((part, i) =>
      part.startsWith('[[GAP:') ? <mark key={i}>{part.slice(6, -2).trim()}</mark> : <Fragment key={i}>{part}</Fragment>,
    );
  return (
    <div className="prose">
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        const out: ReactNode[] = [];
        let list: string[] = [];
        const flush = () => {
          if (list.length) out.push(<ul key={`l${out.length}`}>{list.map((li, j) => <li key={j}>{inline(li)}</li>)}</ul>);
          list = [];
        };
        for (const line of lines) {
          if (line.startsWith('- ')) list.push(line.slice(2));
          else {
            flush();
            if (line.startsWith('### ')) out.push(<h4 key={`h${out.length}`}>{line.slice(4)}</h4>);
            else if (line.trim()) out.push(<p key={`p${out.length}`}>{inline(line)}</p>);
          }
        }
        flush();
        return <Fragment key={i}>{out}</Fragment>;
      })}
    </div>
  );
}

function IntakePanel({ p, gaps, editable, act }: { p: ProposalRow; gaps: (keyof Intake)[]; editable: boolean; act: (label: string, path: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | null> }) {
  const [values, setValues] = useState(p.intake);
  useEffect(() => setValues(p.intake), [p.intake]);
  const changed = (Object.keys(INTAKE_LABELS) as (keyof Intake)[]).filter((k) => values[k] !== p.intake[k]);
  const check = validateIntake(values as unknown as Record<string, unknown>);
  return (
    <details className="log" id="intake" open={gaps.length > 0 ? true : undefined}>
      <summary>
        <span className="label">Intake and supporting material</span>
        <span className="muted small">{gaps.length ? `${gaps.length} blank field${gaps.length > 1 ? 's' : ''}: fill ${gaps.length > 1 ? 'them' : 'it'} here` : 'As entered after the call'}</span>
      </summary>
      <div className="form" style={{ padding: '0 var(--pad) var(--pad)' }}>
        <fieldset>
          {(Object.keys(INTAKE_LABELS) as (keyof Intake)[]).map((k) => (
            <label key={k} className={`field${['client_needs_summary', 'recommended_services'].includes(k) ? ' wide' : ''}${check.errors[k] ? ' has-error' : ''}`}>
              <span className="label">{INTAKE_LABELS[k]}</span>
              {k.endsWith('_summary') || ['project_scope', 'goals_and_objectives', 'recommended_services', 'proposed_timeline', 'estimated_pricing'].includes(k) ? (
                <textarea value={values[k]} readOnly={!editable} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
              ) : (
                <input type={k === 'date_of_call' ? 'date' : k === 'client_email' ? 'email' : 'text'} value={values[k]} readOnly={!editable} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
              )}
              {check.errors[k] && <span className="err">{check.errors[k]}</span>}
              {!check.errors[k] && gaps.includes(k) && <span className="gap-note">Blank: blocks approval</span>}
            </label>
          ))}
          <div className="field wide">
            <span className="label">Supporting material</span>
            {p.supporting.length === 0 ? (
              <span className="muted">None</span>
            ) : (
              <ul className="files">
                {p.supporting.map((d) => (
                  <li key={d.name}>
                    <span>{d.name}</span>
                    <span className="small muted">{d.words.toLocaleString()} words{d.truncated ? ' · cut to fit the limit' : ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </fieldset>
        {editable && (
          <div className="row-actions">
            <button className="btn primary" disabled={changed.length === 0 || Object.keys(check.errors).length > 0} onClick={() => act('intake', '/api/intake', { id: p.id, version: p.version, intake: values })}>
              Save intake{changed.length ? ` (${changed.length} change${changed.length > 1 ? 's' : ''})` : ''}
            </button>
            <span className="small muted">Timeline and pricing update at once. Written sections are re-checked and marked if they may need regenerating.</span>
          </div>
        )}
      </div>
    </details>
  );
}

function Elapsed() {
  const [s, setS] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setS((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="typed">{s}s · usually 20–60 s</span>;
}

