// Live updates: every change to a proposal writes one log row, and Supabase's live feed delivers each new row to
// every signed-in team member's open pages (row-level security applies, so nobody else receives them). Pages reload
// what they show; the notifier tells the person who has to act. A quiet re-check every 30 s covers a dropped feed.
import { useEffect, useRef } from 'react';
import { supabase } from './supabase';

export interface LiveEvent {
  id: number;
  proposal_id: string | null;
  actor_id: string | null;
  step: string;
  outcome: 'ok' | 'failed' | 'blocked' | 'reused';
  message: string;
  detail: Record<string, unknown>;
  created_at: string;
}

type Listener = (e: LiveEvent) => void;
const listeners = new Set<Listener>();
let started = false;

/** Start the one live connection for this tab (safe to call more than once). */
export function startLive() {
  if (!supabase || started) return;
  started = true;
  supabase
    .channel('proposal-events')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events' }, (payload) => {
      const e = payload.new as LiveEvent;
      listeners.forEach((fn) => fn(e));
    })
    .subscribe();
}

export function onLive(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * Re-run `reload` when a matching change arrives (bunched: several log rows from one action cause one reload),
 * when the tab comes back into view, and every 30 s while it is visible.
 */
export function useLiveReload(reload: () => void, matches: (e: LiveEvent) => boolean) {
  const latest = useRef({ reload, matches });
  latest.current = { reload, matches };
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => latest.current.reload(), 400); };
    const off = onLive((e) => { if (latest.current.matches(e)) soon(); });
    const onVisible = () => { if (document.visibilityState === 'visible') soon(); };
    document.addEventListener('visibilitychange', onVisible);
    const poll = setInterval(() => { if (document.visibilityState === 'visible') latest.current.reload(); }, 30_000);
    return () => { off(); clearTimeout(timer); clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
}
