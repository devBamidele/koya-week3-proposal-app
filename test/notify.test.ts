// Notifications (31 Dec): the person who has to act next hears about it. In the app as a pop-up (live), and by
// email where the address can receive it. A notification never blocks or undoes the action, and is always logged.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  profiles: [] as { user_id: string; full_name: string; email: string; role: string }[],
  sent: [] as { to: string; idempotencyKey: string }[],
  logged: [] as Record<string, unknown>[],
  emailFails: false,
}));

vi.mock('../lib/db', async (orig) => {
  const real = await orig<typeof import('../lib/db')>();
  const fake = {
    from: () => ({
      select: () => ({
        eq: async (k: string, v: string) => ({ data: state.profiles.filter((p) => (p as Record<string, string>)[k] === v), error: null }),
      }),
    }),
  };
  return { ...real, db: () => fake, logEvent: async (e: Record<string, unknown>) => { state.logged.push(e); return true; } };
});
vi.mock('../lib/email', async (orig) => ({
  ...(await orig<typeof import('../lib/email')>()),
  sendClientEmail: async (o: { to: string; idempotencyKey: string }) => {
    if (state.emailFails) throw new Error('The email service did not answer');
    state.sent.push(o);
    return 'em_1';
  },
}));

const { notify, isTestAddress } = await import('../lib/notify');
const { noticeFor } = await import('../src/lib/notices');

const sam = { user: { id: 'sam', role: 'sales', full_name: 'Sam Okafor', email: 'sam@koya.co' }, faults: '', proposalId: '' } as never;
const jo = { user: { id: 'jo', role: 'approver', full_name: 'Jo Adeyemi', email: 'jo@koya.co' }, faults: '', proposalId: '' } as never;
const proposal = { id: 'p1', ref: 'KT-0019', owner_id: 'sam', version: 4 };

beforeEach(() => {
  state.profiles = [
    { user_id: 'sam', full_name: 'Sam Okafor', email: 'sam@koya.co', role: 'sales' },
    { user_id: 'jo', full_name: 'Jo Adeyemi', email: 'jo@koya.co', role: 'approver' },
    { user_id: 'ade', full_name: 'Ade Bello', email: 'viewer3@example.com', role: 'approver' },
  ];
  state.sent = [];
  state.logged = [];
  state.emailFails = false;
});

describe('who is emailed', () => {
  it('sent for approval: every approver except the owner; a test address is skipped and the log says so', async () => {
    await notify(sam, { kind: 'submit', proposal, subject: 'KT-0019 is waiting for your approval', lines: ['x'] });
    expect(state.sent.map((s) => s.to)).toEqual(['jo@koya.co']);
    expect(state.logged[0]).toMatchObject({ step: 'notify', outcome: 'ok' });
    expect(state.logged[0].message).toMatch(/Emailed Jo Adeyemi\. Not emailed: Ade Bello, because a test address can't receive email/);
  });
  it('approved: only the owner, never the approver who acted', async () => {
    await notify(jo, { kind: 'approve', proposal, subject: 'KT-0019 is approved', lines: ['x'] });
    expect(state.sent.map((s) => s.to)).toEqual(['sam@koya.co']);
  });
  it('one key per notification and person, so a retried request cannot email twice', async () => {
    await notify(jo, { kind: 'approve', proposal, subject: 's', lines: ['x'] });
    expect(state.sent[0].idempotencyKey).toBe('notify/p1/approve/4/sam');
  });
  it('a failing email service never throws: the action stands, and the failure is logged', async () => {
    state.emailFails = true;
    await expect(notify(jo, { kind: 'approve', proposal, subject: 's', lines: ['x'] })).resolves.toBeUndefined();
    expect(state.logged[0]).toMatchObject({ outcome: 'failed' });
  });
  it('reserved test domains are recognised', () => {
    for (const e of ['viewer@example.com', 'a@sub.example.org', 'x@shop.test', 'y@foo.invalid']) expect(isTestAddress(e)).toBe(true);
    for (const e of ['jo@koya.co', 'someone@gmail.com', 'me@example.co.uk', 'x@notexample.com']) expect(isTestAddress(e)).toBe(false);
  });
});

describe('which live changes pop up, and for whom', () => {
  const p = { id: 'p1', ref: 'KT-0019', owner_id: 'sam', company: 'Revision Check Ltd' };
  const ev = (step: string, actor: string | null, outcome = 'ok', detail = {}) => ({ id: 1, proposal_id: 'p1', actor_id: actor, step, outcome, message: 'm', detail, created_at: '' }) as never;
  const name = (id: string | null) => (id === 'jo' ? 'Jo Adeyemi' : id === 'sam' ? 'Sam Okafor' : id === 'tunde' ? 'Tunde Bakare' : 'The client');
  const asJo = { user_id: 'jo', role: 'approver' as const };
  const asSam = { user_id: 'sam', role: 'sales' as const };
  it('Jo is told when something waits for her approval; Sam is not told about his own submit', () => {
    expect(noticeFor(ev('submit', 'sam'), asJo, p, name)).toMatchObject({ title: 'Waiting for your approval', proposalId: 'p1' });
    expect(noticeFor(ev('submit', 'sam'), asSam, p, name)).toBeNull();
  });
  it('Sam is told when Jo approves or sends it back, and when the client opens it', () => {
    expect(noticeFor(ev('approve', 'jo'), asSam, p, name)!.body).toBe('Jo Adeyemi approved KT-0019. It’s ready to send.');
    expect(noticeFor(ev('request_changes', 'jo'), asSam, p, name)).toMatchObject({ tone: 'alert' });
    expect(noticeFor(ev('client_view', null), asSam, p, name)!.body).toBe('Revision Check Ltd opened KT-0019.');
  });
  it('the previous owner is told about a take-over; nobody hears about routine edits', () => {
    expect(noticeFor(ev('take_over', 'tunde', 'ok', { from: 'sam' }), asSam, { ...p, owner_id: 'tunde' }, name)!.title).toBe('Taken over');
    expect(noticeFor(ev('edit', 'tunde'), asSam, p, name)).toBeNull();
  });
  it('a failure on my proposal found by the daily check needs my attention', () => {
    expect(noticeFor(ev('sweep', null, 'failed'), asSam, p, name)).toMatchObject({ title: 'Needs attention', tone: 'alert' });
  });
});
