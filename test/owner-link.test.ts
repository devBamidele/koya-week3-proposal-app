// Remaining should-fixes (30 Dec): owner-only changes with a logged take-over, the hourly Claude allowance taken
// before the call, and client links that expire after 90 days. Database and Claude are replaced with stand-ins.
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  proposal: null as Record<string, unknown> | null,
  sections: [] as Record<string, unknown>[],
  saved: [] as { patch: Record<string, unknown>; event: Record<string, unknown> | null; rows?: { flags: { kind: string }[] }[] }[],
  logged: [] as Record<string, unknown>[],
  recentView: false,
  allowance: { allowed: true, used: 1 },
  claudeCalls: 0,
  link: null as Record<string, unknown> | null,
  sentVersion: null as Record<string, unknown> | null,
}));

vi.mock('../lib/db', async (orig) => {
  const real = await orig<typeof import('../lib/db')>();
  // A query builder stand-in: every filter returns itself; the result depends only on the table.
  const table = (name: string) => {
    const result = () => {
      if (name === 'proposals') return { data: state.proposal, error: null };
      if (name === 'client_links') return { data: state.link, error: null };
      if (name === 'sent_versions') return { data: state.sentVersion, error: null };
      if (name === 'events') return { data: state.recentView ? [{ id: 1 }] : [], error: null };
      if (name === 'profiles') return { data: { full_name: 'Sam Okafor', email: 'sam@example.com' }, error: null };
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'limit', 'order', 'neq', 'is', 'lt']) b[m] = () => b;
    b.maybeSingle = async () => result();
    b.single = async () => result();
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return b;
  };
  const fake = {
    from: table,
    rpc: async (name: string) => (name === 'reserve_claude_call' ? { data: [state.allowance], error: null } : { data: null, error: null }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://signed' } }) }) },
  };
  return {
    ...real,
    db: () => fake,
    withRetry: async (call: () => PromiseLike<{ error: unknown }>) => ({ ...(await call()), attempts: 1 }),
    loadProposal: async () => ({ p: structuredClone(state.proposal), sections: structuredClone(state.sections) }),
    saveProposal: async (_id: string, _v: number, patch: Record<string, unknown>, rows: never, event: Record<string, unknown> | null) => { state.saved.push({ patch, event, rows }); return 9; },
    logEvent: async (e: Record<string, unknown>) => { state.logged.push(e); return true; },
  };
});
vi.mock('../lib/claude', async (orig) => ({
  ...(await orig<typeof import('../lib/claude')>()),
  callClaude: async () => { state.claudeCalls++; throw new Error('stop after the allowance check'); },
}));

const wf = await import('../lib/workflow');
const { contentHash } = await import('../lib/assemble');

const intake = {
  client_name: 'Ada Obi', client_email: 'ada@example.com', company_name: 'Brightline', date_of_call: '2026-12-22', salesperson_name: 'Sam Okafor',
  client_needs_summary: 'x', project_scope: 'x', goals_and_objectives: 'x', recommended_services: 'x', proposed_timeline: '8 weeks', estimated_pricing: '£18,500 fixed fee',
};
const sections = [{ key: 'introduction', position: 0, body: 'Thank you for speaking with Sam about rota planning.', origin: 'claude', sources_used: [], flags: [] }];
const user = (id: string, role = 'sales', full_name = 'Sam Okafor') => ({ user: { id, role, full_name, email: `${id}@example.com` }, faults: '', proposalId: '' }) as never;
const sam = user('sam');
const tunde = user('tunde', 'sales', 'Tunde Bakare');

beforeEach(() => {
  state.sections = sections;
  state.proposal = { id: 'p1', ref: 'KT-0001', status: 'draft', owner_id: 'sam', intake, version: 3, supporting: [], generation_hash: null, sent_at: null, client_link_revoked: false };
  state.saved = [];
  state.logged = [];
  state.recentView = false;
  state.allowance = { allowed: true, used: 1 };
  state.claudeCalls = 0;
  state.link = null;
  state.sentVersion = null;
});

describe('only the owner changes a proposal', () => {
  it('another salesperson is refused on every change, and nothing is saved', async () => {
    const attempts = [
      () => wf.editSection(tunde, 'p1', 3, 'introduction', 'Rewritten by someone else entirely.'),
      () => wf.updateIntake({ ...(tunde as object), body: { intake: { client_email: 'x@example.com' } } } as never, 'p1', 3),
      () => wf.submit(tunde, 'p1', 3),
      () => wf.generateDraft(tunde, 'p1', 3),
    ];
    for (const a of attempts) await expect(a()).rejects.toMatchObject({ status: 403, action: expect.stringMatching(/Take over/) });
    expect(state.saved).toHaveLength(0);
    expect(state.claudeCalls).toBe(0);
  });
  it('"Take over" moves ownership and logs who took it from whom', async () => {
    await wf.takeOver(tunde, 'p1', 3);
    expect(state.saved[0].patch).toEqual({ owner_id: 'tunde' });
    expect(state.saved[0].event!.message).toMatch(/Tunde Bakare took over KT-0001 from Sam Okafor/);
  });
  it('an approver cannot take over', async () => {
    await expect(wf.takeOver(user('jo', 'approver', 'Jo'), 'p1', 3)).rejects.toMatchObject({ status: 403 });
  });
});

describe('the hourly Claude allowance is taken before the call', () => {
  it('no place left: refused before Claude is called', async () => {
    state.allowance = { allowed: false, used: 20 };
    await expect(wf.generateDraft(sam, 'p1', 3)).rejects.toMatchObject({ status: 429 });
    expect(state.claudeCalls).toBe(0);
  });
  it('an out-of-date page is refused before anything is spent', async () => {
    await expect(wf.generateDraft(sam, 'p1', 2)).rejects.toMatchObject({ status: 409 });
    expect(state.claudeCalls).toBe(0);
  });
});

describe('client links', () => {
  const token = 'A'.repeat(32);
  const sent = (daysAgo: number) => {
    const sentAt = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    const hash = contentHash(intake as never, sections as never);
    state.proposal = { ...state.proposal!, status: 'sent', revision: 1, sent_at: sentAt,
      client_token_hash: createHash('sha256').update(token).digest('hex'), approved_hash: hash, pdf_path: null };
    state.link = { proposal_id: 'p1', revision: 1, revoked_at: null, revoked_reason: null };
    state.sentVersion = { revision: 1, approved_hash: hash, intake, sections, pdf_path: null, to_email: intake.client_email, sent_at: sentAt, supporting: [] };
  };
  it('works within 90 days and says until when', async () => {
    sent(89);
    const v = await wf.clientView(token);
    expect(new Date(v.valid_until!).getTime()).toBeGreaterThan(Date.now());
  });
  it('after 90 days the client is told it expired and who to contact', async () => {
    sent(91);
    await expect(wf.clientView(token)).rejects.toMatchObject({ status: 410, message: expect.stringMatching(/expired/), action: expect.stringMatching(/Sam Okafor/) });
  });
  it('a view is logged at most once an hour', async () => {
    sent(1);
    await wf.clientView(token);
    expect(state.logged.filter((e) => e.step === 'client_view')).toHaveLength(1);
    state.recentView = true;
    await wf.clientView(token);
    expect(state.logged.filter((e) => e.step === 'client_view')).toHaveLength(1);
  });
});

describe('changing only the client email', () => {
  const change = (fields: Record<string, string>) => wf.updateIntake({ ...(sam as object), body: { intake: fields } } as never, 'p1', 3);
  const stale = () => state.saved[0].rows!.flatMap((r) => r.flags).filter((f) => f.kind === 'stale');
  it("doesn't mark Claude's sections for checking, because Claude never sees the email", async () => {
    await change({ client_email: 'delivered@resend.dev' });
    expect(stale()).toHaveLength(0);
    expect(state.saved[0].event!.message).toMatch(/Client email/);
  });
  it('still marks them when something Claude used changed', async () => {
    await change({ client_email: 'delivered@resend.dev', client_needs_summary: 'They now need weekend rotas as well.' });
    expect(stale()).toHaveLength(1);
  });
});
