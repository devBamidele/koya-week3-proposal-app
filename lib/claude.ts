// The only place the app talks to Claude. Server-side only: the key never reaches the browser.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { AppError } from './errors.js';
import { SYSTEM_PROMPT } from './prompt.js';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-6';
export type Effort = 'low' | 'medium' | 'high';
export const EFFORT = (process.env.CLAUDE_EFFORT as Effort) || 'medium';

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new AppError(500, 'generate', 'The server has no Claude API key.', 'Add ANTHROPIC_API_KEY to the Vercel environment variables and redeploy.');
  }
  // 90 s per attempt, SDK retries twice on connection errors, 429 and 5xx.
  client ??= new Anthropic({ timeout: 90_000, maxRetries: 2 });
  return client;
}

export interface ClaudeResult<T> {
  data: T;
  model: string; // the model that actually answered (a fallback model if the first declined)
  effort: Effort;
  stopReason: string;
  inputTokens: number;
  outputTokens: number;
  ms: number;
}

export interface CallLog {
  ok: boolean;
  model: string;
  effort: Effort;
  stopReason?: string;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
  ms: number;
}

/**
 * One structured call. Every outcome, success or failure, is reported through onLog so it lands
 * in the generations table (cost and rate-limit evidence) even when the call throws.
 */
export async function callClaude<S extends z.ZodType>(opts: {
  schema: S;
  user: string;
  step: 'generate' | 'regenerate';
  model?: string;
  effort?: Effort;
  /** Failure drill: call the real API with a wrong key, so a genuine 401 goes through the real error handling. */
  badKey?: boolean;
  onLog: (log: CallLog) => Promise<void>;
}): Promise<ClaudeResult<z.infer<S>>> {
  const model = opts.model ?? MODEL;
  const effort = opts.effort ?? EFFORT;
  const anthropic = opts.badKey ? new Anthropic({ apiKey: 'drill-deliberately-wrong-key', maxRetries: 0 }) : getClient();
  // Haiku has no server-side fallback; Opus and Sonnet route a policy refusal to a fallback model automatically.
  const fallback = model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };

  // A response that never matched the schema is billed but unusable; one retry usually succeeds.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    try {
      const res = await anthropic.beta.messages.parse({
        model,
        max_tokens: 16000, // thinking counts toward this; leave room so the JSON is never cut off
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: opts.user }],
        output_config: { effort, format: betaZodOutputFormat(opts.schema) },
        ...fallback,
      });
      const ms = Date.now() - started;
      const base = { model: res.model, effort, stopReason: res.stop_reason ?? 'unknown', inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, ms };

      if (res.stop_reason === 'schema_enforcement_failed' && attempt === 1) {
        await opts.onLog({ ok: false, ...base, error: 'schema_enforcement_failed (retrying once)' });
        continue;
      }
      if (res.stop_reason !== 'end_turn' || !res.parsed_output) {
        await opts.onLog({ ok: false, ...base, error: `stop_reason ${res.stop_reason}` });
        throw stopReasonError(opts.step, res.stop_reason ?? 'unknown');
      }
      await opts.onLog({ ok: true, ...base });
      return { data: res.parsed_output as z.infer<S>, ...base };
    } catch (err) {
      if (err instanceof AppError) throw err;
      const ms = Date.now() - started;
      const mapped = apiError(opts.step, err);
      await opts.onLog({ ok: false, model, effort, ms, error: `${mapped.detail.kind}: ${(err as Error).message}`.slice(0, 500) });
      throw mapped;
    }
  }
  throw stopReasonError(opts.step, 'schema_enforcement_failed');
}

function stopReasonError(step: string, reason: string): AppError {
  switch (reason) {
    case 'max_tokens':
      return new AppError(502, step, 'Claude ran out of room before finishing the draft.', 'Try again. If it keeps happening, shorten the supporting material.', { kind: 'max_tokens' });
    case 'refusal':
      return new AppError(502, step, 'Claude declined to write this draft.', 'Check the notes and supporting material for anything unusual, then try again or write the section by hand.', { kind: 'refusal' });
    case 'schema_enforcement_failed':
      return new AppError(502, step, 'Claude twice returned a draft in the wrong shape.', 'Try again in a minute. Nothing in the proposal was changed.', { kind: 'schema' });
    default:
      return new AppError(502, step, `Claude stopped early (${reason}).`, 'Try again. Nothing in the proposal was changed.', { kind: reason });
  }
}

/** Typed SDK errors, most specific first, turned into what a salesperson can act on. */
function apiError(step: string, err: unknown): AppError {
  const keep = 'Nothing in the proposal was changed.';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AppError(502, step, 'The Claude API key was rejected.', `Ask the admin to check ANTHROPIC_API_KEY in Vercel. ${keep}`, { kind: 'auth' });
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AppError(503, step, 'Claude is limiting requests right now.', `Wait a minute and try again. ${keep}`, { kind: 'rate_limit' });
  }
  if (err instanceof Anthropic.BadRequestError) {
    return new AppError(502, step, 'Claude rejected the request.', `Ask the admin to check the server log for the details. ${keep}`, { kind: 'bad_request', message: (err as Error).message });
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError || err instanceof Anthropic.APIConnectionError) {
    return new AppError(504, step, 'Could not reach Claude (network or timeout).', `Try again. ${keep}`, { kind: 'connection' });
  }
  if (err instanceof Anthropic.APIError) {
    const status = (err as { status?: number }).status;
    if (status === 402) {
      return new AppError(502, step, 'The Claude account is out of credit.', `Ask the admin to check the Claude Console billing page. ${keep}`, { kind: 'billing' });
    }
    return new AppError(503, step, 'Claude is temporarily unavailable.', `Try again in a few minutes. ${keep}`, { kind: `api_${status ?? 'unknown'}` });
  }
  return new AppError(500, step, 'Something unexpected went wrong while calling Claude.', `Try again. ${keep}`, { kind: 'unknown', message: String(err) });
}
