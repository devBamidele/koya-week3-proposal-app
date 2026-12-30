// GET /api/health -> is the app able to work right now, and is its daily check still running?
// Public on purpose (the outside uptime watcher calls it), so it reveals no setting values, names or counts of data.
import { handler } from '../lib/http.js';
import { db } from '../lib/db.js';

const SWEEP_MAX_AGE_H = 26; // daily schedule plus slack

export default handler(['GET'], async () => {
  const required = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'ANTHROPIC_API_KEY', 'RESEND_API_KEY', 'APP_URL', 'CRON_SECRET'];
  const settings = required.every((k) => Boolean(process.env[k])) ? 'ok' : 'incomplete';
  let database = 'ok';
  let sweepAgeH: number | null = null;
  let sweepOutcome: string | null = null;
  try {
    const { error } = await db().from('proposals').select('id', { head: true, count: 'exact' }).limit(1);
    if (error) database = 'unreachable';
    const { data } = await db().from('events').select('created_at, outcome').eq('step', 'sweep').is('proposal_id', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (data) {
      sweepAgeH = Math.round(((Date.now() - new Date(data.created_at).getTime()) / 3_600_000) * 10) / 10;
      sweepOutcome = data.outcome;
    }
  } catch {
    database = 'unreachable';
  }
  // 'blocked' = the last daily check found stuck work that needs a person (stays red until the next run, ~24 h).
  const dailyCheck = sweepAgeH === null ? 'never ran'
    : sweepAgeH > SWEEP_MAX_AGE_H ? `last ran ${sweepAgeH} h ago (late)`
    : sweepOutcome === 'ok' ? 'ok'
    : sweepOutcome === 'blocked' ? 'found stuck work that needs a person'
    : 'last run had errors';
  return { ok: database === 'ok' && settings === 'ok' && dailyCheck === 'ok', database, settings, dailyCheck, checkedAt: new Date().toISOString() };
}, { auth: false });
