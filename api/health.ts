// GET /api/health -> which settings are present (never their values). Used by the uptime check and for setup.
import { handler } from '../lib/http.js';
import { EFFORT, MODEL } from '../lib/claude.js';
import { db } from '../lib/db.js';

export default handler(['GET'], async () => {
  const env = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'ANTHROPIC_API_KEY', 'RESEND_API_KEY', 'APP_URL'];
  const settings = Object.fromEntries(env.map((k) => [k, Boolean(process.env[k])]));
  let database = 'unknown';
  try {
    const { error } = await db().from('proposals').select('id', { head: true, count: 'exact' });
    database = error ? `error: ${error.message}` : 'ok';
  } catch (e) {
    database = `error: ${(e as Error).message}`;
  }
  return { ok: database === 'ok' && Object.values(settings).slice(0, 4).every(Boolean), settings, database, model: MODEL, effort: EFFORT, faults: process.env.ALLOW_FAULTS === '1' };
}, { auth: false });
