import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { loadList, type Profile, type ProposalRow } from '../lib/data';
import { useLiveReload } from '../lib/live';
import { splitPrice, timeAgo } from '../lib/format';
import { needsMe, STAGE, withWhom } from '../lib/stage';
import { Note } from '../ui/Chrome';
import { Plus } from '../ui/Icons';

type Row = ProposalRow & { openItems: number; sectionCount: number };
type Filter = 'mine' | 'open' | 'sent';

/** The register: one line per proposal. Reference, client, value, stage, whose desk, open items. No prose. */
export function InTray({ me, people }: { me: Profile; people: Map<string, Profile> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('mine');
  const navigate = useNavigate();

  const load = () => { loadList().then(setRows).catch((e) => setError(String(e.message ?? e))); };
  useEffect(load, []);
  // Any change to any proposal can move it between lists, so every change reloads the register.
  useLiveReload(load, (e) => e.proposal_id !== null);

  const counts = useMemo(() => {
    const r = rows ?? [];
    return { mine: r.filter((p) => needsMe(p, me)).length, open: r.filter((p) => p.status !== 'sent').length, sent: r.filter((p) => p.status === 'sent').length };
  }, [rows, me]);

  const shown = (rows ?? []).filter((p) => (filter === 'mine' ? needsMe(p, me) : filter === 'open' ? p.status !== 'sent' : p.status === 'sent'));

  if (error) return <Note title="Could not load proposals.">{error}</Note>;

  return (
    <main>
      <div className="tray-head">
        <h1 className="page-title">Proposals</h1>
        <div className="filters" role="group" aria-label="Show">
          <button aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>Needs me ({counts.mine})</button>
          <button aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>All open ({counts.open})</button>
          <button aria-pressed={filter === 'sent'} onClick={() => setFilter('sent')}>Sent ({counts.sent})</button>
        </div>
        {me.role === 'sales' && (
          <Link className="btn primary" to="/new"><Plus /> New proposal</Link>
        )}
      </div>

      {rows === null ? (
        <p className="muted" aria-live="polite">Loading proposals…</p>
      ) : shown.length === 0 ? (
        <div className="empty">
          <h2>{filter === 'mine' ? 'Nothing needs you right now.' : filter === 'sent' ? 'Nothing has been sent yet.' : 'No open proposals.'}</h2>
          <p className="muted">
            {me.role === 'sales' ? 'Start a proposal from your discovery-call notes.' : 'Proposals appear here when a salesperson sends one for approval.'}
          </p>
          {me.role === 'sales' && <Link className="btn primary" to="/new"><Plus /> New proposal</Link>}
        </div>
      ) : (
        <table className="pricelist">
          <caption className="visually-hidden">Proposals</caption>
          <thead>
            <tr>
              <th scope="col">Ref</th>
              <th scope="col">Client</th>
              <th scope="col" className="num">Price</th>
              <th scope="col">Stage</th>
              <th scope="col">With</th>
              <th scope="col">Since</th>
              <th scope="col">Open items</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const st = STAGE[p.status];
              const open = p.sectionCount === 0 ? null : p.openItems;
              return (
                <tr key={p.id} onClick={() => navigate(`/proposals/${p.id}`)}>
                  <td className="ref" data-label="Ref"><Link to={`/proposals/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.ref}</Link>{p.revision > 1 && <span className="muted small"> v{p.revision}</span>}</td>
                  <td data-label="Client" className="client-cell"><span className="co">{p.intake.company_name}</span><span className="small muted">{p.intake.client_name}</span></td>
                  <td className="value" data-label="Price"><PriceCell text={p.intake.estimated_pricing} /></td>
                  <td data-label="Stage"><span className={`stage-word ${st.tone}`}>{st.word}</span></td>
                  <td data-label="With">{withWhom(p, people)}</td>
                  <td data-label="Since" className="muted">{timeAgo(p.updated_at)}</td>
                  <td data-label="Open items" className={open === null ? 'not-drafted' : undefined}>
                    {open === null ? <span className="muted small">Not drafted</span> : <span className={`open-items${open ? ' has' : ''}`}>{open}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}

/** The list shows the amount only, as a figure; the full terms are one hover away and on the proposal itself. */
function PriceCell({ text }: { text: string }) {
  if (!text.trim()) return <span className="muted">Not set</span>;
  const { lead, rest } = splitPrice(text);
  return <span className={lead ? 'figure' : 'figure words'} title={text}>{lead || rest}</span>;
}
