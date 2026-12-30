// Must-fixes 1 and 2 (30 Dec): an email must never reach the client twice, and never be sent from an
// out-of-date page. The database and the email service are replaced with stand-ins; nothing is sent.
import { beforeEach, describe, expect, it, vi } from 'vitest';
// --- The send step, with the database replaced -----------------------------------------------

const state = vi.hoisted(() => ({
  proposal: null as Record<string, unknown> | null,
  sections: [] as unknown[],
  emails: [] as { idempotencyKey: string; html: string }[],
  emailResult: [] as ('ok' | 'unknown' | 'refused')[],
  delivery: null as Record<string, unknown> | null,
  markSentFails: 0,
}));

vi.mock('../lib/db', async (orig) => {
  const real = await orig<typeof import('../lib/db')>();
  // Just enough of the Supabase query builder for the deliveries table, profiles and the mark_sent RPC.
  const deliveries = () => {
    let op: 'insert' | 'update' | 'select' = 'select';
    let payload: Record<string, unknown> = {};
    const filters: Record<string, unknown> = {};
    const b = {
      insert(v: Record<string, unknown>) { op = 'insert'; payload = v; return b; },
      update(v: Record<string, unknown>) { op = 'update'; payload = v; return b; },
      select() { return b; },
      eq(k: string, v: unknown) { filters[k] = v; return b; },
      async maybeSingle() { return run(); },
      async single() { return run(); },
      then(res: (v: unknown) => unknown) { return Promise.resolve(run()).then(res); },
    };
    function run() {
      if (op === 'insert') {
        if (state.delivery) return { data: null, error: { code: '23505' } };
        state.delivery = { id: 1, attempts: 1, created_at: '2026-12-30T09:00:00.000Z', updated_at: new Date(0).toISOString(), ...payload };
        return { data: { id: 1, created_at: state.delivery.created_at }, error: null };
      }
      if (op === 'update') {
        if (filters.attempts !== undefined && filters.attempts !== state.delivery!.attempts) return { data: null, error: null };
        Object.assign(state.delivery!, payload);
        return { data: { id: 1 }, error: null };
      }
      return { data: state.delivery, error: null };
    }
    return b;
  };
  const fakeDb = {
    from: (t: string) => (t === 'deliveries' ? deliveries() : { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { email: 'sam@example.com' } }) }) }) }),
    rpc: async (_name: string, args: Record<string, unknown>) => {
      if (state.markSentFails > 0) { state.markSentFails--; return { data: null, error: { message: 'fetch failed' } }; }
      state.delivery!.status = 'sent';
      state.delivery!.link_token = null;
      state.proposal!.status = 'sent';
      state.proposal!.client_token_hash = args.p_token_hash;
      state.proposal!.version = (state.proposal!.version as number) + 1;
      return { data: state.proposal!.version, error: null };
    },
  };
  return {
    ...real,
    db: () => fakeDb,
    withRetry: async (call: () => PromiseLike<{ error: unknown }>) => ({ ...(await call()), attempts: 1 }),
    loadProposal: async () => ({ p: structuredClone(state.proposal), sections: state.sections }),
    saveProposal: async (_id: string, _v: number, patch: Record<string, unknown>) => { Object.assign(state.proposal!, patch); return 99; },
    logEvent: async () => true,
  };
});

vi.mock('../lib/email', async (orig) => {
  const real = await orig<typeof import('../lib/email')>();
  return {
    ...real,
    sendClientEmail: async (opts: { idempotencyKey: string; html: string }) => {
      state.emails.push({ idempotencyKey: opts.idempotencyKey, html: opts.html });
      const r = state.emailResult.shift() ?? 'ok';
      if (r === 'unknown') throw real.classifyEmailFailure({ statusCode: null, message: 'timeout' });
      if (r === 'refused') throw real.classifyEmailFailure({ statusCode: 429, message: 'slow down' });
      return 'em_1';
    },
  };
});

const { send, editSection } = await import('../lib/workflow');
const { contentHash } = await import('../lib/assemble');

const intake = {
  client_name: 'Ada Obi', client_email: 'ada@example.com', company_name: 'Brightline', date_of_call: '2026-12-22', salesperson_name: 'Sam',
  client_needs_summary: 'x', project_scope: 'x', goals_and_objectives: 'x', recommended_services: 'x', proposed_timeline: '8 weeks', estimated_pricing: '£18,500 fixed fee',
};
const sections = [
  { key: 'timeline', position: 4, body: 'Timeline: 8 weeks', origin: 'copied', sources_used: [], flags: [] },
  { key: 'pricing', position: 5, body: 'Our fee: £18,500 fixed fee', origin: 'copied', sources_used: [], flags: [] },
];
const sales = { user: { id: 'u1', role: 'sales', full_name: 'Sam', email: 'sam@example.com' }, faults: '', proposalId: '' } as never;
const linkOf = (html: string) => /\/p\/([A-Za-z0-9_-]+)/.exec(html)?.[1];

beforeEach(() => {
  state.sections = sections;
  state.proposal = { id: 'p1', ref: 'KT-0001', status: 'approved', owner_id: 'u1', intake, version: 5, approved_hash: contentHash(intake as never, sections as never), approved_at: '2026-12-30T10:00:00Z', pdf_path: 'p1/x.pdf' };
  state.emails = [];
  state.emailResult = [];
  state.delivery = null;
  state.markSentFails = 0;
});

describe('send: checked before anything leaves', () => {
  it('an out-of-date page is refused before the email service is called', async () => {
    const err = await send(sales, 'p1', 4, 'https://app').catch((e) => e);
    expect(err.status).toBe(409);
    expect(state.emails).toHaveLength(0);
    expect(state.delivery).toBeNull();
  });
  it('a normal send records the link the client was emailed', async () => {
    await send(sales, 'p1', 5, 'https://app');
    expect(state.emails).toHaveLength(1);
    expect(state.proposal!.status).toBe('sent');
    expect(state.proposal!.client_token_hash).toBeTruthy();
    expect(state.delivery!.link_token).toBeNull(); // the raw token is not kept once sent
  });
});

describe('send: an unknown outcome is retried with the identical email and key', () => {
  it('timeout, then retry: same key and same link, so the email service cannot deliver twice', async () => {
    state.emailResult = ['unknown', 'ok'];
    const first = await send(sales, 'p1', 5, 'https://app').catch((e) => e);
    expect(first.detail.uncertain).toBe(true);
    expect(state.proposal!.status).toBe('delivery_failed');
    await send(sales, 'p1', 5, 'https://app');
    const [a, b] = state.emails;
    expect(b.idempotencyKey).toBe(a.idempotencyKey);
    expect(linkOf(b.html)).toBe(linkOf(a.html));
    expect(b.html).toBe(a.html); // byte-identical, including the "valid until" date, or the email service would refuse the repeat
    expect(a.html).toMatch(/valid until 30 March 2027/);
    expect(state.proposal!.status).toBe('sent');
  });
  it('a definite refusal moves to a new key (nothing was sent, so nothing can be duplicated)', async () => {
    state.emailResult = ['refused', 'ok'];
    await send(sales, 'p1', 5, 'https://app').catch(() => null);
    await send(sales, 'p1', 5, 'https://app');
    const [a, b] = state.emails;
    expect(b.idempotencyKey).not.toBe(a.idempotencyKey);
    expect(linkOf(b.html)).toBe(linkOf(a.html));
  });
  it('sent but not recorded: the error says so, and pressing Send again completes the record with the same key', async () => {
    state.markSentFails = 1;
    const err = await send(sales, 'p1', 5, 'https://app').catch((e) => e);
    expect(err.message).toMatch(/WAS sent/);
    expect(state.proposal!.status).toBe('approved');
    state.delivery!.updated_at = new Date(Date.now() - 3 * 60_000).toISOString(); // past the 2-minute "still sending" window
    await send(sales, 'p1', 5, 'https://app');
    expect(state.emails[1].idempotencyKey).toBe(state.emails[0].idempotencyKey);
    expect(linkOf(state.emails[1].html)).toBe(linkOf(state.emails[0].html));
    expect(state.proposal!.status).toBe('sent');
  });
});

describe('copied sections (must-fix 4)', () => {
  it('Pricing and Timeline cannot be edited by hand: the intake is their only source', async () => {
    for (const key of ['pricing', 'timeline'] as const) {
      const err = await editSection(sales, 'p1', 5, key, 'Our fee: £20,000').catch((e) => e);
      expect(err.status).toBe(422);
      expect(err.action).toMatch(/in the intake/);
    }
  });
});
