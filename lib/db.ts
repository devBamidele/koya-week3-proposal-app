// Server-side database access with the secret key. Never imported by browser code.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SectionRow } from './assemble.js';
import { AppError, conflict } from './errors.js';
import type { Flag, Intake, SectionKey, Status, SupportingDoc } from './types.js';

let client: SupabaseClient | null = null;
export function db(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new AppError(500, 'config', 'The server is missing its Supabase settings.', 'Add SUPABASE_URL and SUPABASE_SECRET_KEY to the Vercel environment variables.');
  }
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export interface StoredDoc extends SupportingDoc {
  text: string;
}

export interface Proposal {
  id: string;
  ref: string;
  status: Status;
  owner_id: string;
  intake: Intake;
  supporting: StoredDoc[];
  generation_hash: string | null;
  content_hash: string | null;
  approved_hash: string | null;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
  pdf_path: string | null;
  client_token_hash: string | null;
  client_link_revoked: boolean;
  sent_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface StoredSection {
  key: SectionKey;
  position: number;
  body: string;
  origin: 'claude' | 'copied' | 'edited';
  flags: Flag[];
  sources_used: string[];
}

export async function loadProposal(id: string): Promise<{ p: Proposal; sections: StoredSection[] }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError(400, 'load', 'That proposal link is not valid.', 'Open the proposal from the in-tray.');
  const [{ data: p, error }, { data: sections, error: sErr }] = await Promise.all([
    db().from('proposals').select('*').eq('id', id).maybeSingle(),
    db().from('proposal_sections').select('key, position, body, origin, flags, sources_used').eq('proposal_id', id).order('position'),
  ]);
  if (error || sErr) throw dbError('load', error ?? sErr);
  if (!p) throw new AppError(404, 'load', 'This proposal no longer exists.', 'Go back to the in-tray.');
  return { p: p as Proposal, sections: (sections ?? []) as StoredSection[] };
}

export interface EventInput {
  proposal_id: string | null;
  actor_id: string | null;
  step: string;
  outcome: 'ok' | 'failed' | 'blocked' | 'reused';
  message: string;
  action?: string | null;
  detail?: Record<string, unknown>;
}

/** All-or-nothing save; throws a 409 if someone else saved first. Returns the new version. */
export async function saveProposal(
  id: string,
  expectedVersion: number,
  patch: Partial<Omit<Proposal, 'id' | 'ref' | 'version'>>,
  sections: (SectionRow & { replaced_by?: 'regenerate' | 'edit' | 'intake_change' })[],
  event: Omit<EventInput, 'proposal_id'> | null,
  step: string,
): Promise<number> {
  const { data, error } = await db().rpc('save_proposal', {
    p_id: id,
    p_expected_version: expectedVersion,
    p_patch: patch,
    p_sections: sections,
    p_event: event,
  });
  if (error) {
    if (error.message?.includes('version_conflict')) throw conflict(step);
    throw dbError(step, error);
  }
  return data as number;
}

/**
 * Write one log row. Returns false instead of throwing: a failed log write must never hide the
 * original outcome, so callers report it alongside ("the action worked, but the log could not be written").
 */
export async function logEvent(e: EventInput, faultHeader = ''): Promise<boolean> {
  try {
    if (process.env.ALLOW_FAULTS === '1' && faultHeader.split(',').includes('log')) throw new Error('Injected log failure (test)');
    const { error } = await db().from('events').insert({ ...e, detail: e.detail ?? {} });
    if (error) throw new Error(error.message);
    return true;
  } catch (err) {
    console.error('[log-write-failed]', e.step, e.outcome, e.message, String(err));
    return false;
  }
}

export function dbError(step: string, err: unknown): AppError {
  const message = (err as { message?: string })?.message ?? String(err);
  console.error('[db]', step, message);
  return new AppError(500, step, 'The database did not accept the change.', 'Try again. If it keeps failing, check the Supabase project is running.', { db: message.slice(0, 300) });
}
