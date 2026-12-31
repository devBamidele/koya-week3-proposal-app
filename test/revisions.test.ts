// Revisions (31 Dec): changing a proposal after it has been sent. A sent version is never edited in place; "Revise"
// starts the next version, the client keeps seeing the frozen copy of the last sent version until the next one is
// sent, every link they already have then shows the new one, and "Discard" goes back to exactly what was sent.
// Database and email are replaced with stand-ins; nothing is sent.
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  proposal: null as Record<string, unknown> | null,
  sections: [] as Record<string, unknown>[],
  saved: [] as { patch: Record<string, unknown>; event: Record<string, unknown> | null; rows: Record<string, unknown>[] }[],
  logged: [] as Record<string, unknown>[],
  links: [] as Record<string, unknown>[],
  versions: [] as Record<string, unknown>[],
  deliveries: [] as Record<string, unknown>[],
  saveError: null as unknown,
}));

vi.mock('../lib/db', async (orig) => {
  const real = await orig<typeof import('../lib/db')>();
  // A query builder that honours eq() filters and order('revision', desc), enough for these tables.
  const table = (name: string) => {
    const filters: Record<string, unknown> = {};
    const rows = (): Record<string, unknown>[] => {
      const all = name === 'client_links' ? state.links : name === 'sent_versions' ? state.versions : name === 'deliveries' ? state.deliveries
        : name === 'proposals' ? [state.proposal!] : name === 'profiles' ? [{ full_name: 'Sam Okafor', email: 'sam@example.com' }] : [];
      const matched = all.filter((r) => Object.entries(filters).every(([k, v]) => k === 'token_hash' ? r.token_hash === v : !(k in r) || r[k] === v));
      return [...matched].sort((a, b) => Number(b.revision ?? 0) - Number(a.revision ?? 0));
    };
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'gte', 'limit', 'order', 'neq', 'is', 'lt']) b[m] = () => b;
    b.eq = (k: string, v: unknown) => { filters[k] = v; return b; };
    b.maybeSingle = async () => ({ data: name === 'events' ? null : rows()[0] ?? null, error: null });
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: name === 'events' ? [] : rows(), error: null }).then(res);
    return b;
  };
  const fake = { from: table, rpc: async () => ({ data: null, error: null }), storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://signed' } }) }) } };
  return {
    ...real,
    db: () => fake,
    withRetry: async (call: () => PromiseLike<{ error: unknown }>) => ({ ...(await call()), attempts: 1 }),
    loadProposal: async () => ({ p: structuredClone(state.proposal), sections: structuredClone(state.sections) }),
    saveProposal: async (_id: string, _v: number, patch: Record<string, unknown>, rows: Record<string, unknown>[], event: Record<string, unknown> | null) => {
      if (state.saveError) throw state.saveError;
      state.saved.push({ patch, event, rows });
      return 9;
    },
    logEvent: async (e: Record<string, unknown>) => { state.logged.push(e); return true; },
  };
});

const wf = await import('../lib/workflow');
const { contentHash } = await import('../lib/assemble');
const { clientEmail } = await import('../lib/email');
const { AppError } = await import('../lib/errors');

const intake = {
  client_name: 'Ada Obi', client_email: 'ada@example.com', company_name: 'Brightline', date_of_call: '2026-12-22', salesperson_name: 'Sam Okafor',
  client_needs_summary: 'x', project_scope: 'x', goals_and_objectives: 'x', recommended_services: 'x', proposed_timeline: '8 weeks', estimated_pricing: '£18,500 fixed fee',
};
const v1Sections = [
  { key: 'introduction', position: 0, body: 'Thank you for speaking with Sam about rota planning.', origin: 'claude', sources_used: [], flags: [] },
  { key: 'pricing', position: 5, body: 'Our fee: £18,500 fixed fee', origin: 'copied', sources_used: [], flags: [] },
];
const v1Hash = contentHash(intake as never, v1Sections as never);
const user = (id: string, role = 'sales', full_name = 'Sam Okafor') => ({ user: { id, role, full_name, email: `${id}@example.com` }, faults: '', proposalId: '' }) as never;
const sam = user('sam');
const tunde = user('tunde', 'sales', 'Tunde Bakare');
const token = 'B'.repeat(32);
const tokenHash = createHash('sha256').update(token).digest('hex');
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function sentV1() {
  state.proposal = { id: 'p1', ref: 'KT-0015', status: 'sent', revision: 1, owner_id: 'sam', intake, version: 7, supporting: [], generation_hash: 'g1',
    approved_hash: v1Hash, approved_by: 'jo', approved_at: daysAgo(3), pdf_path: 'p1/v1.pdf', sent_at: daysAgo(2), client_link_revoked: false };
  state.sections = structuredClone(v1Sections);
  state.versions = [{ proposal_id: 'p1', revision: 1, approved_hash: v1Hash, approved_by: 'jo', approved_at: daysAgo(3), intake, supporting: [], generation_hash: 'g1',
    sections: structuredClone(v1Sections), pdf_path: 'p1/v1.pdf', to_email: intake.client_email, sent_at: daysAgo(2) }];
  state.links = [{ proposal_id: 'p1', token_hash: tokenHash, revision: 1, revoked_at: null, revoked_reason: null }];
}

beforeEach(() => {
  state.saved = [];
  state.logged = [];
  state.deliveries = [];
  state.saveError = null;
  sentV1();
});

describe('a sent proposal', () => {
  it('is locked, and the refusal says how to change it', async () => {
    const err = await wf.editSection(sam, 'p1', 7, 'introduction' as never, 'New text for the introduction, long enough.').catch((e) => e);
    expect(err.status).toBe(422);
    expect(err.action).toMatch(/Revise.*version 2/);
    expect(state.saved).toHaveLength(0);
  });
});

describe('Revise', () => {
  it('starts version 2 in draft, clears the approval, and keeps the text', async () => {
    const r = await wf.revise(sam, 'p1', 7);
    expect(r.revision).toBe(2);
    const { patch, event, rows } = state.saved[0];
    expect(patch).toMatchObject({ status: 'draft', revision: 2, approved_hash: null, approved_by: null, approved_at: null, pdf_path: null });
    expect(rows).toHaveLength(0); // no section is touched
    expect(event!.message).toMatch(/client still sees version 1/);
  });
  it('only the owner can revise', async () => {
    await expect(wf.revise(tunde, 'p1', 7)).rejects.toMatchObject({ status: 403 });
    expect(state.saved).toHaveLength(0);
  });
  it('a second click after the first worked changes nothing', async () => {
    state.proposal = { ...state.proposal!, status: 'draft', revision: 2, version: 8 };
    const r = await wf.revise(sam, 'p1', 7);
    expect(r.unchanged).toBe(true);
    expect(state.saved).toHaveLength(0);
  });
  it('two clicks at the same moment: the one that loses the race reports "nothing to do", not a clash', async () => {
    const { AppError: E } = await import('../lib/errors');
    state.saveError = new E(409, 'revise', 'Someone else changed this proposal while you were working on it.', '');
    const realLoad = state.proposal;
    // The other click has already saved version 2 by the time this one reloads.
    const r = await (async () => {
      const promise = wf.revise(sam, 'p1', 7);
      state.proposal = { ...realLoad!, status: 'draft', revision: 2, version: 8 };
      return promise;
    })();
    expect(r).toMatchObject({ unchanged: true, revision: 2 });
  });
  it('a proposal that was never sent is not "revised": it is edited directly', async () => {
    state.proposal = { ...state.proposal!, status: 'draft' };
    await expect(wf.revise(sam, 'p1', 7)).rejects.toMatchObject({ status: 422 });
  });
  it('without a record of what was sent, it refuses rather than guess', async () => {
    state.versions = [];
    await expect(wf.revise(sam, 'p1', 7)).rejects.toMatchObject({ status: 422 });
    expect(state.saved).toHaveLength(0);
  });
  it('another open proposal for the same client gets a plain message, not a database error', async () => {
    state.saveError = new AppError(500, 'revise', 'The database did not accept the change.', '', { db: 'duplicate key value violates unique constraint "proposals_one_open_per_client"' });
    await expect(wf.revise(sam, 'p1', 7)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Another open proposal for Brightline/) });
  });
});

describe('the client page during and after a revision', () => {
  it('while version 2 is being drafted, the client still sees version 1 exactly as sent', async () => {
    state.proposal = { ...state.proposal!, status: 'draft', revision: 2, approved_hash: null, intake: { ...intake, estimated_pricing: '£16,000 fixed fee' } };
    state.sections = [v1Sections[0], { ...v1Sections[1], body: 'Our fee: £16,000 fixed fee' }];
    const doc = await wf.clientView(token);
    expect(doc.sections.find((s) => s.key === 'pricing')!.body).toBe('Our fee: £18,500 fixed fee');
    expect(doc.update).toBeNull();
  });
  it('once version 2 is sent, the link from the version 1 email shows version 2 and says what it replaces', async () => {
    const v2Sections = [v1Sections[0], { ...v1Sections[1], body: 'Our fee: £16,000 fixed fee' }];
    const v2Intake = { ...intake, estimated_pricing: '£16,000 fixed fee' };
    state.versions.push({ proposal_id: 'p1', revision: 2, approved_hash: contentHash(v2Intake as never, v2Sections as never), intake: v2Intake, supporting: [],
      sections: v2Sections, pdf_path: 'p1/r2.pdf', to_email: intake.client_email, sent_at: daysAgo(0) });
    state.proposal = { ...state.proposal!, revision: 2 };
    const doc = await wf.clientView(token);
    expect(doc.sections.find((s) => s.key === 'pricing')!.body).toBe('Our fee: £16,000 fixed fee');
    expect(doc.update).toMatchObject({ revision: 2, replaces: state.versions[0].sent_at });
    expect(state.logged.at(-1)!.message).toMatch(/opened version 2 \(from the link emailed with version 1\)/);
  });
  it('a withdrawn link stays withdrawn, whatever is sent later', async () => {
    state.links[0].revoked_at = daysAgo(1);
    state.links[0].revoked_reason = 'recipient_changed';
    await expect(wf.clientView(token)).rejects.toMatchObject({ status: 410, message: expect.stringMatching(/withdrawn/) });
  });
  it('a frozen copy that no longer matches its approval shows nothing', async () => {
    (state.versions[0].sections as { body: string }[])[1].body = 'Our fee: £1';
    await expect(wf.clientView(token)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/being updated/) });
    expect(state.logged.at(-1)).toMatchObject({ outcome: 'blocked' });
  });
  it('expiry counts from the latest version sent', async () => {
    state.versions[0].sent_at = daysAgo(91);
    await expect(wf.clientView(token)).rejects.toMatchObject({ status: 410, message: expect.stringMatching(/expired/) });
  });
});

describe('Discard revision', () => {
  const inRevision = (status = 'draft') => {
    state.proposal = { ...state.proposal!, status, revision: 2, approved_hash: null, approved_by: null, pdf_path: null, intake: { ...intake, estimated_pricing: '£16,000 fixed fee' } };
    state.sections = [v1Sections[0], { ...v1Sections[1], body: 'Our fee: £16,000 fixed fee' }];
  };
  it('puts back version 1 exactly as sent: text, intake, approval and PDF', async () => {
    inRevision();
    await wf.discardRevision(sam, 'p1', 7);
    const { patch, rows, event } = state.saved[0];
    expect(patch).toMatchObject({ status: 'sent', revision: 1, approved_hash: v1Hash, content_hash: v1Hash, approved_by: 'jo', pdf_path: 'p1/v1.pdf', intake });
    expect(rows.find((r) => r.key === 'pricing')).toMatchObject({ body: 'Our fee: £18,500 fixed fee', replaced_by: 'discard' });
    expect(event!.message).toMatch(/back to version 1, exactly as sent/);
  });
  it('is refused once a send of version 2 was attempted, because it may have reached the client', async () => {
    inRevision('delivery_failed');
    await expect(wf.discardRevision(sam, 'p1', 7)).rejects.toMatchObject({ status: 409 });
    inRevision('approved');
    state.deliveries = [{ proposal_id: 'p1', revision: 2, status: 'failed' }];
    await expect(wf.discardRevision(sam, 'p1', 7)).rejects.toMatchObject({ status: 409 });
    expect(state.saved).toHaveLength(0);
  });
  it('only the owner can discard, and an out-of-date page is refused', async () => {
    inRevision();
    await expect(wf.discardRevision(tunde, 'p1', 7)).rejects.toMatchObject({ status: 403 });
    await expect(wf.discardRevision(sam, 'p1', 6)).rejects.toMatchObject({ status: 409 });
  });
});

describe('sending a revision', () => {
  it('uses a different email key from version 1, so the email service sends it, while version 1 keys are unchanged', () => {
    expect(wf.deliveryKey('p1', v1Hash, 1)).toBe(`proposal-send/p1/${v1Hash.slice(0, 24)}/1`);
    expect(wf.deliveryKey('p1', v1Hash, 1, 1)).toBe(wf.deliveryKey('p1', v1Hash, 1));
    expect(wf.deliveryKey('p1', v1Hash, 1, 3)).not.toBe(wf.deliveryKey('p1', v1Hash, 1));
  });
  it('the email says it is an update and what it replaces', () => {
    const m = clientEmail(intake as never, 'https://app/p/x', 'KT-0015', undefined, undefined, '2026-12-30T10:00:00Z');
    expect(m.subject).toBe('Updated proposal for Brightline (KT-0015)');
    expect(m.text).toMatch(/replaces the one we sent on 30 December 2026/);
    expect(clientEmail(intake as never, 'https://app/p/x', 'KT-0015').subject).toBe('Proposal for Brightline (KT-0015)');
    // A new recipient never had the earlier link, so the email doesn't mention it.
    const toNew = clientEmail(intake as never, 'https://app/p/x', 'KT-0015', undefined, undefined, '2026-12-30T10:00:00Z', false);
    expect(toNew.text).toMatch(/first sent on 30 December 2026/);
    expect(toNew.text).not.toMatch(/earlier link/);
  });
});
