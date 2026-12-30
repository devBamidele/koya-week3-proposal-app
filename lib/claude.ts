// The only place the app talks to Claude. Server-side only: the key never reaches the browser.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { AppError } from './errors.js';
import { SYSTEM_PROMPT } from './prompt.js';

// Sonnet 5.6 at medium effort: chosen on measured numbers (docs/model-trial/summary.md). CLAUDE_MODEL overrides it.
export const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-6';
export type Effort = 'low' | 'medium' | 'high';
export const EFFORT = (process.env.CLAUDE_EFFORT as Effort) || 'medium';

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new AppError(500, 'generate', 'The server has no Claude API key.', 'Add ANTHROPIC_API_KEY to the Vercel environment variables and redeploy.');
  }
  // No SDK retries: callClaude retries itself, inside one time budget, so the whole call always ends
  // before the serverless function is stopped (and so every attempt is logged).
  client ??= new Anthropic({ maxRetries: 0 });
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
 * Total time one callClaude may take, all retries included. The functions that call Claude may run for 120 s
 * (vercel.json); 100 s leaves 20 s to save the draft and write the log. A normal draft takes 8-11 s.
 */
export const CLAUDE_BUDGET_MS = 100_000;
/** Don't start another attempt with less time than this left: it would only end in a timeout. */
const MIN_ATTEMPT_MS = 25_000;
const MAX_ATTEMPTS = 3;

type Parse = (body: Record<string, unknown>, options: { timeout: number }) => Promise<{
  model: string; stop_reason: string | null; parsed_output: unknown; usage: { input_tokens: number; output_tokens: number };
}>;

/** Worth another try: no answer, overloaded, rate-limited, a server error, or a reply in the wrong shape. Never an auth, billing or bad-request error. */
export function isRetryable(err: unknown): boolean {
  if (err instanceof Anthropic.APIConnectionError) return true; // includes timeouts
  if (err instanceof Anthropic.RateLimitError) return true;
  if (err instanceof Anthropic.APIError) {
    const status = (err as { status?: number }).status ?? 0;
    return status >= 500;
  }
  return isShapeError(err);
}

/** The SDK could not read Claude's JSON (it can raise this instead of returning stop_reason schema_enforcement_failed). */
function isShapeError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? '';
  return err instanceof SyntaxError || name === 'ZodError' || (name === 'AnthropicError' && /pars|json|schema/i.test(String((err as Error).message)));
}

/**
 * One structured call. Every attempt, success or failure, is reported through onLog so it lands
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
  /** Tests only: a stand-in for the SDK call, and a shorter budget. */
  parse?: Parse;
  budgetMs?: number;
}): Promise<ClaudeResult<z.infer<S>>> {
  const model = opts.model ?? MODEL;
  const effort = opts.effort ?? EFFORT;
  const parse: Parse = opts.parse ?? (() => {
    const anthropic = opts.badKey ? new Anthropic({ apiKey: 'drill-deliberately-wrong-key', maxRetries: 0 }) : getClient();
    return (body, options) => anthropic.beta.messages.parse(body as never, options) as unknown as ReturnType<Parse>;
  })();
  // Haiku has no server-side fallback; Opus and Sonnet route a policy refusal to a fallback model automatically.
  const fallback = model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };
  const budget = opts.budgetMs ?? CLAUDE_BUDGET_MS;
  const minAttempt = Math.min(MIN_ATTEMPT_MS, budget / 4);
  const deadline = Date.now() + budget;
  let lastError: AppError | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const remaining = deadline - Date.now();
    if (attempt > 1 && remaining < minAttempt) break; // not enough time left for a real attempt
    const started = Date.now();
    try {
      const res = await parse({
        model,
        max_tokens: 16000, // thinking counts toward this; leave room so the JSON is never cut off
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: opts.user }],
        output_config: { effort, format: betaZodOutputFormat(opts.schema) },
        ...fallback,
      }, { timeout: remaining });
      const ms = Date.now() - started;
      const base = { model: res.model, effort, stopReason: res.stop_reason ?? 'unknown', inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, ms };

      if (res.stop_reason === 'schema_enforcement_failed') {
        // Billed but unusable; another try usually succeeds.
        await opts.onLog({ ok: false, ...base, error: `schema_enforcement_failed (attempt ${attempt})` });
        lastError = stopReasonError(opts.step, 'schema_enforcement_failed');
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
      await opts.onLog({ ok: false, model, effort, ms, error: `${mapped.detail.kind} (attempt ${attempt}): ${(err as Error).message}`.slice(0, 500) });
      if (!isRetryable(err)) throw mapped;
      lastError = mapped;
      // Short pause before trying again, if the budget allows it.
      const pause = attempt === 1 ? 1000 : 3000;
      if (deadline - Date.now() - pause >= minAttempt) await new Promise((r) => setTimeout(r, pause));
    }
  }
  throw lastError ?? stopReasonError(opts.step, 'schema_enforcement_failed');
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
  if (isShapeError(err)) {
    return new AppError(502, step, 'Claude returned a draft in the wrong shape.', `Try again in a minute. ${keep}`, { kind: 'schema' });
  }
  return new AppError(500, step, 'Something unexpected went wrong while calling Claude.', `Try again. ${keep}`, { kind: 'unknown', message: String(err) });
}
