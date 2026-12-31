import { openItemCount } from '../../lib/blockers';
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
  revision: number;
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
/** A version as it was sent to the client: a frozen copy. */
export interface SentVersionRow {
  revision: number;
  approved_hash: string;
  approved_by: string | null;
  approved_at: string | null;
  intake: Intake;
  sections: { key: SectionKey; body: string }[];
  pdf_path: string | null;
  to_email: string;
  sent_by: string | null;
  sent_at: string;
}
export interface ClientLinkRow {
  id: number;
  revision: number;
  to_email: string;
  created_at: string;
  revoked_at: string | null;
  revoked_reason: 'withdrawn' | 'recipient_changed' | null;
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
    sb().from('proposals').select('id, ref, status, owner_id, intake, content_hash, approved_hash, approved_by, approved_at, review_note, pdf_path, client_link_revoked, sent_at, revision, version, created_at, updated_at, supporting').order('updated_at', { ascending: false }).limit(200),
    sb().from('proposal_sections').select('proposal_id, flags'),
  ]);
  if (error || sErr) throw error ?? sErr;
  const byProposal = new Map<string, { flags: Flag[] }[]>();
  for (const s of (secs ?? []) as { proposal_id: string; flags: Flag[] }[]) {
    byProposal.set(s.proposal_id, [...(byProposal.get(s.proposal_id) ?? []), s]);
  }
  return (data as ProposalRow[]).map((p) => {
    const sections = byProposal.get(p.id) ?? [];
    return { ...p, openItems: openItemCount(p.intake, sections), sectionCount: sections.length };
  });
}

export async function loadProposal(id: string) {
  const [p, s, e, v, l] = await Promise.all([
    sb().from('proposals').select('*').eq('id', id).maybeSingle(),
    sb().from('proposal_sections').select('key, position, body, origin, flags, sources_used, updated_at').eq('proposal_id', id).order('position'),
    sb().from('events').select('id, actor_id, step, outcome, message, action, detail, created_at').eq('proposal_id', id).order('created_at', { ascending: false }).limit(100),
    sb().from('sent_versions').select('revision, approved_hash, approved_by, approved_at, intake, sections, pdf_path, to_email, sent_by, sent_at').eq('proposal_id', id).order('revision', { ascending: false }),
    sb().from('client_links').select('id, revision, to_email, created_at, revoked_at, revoked_reason').eq('proposal_id', id).order('created_at', { ascending: false }),
  ]);
  if (p.error || s.error || e.error || v.error || l.error) throw p.error ?? s.error ?? e.error ?? v.error ?? l.error;
  return {
    p: p.data as ProposalRow | null,
    sections: (s.data ?? []) as SectionData[],
    events: (e.data ?? []) as EventRow[],
    versions: (v.data ?? []) as SentVersionRow[],
    links: (l.data ?? []) as ClientLinkRow[],
  };
}
