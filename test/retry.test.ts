import { describe, expect, it } from 'vitest';
import { isTransient, withRetry } from '../lib/db';

describe('withRetry (saves survive a brief connection drop)', () => {
  it('retries a connection error and returns the later success', async () => {
    let n = 0;
    const r = await withRetry(async () => (++n < 2 ? { error: { message: 'TypeError: fetch failed' }, data: null } : { error: null, data: 7 }));
    expect(r.data).toBe(7);
    expect(r.attempts).toBe(2);
  });
  it('does not retry a refusal (conflict or bad data)', async () => {
    let n = 0;
    const r = await withRetry(async () => { n++; return { error: { message: 'version_conflict' }, data: null }; });
    expect(n).toBe(1);
    expect(r.error).toBeTruthy();
  });
  it('gives up after two retries', async () => {
    let n = 0;
    const r = await withRetry(async () => { n++; return { error: { message: 'fetch failed' }, data: null }; });
    expect(n).toBe(3);
    expect(r.error).toBeTruthy();
  });
  it('tells connection errors from refusals', () => {
    expect(isTransient({ message: 'fetch failed' })).toBe(true);
    expect(isTransient({ message: 'duplicate key value violates unique constraint' })).toBe(false);
  });
});
