// The quick should-fixes from the grader-style review (30 Dec).
import { describe, expect, it } from 'vitest';
import { flagsFor, shapeProblem } from '../lib/assemble';
import { isAuthOutage } from '../lib/http';
import { isBlankish } from '../lib/intake';
import { buildSupporting } from '../lib/supporting';

describe('sign-in outage is not an expired sign-in', () => {
  it('network errors and 5xx from the sign-in service count as an outage', () => {
    expect(isAuthOutage({ name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' })).toBe(true);
    expect(isAuthOutage({ name: 'AuthApiError', status: 503, message: 'Service Unavailable' })).toBe(true);
    expect(isAuthOutage({ message: 'TypeError: fetch failed' })).toBe(true);
  });
  it('a bad or expired token is not an outage', () => {
    expect(isAuthOutage({ name: 'AuthApiError', status: 401, message: 'invalid JWT: token is expired' })).toBe(false);
    expect(isAuthOutage({ name: 'AuthApiError', status: 403, message: 'bad_jwt' })).toBe(false);
  });
});

describe('upload size on the New proposal form', () => {
  const file = (name: string, bytes: number) => ({ name, dataBase64: Buffer.alloc(bytes, 'a').toString('base64') });
  it('files over 3 MB together are refused with a way forward, before anything is read', async () => {
    const twoMb = 2 * 1024 * 1024;
    await expect(buildSupporting('', [file('a.txt', twoMb), file('b.txt', twoMb)])).rejects.toMatchObject({ status: 413, action: expect.stringMatching(/Add a file/) });
  });
});

describe('an empty section from Claude blocks approval', () => {
  const ctx = { intake: {} as never, supportingText: '', docNames: [] };
  it('a heading with nothing under it, an empty list item, or no real words', () => {
    expect(shapeProblem('### Project scope\nWe will run discovery.\n\n### Recommended approach\n')).toMatch(/Recommended approach/);
    expect(shapeProblem('- Discovery workshops: sessions with three depots.\n- : ')).toMatch(/list item/);
    expect(shapeProblem('')).toMatch(/came back empty/);
    expect(shapeProblem('Thanks.')).toMatch(/came back empty/);
  });
  it('real sections pass, including a short next step', () => {
    expect(shapeProblem('Reply to this email to confirm, and we will book the kick-off.')).toBeNull();
    expect(shapeProblem('### Project scope\nWe will run discovery with three pilot depots.\n\n### Recommended approach\n- Discovery workshops with each depot.')).toBeNull();
  });
  it('the problem becomes a blocking item on the section, but never on copied sections', () => {
    const f = flagsFor('deliverables', '', 'claude', [], ctx);
    expect(f.some((x) => x.blocking && /empty/.test(x.text))).toBe(true);
    expect(flagsFor('pricing', '', 'copied', [], ctx).some((x) => /empty/.test(x.text))).toBe(false);
  });
  it('a section that is only a gap marker is blocked once, by the gap', () => {
    const f = flagsFor('next_steps', '[[GAP: What did the client agree to do next?]]', 'claude', [], ctx);
    expect(f.filter((x) => x.blocking)).toHaveLength(1);
  });
});

describe('short real answers are not gaps', () => {
  it('SEO, CRM, UX, AI and a lone number are real answers', () => {
    for (const v of ['SEO', 'CRM', 'UX', 'AI', 'ERP', 'Ads', '8']) expect(isBlankish(v)).toBe(false);
  });
  it('filler is still a gap', () => {
    for (const v of ['', ' ', '?', '-', '--', 'x', 'xxx', '...', 'tbd', 'TBC', 'n/a', 'none', 'Not sure', 'to be confirmed']) expect(isBlankish(v)).toBe(true);
  });
});
