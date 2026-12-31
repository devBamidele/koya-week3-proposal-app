// Live updates. Every change to a proposal writes one log row. Each open tab asks for log rows newer than the last
// one it saw, every few seconds, as an ordinary signed-in read: the same row-level security as every other read,
// so only team members ever receive anything. (Supabase's push feed was tried first and withdrawn: in a live check
// it also delivered rows to a connection that wasn't signed in.) Pages reload what they show; the notifier tells
// the person who has to act.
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

/** Every 4 s while the tab is in view; every 20 s in the background (browsers slow background timers anyway). */
export const LIVE_EVERY_MS = 4_000;
const HIDDEN_EVERY_MS = 20_000;

type Listener = (e: LiveEvent) => void;
const listeners = new Set<Listener>();
let started = false;

/** Start the one check for this tab (safe to call more than once). Only changes made after it starts are reported. */
export function startLive() {
  if (!supabase || started) return;
  started = true;
  const sb = supabase;
  let lastId: number | null = null;
  let next: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  const tick = async () => {
    clearTimeout(next);
    if (running) return;
    running = true;
    try {
      if (lastId === null) {
        const { data } = await sb.from('events').select('id').order('id', { ascending: false }).limit(1).maybeSingle();
        lastId = (data?.id as number | undefined) ?? 0;
      } else {
        const { data, error } = await sb.from('events').select('id, proposal_id, actor_id, step, outcome, message, detail, created_at')
          .gt('id', lastId).order('id', { ascending: true }).limit(100);
        if (!error && data?.length) {
          lastId = (data[data.length - 1] as LiveEvent).id;
          for (const e of data as LiveEvent[]) listeners.forEach((fn) => fn(e));
        }
      }
    } catch {
      // Offline or signed out: try again next time.
    }
    running = false;
    next = setTimeout(tick, document.visibilityState === 'visible' ? LIVE_EVERY_MS : HIDDEN_EVERY_MS);
  };
  // Coming back to the tab: check at once rather than waiting out the slower background interval.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  tick();
}

export function onLive(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Re-run `reload` when a matching change arrives (bunched: several log rows from one action cause one reload). */
export function useLiveReload(reload: () => void, matches: (e: LiveEvent) => boolean) {
  const latest = useRef({ reload, matches });
  latest.current = { reload, matches };
  useEffect(() => {
    startLive();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onLive((e) => {
      if (!latest.current.matches(e)) return;
      clearTimeout(timer);
      timer = setTimeout(() => latest.current.reload(), 300);
    });
    return () => { off(); clearTimeout(timer); };
  }, []);
}
