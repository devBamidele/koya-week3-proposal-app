import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { longDate, commitmentOf } from '../lib/format';
import { Download } from '../ui/Icons';
import { PriceFig, Prose } from './ProposalPage';

interface ClientDoc {
  ref: string;
  company_name: string;
  client_name: string;
  salesperson_name: string;
  date_of_call: string;
  issued: string | null;
  valid_until: string | null;
  sections: { key: string; title: string; body: string }[];
  pdfUrl: string | null;
  preview?: boolean;
  status?: string;
  revision?: number;
  /** Set when this is a revised version: which version, and when the one it replaces was sent. */
  update?: { revision: number; replaces: string | null } | null;
}

/** What the client sees: only the approved text, as a finished document. No sign-in; the link's token is the key. */
export function ClientProposal({ preview = false }: { preview?: boolean }) {
  const { token = '', id = '' } = useParams();
  const [doc, setDoc] = useState<ClientDoc | null>(null);
  const [problem, setProblem] = useState<{ message: string; action: string } | null>(null);

  useEffect(() => {
    document.title = 'Proposal from Koya Talent';
    // A team preview is signed in and goes by the proposal's id; a client goes by the link's token.
    const load = preview
      ? api<ClientDoc>(`/api/client?id=${encodeURIComponent(id)}`)
      : fetch(`/api/client?t=${encodeURIComponent(token)}`).then(async (r) => {
          const j = await r.json().catch(() => null);
          if (!r.ok) throw j?.error ?? { message: 'This proposal could not be loaded.', action: 'Try again in a moment.' };
          return j as ClientDoc;
        });
    load
      .then((d) => {
        setDoc(d);
        document.title = `${d.ref} · Proposal for ${d.company_name}`;
      })
      .catch((e) => setProblem({ message: e.message ?? String(e), action: e.action ?? e.failure?.action ?? '' }));
  }, [token, id, preview]);

  if (problem) {
    return (
      <main className="client">
        <div className="state" role="alert">
          <span className="mark">Koya Talent</span>
          <h1>{problem.message}</h1>
          {problem.action && <p>{problem.action}</p>}
        </div>
      </main>
    );
  }
  if (!doc) return <main className="client"><p className="muted" aria-live="polite">Opening the proposal…</p></main>;

  const price = commitmentOf(doc.sections.find((s) => s.key === 'pricing')?.body);
  const time = commitmentOf(doc.sections.find((s) => s.key === 'timeline')?.body);

  return (
    <main className="client">
      {preview && (
        <div className="preview-bar" role="note">
          <span>
            <strong>Preview.</strong> This is the page the client’s link opens.
            {doc.status !== 'sent' && (doc.revision && doc.revision > 1
              ? ` This is version ${doc.revision}, not sent yet. The client still sees version ${doc.revision - 1} until this one is approved and sent.`
              : ' Until it is approved and sent, it shows the current draft, and the client can’t see it.')}
          </span>
          <Link className="btn quiet" to={`/proposals/${id}`}>Back to the proposal</Link>
        </div>
      )}
      <header className="client-bar">
        <span className="mark">Koya Talent</span>
        <span className="muted small tnum">{doc.ref}</span>
      </header>
      {doc.update && (
        <div className="update-note" role="note">
          <strong>Updated proposal.</strong>{' '}
          {doc.update.replaces ? `This version replaces the one sent on ${longDate(doc.update.replaces)}.` : 'This version replaces an earlier one.'}{' '}
          Earlier links now show this version.
        </div>
      )}
      <div className="room">
        <aside className="wall-label" aria-label="Proposal summary">
          <h1 className="company">{doc.update ? 'Updated proposal' : 'Proposal'} for {doc.company_name}</h1>
          <p className="for">
            for {doc.client_name}
            <br />
            from {doc.salesperson_name}, Koya Talent
          </p>
          <dl className="facts">
            <div className="fact price">
              <dt>Estimated price</dt>
              <PriceFig text={price} />
            </div>
            <div className="fact">
              <dt>Timeline</dt>
              <dd>{time}</dd>
            </div>
            <div className="fact pair">
              <div>
                <dt>Date of call</dt>
                <dd>{doc.date_of_call ? longDate(doc.date_of_call) : '—'}</dd>
              </div>
              <div>
                <dt>Issued</dt>
                <dd>
                  {doc.issued && <span className="red-dot" aria-hidden />}
                  {longDate(doc.issued)}
                </dd>
              </div>
              {doc.valid_until && (
                <div>
                  <dt>Valid until</dt>
                  <dd>{longDate(doc.valid_until)}</dd>
                </div>
              )}
            </div>
          </dl>
          {doc.issued && <p className="small muted issued-note">Approved for issue by Koya Talent. This page shows only the approved version.</p>}
          {doc.pdfUrl && (
            <a className="btn primary" href={doc.pdfUrl}><Download /> Download PDF</a>
          )}
        </aside>
        <article className="room-sheet doc">
          {doc.sections.map((s) => (
            <section key={s.key}>
              <h2>{s.title}</h2>
              <Prose body={s.body} />
            </section>
          ))}
          <div className="signoff">
            <p>Warm regards,</p>
            <p className="name">{doc.salesperson_name}</p>
            <p className="muted">Koya Talent</p>
          </div>
          <p className="foot small muted">Questions? Reply to the email this link came in, and {doc.salesperson_name} will get back to you.</p>
        </article>
      </div>
    </main>
  );
}
