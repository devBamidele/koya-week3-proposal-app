// Reads go straight to Supabase with the signed-in user's session; row-level security only lets team members read.
import type { Flag, Intake, Role, SectionKey, Status, SupportingDoc } from '../../lib/types';
import { supabase } from './supabase';

export interface ProposalRow {
  id: string;
  ref: string;
  status: Status;
  owner_id: string;
  intake: Intake;
  supporting: (SupportingDoc & { text?: string })[];
  content_hash: string | null;
  approved_hash: string | null;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
  pdf_path: string | null;
  client_link_revoked: boolean;
  sent_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface SectionData {
  key: SectionKey;
  position: number;
  body: string;
  origin: 'claude' | 'copied' | 'edited';
  flags: Flag[];
  sources_used: string[];
  updated_at: string;
}
export interface EventRow {
  id: number;
  actor_id: string | null;
  step: string;
  outcome: 'ok' | 'failed' | 'blocked' | 'reused';
  message: string;
  action: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}
export interface Profile {
  user_id: string;
  full_name: string;
  email: string;
  role: Role;
}

function sb() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}

export async function loadProfiles(): Promise<Map<string, Profile>> {
  const { data, error } = await sb().from('profiles').select('user_id, full_name, email, role');
  if (error) throw error;
  return new Map((data as Profile[]).map((p) => [p.user_id, p]));
}

export async function loadList(): Promise<(ProposalRow & { openItems: number; sectionCount: number })[]> {
  const [{ data, error }, { data: secs, error: sErr }] = await Promise.all([
    sb().from('proposals').select('id, ref, status, owner_id, intake, content_hash, approved_hash, approved_by, approved_at, review_note, pdf_path, client_link_revoked, sent_at, version, created_at, updated_at, supporting').order('updated_at', { ascending: false }).limit(200),
    sb().from('proposal_sections').select('proposal_id, flags'),
  ]);
  if (error || sErr) throw error ?? sErr;
  const open = new Map<string, number>();
  const count = new Map<string, number>();
  for (const s of (secs ?? []) as { proposal_id: string; flags: Flag[] }[]) {
    open.set(s.proposal_id, (open.get(s.proposal_id) ?? 0) + s.flags.filter((f) => f.blocking && !f.confirmed).length);
    count.set(s.proposal_id, (count.get(s.proposal_id) ?? 0) + 1);
  }
  return (data as ProposalRow[]).map((p) => ({ ...p, openItems: open.get(p.id) ?? 0, sectionCount: count.get(p.id) ?? 0 }));
}

export async function loadProposal(id: string) {
  const [p, s, e] = await Promise.all([
    sb().from('proposals').select('*').eq('id', id).maybeSingle(),
    sb().from('proposal_sections').select('key, position, body, origin, flags, sources_used, updated_at').eq('proposal_id', id).order('position'),
    sb().from('events').select('id, actor_id, step, outcome, message, action, detail, created_at').eq('proposal_id', id).order('created_at', { ascending: false }).limit(100),
  ]);
  if (p.error || s.error || e.error) throw p.error ?? s.error ?? e.error;
  return { p: p.data as ProposalRow | null, sections: (s.data ?? []) as SectionData[], events: (e.data ?? []) as EventRow[] };
}
