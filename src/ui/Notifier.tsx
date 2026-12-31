// Pop-ups for the person who has to act next. Clicking one opens the proposal. When the tab is in the background,
// an optional desktop notification does the same (the browser needs one "Turn on" click first).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Profile } from '../lib/data';
import { onLive, startLive } from '../lib/live';
import { noticeFor, type Notice, type NoticeProposal } from '../lib/notices';
import { supabase } from '../lib/supabase';

const NOTICE_STEPS = ['submit', 'approve', 'request_changes', 'client_view', 'take_over', 'send', 'pdf', 'sweep'];
const canDesktop = () => typeof window !== 'undefined' && 'Notification' in window;

export function Notifier({ me, people }: { me: Profile; people: Map<string, Profile> }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const navigate = useNavigate();
  const cache = useRef(new Map<string, NoticeProposal>());
  const unseen = useRef(0);
  const baseTitle = useRef(typeof document !== 'undefined' ? document.title : '');

  useEffect(() => {
    startLive();
    const dismissLater = (id: number) => setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 12_000);
    const off = onLive(async (e) => {
      if (!e.proposal_id || e.actor_id === me.user_id || !supabase) return;
      if (!NOTICE_STEPS.includes(e.step)) return; // most log rows never concern anyone else: no lookup for them
      let p = cache.current.get(e.proposal_id);
      // Ownership can change (take over), so look it up again for every event that might concern me.
      const { data } = await supabase.from('proposals').select('id, ref, owner_id, intake').eq('id', e.proposal_id).maybeSingle();
      if (data) {
        p = { id: data.id, ref: data.ref, owner_id: data.owner_id, company: (data.intake as { company_name?: string })?.company_name ?? '' };
        cache.current.set(p.id, p);
      }
      if (!p) return;
      const n = noticeFor(e, me, p, (id) => (id ? people.get(id)?.full_name ?? 'A colleague' : 'The client'));
      if (!n) return;
      setNotices((all) => [n, ...all.filter((x) => x.id !== n.id)].slice(0, 3));
      dismissLater(n.id);
      if (document.visibilityState !== 'visible') {
        unseen.current += 1;
        document.title = `(${unseen.current}) ${baseTitle.current}`;
        if (canDesktop() && Notification.permission === 'granted') {
          const d = new Notification(n.title, { body: n.body, tag: `koya-${n.id}` });
          d.onclick = () => { window.focus(); navigate(`/proposals/${n.proposalId}`); d.close(); };
        }
      }
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') { unseen.current = 0; document.title = baseTitle.current; }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { off(); document.removeEventListener('visibilitychange', onVisible); };
  }, [me, people, navigate]);

  if (!notices.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className={`toast ${n.tone}`}>
          <button className="toast-main" onClick={() => { setNotices((all) => all.filter((x) => x.id !== n.id)); navigate(`/proposals/${n.proposalId}`); }}>
            <strong>{n.title}</strong>
            <span>{n.body}</span>
            <span className="toast-go">Open →</span>
          </button>
          <button className="toast-x" aria-label="Dismiss" onClick={() => setNotices((all) => all.filter((x) => x.id !== n.id))}>×</button>
        </div>
      ))}
    </div>
  );
}

/** One click to allow desktop notifications. Hidden once decided, or where the browser has none. */
export function DesktopAlertsToggle() {
  const [state, setState] = useState(() => (canDesktop() ? Notification.permission : 'denied'));
  if (state !== 'default') return null;
  return (
    <button className="btn quiet small" title="Get a desktop notification when something needs you and this tab is in the background"
      onClick={async () => setState(await Notification.requestPermission())}>
      Turn on desktop alerts
    </button>
  );
}
