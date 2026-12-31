import { useEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import type { ApiFailure } from '../lib/api';
import type { Profile } from '../lib/data';
import { supabase } from '../lib/supabase';
import { Alert, Info } from './Icons';
import { EMAIL_TEST_MODE, TEST_INBOX } from '../lib/emailMode';
import { DesktopAlertsToggle } from './Notifier';


export function TopBar({ me }: { me: Profile }) {
  return (
    <header className="topbar">
      <Link to="/" className="mark">Koya Talent<span className="mark-sub">Proposals</span></Link>
      <nav aria-label="Main">
        <NavLink to="/" end>In-tray</NavLink>
        {me.role === 'sales' && <NavLink to="/new">New proposal</NavLink>}
      </nav>
      <div className="who">
        {EMAIL_TEST_MODE && (
          <span className="mode-pill" title={`Email is in test mode until a sending domain is verified. Use ${TEST_INBOX} as a client email to try a send.`}>
            Email test mode
          </span>
        )}
        <DesktopAlertsToggle />
        <span className="small">
          {me.full_name} <span className="muted">· {me.role === 'sales' ? 'Salesperson' : 'Approver'}</span>
        </span>
        <button className="btn quiet" onClick={() => supabase?.auth.signOut()}>Sign out</button>
      </div>
      <p className="who-line small">
        Signed in as {me.full_name} <span className="muted">· {me.role === 'sales' ? 'Salesperson' : 'Approver'}</span>
      </p>
    </header>
  );
}

/** A failure says what failed, why, and what to do; and whether it reached the log. */
export function Failure({ f, onDismiss, onReload }: { f: ApiFailure; onDismiss?: () => void; onReload?: () => void }) {
  // A failure can appear while the person is scrolled elsewhere (e.g. at the Save button): bring it into view.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }, [f.message, f.action]);
  return (
    <div className="notice" role="alert" ref={ref}>
      <Alert />
      <div>
        <strong>{f.message}</strong>
        {f.action && <span>{f.action}</span>}
        {f.logged === false && <span className="small"> This failure could not be written to the proposal log either; the admin can find it in the server logs.</span>}
      </div>
      <div className="row-actions">
        {f.status === 409 && onReload && <button className="btn" onClick={onReload}>Reload</button>}
        {onDismiss && <button className="btn quiet" onClick={onDismiss}>Dismiss</button>}
      </div>
    </div>
  );
}

export function Note({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="notice info" role="status">
      <Info />
      <div>
        <strong>{title}</strong>
        {children}
      </div>
      <span />
    </div>
  );
}
