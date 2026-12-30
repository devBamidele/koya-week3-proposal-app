// Reviewer fixes (30 Dec): provider text never shows an email address, and test mode says what to do.
import { describe, expect, it } from 'vitest';
import { classifyEmailFailure, TEST_INBOX } from '../lib/email';
import { redactEmails } from '../lib/errors';

describe('redactEmails', () => {
  it('hides every address and leaves the rest', () => {
    expect(redactEmails('only send to your own email address (someone.name+x@gmail.com) or ops@mail.co.uk.'))
      .toBe('only send to your own email address ([email hidden]) or [email hidden].');
    expect(redactEmails('Fee £5,000 @ 50% on signature')).toBe('Fee £5,000 @ 50% on signature');
  });
  it("keeps Resend's test inbox, which is an instruction, not personal data", () => {
    expect(redactEmails('Use delivered@resend.dev as the client email.')).toBe('Use delivered@resend.dev as the client email.');
  });
});

describe('Resend test-mode refusal', () => {
  const real = {
    statusCode: 403, name: 'validation_error',
    message: 'You can only send testing emails to your own email address (owner.person@gmail.com). To send emails to other recipients, please verify a domain at resend.com/domains',
  };
  it('names no address and points at the test inbox', () => {
    const e = classifyEmailFailure(real);
    const all = `${e.message} ${e.action} ${JSON.stringify(e.detail)}`;
    expect(all).not.toMatch(/gmail|owner\.person/);
    expect(e.action).toContain(TEST_INBOX);
    expect(e.action).toMatch(/has not been emailed/);
    expect(e.detail).toMatchObject({ uncertain: false, testMode: true });
  });
  it('is recognised by its wording even without a 403', () => {
    expect(classifyEmailFailure({ ...real, statusCode: 422 }).detail).toMatchObject({ testMode: true });
  });
  it('hides addresses in other refusals too', () => {
    const e = classifyEmailFailure({ statusCode: 422, message: 'Invalid `to` field: bad@@example..com and x@y.com' });
    expect(e.message).not.toContain('x@y.com');
  });
});

describe('client email preview line', () => {
  it('keeps the price word for word and never doubles a full stop', async () => {
    const { clientEmail } = await import('../lib/email');
    const intake = {
      client_name: 'Tom Reid', client_email: 'tom@example.com', company_name: 'Inbox Check Ltd', date_of_call: '2026-12-29',
      salesperson_name: 'Sam Okafor', client_needs_summary: 'x', project_scope: 'x', goals_and_objectives: 'x', recommended_services: 'x',
      proposed_timeline: '6 weeks from kick-off on 1 February 2027.', estimated_pricing: '£9,500 fixed fee, half on signature and half on launch.',
    };
    const { html } = clientEmail(intake as never, 'https://example.com/p/abc', 'KT-0017');
    const pre = html.match(/display:none[^>]*>([^<]*)</)![1];
    expect(pre).toBe('KT-0017: £9,500 fixed fee, half on signature and half on launch. 6 weeks from kick-off on 1 February 2027.');
  });
});
