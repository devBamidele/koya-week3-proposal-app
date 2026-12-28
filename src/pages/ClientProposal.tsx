import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { longDate, commitmentOf } from '../lib/format';

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
import { Download } from '../ui/Icons';
import { Prose } from './ProposalPage';

interface ClientDoc {
  ref: string;
  company_name: string;
  client_name: string;
  salesperson_name: string;
  date_of_call: string;
  issued: string | null;
  sections: { key: string; title: string; body: string }[];
  pdfUrl: string | null;
}

/** What the client sees: only the approved text, as a finished document. No sign-in; the link's token is the key. */
export function ClientProposal() {
  const { token = '' } = useParams();
  const [doc, setDoc] = useState<ClientDoc | null>(null);
  const [problem, setProblem] = useState<{ message: string; action: string } | null>(null);

  useEffect(() => {
    document.title = 'Proposal from Koya Talent';
    fetch(`/api/client?t=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok) throw j?.error ?? { message: 'This proposal could not be loaded.', action: 'Try again in a moment.' };
        return j as ClientDoc;
      })
      .then((d) => {
        setDoc(d);
        document.title = `${d.ref} · Proposal for ${d.company_name}`;
      })
      .catch((e) => setProblem({ message: e.message ?? String(e), action: e.action ?? '' }));
  }, [token]);

  if (problem) {
    return (
      <main className="client">
        <div className="state" role="alert">
          <span className="label">Koya Talent</span>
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
      <article className="doc">
        <header className="masthead">
          <span className="label" style={{ color: 'var(--ink)', fontWeight: 700 }}>Koya Talent</span>
          <span className="ref">{doc.ref}</span>
        </header>
        <h1>Proposal for {doc.company_name}</h1>
        <div className="meta">
          <div><span className="label">Prepared for</span><span className="typed">{doc.client_name}</span></div>
          <div><span className="label">Prepared by</span><span className="typed">{doc.salesperson_name}</span></div>
          <div><span className="label">Date of call</span><span className="typed">{doc.date_of_call ? longDate(doc.date_of_call) : '—'}</span></div>
          <div><span className="label">Issued</span><span className="typed">{longDate(doc.issued)}</span></div>
        </div>
        <div className="terms">
          <div><span className="label">Estimated price</span><span className="fig">{price}</span></div>
          <div><span className="label">Timeline</span><span className="fig">{time}</span></div>
          {doc.issued && (
            <span className="stamp" aria-label={`Approved for issue on ${longDate(doc.issued)}`}>
              Approved for issue <span className="typed">{shortDate(doc.issued)}</span>
            </span>
          )}
        </div>
        {doc.pdfUrl && (
          <div className="actions">
            <a className="btn primary" href={doc.pdfUrl}><Download /> Download PDF</a>
          </div>
        )}
        {doc.sections.map((s, i) => (
          <section key={s.key}>
            <h2><span className="n">{i + 1}</span>{s.title}</h2>
            <Prose body={s.body} />
          </section>
        ))}
        <div className="signoff">
          <p>Warm regards,</p>
          <p style={{ marginTop: '1rem', fontWeight: 700 }}>{doc.salesperson_name}</p>
          <p className="muted">Koya Talent</p>
        </div>
      </article>
      <p className="foot">Questions? Reply to the email this link came in, and {doc.salesperson_name} will get back to you.</p>
    </main>
  );
}
