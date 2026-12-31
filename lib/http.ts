// Wrapper for every /api function: method check, sign-in check, and one place that turns any
// failure into { error: { message, action, step } } plus a log row on the proposal it affected.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, isTransient, logEvent } from './db.js';
import { AppError, redactEmails } from './errors.js';
import type { Role } from './types.js';
import { appLog } from './applog.js';

export interface User {
  id: string;
  role: Role;
  full_name: string;
  email: string;
}

export interface Ctx {
  req: VercelRequest;
  body: Record<string, unknown>;
  user: User;
  /** Set as soon as the request is about a proposal, so a failure gets logged against it. */
  proposalId: string | null;
  faults: string;
}

export async function requireUser(req: VercelRequest): Promise<User> {
  const auth = req.headers.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) throw new AppError(401, 'auth', 'You are not signed in.', 'Sign in again.');
  let data: Awaited<ReturnType<ReturnType<typeof db>['auth']['getUser']>>['data'];
  let error: unknown;
  try {
    ({ data, error } = await db().auth.getUser(token));
  } catch (err) {
    throw signInUnreachable(err);
  }
  // Supabase down or unreachable is not an expired sign-in: signing in again would fail too.
  if (error && isAuthOutage(error)) throw signInUnreachable(error);
  if (error || !data.user) throw new AppError(401, 'auth', 'Your sign-in has expired.', 'Sign in again.');
  const { data: profile, error: pErr } = await db().from('profiles').select('user_id, role, full_name, email').eq('user_id', data.user.id).maybeSingle();
  if (pErr) throw new AppError(500, 'auth', 'Could not check your account.', 'Try again in a moment.');
  // A login with no profile row is not on the team: the second lock, as in Week 2.
  if (!profile) throw new AppError(403, 'auth', 'This account is not on the proposals team.', 'Ask the admin to add you.');
  return { id: profile.user_id, role: profile.role, full_name: profile.full_name, email: profile.email };
}

/** A sign-in check that failed because the service could not be reached (network, 5xx), not because the token is bad. */
export function isAuthOutage(err: unknown): boolean {
  const e = err as { name?: string; status?: number; message?: string } | null;
  return e?.name === 'AuthRetryableFetchError' || (e?.status ?? 0) >= 500 || isTransient(err);
}

function signInUnreachable(err: unknown): AppError {
  console.error('[auth-unreachable]', String((err as Error)?.message ?? err).slice(0, 200));
  return new AppError(503, 'auth', 'The sign-in service could not be reached.', 'Nothing was changed. Try again in a minute; you do not need to sign in again.');
}

/** Test-only fault injection: honoured only when ALLOW_FAULTS=1 is set on the server. */
/** True when a failure drill for this step is switched on (server allows drills and the request asks for it). */
export function faultOn(ctx: Pick<Ctx, 'faults'>, step: string): boolean {
  return process.env.ALLOW_FAULTS === '1' && ctx.faults.split(',').map((s) => s.trim()).includes(step);
}

export function fault(ctx: Pick<Ctx, 'faults'>, step: string, message: string): void {
  if (faultOn(ctx, step)) {
    throw new AppError(500, step, message, 'This was a test failure switched on for a failure drill.', { injected: true });
  }
}

type Handler = (ctx: Ctx) => Promise<unknown>;

export function handler(methods: string[], fn: Handler, opts: { auth?: boolean } = { auth: true }) {
  return async (req: VercelRequest, res: VercelResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!methods.includes(req.method ?? '')) {
      res.setHeader('Allow', methods.join(', '));
      return res.status(405).json({ error: { message: 'Method not allowed.', action: '', step: 'http' } });
    }
    const ctx: Ctx = {
      req,
      body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      user: null as unknown as User,
      proposalId: null,
      faults: String(req.headers['x-koya-fault'] ?? ''),
    };
    try {
      if (opts.auth !== false) ctx.user = await requireUser(req);
      const result = await fn(ctx);
      return res.status(200).json(result ?? { ok: true });
    } catch (err) {
      const e =
        err instanceof AppError
          ? err
          : new AppError(500, 'server', 'Something unexpected went wrong on the server.', 'Try again. If it keeps happening, the admin can find the details in the Vercel logs.', { message: String(err).slice(0, 300) });
      if (!(err instanceof AppError)) console.error('[unexpected]', err);
      // Provider text (Resend, Claude, Supabase) can contain an email address: hide it before it is shown or logged.
      e.message = redactEmails(e.message);
      e.action = redactEmails(e.action);
      if (e.detail) e.detail = JSON.parse(redactEmails(JSON.stringify(e.detail)));
      appLog(e.status >= 500 ? 'error' : 'warn', 'refused', { route: req.url?.split('?')[0], status: e.status, step: e.step, proposal: ctx.proposalId, message: e.message, next: e.action });
      let logged: boolean | null = null;
      // 401/403/404/409 are not failures of the proposal; everything else is logged against it.
      if (ctx.proposalId && !e.detail?.logged && ![401, 403, 404, 409].includes(e.status)) {
        logged = await logEvent(
          { proposal_id: ctx.proposalId, actor_id: ctx.user?.id ?? null, step: e.step, outcome: e.status === 422 ? 'blocked' : 'failed', message: e.message, action: e.action, detail: e.detail },
          ctx.faults,
        );
      }
      // Only a whitelisted, non-sensitive part of the detail goes to the browser (the proposal a duplicate points at).
      const existing = (e.detail as { existing?: unknown } | undefined)?.existing;
      return res.status(e.status).json({ error: { message: e.message, action: e.action, step: e.step, logged, ...(existing ? { existing } : {}) } });
    }
  };
}

export function str(body: Record<string, unknown>, key: string, max = 20000): string {
  const v = body[key];
  if (v == null) return '';
  if (typeof v !== 'string') throw new AppError(400, 'input', `"${key}" must be text.`, 'Reload the page and try again.');
  if (v.length > max) throw new AppError(413, 'input', `"${key}" is too long (${v.length} characters, limit ${max}).`, 'Shorten it and try again.');
  return v;
}

export function int(body: Record<string, unknown>, key: string): number {
  const v = body[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new AppError(400, 'input', `"${key}" is missing.`, 'Reload the page and try again.');
  return v;
}
