// Must-fix 3 (30 Dec): a Claude call must end inside its time budget, retry only what is worth retrying,
// and log every attempt. The SDK call is replaced with a stand-in; nothing is sent to Claude.
import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { callClaude, CLAUDE_BUDGET_MS, MODEL, type CallLog } from '../lib/claude';

const schema = z.object({ text: z.string() });
const ok = { model: 'claude-sonnet-5-6', stop_reason: 'end_turn', parsed_output: { text: 'hi' }, usage: { input_tokens: 10, output_tokens: 5 } };
const overloaded = () => Anthropic.APIError.generate(529, { type: 'error', error: { type: 'overloaded_error' } }, 'Overloaded', new Headers());
const authFailed = () => Anthropic.APIError.generate(401, { type: 'error', error: { type: 'authentication_error' } }, 'bad key', new Headers());

function run(answers: (() => Promise<unknown>)[], budgetMs = 2000) {
  const logs: CallLog[] = [];
  const timeouts: number[] = [];
  let i = 0;
  const p = callClaude({
    schema, user: 'u', step: 'generate', budgetMs,
    onLog: async (l) => { logs.push(l); },
    parse: async (_b, o) => { timeouts.push(o.timeout); return (answers[i++] ?? answers[answers.length - 1])() as never; },
  });
  return { p, logs, timeouts, calls: () => i };
}

describe('callClaude time budget and retries', () => {
  it('the default model is Sonnet 5.6, the measured choice', () => {
    if (!process.env.CLAUDE_MODEL) expect(MODEL).toBe('claude-sonnet-5-6');
  });
  it('the whole budget, retries included, ends well inside the 120 s function limit', () => {
    expect(CLAUDE_BUDGET_MS).toBeLessThanOrEqual(100_000);
  });
  it('an overloaded API is retried and the later success is returned; both attempts are logged', async () => {
    const r = run([() => Promise.reject(overloaded()), () => Promise.resolve(ok)], 8000);
    const res = await r.p;
    expect(res.data).toEqual({ text: 'hi' });
    expect(r.logs.map((l) => l.ok)).toEqual([false, true]);
  });
  it('each attempt only gets the time that is left, never a fresh full timeout', async () => {
    const r = run([() => Promise.reject(overloaded()), () => Promise.resolve(ok)], 8000);
    await r.p;
    expect(r.timeouts[1]).toBeLessThan(r.timeouts[0]);
    expect(r.timeouts[0]).toBeLessThanOrEqual(8000);
  });
  it('stops retrying when too little time is left, and still logs every attempt', async () => {
    const started = Date.now();
    const r = run([() => new Promise((_, rej) => setTimeout(() => rej(new Anthropic.APIConnectionTimeoutError()), 700))], 1000);
    const err = await r.p.catch((e) => e);
    expect(Date.now() - started).toBeLessThan(2500);
    expect(err.detail.kind).toBe('connection');
    expect(r.logs.length).toBe(r.calls());
  });
  it('a rejected key is not retried', async () => {
    const r = run([() => Promise.reject(authFailed()), () => Promise.resolve(ok)]);
    const err = await r.p.catch((e) => e);
    expect(err.detail.kind).toBe('auth');
    expect(r.calls()).toBe(1);
  });
  it('a reply in the wrong shape (schema_enforcement_failed, or a JSON error from the SDK) is retried', async () => {
    const bad = { ...ok, stop_reason: 'schema_enforcement_failed', parsed_output: null };
    const a = await run([() => Promise.resolve(bad), () => Promise.resolve(ok)], 8000).p;
    expect(a.data).toEqual({ text: 'hi' });
    const b = await run([() => Promise.reject(new SyntaxError('Unexpected end of JSON input')), () => Promise.resolve(ok)], 8000).p;
    expect(b.data).toEqual({ text: 'hi' });
  });
  it('a refusal is reported plainly and not retried', async () => {
    const r = run([() => Promise.resolve({ ...ok, stop_reason: 'refusal', parsed_output: null })]);
    const err = await r.p.catch((e) => e);
    expect(err.detail.kind).toBe('refusal');
    expect(r.calls()).toBe(1);
  });
});
