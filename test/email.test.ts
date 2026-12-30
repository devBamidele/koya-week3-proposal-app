// Must-fix 1 (30 Dec): the email service's answer decides whether a retry could deliver twice.
import { describe, expect, it } from 'vitest';
import { classifyEmailFailure, sendClientEmail } from '../lib/email';

const mail = { to: 'client@example.com', replyTo: 'sam@example.com', subject: 'Proposal', text: 't', html: 'h', idempotencyKey: 'k1' };

describe('classifyEmailFailure: may the email have gone out?', () => {
  it('a refusal (4xx) or a rate limit is "not sent", so the key may move on', () => {
    for (const statusCode of [400, 403, 422, 429]) {
      const e = classifyEmailFailure({ statusCode, message: 'no' });
      expect(e.detail.uncertain).toBe(false);
      expect(e.action).toMatch(/has not been emailed/);
    }
  });
  it('no answer, a 5xx or a 409 is "unknown", and never claims the client was not emailed', () => {
    for (const statusCode of [null, 500, 503, 409]) {
      const e = classifyEmailFailure({ statusCode, message: 'x' });
      expect(e.detail.uncertain).toBe(true);
      expect(`${e.message} ${e.action}`).not.toMatch(/has not been emailed/);
    }
  });
  it('a 409 for a reused key with different details tells the person to check before sending again', () => {
    const e = classifyEmailFailure({ statusCode: 409, name: 'invalid_idempotent_request', message: 'x' });
    expect(e.action).toMatch(/Check the Resend dashboard/);
  });
});

describe('sendClientEmail', () => {
  it('passes the caller\'s idempotency key through unchanged', async () => {
    let seen = '';
    const id = await sendClientEmail(mail, async (_p, o) => { seen = o.idempotencyKey; return { data: { id: 'em_1' }, error: null }; });
    expect(id).toBe('em_1');
    expect(seen).toBe('k1');
  });
  it('a lost connection (the SDK returns statusCode null, it does not throw) is reported as unknown', async () => {
    const err = await sendClientEmail(mail, async () => ({ data: null, error: { statusCode: null, name: 'application_error', message: 'Unable to fetch data.' } })).catch((e) => e);
    expect(err.detail.uncertain).toBe(true);
  });
  it('gives up waiting after the timeout and reports the outcome as unknown', async () => {
    const started = Date.now();
    const err = await sendClientEmail(mail, () => new Promise(() => {}), 50).catch((e) => e);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(err.detail.uncertain).toBe(true);
  });
});

