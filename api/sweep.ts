// GET /api/sweep  -> the daily check (Vercel cron, 06:00 UTC). Not for people: it needs the CRON_SECRET,
// which Vercel sends as "Authorization: Bearer <secret>". Anyone else gets 401 and nothing runs.
import { timingSafeEqual } from 'node:crypto';
import { AppError } from '../lib/errors.js';
import { handler } from '../lib/http.js';
import { sweep } from '../lib/workflow.js';

function authorised(header: string | undefined): boolean {
  const secret = process.env.CRON_SECRET ?? '';
  if (secret.length < 32) return false; // no secret configured: refuse rather than run open
  const given = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export default handler(['GET'], (ctx) => {
  if (!authorised(ctx.req.headers.authorization)) throw new AppError(401, 'sweep', 'Not allowed.', '');
  return sweep(ctx);
}, { auth: false });
