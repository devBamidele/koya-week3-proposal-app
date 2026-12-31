import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { blockers, openItemCount } from '../../lib/blockers';
import { isBlocking } from '../../lib/checks';
import { validateIntake } from '../../lib/intake';
import { ACCEPT, fileProblem, MAX_FILES, readAsBase64 } from '../lib/files';
import { INTAKE_LABELS, SECTION_TITLES, type Flag, type Intake, type SectionKey } from '../../lib/types';
import { api, ApiError, type ApiFailure } from '../lib/api';
import { loadProposal, type ClientLinkRow, type EventRow, type Profile, type ProposalRow, type SectionData, type SentVersionRow } from '../lib/data';
import { clock, commitmentOf, firstName, longDate, shortDate, splitPrice, timeAgo } from '../lib/format';
import { STAGE } from '../lib/stage';
import { Failure, Note } from '../ui/Chrome';
import { Arrow, Check, Download, Pen, Redo, Send, Spinner } from '../ui/Icons';
import { useLiveReload } from '../lib/live';
import { EMAIL_TEST_MODE, TEST_INBOX } from '../lib/emailMode';
import { TestInboxHint, TestModeBox } from '../ui/TestMode';

type Bundle = { p: ProposalRow; sections: SectionData[]; events: EventRow[]; versions: SentVersionRow[]; links: ClientLinkRow[] };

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

  useEffect(() => { reload(); }, [reload]);
  // Someone else's change (Jo approves on her phone) shows here within a second or two, without a refresh.
  useLiveReload(reload, (e) => e.proposal_id === id);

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

  const { p, sections, events, versions, links } = data;
  // Only the owner can change a proposal; another salesperson sees it read-only, with "Take over".
  const isSales = me.role === 'sales' && p.owner_id === me.user_id;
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
  const lastRevise = lastOf('revise');
  // An approval of an earlier version doesn't "no longer count": a revision starts the approval afresh.
  const voided = Boolean(pastApproval) && (p.status === 'draft' || p.status === 'changes_requested')
    && !(lastRevise && new Date(lastRevise.created_at) >= new Date(pastApproval!.created_at));
  // While a revision is in progress: the version the client still sees, and what has changed since it.
  const lastSent = versions[0] ?? null;
  const inRevision = p.revision > 1 && p.status !== 'sent' && lastSent?.revision === p.revision - 1;
  const changedSince = (key: SectionKey) => {
    if (!inRevision || !lastSent) return false;
    const before = lastSent.sections.find((x) => x.key === key)?.body;
    const now = sections.find((x) => x.key === key)?.body;
    return before !== now;
  };
  const changedList = inRevision ? sections.filter((x) => changedSince(x.key)).map((x) => SECTION_TITLES[x.key]) : [];
  const emailChanged = inRevision && lastSent ? lastSent.to_email.trim().toLowerCase() !== p.intake.client_email.trim().toLowerCase() : false;
  const liveLinks = links.filter((l) => !l.revoked_at).length;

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

  /** Open and scroll to the first thing blocking approval: a flagged section, else the intake's blank fields. */
  const showFirst = () => {
    const first = sections.find((s) => s.flags.some(isBlocking));
    if (first) {
      setOpen(first.key);
      document.getElementById(`sec-${first.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      const el = document.getElementById('intake');
      el?.setAttribute('open', '');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const stopState = {
    draft: p.status === 'draft' || p.status === 'changes_requested' ? 'current' : 'done',
    review: p.status === 'in_review' ? 'current' : p.status === 'changes_requested' ? 'suspended' : ['approved', 'sent', 'delivery_failed'].includes(p.status) ? 'done' : 'todo',
    approved: pdfFailed ? 'suspended' : ['approved', 'sent', 'delivery_failed'].includes(p.status) ? 'done' : 'todo',
    sent: p.status === 'sent' ? 'done' : p.status === 'delivery_failed' ? 'suspended' : p.status === 'approved' && p.pdf_path ? 'current' : 'todo',
  } as const;
  const lastView = lastOf('client_view');

  return (
    <main className="work">
      {failure && <Failure f={failure} onDismiss={() => setFailure(null)} onReload={() => { setFailure(null); reload(); }} />}
      {p.status === 'changes_requested' && p.review_note && (
        <Note title="Changes asked by the approver"><span>{p.review_note}</span></Note>
      )}

      <div className="room">
        <aside className="wall-label" aria-label="Proposal summary">
          <h1 className="company">{p.intake.company_name}</h1>
          <p className="for">
            for {p.intake.client_name}
            <br />
            prepared by {p.intake.salesperson_name} <span className="ref">· {p.ref}{p.revision > 1 ? ` · version ${p.revision}` : ''}</span>
          </p>

          <Commitments p={p} sections={sections} gaps={gaps} block={block} />

          <Seal p={p} approverName={approver?.full_name} voided={voided} pressed={justStamped} />

          <NextAction
            p={p}
            me={me}
            hasDraft={sections.length === 6}
            blockers={block}
            busy={busy}
            pdfFailed={Boolean(pdfFailed)}
            act={act}
            approveNow={approveNow}
            showFirst={showFirst}
            sections={sections}
            ownerName={owner?.full_name ?? 'another salesperson'}
            lastSent={lastSent}
            changedList={changedList}
            emailChanged={emailChanged}
            liveLinks={liveLinks}
          />
        </aside>

        <div className="room-sheet">
          <ol className="stages" aria-label="Stage">
            <Stop label="Draft" state={stopState.draft} sub={stopState.draft === 'current' ? (sections.length ? (block.length ? `${openItemCount(p.intake, sections)} to resolve` : 'Ready to send for approval') : 'Not drafted yet') : `${owner ? firstName(owner.full_name) : 'Sales'} · ${shortDate(lastOf('submit')?.created_at)}`} />
            <Stop label="Review" state={stopState.review} sub={p.status === 'in_review' ? `Waiting ${timeAgo(lastOf('submit')?.created_at)}` : p.status === 'changes_requested' ? 'Sent back' : approver ? firstName(approver.full_name) : ''} />
            <Stop label="Approved" state={stopState.approved} sub={pdfFailed ? 'PDF failed' : p.pdf_path ? <button className="linkish" onClick={openPdf}><Download /> PDF</button> : voided ? 'Edited since' : ''} />
            <Stop
              label="Sent"
              state={stopState.sent}
              sub={p.status === 'sent' ? (p.client_link_revoked ? 'Link withdrawn' : lastView ? `Opened ${timeAgo(lastView.created_at)} ago` : `${shortDate(p.sent_at)} · not opened`) : p.status === 'delivery_failed' ? 'Not delivered' : inRevision ? `Version ${lastSent!.revision} sent ${shortDate(lastSent!.sent_at)}` : ''}
            />
          </ol>
          {inRevision && lastSent && (
            <RevisionNote p={p} lastSent={lastSent} changedList={changedList} isSales={isSales} busy={busy} act={act} />
          )}
          {sections.length > 0 && (
            <p className="preview-link small"><Link className="linkish" to={`/proposals/${p.id}/preview`}>Preview as the client sees it</Link></p>
          )}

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
                <span>{isSales ? 'Use “Draft with Claude” in the summary.' : 'The salesperson has not drafted this proposal yet.'}</span>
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
                editable={editable}
                busy={busy}
                act={act}
                changed={changedSince(s.key)}
              />
            ))}
          </div>

          <IntakePanel p={p} gaps={gaps} editable={editable} busy={busy} act={act} />

          {versions.length > 0 && <SentVersions p={p} versions={versions} links={links} people={people} onError={setFailure} />}

          <details className="drawer">
            <summary>
              <span className="drawer-title">Log</span>
              <span className="muted small">{events.length} entries · latest {events[0] ? `${timeAgo(events[0].created_at)} ago` : 'none'}</span>
              {events.some((e) => e.outcome === 'failed') && <span className="alert-text small">{events.filter((e) => e.outcome === 'failed').length} failed</span>}
            </summary>
            <ol className="log">
              {events.map((e) => (
                <li key={e.id} className={e.outcome}>
                  <span className="when">{clock(e.created_at)}</span>
                  <span className="what">{e.step.replace('_', ' ')} · {e.outcome}</span>
                  <span>
                    <span className="msg">{e.message}</span>
                    {e.action && <span className="muted"> {e.action}</span>}
                    {e.actor_id && <span className="muted small"> · {people.get(e.actor_id)?.full_name}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        </div>
      </div>
      {(sendFailed || pdfFailed) && !failure && (
        <span className="visually-hidden">{(sendFailed ?? pdfFailed)!.message}</span>
      )}
    </main>
  );
}

function Stop({ label, state, sub }: { label: string; state: 'todo' | 'current' | 'done' | 'suspended'; sub?: ReactNode }) {
  return (
    <li className={`stop ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
      <span className="stop-word">
        {label}
        {state === 'done' && <Check className="icon tick" />}
        {state === 'suspended' && <span className="visually-hidden"> (stopped)</span>}
      </span>
      {sub && <span className="stop-sub">{sub}</span>}
    </li>
  );
}

/** The approval line sits under the facts, in the label's own type. An edit after approval strikes it;
 *  the alert line stays until someone has seen it. */
function Seal({ p, approverName, voided, pressed }: { p: ProposalRow; approverName?: string; voided: boolean; pressed: boolean }) {
  const key = `koya-void-seen-${p.id}-${p.version}`;
  const [seen, setSeen] = useState(() => (typeof localStorage !== 'undefined' ? localStorage.getItem(key) === '1' : false));
  useEffect(() => setSeen(localStorage.getItem(key) === '1'), [key]);
  if (p.approved_at && approverName) {
    return (
      <div className={`seal${pressed ? ' pressed' : ''}`}>
        <span className="seal-word"><Check /> Approved</span>
        <span className="muted">{approverName} · {longDate(p.approved_at)}</span>
      </div>
    );
  }
  if (voided) {
    return (
      <div className="seal void">
        <span className="seal-word"><s>Approved</s> <span className="alert-text">no longer counts</span></span>
        {!seen && (
          <span className="alert-text">
            The text changed after approval, so it needs approving again.{' '}
            <button className="linkish" onClick={() => { localStorage.setItem(key, '1'); setSeen(true); }}>Got it</button>
          </span>
        )}
      </div>
    );
  }
  return null;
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
  showFirst: () => void;
  sections: SectionData[];
  ownerName: string;
  lastSent: SentVersionRow | null;
  changedList: string[];
  emailChanged: boolean;
  liveLinks: number;
}) {
  const { p, me, hasDraft, blockers: block, busy, act } = props;
  const inRevision = p.revision > 1 && p.status !== 'sent' && props.lastSent?.revision === p.revision - 1;
  const [confirmSend, setConfirmSend] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const isSales = me.role === 'sales' && p.owner_id === me.user_id;
  const base = { id: p.id, version: p.version };
  let body: ReactNode = null;

  if (me.role === 'sales' && p.owner_id !== me.user_id) {
    body = (
      <>
        <span className="why">{props.ownerName} owns this proposal. Taking it over moves it to you, and the log records the handover.</span>
        <button className="btn" disabled={!!busy} onClick={() => act('take_over', '/api/transition', { ...base, action: 'take_over' })}>{busy === 'take_over' ? <><Spinner /> Taking over…</> : 'Take over'}</button>
      </>
    );
  } else if (isSales && (p.status === 'draft' || p.status === 'changes_requested')) {
    body = !hasDraft ? (
      <button className="btn primary" disabled={!!busy} onClick={() => act('generate', '/api/generate', base)}>
        {busy === 'generate' ? <><Spinner /> Drafting…</> : <>Draft with Claude <Arrow /></>}
      </button>
    ) : (
      block.length > 0 ? (
        <>
          <button className="btn primary" onClick={props.showFirst}>Go to the first open item <Arrow /></button>
          <span className="why">{openSummary(p, props.sections)} Send for approval unlocks once they’re resolved.</span>
        </>
      ) : (
        <>
          <button className="btn primary" disabled={!!busy} onClick={() => act('submit', '/api/transition', { ...base, action: 'submit' })}>
            {busy === 'submit' ? <><Spinner /> Sending for approval…</> : <>Send for approval <Arrow /></>}
          </button>
          <span className="why">Any approver can review it.</span>
        </>
      )
    );
  } else if (p.status === 'in_review') {
    if (me.role === 'approver' && p.owner_id !== me.user_id) {
      body = asking ? (
        <>
          <label className="visually-hidden" htmlFor="note">What needs changing</label>
          <textarea id="note" className="editor" style={{ minHeight: '5rem' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What needs changing?" />
          <div className="row-actions">
            <button className="btn" disabled={!!busy || note.trim().length < 5} onClick={async () => { if (await act('request_changes', '/api/transition', { ...base, action: 'request_changes', note })) setAsking(false); }}>{busy === 'request_changes' ? <><Spinner /> Sending back…</> : 'Send back'}</button>
            <button className="btn quiet" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <button className="btn primary" disabled={!!busy || block.length > 0} onClick={props.approveNow}>{busy === 'approve' ? <><Spinner /> Approving and building the PDF…</> : <>Approve <Check /></>}</button>
          <button className="btn" disabled={!!busy} onClick={() => setAsking(true)}>Request changes</button>
          <span className="why">
            Approval covers exactly this text. Any later edit voids it.
            {inRevision && <> This is version {p.revision}: {props.changedList.length ? <>changed since version {p.revision - 1}: <strong>{props.changedList.join(', ')}</strong>.</> : <>no section changed since version {p.revision - 1}.</>}{props.emailChanged && <> The client email changed too.</>}</>}
          </span>
        </>
      );
    } else {
      body = <span className="why">Waiting for an approver. {isSales ? 'Editing now takes it back to draft.' : 'You prepared this one, so another approver must review it.'}</span>;
    }
  } else if (isSales && (p.status === 'approved' || p.status === 'delivery_failed')) {
    if (props.pdfFailed) {
      body = (
        <>
          <button className="btn primary" disabled={!!busy} onClick={() => act('pdf', '/api/pdf', { id: p.id })}>{busy === 'pdf' ? <><Spinner /> Building the PDF…</> : <><Redo /> Retry PDF</>}</button>
          <span className="why">Sending waits for the PDF.</span>
        </>
      );
    } else if (confirmSend) {
      body = (
        <>
          <span className="why">
            {inRevision ? <>Email version {p.revision} to {p.intake.client_name} at <strong>{p.intake.client_email}</strong>? </> : <>Email {p.intake.client_name} at <strong>{p.intake.client_email}</strong>? </>}
            This can’t be unsent.
            {inRevision && (props.emailChanged
              ? <> The client email changed since version {p.revision - 1}, so every earlier link will be withdrawn.</>
              : <> Every link the client already has will show this version.</>)}
          </span>
          {EMAIL_TEST_MODE && <TestModeBox email={p.intake.client_email} />}
          <div className="row-actions">
            <button className="btn primary" disabled={!!busy} onClick={async () => { await act('send', '/api/send', base); setConfirmSend(false); }}>{busy === 'send' ? <><Spinner /> Sending…</> : <>Send now <Send /></>}</button>
            <button className="btn quiet" onClick={() => setConfirmSend(false)}>Cancel</button>
          </div>
        </>
      );
    } else {
      body = (
        <>
          <button className="btn primary" disabled={!!busy} onClick={() => setConfirmSend(true)}>
            {p.status === 'delivery_failed' ? <><Redo /> Try sending again</> : <>Send to client <Send /></>}
          </button>
          {EMAIL_TEST_MODE && <TestModeBox email={p.intake.client_email} />}
        </>
      );
    }
  } else if (p.status === 'sent') {
    const v = p.revision;
    body = isSales ? (
      <>
        <span className="why">
          {p.client_link_revoked
            ? <>The client link was withdrawn, so the client can no longer open it. To send a corrected version, revise it: sending creates a new link.</>
            : <>Version {v} sent. It’s locked, so the client’s copy can never change under them. To change anything, revise it: the client keeps seeing version {v} until you send version {v + 1}.</>}
        </span>
        {EMAIL_TEST_MODE && !p.client_link_revoked && <TestModeBox email={p.intake.client_email} sent />}
        <div className="row-actions">
          <button className="btn primary" disabled={!!busy} onClick={() => act('revise', '/api/transition', { ...base, action: 'revise' })}>
            {busy === 'revise' ? <><Spinner /> Starting version {v + 1}…</> : <><Pen /> Revise (version {v + 1})</>}
          </button>
          {!p.client_link_revoked && (
            <button className="btn danger" disabled={!!busy} onClick={() => act('revoke_link', '/api/transition', { ...base, action: 'revoke_link' })}>
              {busy === 'revoke_link' ? <><Spinner /> Withdrawing…</> : <>Withdraw link{props.liveLinks > 1 ? `s (${props.liveLinks})` : ''}</>}
            </button>
          )}
        </div>
        {!p.client_link_revoked && <span className="small muted">Withdraw only if it went to the wrong person or must not be read. A revision replaces it on its own.</span>}
      </>
    ) : (
      <span className="why">{p.client_link_revoked ? 'The client link was withdrawn.' : `Version ${p.revision} sent to the client.`}</span>
    );
  } else {
    body = <span className="why">{STAGE[p.status].word}.</span>;
  }
  return <div className="next">{body}</div>;
}

/** Shown while a revision is in progress: what the client still sees, and a way back if the revision isn't wanted. */
function RevisionNote({ p, lastSent, changedList, isSales, busy, act }: {
  p: ProposalRow; lastSent: SentVersionRow; changedList: string[]; isSales: boolean; busy: string | null;
  act: (label: string, path: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
}) {
  const [confirm, setConfirm] = useState(false);
  const canDiscard = isSales && p.status !== 'delivery_failed';
  return (
    <div className="revision-note" role="note">
      <span>
        <strong>Version {p.revision}, not sent yet.</strong> The client still sees version {lastSent.revision}, sent {longDate(lastSent.sent_at)}.
        {' '}{changedList.length ? `Changed so far: ${changedList.join(', ')}.` : 'Nothing changed yet.'}
      </span>
      {canDiscard && (confirm ? (
        <span className="row-actions">
          <span className="small">Go back to version {lastSent.revision} exactly as sent? These changes are kept only in the section history.</span>
          <button className="btn danger" disabled={!!busy} onClick={async () => { await act('discard_revision', '/api/transition', { id: p.id, version: p.version, action: 'discard_revision' }); setConfirm(false); }}>{busy === 'discard_revision' ? <><Spinner /> Discarding…</> : 'Discard changes'}</button>
          <button className="btn quiet" onClick={() => setConfirm(false)}>Keep working</button>
        </span>
      ) : (
        <button className="btn quiet" disabled={!!busy} onClick={() => setConfirm(true)}>Discard this revision</button>
      ))}
    </div>
  );
}

/** Every version sent, newest first: when, to whom, the price, who approved it, its PDF; and the state of the links. */
function SentVersions({ p, versions, links, people, onError }: {
  p: ProposalRow; versions: SentVersionRow[]; links: ClientLinkRow[]; people: Map<string, Profile>; onError: (f: ApiFailure) => void;
}) {
  const live = links.filter((l) => !l.revoked_at).length;
  const openPdf = async (revision: number) => {
    try {
      const r = await api<{ url: string }>(`/api/pdf?id=${p.id}&revision=${revision}`);
      window.open(r.url, '_blank', 'noopener');
    } catch (err) {
      if (err instanceof ApiError) onError(err.failure);
    }
  };
  return (
    <details className="drawer" open={versions.length > 1}>
      <summary>
        <span className="drawer-title">Sent versions</span>
        <span className="muted small">{versions.length} sent · {live} live link{live === 1 ? '' : 's'}{links.length > live ? `, ${links.length - live} withdrawn` : ''}</span>
      </summary>
      <ol className="versions">
        {versions.map((v) => {
          const price = commitmentOf(v.sections.find((x) => x.key === 'pricing')?.body);
          const isLatest = v.revision === versions[0].revision;
          return (
            <li key={v.revision}>
              <span className="v">v{v.revision}</span>
              <span>{longDate(v.sent_at)} · {price || '—'}{isLatest ? <span className="muted"> · what the client sees</span> : <span className="muted"> · replaced</span>}</span>
              {v.pdf_path ? <button className="linkish" onClick={() => openPdf(v.revision)}><Download /> PDF</button> : <span />}
              <span className="meta">
                To {v.to_email}{v.approved_by ? ` · approved by ${people.get(v.approved_by)?.full_name ?? 'an approver'}` : ''}{v.sent_by ? ` · sent by ${people.get(v.sent_by)?.full_name ?? 'a salesperson'}` : ''}
              </span>
            </li>
          );
        })}
      </ol>
      {links.some((l) => l.revoked_at) && (
        <p className="small muted">
          {links.filter((l) => l.revoked_reason === 'recipient_changed').length > 0 && 'Links sent to an earlier address were withdrawn when the client email changed. '}
          {links.filter((l) => l.revoked_reason === 'withdrawn').length > 0 && 'Some links were withdrawn by hand.'}
        </p>
      )}
    </details>
  );
}

/** The price: its lead amount set very large, the terms after it small. Without a clear amount, size by length. */
export function PriceFig({ text }: { text: string }) {
  const { lead, rest } = splitPrice(text);
  if (!lead) return <dd className={`fig ${text.length <= 22 ? 'xl long' : text.length <= 60 ? 'l' : 'm'}`}>{text}</dd>;
  return (
    <dd>
      <span className={`fig xl${lead.length > 8 ? ' long' : ''}`}>{lead}</span>
      {rest && <span className="terms">{rest}</span>}
    </dd>
  );
}

/** "4 open items in 3 sections." Same count as the in-tray and the summary; the intake counts as a place when fields are blank. */
function openSummary(p: ProposalRow, sections: SectionData[]): string {
  const n = openItemCount(p.intake, sections);
  const { gaps } = validateIntake(p.intake as unknown as Record<string, unknown>);
  const secs = sections.filter((s) => s.flags.some(isBlocking)).length;
  const places = [secs ? `${secs} section${secs > 1 ? 's' : ''}` : '', gaps.length ? 'the intake' : ''].filter(Boolean).join(' and ');
  return `${n} open item${n === 1 ? '' : 's'}${places ? ` in ${places}` : ''}.`;
}

function Commitments({ p, sections, gaps, block }: { p: ProposalRow; sections: SectionData[]; gaps: (keyof Intake)[]; block: string[] }) {
  const price = gaps.includes('estimated_pricing') ? null : commitmentOf(sections.find((s) => s.key === 'pricing')?.body) || p.intake.estimated_pricing;
  const time = gaps.includes('proposed_timeline') ? null : commitmentOf(sections.find((s) => s.key === 'timeline')?.body) || p.intake.proposed_timeline;
  const deliverables = sections.find((s) => s.key === 'deliverables');
  const count = deliverables ? deliverables.body.split('\n').filter((l) => l.startsWith('- ')).length : 0;
  const open = openItemCount(p.intake, sections);
  return (
    <dl className="facts" aria-label="What this proposal commits to">
      <div className="fact price">
        <dt>Estimated price</dt>
        {price ? <PriceFig text={price} /> : <dd className="fig gap">Missing</dd>}
      </div>
      <div className="fact">
        <dt>Timeline</dt>
        {time ? <dd>{time}</dd> : <dd className="gap">Missing</dd>}
      </div>
      <div className="fact pair">
        <div>
          <dt>Deliverables</dt>
          <dd className="tnum">{sections.length ? count : '—'}</dd>
        </div>
        <div className={open ? 'alert' : ''}>
          <dt>Open items</dt>
          <dd className="tnum">
            {sections.length || gaps.length ? open : '—'}
          </dd>
        </div>
      </div>
      {open === 0 && sections.length > 0 && !p.approved_at && <p className="small muted">Nothing blocks approval.</p>}
    </dl>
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
  changed?: boolean;
}) {
  const { s, p, isOpen, dimmed, toggle, editable, busy, act, changed } = props;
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
        <span className="title">{SECTION_TITLES[s.key]}</span>
        <span className="first">{regenerating ? 'Rewriting…' : copied ? commitmentOf(s.body) : firstLine(s.body)}</span>
        <span className={`state ${tab.cls}${changed && tab.cls === 'ok' ? ' changed' : ''}`}>{tab.cls === 'ok' ? (changed ? `Changed in v${p.revision}` : copied ? 'From intake' : s.origin === 'edited' ? 'Edited' : 'Claude') : tab.text}</span>
      </button>
      {isOpen && (
        <div className="module-body" id={`body-${s.key}`}>
          {flags.length > 0 && (
            <ul className="flags">
              {flags.map((f, i) => (
                <FlagRow key={i} f={f} canConfirm={editable && f.kind === 'figure' && !f.confirmed} busy={!!busy} working={busy === `confirm-${s.key}-${f.token}`} onConfirm={() => act(`confirm-${s.key}-${f.token}`, '/api/section', { ...base, action: 'confirm', token: f.token })} />
              ))}
            </ul>
          )}
          {editing ? (
            <>
              <label className="visually-hidden" htmlFor={`edit-${s.key}`}>{SECTION_TITLES[s.key]}</label>
              <textarea id={`edit-${s.key}`} className="editor" value={text} onChange={(e) => setText(e.target.value)} />
              <span className="small muted">Lines starting “- ” become bullet points. Write [[GAP: question]] to mark something still missing.</span>
              <div className="row-actions">
                <button className="btn primary" disabled={!!busy || !text.trim() || text === s.body} onClick={async () => { if (await act(`edit-${s.key}`, '/api/section', { ...base, action: 'edit', body: text })) setEditing(false); }}>{busy === `edit-${s.key}` ? <><Spinner /> Saving…</> : 'Save section'}</button>
                <button className="btn quiet" onClick={() => { setText(s.body); setEditing(false); }}>Cancel</button>
              </div>
            </>
          ) : (
            <Prose body={s.body} />
          )}
          {s.sources_used.length > 0 && <span className="small muted">Drew on: {s.sources_used.join(', ')}</span>}
          {editable && !editing && (
            <div className="row-actions">
              {!copied && <button className="btn" disabled={!!busy} onClick={() => setEditing(true)}><Pen /> Edit</button>}
              {copied ? (
                <>
                  <button className="btn" disabled={!!busy} onClick={() => act(`regen-${s.key}`, '/api/section', { ...base, action: 'regenerate', instruction: '' })}>{regenerating ? <><Spinner /> Refreshing…</> : <><Redo /> Refresh from intake</>}</button>
                  <span className="small muted">Copied word for word. Change the intake below to change it.</span>
                </>
              ) : (
                <>
                  <label className="visually-hidden" htmlFor={`ins-${s.key}`}>Instruction for Claude (optional)</label>
                  <input id={`ins-${s.key}`} className="inline-input" placeholder="Optional: how to change it, e.g. shorter" value={instruction} maxLength={500} onChange={(e) => setInstruction(e.target.value)} />
                  <button className="btn" disabled={!!busy} onClick={async () => { if (await act(`regen-${s.key}`, '/api/section', { ...base, action: 'regenerate', instruction })) setInstruction(''); }}>
                    {regenerating ? <><Spinner /> Claude is rewriting it…</> : <><Redo /> Regenerate this section</>}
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

function FlagRow({ f, canConfirm, onConfirm, busy, working }: { f: Flag; canConfirm: boolean; onConfirm: () => void; busy: boolean; working: boolean }) {
  const label = f.kind === 'gap' ? 'Gap' : f.kind === 'figure' ? (f.confirmed ? 'Confirmed' : 'Figure') : f.kind === 'stale' ? 'Intake changed' : f.kind === 'source' ? 'Source' : 'Note';
  return (
    <li className={`${isBlocking(f) ? 'blocking' : ''}${f.confirmed ? ' confirmed' : ''}`}>
      <span className="label">{label}</span>
      <span>{f.text}</span>
      {canConfirm ? <button className="btn" disabled={busy} onClick={onConfirm}>{working ? <><Spinner /> Saving…</> : 'It’s correct'}</button> : <span />}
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

function IntakePanel({ p, gaps, editable, busy, act }: { p: ProposalRow; gaps: (keyof Intake)[]; editable: boolean; busy: string | null; act: (label: string, path: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | null> }) {
  const [values, setValues] = useState(p.intake);
  const changed = (Object.keys(INTAKE_LABELS) as (keyof Intake)[]).filter((k) => values[k] !== p.intake[k]);
  // A live update (someone else's change, or a client view) must never wipe what is being typed: the fields follow
  // the saved intake only while nothing here is unsaved. Saving over a newer version is refused by the server anyway.
  const typing = useRef(false);
  typing.current = changed.length > 0;
  const savedKey = JSON.stringify(p.intake);
  const lastSaved = useRef(savedKey);
  useEffect(() => {
    if (savedKey === lastSaved.current) return;
    lastSaved.current = savedKey;
    if (!typing.current) setValues(p.intake);
  }, [savedKey, p.intake]);
  const check = validateIntake(values as unknown as Record<string, unknown>);
  const [removing, setRemoving] = useState<string | null>(null);
  const [pickProblem, setPickProblem] = useState<string | null>(null);
  const addFile = async (file: File | undefined) => {
    if (!file) return;
    const problem = fileProblem(file, p.supporting.filter((d) => d.kind !== 'pasted').length);
    setPickProblem(problem);
    if (problem) return;
    const dataBase64 = await readAsBase64(file);
    await act('supporting', '/api/intake', { id: p.id, version: p.version, supporting: { action: 'add', file: { name: file.name, dataBase64 } } });
  };
  return (
    <details className="drawer" id="intake" open={gaps.length > 0 ? true : undefined}>
      <summary>
        <span className="drawer-title">Intake and supporting material</span>
        <span className="muted small">{gaps.length ? `${gaps.length} blank field${gaps.length > 1 ? 's' : ''}: fill ${gaps.length > 1 ? 'them' : 'it'} here` : 'As entered after the call'}</span>
      </summary>
      <div className="form compact">
        <fieldset>
          <legend className="visually-hidden">Intake</legend>
          <div className="fields">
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
              {k === 'client_email' && EMAIL_TEST_MODE && !check.errors[k] && (
                <TestInboxHint email={values.client_email} readOnly={!editable} onUse={() => setValues({ ...values, client_email: TEST_INBOX })} />
              )}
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
                    {editable && (removing === d.name ? (
                      <>
                        <button type="button" className="btn" disabled={!!busy} onClick={async () => { await act('supporting', '/api/intake', { id: p.id, version: p.version, supporting: { action: 'remove', name: d.name } }); setRemoving(null); }}>{busy === 'supporting' ? <><Spinner /> Removing…</> : 'Remove it'}</button>
                        <button type="button" className="btn quiet" onClick={() => setRemoving(null)}>Keep</button>
                      </>
                    ) : (
                      <button type="button" className="btn quiet" disabled={!!busy} onClick={() => setRemoving(d.name)}>Remove</button>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <>
                <label className={`btn file-pick${busy ? ' is-disabled' : ''}`}>
                  {busy === 'supporting' && !removing ? <><Spinner /> Adding and re-checking…</> : 'Add a file'}
                  <input type="file" className="visually-hidden" accept={ACCEPT} disabled={!!busy} onChange={(e) => { addFile(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {pickProblem && <span className="err">{pickProblem}</span>}
                <span className="hint">.txt, .md or text-based .pdf, 3 MB each, up to {MAX_FILES} files. No Claude call: written sections are re-checked against the new material and marked if they may need regenerating.{p.status === 'approved' || p.status === 'in_review' || p.status === 'delivery_failed' ? ' Changing the material takes the proposal back to draft.' : ''}</span>
              </>
            )}
          </div>
          </div>
        </fieldset>
        {editable && (
          <div className="row-actions">
            <button className="btn primary" disabled={!!busy || changed.length === 0 || Object.keys(check.errors).length > 0} onClick={() => act('intake', '/api/intake', { id: p.id, version: p.version, intake: values })}>
              {busy === 'intake' ? <><Spinner /> Saving and re-checking…</> : <>Save intake{changed.length ? ` (${changed.length} change${changed.length > 1 ? 's' : ''})` : ''}</>}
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
  return <span className="muted tnum">{s}s · usually 20–60 s</span>;
}

